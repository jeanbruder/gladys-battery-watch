import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../src/config.js';
import { StateStore } from '../src/state.js';

export const CONFIG = normalizeConfig({
  threshold: 20,
  critical_threshold: 10,
  hysteresis: 5,
});

/** A Gladys device with a battery level (or a battery-low flag). */
export function device(id, level, extra = {}) {
  const { flag, room_id = 'r1', name = `Device ${id}`, features, ...rest } = extra;
  return {
    id: `d${id}`,
    selector: `dev-${id}`,
    name,
    external_id: `zigbee2mqtt:${id}`,
    room_id,
    features: features ?? [
      ...(level === undefined ? [] : [{ category: 'battery', type: 'integer', last_value: level }]),
      ...(flag === undefined
        ? []
        : [{ category: 'battery-low', type: 'binary', last_value: flag }]),
      { category: 'temperature-sensor', type: 'decimal', last_value: 21 },
    ],
    ...rest,
  };
}

export const ROOMS = [
  { id: 'r1', name: 'Salon' },
  { id: 'r2', name: 'Cuisine' },
];

export async function tmpStore() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'battery-test-'));
  return new StateStore(dir);
}

/** A fake SDK client recording what the watcher publishes. */
export function fakeGladys({ failEvents = false } = {}) {
  const calls = { events: [], status: [], refresh: 0 };
  return {
    calls,
    async publishSceneEvent(key, data) {
      if (failEvents) throw new Error('boom');
      calls.events.push({ key, data });
      return { success: true };
    },
    async setConnectionStatus(connected, message) {
      calls.status.push({ connected, message });
    },
    requestWidgetRefresh() {
      calls.refresh += 1;
    },
  };
}
