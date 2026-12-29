// -----------------------------------------------------------------------------
// Battery watcher: reads the battery levels from Gladys on a timer, remembers
// each device's severity, fires the scene triggers and keeps the widget cache
// fresh.
//
//   battery_low       a device fell below the low battery threshold
//   battery_critical  a device fell below the critical threshold
//   battery_recovered a device is back above threshold + margin
//   battery_silent    a device sent nothing for too long (dead battery?)
//
// Rules that avoid the classic traps:
//   - the FIRST successful read only records the situation (baseline):
//     installing the integration, changing the address, the key or a threshold
//     must not flood the phone;
//   - one event per transition, never a periodic snapshot;
//   - hysteresis: a level hovering around the threshold fires once;
//   - a device that cannot be read keeps its previous state;
//   - at most MAX_EVENTS_PER_CHECK events per read, the others are skipped
//     (a long outage must not become a burst);
//   - an event that fails to publish is NOT marked as handled, it is retried;
//   - the scene action never reads Gladys itself once data exists (an action must
//     never cause an event): it uses the last read.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { createLogger } from '@gladysassistant/integration-sdk';
import {
  MAX_EVENTS_PER_CHECK,
  evaluate,
  extractBatteries,
  markSilent,
  sortLow,
  toEventData,
} from './battery.js';
import { GladysApiError, fetchDevices, resolveBase } from './gladys-api.js';
import { MAX_ENTRIES } from './state.js';
import { clip } from './text.js';

const logger = createLogger({ name: 'watcher' });

/** Without any successful read for this long, silence is counted from the restart. */
export const OUTAGE_GAP_MS = 12 * 3_600_000;

export const WIDGET_KEY = 'low_batteries';
export const NO_KEY_MESSAGE =
  'No Gladys API key: click "Link Gladys" in the configuration, or paste an API key.';

/** What the state belongs to: a change starts a new silent baseline. */
export function identityOf(config, base, key) {
  const keyHash = createHash('sha256').update(key).digest('hex').slice(0, 8);
  return `${base}|${keyHash}|${config.threshold}|${config.critical_threshold}`;
}

export class BatteryWatcher {
  /**
   * @param {{ gladys: object, store: import('./state.js').StateStore, getConfig: () => object,
   *           getKey: (config: object, base: string) => string|null,
   *           fetchDevices?: Function, env?: object, now?: () => number }} deps
   */
  constructor({
    gladys,
    store,
    getConfig,
    getKey,
    fetchDevices: fetcher = fetchDevices,
    env = process.env,
    now = Date.now,
  }) {
    this.gladys = gladys;
    this.store = store;
    this.getConfig = getConfig;
    this.getKey = getKey;
    this.fetcher = fetcher;
    this.env = env;
    this.now = now;
    this.timer = null;
    this.running = false;
    this.lastError = null;
    this.lastBase = '';
  }

  /** (Re)start the periodic check; the first one runs immediately. */
  start() {
    this.stop();
    const minutes = this.getConfig().poll_interval_minutes;
    this.timer = setInterval(() => this.check(), minutes * 60_000);
    this.timer.unref?.();
    return this.check();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /** The devices below the threshold or silent, from the last read. */
  lowList() {
    return sortLow(this.store.state.entries.filter((entry) => entry.severity || entry.silent));
  }

  /**
   * One check. Never throws, never overlaps.
   * @returns {Promise<{ ok: boolean, baseline?: boolean, announced?: number, total?: number,
   *                      low?: number, base?: string, error?: string }>}
   */
  async check() {
    if (this.running) {
      return { ok: true, announced: 0, total: this.store.state.entries.length };
    }
    this.running = true;
    try {
      const result = await this.#read();
      await this.#publishStatus();
      return result;
    } catch (err) {
      logger.error('Unexpected error during the battery check', err);
      this.lastError = String(err?.message ?? err);
      return { ok: false, error: this.lastError };
    } finally {
      this.running = false;
    }
  }

  async #publishStatus() {
    await (
      this.lastError
        ? this.gladys.setConnectionStatus(false, {
            en: `Cannot read Gladys: ${clip(this.lastError, 120)}`,
            fr: `Lecture de Gladys impossible : ${clip(this.lastError, 120)}`,
          })
        : this.gladys.setConnectionStatus(true)
    ).catch(() => {});
  }

