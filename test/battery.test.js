import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluate,
  extractBatteries,
  filterLow,
  formatList,
  severityOf,
  toEventData,
} from '../src/battery.js';
import { normalizeConfig } from '../src/config.js';
import { CONFIG, ROOMS, device } from './helpers.js';

test('extractBatteries keeps battery devices only, with room and integration', () => {
  const entries = extractBatteries(
    [
      device(1, 15),
      device(2, undefined, { features: [{ category: 'switch', type: 'binary', last_value: 1 }] }),
      device(3, undefined, { flag: 1, room_id: 'r2' }),
    ],
    ROOMS,
  );
  assert.equal(entries.length, 2);
  assert.deepEqual(
    entries.map((e) => [e.id, e.room, e.integration, e.level, e.flag]),
    [
      ['dev-1', 'Salon', 'zigbee2mqtt', 15, null],
      ['dev-3', 'Cuisine', 'zigbee2mqtt', null, 1],
    ],
  );
});

test('a device without a known value is unknown, a level is clamped, the lowest feature wins', () => {
  const [unknown] = extractBatteries([device(1, null)], ROOMS);
  assert.equal(unknown.level, null);
  assert.equal(unknown.flag, null);
  const [clamped] = extractBatteries([device(2, 140)], ROOMS);
  assert.equal(clamped.level, 100);
  const [lowest] = extractBatteries(
    [
      device(3, undefined, {
        features: [
          { category: 'battery', type: 'integer', last_value: 60 },
          { category: 'battery', type: 'integer', last_value: 12 },
          { category: 'battery', type: 'charging', last_value: 1 },
        ],
      }),
    ],
    ROOMS,
  );
  assert.equal(lowest.level, 12);
});

test('ignored devices (by name or selector, case-insensitive) are skipped', () => {
  const config = normalizeConfig({ excluded: 'device 1 ; DEV-2' });
  const entries = extractBatteries([device(1, 5), device(2, 5), device(3, 5)], ROOMS, config);
  assert.deepEqual(
    entries.map((e) => e.id),
    ['dev-3'],
  );
});

test('severityOf: critical, low, ok, and the battery-low flag', () => {
  assert.equal(severityOf({ level: 9, flag: null }, CONFIG), 'critical');
  assert.equal(severityOf({ level: 10, flag: null }, CONFIG), 'low');
  assert.equal(severityOf({ level: 19, flag: null }, CONFIG), 'low');
  assert.equal(severityOf({ level: 20, flag: null }, CONFIG), null);
  assert.equal(severityOf({ level: null, flag: 1 }, CONFIG), 'low');
  assert.equal(severityOf({ level: null, flag: 0 }, CONFIG), null);
});

const entry = (id, level, extra = {}) => ({
  id,
  name: id,
  room: 'Salon',
  integration: 'z',
  level,
  flag: null,
  ...extra,
});
const run = (entries, previous = {}, baselined = true, config = CONFIG) =>
  evaluate(entries, previous, config, { baselined });

test('the first read records without any event', () => {
  const { events, low, states } = run([entry('a', 5), entry('b', 50)], {}, false);
  assert.equal(events.length, 0);
  assert.equal(low.length, 1);
  assert.deepEqual(states.a, { severity: 'critical', silent: false });
});

test('crossing the threshold fires battery_low once, not again while it stays low', () => {
  const first = run([entry('a', 15)], { a: { severity: null } });
  assert.deepEqual(
    first.events.map((e) => e.type),
    ['battery_low'],
  );
  const again = run([entry('a', 14)], first.states);
  assert.equal(again.events.length, 0);
});

test('falling straight below the critical threshold fires low and critical', () => {
  const { events } = run([entry('a', 4)], { a: { severity: null } });
  assert.deepEqual(
    events.map((e) => e.type),
    ['battery_low', 'battery_critical'],
  );
});

test('low then critical fires battery_critical only', () => {
  const { events } = run([entry('a', 8)], { a: { severity: 'low' } });
  assert.deepEqual(
    events.map((e) => e.type),
    ['battery_critical'],
  );
});

test('hysteresis: stays low inside the margin, recovers above threshold + margin', () => {
  const inside = run([entry('a', 22)], { a: { severity: 'low' } });
  assert.equal(inside.events.length, 0);
  assert.equal(inside.states.a.severity, 'low');
  assert.equal(inside.low.length, 1);
  const out = run([entry('a', 25)], { a: { severity: 'low' } });
  assert.deepEqual(
    out.events.map((e) => e.type),
    ['battery_recovered'],
  );
  assert.equal(out.low.length, 0);
});

test('a level oscillating around the threshold fires a single battery_low', () => {
  let previous = { a: { severity: null } };
  const fired = [];
  for (const level of [19, 21, 18, 22, 19, 24, 17]) {
    const result = run([entry('a', level)], previous);
    fired.push(...result.events.map((e) => e.type));
    previous = result.states;
  }
  assert.deepEqual(fired, ['battery_low']);
});

test('a flag-only device recovers as soon as the flag clears', () => {
  const low = run([entry('a', null, { flag: 1 })], { a: { severity: null } });
  assert.deepEqual(
    low.events.map((e) => e.type),
    ['battery_low'],
  );
  const ok = run([entry('a', null, { flag: 0 })], low.states);
  assert.deepEqual(
    ok.events.map((e) => e.type),
    ['battery_recovered'],
  );
});

test('an unreadable device keeps its state and fires nothing', () => {
  const { events, low, states } = run([entry('a', null)], { a: { severity: 'low' } });
  assert.equal(events.length, 0);
  assert.equal(low.length, 1);
  assert.deepEqual(states.a, { severity: 'low', silent: false });
});

test('a new device already low announces itself (not at the baseline)', () => {
  const { events } = run([entry('new', 7)], {});
  assert.deepEqual(
    events.map((e) => e.type),
    ['battery_low', 'battery_critical'],
  );
});

test('low list order, list text, filters and event payload', () => {
  const { low } = run([entry('c', 15, { room: 'Cuisine' }), entry('a', 5), entry('b', 12)]);
  assert.deepEqual(
    low.map((e) => e.id),
    ['a', 'b', 'c'],
  );
  assert.equal(formatList(low), 'a 5 %, b 12 %, c 15 %');
  assert.deepEqual(
    filterLow(low, { room: 'cuisine' }).map((e) => e.id),
    ['c'],
  );
  assert.deepEqual(
    filterLow(low, { criticalOnly: true }).map((e) => e.id),
    ['a'],
  );
  const data = toEventData(low[0], low);
  assert.deepEqual(data, {
    device: 'a',
    room: 'Salon',
    level: '5',
    severity: 'critical',
    silent_hours: '',
    count: '3',
    list: 'a 5 %, b 12 %, c 15 %',
    names: 'a, b, c',
  });
  for (const value of Object.values(data)) assert.equal(typeof value, 'string');
});
