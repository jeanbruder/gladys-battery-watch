// Keeps the manifest and the code in sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { toEventData } from '../src/battery.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { WIDGET_KEY } from '../src/watcher.js';
import { GROUPS } from '../src/widgets.js';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const manifest = JSON.parse(await read('../gladys-assistant-integration.json'));
const pkg = JSON.parse(await read('../package.json'));

const SAMPLE = {
  id: 'a',
  name: 'Porte',
  room: 'Salon',
  integration: 'z',
  level: 5,
  flag: null,
  severity: 'critical',
};

test('config_schema defaults mirror DEFAULT_CONFIG', () => {
  const fields = manifest.config_schema.filter((f) => f.type !== 'section');
  for (const field of fields.filter((f) => 'default' in f)) {
    assert.equal(field.default, DEFAULT_CONFIG[field.key], `default of ${field.key}`);
  }
  for (const field of fields) {
    assert.ok(field.key in DEFAULT_CONFIG, `${field.key} has a default in src/config.js`);
  }
});

test('scene triggers and widgets require Gladys >= 5.1.0', () => {
  assert.match(manifest.gladys_version, /^>=5\.(\d+)\.\d+$/);
  assert.ok(Number(manifest.gladys_version.match(/^>=5\.(\d+)/)[1]) >= 1);
});

test('the triggers the code fires are declared, with matching variables and filters', () => {
  const data = toEventData(SAMPLE, [SAMPLE]);
  for (const key of ['battery_low', 'battery_critical', 'battery_recovered', 'battery_silent']) {
    const trigger = manifest.scene_triggers.find((t) => t.key === key);
    assert.ok(trigger, `${key} declared`);
    for (const variable of trigger.variables) {
      assert.ok(variable.key in data, `${key}: variable ${variable.key} is sent`);
    }
    for (const field of trigger.fields) {
      assert.ok(field.key in data, `${key}: filter ${field.key} matches a payload key`);
    }
  }
  assert.ok(manifest.scene_triggers.length <= 20);
  assert.ok(Object.keys(data).length <= 30);
});

test('the scene action is declared with the outputs the code returns', () => {
  const action = manifest.scene_actions.find((a) => a.key === 'list_low_batteries');
  assert.ok(action);
  assert.deepEqual(action.outputs.map((o) => o.key).sort(), [
    'count',
    'has_low',
    'list',
    'names',
    'silent_count',
  ]);
  assert.ok(action.timeout_seconds >= 5 && action.timeout_seconds <= 120);
  for (const field of action.fields.filter((f) => 'default' in f)) {
    assert.equal(typeof field.default, field.type === 'boolean' ? 'boolean' : 'string');
  }
});

test('the widget is declared, with its group_by options matching the code', () => {
  const widget = manifest.widgets.find((w) => w.key === WIDGET_KEY);
  assert.ok(widget);
  assert.ok(widget.label.en.length >= 3 && widget.label.en.length <= 30);
  assert.ok(manifest.widgets.length <= 5);
  const groupBy = widget.settings.find((s) => s.key === 'group_by');
  assert.deepEqual(
    groupBy.options.map((o) => o.value),
    GROUPS,
  );
  assert.ok(GROUPS.includes(groupBy.default));
  assert.ok(widget.settings.length <= 10);
  assert.ok(widget.settings.every((s) => s.type !== 'secret'));
});

test('the actions of the configuration screen are the ones the code handles', async () => {
  const keys = manifest.actions.map((a) => a.key).sort();
  assert.deepEqual(keys, ['check_now', 'link_gladys', 'unlink_gladys']);
  const index = await read('../index.js');
  for (const key of keys) assert.ok(index.includes(`'${key}'`), `${key} handled in index.js`);
  assert.ok(manifest.actions.length <= 10);
});

test('categories come from the closed vocabulary and need Gladys >= 4.86.0', () => {
  const allowed = [
    'climate',
    'lighting',
    'energy',
    'security',
    'multimedia',
    'appliances',
    'environment',
    'protocols',
    'network',
    'notifications',
    'assistants',
    'services',
    'transport',
    'vehicles',
    'servers',
    'leisure',
  ];
  assert.ok(manifest.categories.length >= 1 && manifest.categories.length <= 3);
  for (const category of manifest.categories) assert.ok(allowed.includes(category), category);
  const [major, minor] = manifest.gladys_version
    .match(/(\d+)\.(\d+)\.\d+/)
    .slice(1)
    .map(Number);
  assert.ok(major > 4 || (major === 4 && minor >= 86));
});

test('the API key is a secret field and never has a default', () => {
  const field = manifest.config_schema.find((f) => f.key === 'api_key');
  assert.equal(field.type, 'secret');
  assert.ok(!('default' in field));
});

test('every user-facing text has an en and fr version', () => {
  const missing = [];
  (function walk(node, trail) {
    if (Array.isArray(node)) node.forEach((n, i) => walk(n, `${trail}[${i}]`));
    else if (node && typeof node === 'object') {
      if ('en' in node && typeof node.en === 'string') {
        if (!node.fr) missing.push(trail);
        return;
      }
      for (const [k, v] of Object.entries(node)) walk(v, `${trail}.${k}`);
    }
  })(manifest, 'manifest');
  assert.deepEqual(missing, []);
});

test('catalog description length is 10-100 characters per language', () => {
  for (const text of Object.values(manifest.description)) {
    assert.ok(text.length >= 10 && text.length <= 100, `${text.length}: ${text}`);
  }
  assert.ok(manifest.name.length >= 3 && manifest.name.length <= 30);
});

test('versions agree between package.json, manifest and docker image', () => {
  assert.equal(pkg.version, manifest.version);
  assert.ok(manifest.docker_image.endsWith(`:${manifest.version}`));
});

test('the store requires docs/en.md and docs/fr.md of 300+ characters', async () => {
  for (const file of ['en', 'fr']) {
    const text = await read(`../docs/${file}.md`);
    assert.ok(text.length >= 300, `docs/${file}.md is ${text.length} characters`);
  }
});

test('the cover image is a PNG of 800x534, under 150 KB', async () => {
  const bytes = await readFile(new URL('../cover.png', import.meta.url));
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  assert.equal(bytes.readUInt32BE(16), 800);
  assert.equal(bytes.readUInt32BE(20), 534);
  assert.ok(bytes.length < 150 * 1024);
});

test('the transport is local: the integration only talks to the Gladys API', () => {
  // Without transports the catalog's Local / Cloud filters never list it.
  assert.deepEqual(manifest.transports, ['local']);
});