  async #read() {
    const config = this.getConfig();
    const { state } = this.store;
    const base = resolveBase(config, this.env);
    this.lastBase = base;
    const key = base ? this.getKey(config, base) : null;
    if (!base || !key) {
      this.lastError = !base ? 'Gladys address unknown: fill in "Gladys address".' : NO_KEY_MESSAGE;
      return { ok: false, error: this.lastError };
    }

    let data;
    try {
      data = await this.fetcher(base, key);
    } catch (err) {
      this.lastError = err instanceof GladysApiError ? err.message : String(err?.message ?? err);
      logger.warn(`Battery check failed: ${this.lastError}`);
      return { ok: false, error: this.lastError, base };
    }
    this.lastError = null;

    const now = this.now();
    // Kept across baselines: an outage must not turn every device silent at once.
    const lastRead = Date.parse(state.checkedAt ?? '');
    if (now - lastRead > OUTAGE_GAP_MS) state.resumedAt = now;

    const identity = identityOf(config, base, key);
    if (state.identity !== identity) {
      Object.assign(state, {
        identity,
        baselined: false,
        states: {},
        entries: [],
        checkedAt: null,
      });
    }

    const wasBaselined = state.baselined;
    const previous = state.states;
    const { entries, seen } = markSilent(
      extractBatteries(data.devices, data.rooms, config).slice(0, MAX_ENTRIES),
      state.seen ?? {},
      config,
      { now, resumedAt: state.resumedAt ?? 0, previous },
    );
    state.seen = seen;
    const { states, low, events } = evaluate(entries, previous, config, {
      baselined: wasBaselined,
    });

    // Most severe first, then the lowest level; the oldest are the ones skipped.
    const toPublish = events.slice(0, MAX_EVENTS_PER_CHECK);
    if (events.length > toPublish.length) {
      logger.warn(`${events.length} battery events: only ${toPublish.length} are announced`);
    }
    let announced = 0;
    for (const event of toPublish) {
      try {
        await this.gladys.publishSceneEvent(
          event.type,
          toEventData(event.entry, low, config.silent_label),
        );
        announced += 1;
      } catch (err) {
        // Not handled: restore the previous state so the event is retried at the next read.
        if (previous[event.entry.id]) states[event.entry.id] = previous[event.entry.id];
        else delete states[event.entry.id];
        logger.error(`Could not publish ${event.type} for ${event.entry.name}`, err);
      }
    }

    // The silence duration alone must not refresh the widgets at every read.
    const view = (list) =>
      JSON.stringify(list.map(({ silentHours: _silentHours, ...rest }) => rest));
    const previousView = view(state.entries);
    state.entries = entries.map((entry) => ({
      ...entry,
      severity: states[entry.id]?.severity ?? null,
    }));
    state.states = states;
    state.baselined = true;
    state.checkedAt = new Date(now).toISOString();
    await this.store.save().catch((err) => logger.error('Could not save the state', err));
    logger.info(
      wasBaselined
        ? `Batteries checked: ${entries.length} device(s), ${low.length} low, ${announced} event(s)`
        : `Baseline recorded: ${entries.length} device(s), ${low.length} low, no notification`,
    );

    if (announced > 0 || previousView !== view(state.entries)) {
      this.gladys.requestWidgetRefresh(WIDGET_KEY);
    }
    return {
      ok: true,
      baseline: !wasBaselined,
      announced,
      total: entries.length,
      low: low.length,
      base,
    };
  }
}
