// -----------------------------------------------------------------------------
// Pure battery logic: no network, no SDK. Everything the watcher, the widget
// and the scene action share lives here.
//
// A battery device is a Gladys device with a feature of category
//   battery      (integer, 0-100 %)        -> `level`
//   battery-low  (binary, 1 = low)         -> `flag`
// A device with neither known value is "unknown": its previous state is kept.
//
// Silence: a dead device stops reporting and Gladys keeps its last value
// forever (a smoke detector can stay at "100 %"). A device with no value on ANY
// of its features for `silence_hours` is `silent`, whatever its battery level.
// Safety sensors are watched for silence even without a battery feature.
//
// Severity: 'critical' (< critical threshold), 'low' (< threshold), null (ok).
// Hysteresis: a device that was low only becomes ok again at threshold + margin,
// so a level hovering around the threshold never fires the scenes in a loop.
// -----------------------------------------------------------------------------

import { excludedList, silenceOverrides } from './config.js';
import { clip } from './text.js';

export const SEVERITY_RANK = { critical: 3, silent: 2, low: 1 };
/** Watched for silence even when Gladys knows no battery feature for them. */
export const SAFETY_CATEGORIES = ['smoke-sensor', 'co-sensor', 'leak-sensor'];
/** Values replayed together (Zigbee2mqtt restart) are not a sign of life. */
export const REPLAY_WINDOW_MS = 60_000;
export const REPLAY_MIN_DEVICES = 5;
const HOUR_MS = 3_600_000;
export const MAX_EVENTS_PER_CHECK = 10;
export const EVENT_LIST_MAX = 300;

const integrationOf = (device) => {
  const id = String(device.external_id ?? '');
  return id.includes(':') ? id.split(':')[0] : '';
};

/**
 * Turn the Gladys devices (GET /api/v1/device) into battery entries.
 * @param {object[]} devices devices with their `features`
 * @param {object[]} rooms rooms (GET /api/v1/room), optional
 * @param {object} config normalized config (ignored devices)
 */
export function extractBatteries(devices, rooms = [], config = { excluded: '' }) {
  const roomNames = new Map(rooms.map((room) => [room.id, room.name]));
  const ignored = new Set(excludedList(config));
  const entries = [];
  for (const device of Array.isArray(devices) ? devices : []) {
    const features = Array.isArray(device.features) ? device.features : [];
    let level = null;
    let flag = null;
    for (const feature of features) {
      const value = feature.last_value;
      if (feature.category === 'battery' && feature.type === 'integer') {
        if (value !== null && value !== undefined && Number.isFinite(Number(value))) {
          const clamped = Math.min(100, Math.max(0, Number(value)));
          level = level === null ? clamped : Math.min(level, clamped);
        }
      } else if (feature.category === 'battery-low' && feature.type === 'binary') {
        if (value === 0 || value === 1) flag = flag === 1 ? 1 : value;
      }
    }
    const hasBattery = features.some(
      (f) =>
        (f.category === 'battery' && f.type === 'integer') ||
        (f.category === 'battery-low' && f.type === 'binary'),
    );
    if (!hasBattery && !features.some((f) => SAFETY_CATEGORIES.includes(f.category))) continue;
    const times = features
      .map((f) => Date.parse(f.last_value_changed ?? ''))
      .filter(Number.isFinite);
    const name = String(device.name ?? device.selector ?? device.id ?? '');
    const selector = String(device.selector ?? '');
    if (ignored.has(name.toLowerCase()) || (selector && ignored.has(selector.toLowerCase()))) {
      continue;
    }
    entries.push({
      id: String(device.selector || device.id || device.external_id),
      name,
      room: String(device.room?.name ?? roomNames.get(device.room_id) ?? ''),
      integration: integrationOf(device),
      level,
      flag,
      // Latest value received on any feature (battery, temperature, link quality...).
      reportedAt: times.length ? Math.max(...times) : null,
    });
  }
  return entries;
}

/** Severity of one entry from its current values (before hysteresis). */
export function severityOf(entry, config) {
  let severity = null;
  if (entry.level !== null) {
    if (entry.level < config.critical_threshold) severity = 'critical';
    else if (entry.level < config.threshold) severity = 'low';
  }
  if (entry.flag === 1 && severity === null) severity = 'low';
  return severity;
}

/**
 * Dates shared by most devices within one minute come from a replay of cached
 * values (Zigbee2mqtt or MQTT broker restart), not from the devices themselves.
 * Zigbee2mqtt only: cloud integrations really do refresh all devices at once.
 */
function replayedIds(entries, seen) {
  const zigbee = entries.filter((e) => e.integration === 'zigbee2mqtt');
  const changed = zigbee
    .filter((e) => e.reportedAt !== null && seen[e.id] !== undefined && e.reportedAt > seen[e.id])
    .sort((a, b) => a.reportedAt - b.reportedAt);
  const needed = Math.max(REPLAY_MIN_DEVICES, Math.ceil(zigbee.length / 2));
  const replayed = new Set();
  let start = 0;
  for (let end = 0; end < changed.length; end += 1) {
    while (changed[end].reportedAt - changed[start].reportedAt > REPLAY_WINDOW_MS) start += 1;
    if (end - start + 1 >= needed) {
      for (let i = start; i <= end; i += 1) replayed.add(changed[i].id);
    }
  }
  return replayed;
}

/** Delay before a device is silent, in hours (0 = never). */
export function silenceDelay(entry, config) {
  const overrides = silenceOverrides(config);
  return (
    overrides.get(entry.name.toLowerCase()) ??
    overrides.get(entry.id.toLowerCase()) ??
    config.silence_hours ??
    0
  );
}

