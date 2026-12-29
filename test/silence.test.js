import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractBatteries, formatList, markSilent } from '../src/battery.js';
import { normalizeConfig } from '../src/config.js';
import { BatteryWatcher } from '../src/watcher.js';
import { buildContent } from '../src/widgets.js';
import { ROOMS, device, fakeGladys, tmpStore } from './helpers.js';

const HOUR = 3_600_000;
const START = Date.parse('2026-12-01T00:00:00Z');

/** A device whose features all reported at `at`. */
function reporting(id, level, at, extra = {}) {
  const d = device(id, level, extra);
  d.features = d.features.map((f) => ({ ...f, last_value_changed: new Date(at).toISOString() }));
  return d;
}

async function setup(config = {}) {
  const store = await tmpStore();
  const gladys = fakeGladys();
  const world = { now: START, devices: [] };
  const watcher = new BatteryWatcher({
    gladys,
    store,
    getConfig: () => normalizeConfig({ gladys_url: 'http://gladys.test', ...config }),
    getKey: () => 'k1',
    fetchDevices: async () => ({ devices: world.devices, rooms: ROOMS }),
    env: {},
    now: () => world.now,
  });
  /** Check every 6 hours up to `hour`, `devices(now)` giving what Gladys holds. */
  const runTo = async (hour, devices) => {
    while (world.now < START + hour * HOUR) {
      world.now += 6 * HOUR;
      world.devices = devices(world.now);
      await watcher.check();
    }
  };
  return { watcher, store, gladys, world, runTo };
}

const silentEvents = (gladys) => gladys.calls.events.filter((e) => e.key === 'battery_silent');

test('a dead detector frozen at 100 % fires battery_silent once, then comes back', async () => {
  const { watcher, gladys, store, world, runTo } = await setup();
  const fleet = (now) => [reporting(1, 100, START), reporting(2, 80, now)];
  world.devices = fleet(START);
  await watcher.check();

  await runTo(42, fleet);
  assert.equal(silentEvents(gladys).length, 0);
  await runTo(96, fleet);
  assert.equal(silentEvents(gladys).length, 1);
  assert.equal(silentEvents(gladys)[0].data.device, 'Device 1');
  assert.equal(silentEvents(gladys)[0].data.silent_hours, '48');
  assert.equal(watcher.lowList().length, 1);
  assert.match(formatList(watcher.lowList(), 'muet'), /Device 1 \(muet\)/);
  assert.match(JSON.stringify(buildContent({ state: store.state })), /Silent 4 d/);

  await runTo(102, (now) => [reporting(1, 100, now), reporting(2, 80, now)]);
  assert.equal(watcher.lowList().length, 0);
});

test('values replayed all at once do not revive a dead device', async () => {
  const { watcher, gladys, world, runTo } = await setup();
  const ids = [1, 2, 3, 4, 5, 6];
  const fleet = (now) => ids.map((id) => reporting(id, 90, id === 1 ? START : now - id * HOUR));
  world.devices = ids.map((id) => reporting(id, 90, START));
  await watcher.check();
  await runTo(36, fleet);
  // Zigbee2mqtt restarts: every value, dead device included, gets the same date.
  await runTo(42, (now) => ids.map((id) => reporting(id, 90, now - HOUR)));
  await runTo(60, fleet);
  assert.deepEqual(
    silentEvents(gladys).map((e) => e.data.device),
    ['Device 1'],
  );
});

test('a cloud integration refreshing every device at once is not a replay', () => {
  const entries = extractBatteries(
    [1, 2, 3, 4, 5, 6].map((id) =>
      reporting(id, 90, START + 50 * HOUR, { external_id: `netatmo:${id}` }),
    ),
    ROOMS,
  );
  const seen = Object.fromEntries(entries.map((e) => [e.id, START]));
  const result = markSilent(entries, seen, normalizeConfig(), { now: START + 51 * HOUR });
  assert.ok(result.entries.every((e) => !e.silent));
});

test('after a long outage of the integration the delay starts over', async () => {
  const { watcher, gladys, world } = await setup();
  world.devices = [reporting(1, 50, START)];
  await watcher.check();
  world.now = START + 200 * HOUR;
  await watcher.check();
  assert.equal(silentEvents(gladys).length, 0);
});

test('per-device delay, 0 disables, safety sensors are watched without battery', () => {
  const smoke = {
    ...device(9, undefined),
    features: [{ category: 'smoke-sensor', type: 'binary', last_value: 0 }],
  };
  const entries = extractBatteries(
    [smoke, reporting(1, 50, START), reporting(2, 50, START)],
    ROOMS,
  );
  assert.equal(entries.length, 3);
  const seen = { 'dev-9': START };
  const config = normalizeConfig({ silence_overrides: 'Device 1=0; dev-2 = 100' });
  const result = markSilent(entries, seen, config, { now: START + 60 * HOUR });
  assert.deepEqual(
    result.entries.map((e) => e.silent),
    [true, false, false],
  );
  const off = markSilent(entries, seen, normalizeConfig({ silence_hours: 0 }), {
    now: START + 999 * HOUR,
  });
  assert.ok(off.entries.every((e) => !e.silent));
});
