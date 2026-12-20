import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildContent, maxItems } from '../src/widgets.js';

const entry = (id, level, severity, room = 'Salon', extra = {}) => ({
  id,
  name: `Capteur ${id}`,
  room,
  integration: 'zigbee2mqtt',
  level,
  flag: null,
  severity,
  ...extra,
});
const state = (entries, checkedAt = '2026-12-20T10:00:00Z') => ({ entries, checkedAt });

test('empty states: no data, no battery device, error', () => {
  assert.equal(buildContent({ state: state([], null) }).components[0].type, 'text');
  assert.match(buildContent({ state: state([]) }).components[0].text.en, /No battery device/);
  assert.match(
    buildContent({ state: state([], null), lastError: 'x' }).components[0].text.en,
    /cannot be read/,
  );
});

test('all fine: a monitored tile and a message', () => {
  const content = buildContent({ state: state([entry('a', 80, null), entry('b', 70, null)]) });
  assert.equal(content.components[0].value, 2);
  assert.match(content.components[1].text.en, /fine/);
});

test('group by severity: critical / low / monitored tiles, critical first in the list', () => {
  const content = buildContent({
    state: state([
      entry('a', 15, 'low'),
      entry('b', 5, 'critical'),
      entry('c', 90, null),
      entry('d', 9, 'critical', 'Cuisine'),
    ]),
    settings: { group_by: 'severity' },
  });
  const [critical, low, monitored, list] = content.components;
  assert.equal(critical.value, 2);
  assert.equal(low.value, 1);
  assert.equal(monitored.value, 4);
  assert.deepEqual(
    list.items.map((i) => i.title),
    ['Capteur b', 'Capteur d', 'Capteur a'],
  );
  assert.equal(list.items[0].badge.text, '5 %');
  assert.equal(list.items[0].badge.color, 'danger');
  assert.equal(list.items[2].badge.color, 'warning');
});

test('group by room: a tile per room (5 + others past 6), list sorted by room', () => {
  const rooms = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const entries = rooms.map((r, i) => entry(`x${i}`, 10 + i, 'low', r));
  entries.push(entry('nr', 5, 'critical', ''));
  const content = buildContent({
    state: state(entries),
    settings: { group_by: 'room', max_items: 8 },
  });
  const tiles = content.components.filter((c) => c.type === 'value');
  assert.equal(tiles.length, 6);
  assert.equal(tiles.at(-1).label.en, 'Other rooms');
  const list = content.components.find((c) => c.type === 'card-list');
  assert.equal(list.items[0].subtitle, 'A');
  assert.equal(list.items.at(-1).title, 'Capteur nr');
  assert.ok(content.components.length <= 8);
});

test('group by none: lowest level first; more than max_items adds a caption; budget respected', () => {
  const entries = Array.from({ length: 12 }, (_, i) => entry(`x${i}`, 19 - i, 'low'));
  const content = buildContent({
    state: state(entries),
    settings: { group_by: 'none', max_items: 5 },
  });
  const list = content.components.find((c) => c.type === 'card-list');
  assert.equal(list.items.length, 5);
  assert.equal(list.items[0].badge.text, '8 %');
  assert.equal(content.components.at(-1).text.en, '+ 7 more');
  assert.ok(content.components.length <= 8);
});

test('a flag-only device shows its severity as the badge', () => {
  const content = buildContent({ state: state([entry('a', null, 'low', 'Salon', { flag: 1 })]) });
  const list = content.components.find((c) => c.type === 'card-list');
  assert.equal(list.items[0].badge.text.en, 'Low');
});

test('maxItems is bounded and falls back to 8', () => {
  assert.equal(maxItems({}), 8);
  assert.equal(maxItems({ max_items: 3 }), 3);
  assert.equal(maxItems({ max_items: 99 }), 8);
  assert.equal(maxItems({ max_items: 0 }), 1);
});
