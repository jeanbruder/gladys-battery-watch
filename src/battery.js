// -----------------------------------------------------------------------------
// Pure battery logic: no network, no SDK. Everything the watcher, the widget
// and the scene action share lives here.
//
// A battery device is a Gladys device with a feature of category
//   battery      (integer, 0-100 %)        -> `level`
//   battery-low  (binary, 1 = low)         -> `flag`
// A device with neither known value is "unknown": its previous state is kept.
//
// Severity: 'critical' (< critical threshold), 'low' (< threshold), null (ok).
// Hysteresis: a device that was low only becomes ok again at threshold + margin,
// so a level hovering around the threshold never fires the scenes in a loop.
// -----------------------------------------------------------------------------

import { excludedList } from './config.js';
import { clip } from './text.js';

export const SEVERITY_RANK = { critical: 2, low: 1 };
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
    if (!hasBattery) continue;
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
    const before = previous[entry.id]?.severity ?? null;
    if (isUnknown(entry)) {
      // Unreadable now: keep what we knew, never invent a transition.
      if (before) low.push({ ...entry, severity: before });
      if (previous[entry.id]) states[entry.id] = previous[entry.id];
      continue;
    }
    let severity = severityOf(entry, config);
    if (severity === null && before !== null) {
      // Still inside the recovery margin: stays low.
      const recovered = entry.level === null || entry.level >= config.threshold + config.hysteresis;
      if (!recovered) severity = 'low';
    }
    states[entry.id] = { severity };
    if (severity) low.push({ ...entry, severity });
    if (!baselined) continue;
    if (before === null && severity !== null) {
      events.push({ type: 'battery_low', entry: { ...entry, severity }, severity });
      if (severity === 'critical') {
        events.push({ type: 'battery_critical', entry: { ...entry, severity }, severity });
      }
    } else if (before === 'low' && severity === 'critical') {
      events.push({ type: 'battery_critical', entry: { ...entry, severity }, severity });
    } else if (before !== null && severity === null) {
      events.push({ type: 'battery_recovered', entry, severity: null });
    }
  }
  return { states, low: sortLow(low), events };
}

/** Critical first, then the lowest level, then the name. */
export const compareLow = (a, b) =>
  (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) ||
  (a.level ?? 101) - (b.level ?? 101) ||
  a.name.localeCompare(b.name);

export const sortLow = (list) => [...list].sort(compareLow);

export const levelText = (entry) => (entry.level === null ? '' : `${entry.level} %`);

/** "Door 8 %, Living room 12 %" — flag-only devices have no level. */
export function formatList(list) {
  return list.map((e) => [e.name, levelText(e)].filter(Boolean).join(' ')).join(', ');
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
export function toEventData(entry, low) {
  return {
    device: clip(entry.name, 100),
    room: entry.room,
    level: entry.level === null ? '' : String(entry.level),
    severity: entry.severity ?? '',
    count: String(low.length),
    list: clip(formatList(low), EVENT_LIST_MAX),
    names: clip(formatNames(low), EVENT_LIST_MAX),
  };
}
