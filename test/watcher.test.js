import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from '../src/config.js';
import { BatteryWatcher } from '../src/watcher.js';
import { ROOMS, device, fakeGladys, tmpStore } from './helpers.js';

async function setup({ devices, key = 'k1', gladys = fakeGladys(), config = {} } = {}) {
  const store = await tmpStore();
  const data = { devices: devices ?? [], rooms: ROOMS };
  const watcher = new BatteryWatcher({
    gladys,
    store,
    getConfig: () => normalizeConfig({ gladys_url: 'http://gladys.test', ...config }),
    getKey: () => key,
    fetchDevices: async () => data,
    env: {},
  });
  return { watcher, store, gladys, data };
}

test('the first read is silent, a later drop fires battery_low then recovery fires battery_recovered', async () => {
  const { watcher, gladys, data } = await setup({ devices: [device(1, 50), device(2, 8)] });
  const first = await watcher.check();
  assert.equal(first.ok, true);
  assert.equal(first.baseline, true);
  assert.equal(gladys.calls.events.length, 0);
  assert.equal(watcher.lowList().length, 1);

  data.devices = [device(1, 12, { name: 'Porte' }), device(2, 8)];
  const second = await watcher.check();
  assert.equal(second.announced, 1);
  assert.equal(gladys.calls.events[0].key, 'battery_low');
  assert.equal(gladys.calls.events[0].data.device, 'Porte');
  assert.equal(gladys.calls.events[0].data.room, 'Salon');
  assert.equal(gladys.calls.events[0].data.count, '2');

  data.devices = [device(1, 100, { name: 'Porte' }), device(2, 8)];
  await watcher.check();
  assert.equal(gladys.calls.events.at(-1).key, 'battery_recovered');
  assert.equal(gladys.calls.events.at(-1).data.count, '1');
});

test('a failed publish is retried at the next read', async () => {
  const gladys = fakeGladys({ failEvents: true });
  const { watcher, data } = await setup({ devices: [device(1, 50)], gladys });
  await watcher.check();
  data.devices = [device(1, 5)];
  await watcher.check();
  assert.equal(gladys.calls.events.length, 0);
  gladys.publishSceneEvent = async (key, d) => {
    gladys.calls.events.push({ key, data: d });
  };
  await watcher.check();
  assert.deepEqual(
    gladys.calls.events.map((e) => e.key),
    ['battery_low', 'battery_critical'],
  );
});

test('changing a threshold starts a silent baseline instead of a burst', async () => {
  let threshold = 20;
  const store = await tmpStore();
  const gladys = fakeGladys();
  const watcher = new BatteryWatcher({
    gladys,
    store,
    getConfig: () => normalizeConfig({ gladys_url: 'http://gladys.test', threshold }),
    getKey: () => 'k1',
    fetchDevices: async () => ({ devices: [device(1, 25), device(2, 28)], rooms: ROOMS }),
    env: {},
  });
  await watcher.check();
  threshold = 30;
  const result = await watcher.check();
  assert.equal(result.baseline, true);
  assert.equal(gladys.calls.events.length, 0);
  assert.equal(watcher.lowList().length, 2);
});

test('at most 10 events per read', async () => {
  const many = (level) => Array.from({ length: 15 }, (_, i) => device(i + 1, level));
  const { watcher, data } = await setup({ devices: many(80) });
  await watcher.check();
  data.devices = many(15);
  const result = await watcher.check();
  assert.equal(result.announced, 10);
  assert.equal(watcher.lowList().length, 15);
});

test('no key or no address: a clear error and a disconnected status, no crash', async () => {
  const { watcher, gladys } = await setup({ key: null });
  const result = await watcher.check();
  assert.equal(result.ok, false);
  assert.match(result.error, /Link Gladys/);
  assert.equal(gladys.calls.status.at(-1).connected, false);
});

test('a Gladys error keeps the last known data and reports it', async () => {
  const { watcher, store, data } = await setup({ devices: [device(1, 5)] });
  await watcher.check();
  watcher.fetcher = async () => {
    throw new Error('Gladys unreachable');
  };
  const result = await watcher.check();
  assert.equal(result.ok, false);
  assert.equal(store.state.entries.length, 1);
  assert.equal(watcher.lastError, 'Gladys unreachable');
  assert.ok(data);
});

test('the state survives a restart without a new baseline', async () => {
  const { watcher, store, data } = await setup({ devices: [device(1, 50)] });
  await watcher.check();
  const restarted = new (await import('../src/state.js')).StateStore(
    store.file.replace('/state.json', ''),
  );
  await restarted.load();
  assert.equal(restarted.state.baselined, true);
  assert.equal(restarted.state.entries.length, 1);
  assert.ok(data);
});