/**
 * Add `silent` and `silentHours` to the entries.
 * @param {object[]} entries from extractBatteries
 * @param {Record<string, number>} seen last sign of life by entry id (ms)
 * @param {object} config normalized config
 * @param {{ now: number, resumedAt?: number }} clock `resumedAt`: end of the last
 *        outage of this integration, silence is not counted before it
 */
export function markSilent(entries, seen, config, { now, resumedAt = 0, previous = {} }) {
  const replayed = replayedIds(entries, seen);
  const nextSeen = {};
  const marked = entries.map((entry) => {
    const known = seen[entry.id];
    let last = known;
    if (!replayed.has(entry.id) && entry.reportedAt !== null) {
      last = Math.max(entry.reportedAt, known ?? 0);
    }
    // Never reported: count from the first time the integration saw it.
    last = Math.min(last ?? now, now);
    nextSeen[entry.id] = last;
    const delay = silenceDelay(entry, config);
    // A device already silent stays so until it really reports again.
    const from = previous[entry.id]?.silent ? last : Math.max(last, resumedAt);
    const silent = delay > 0 && now - from >= delay * HOUR_MS;
    const { reportedAt: _reportedAt, ...rest } = entry;
    return { ...rest, silent, silentHours: silent ? Math.floor((now - last) / HOUR_MS) : null };
  });
  return { entries: marked, seen: nextSeen };
}

const isUnknown = (entry) => entry.level === null && entry.flag === null;

/**
 * Compare the new read with the previous states.
 * @param {object[]} entries battery entries of this read
 * @param {Record<string, {severity: string|null}>} previous states by entry id
 * @param {object} config normalized config
 * @param {{ baselined: boolean }} options false = first read, no event
 * @returns {{ states: Record<string, {severity: string|null}>, low: object[],
 *             events: { type: string, entry: object, severity: string|null }[] }}
 */
export function evaluate(entries, previous, config, { baselined }) {
  const states = {};
  const events = [];
  const low = [];
  for (const entry of entries) {
    const known = previous[entry.id];
    const before = known?.severity ?? null;
    const silent = entry.silent === true;
    let severity = before;
    // Unreadable now: keep what we knew, never invent a transition.
    if (!isUnknown(entry)) {
      severity = severityOf(entry, config);
      if (severity === null && before !== null) {
        // Still inside the recovery margin: stays low.
        const recovered =
          entry.level === null || entry.level >= config.threshold + config.hysteresis;
        if (!recovered) severity = 'low';
      }
    }
    const current = { ...entry, severity, silent };
    if (severity !== null || silent || known || !isUnknown(entry)) {
      states[entry.id] = { severity, silent };
    }
    if (severity || silent) low.push(current);
    if (!baselined) continue;
    if (silent && known?.silent !== true) {
      events.push({ type: 'battery_silent', entry: current, severity: 'silent' });
    }
    if (isUnknown(entry)) continue;
    if (before === null && severity !== null) {
      events.push({ type: 'battery_low', entry: current, severity });
      if (severity === 'critical') {
        events.push({ type: 'battery_critical', entry: current, severity });
      }
    } else if (before === 'low' && severity === 'critical') {
      events.push({ type: 'battery_critical', entry: current, severity });
    } else if (before !== null && severity === null) {
      events.push({ type: 'battery_recovered', entry: current, severity: null });
    }
  }
  // Most urgent first: only the first events of a read are published.
  events.sort((a, b) => rankOf(b.entry) - rankOf(a.entry));
  return { states, low: sortLow(low), events };
}

const rankOf = (entry) =>
  entry.severity === 'critical'
    ? SEVERITY_RANK.critical
    : entry.silent
      ? SEVERITY_RANK.silent
      : (SEVERITY_RANK[entry.severity] ?? 0);

/** Critical, silent, low; then the lowest level, then the name. */
export const compareLow = (a, b) =>
  rankOf(b) - rankOf(a) || (a.level ?? 101) - (b.level ?? 101) || a.name.localeCompare(b.name);

export const sortLow = (list) => [...list].sort(compareLow);

export const levelText = (entry) => (entry.level === null ? '' : `${entry.level} %`);

/** "72 h", "5 d" style duration, language neutral. */
export const silentText = (entry) =>
  entry.silentHours < 72 ? `${entry.silentHours} h` : `${Math.floor(entry.silentHours / 24)} d`;

/**
 * "Door 8 %, Smoke detector (sans nouvelles)". The level of a silent device is
 * stale, so it is replaced by the label. Flag-only devices have no level.
 */
export function formatList(list, silentLabel = 'no news') {
  return list
    .map((e) => [e.name, e.silent ? `(${silentLabel})` : levelText(e)].filter(Boolean).join(' '))
    .join(', ');
}

export const formatNames = (list) => list.map((e) => e.name).join(', ');

/** Filter used by the scene action and the triggers' room field. */
export function filterLow(list, { room = '', criticalOnly = false } = {}) {
  const wanted = String(room ?? '')
    .trim()
    .toLowerCase();
  return list.filter(
    (e) =>
      (!wanted || e.room.toLowerCase() === wanted) && (!criticalOnly || e.severity === 'critical'),
  );
}

/** Flat payload of the scene events (primitives only, bounded). */
export function toEventData(entry, low, silentLabel) {
  return {
    device: clip(entry.name, 100),
    room: entry.room,
    level: entry.level === null ? '' : String(entry.level),
    severity: entry.severity ?? (entry.silent ? 'silent' : ''),
    silent_hours: entry.silent ? String(entry.silentHours) : '',
    count: String(low.length),
    list: clip(formatList(low, silentLabel), EVENT_LIST_MAX),
    names: clip(formatNames(low), EVENT_LIST_MAX),
  };
}
