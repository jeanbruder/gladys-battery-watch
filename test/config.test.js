import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, normalizeConfig } from '../src/config.js';
import { normalizeBase, resolveBase } from '../src/gladys-api.js';

test('normalizeConfig returns the defaults for an empty config', () => {
  assert.deepEqual(normalizeConfig(), DEFAULT_CONFIG);
});

test('numbers come back as numbers, bounded; the critical threshold stays below the threshold', () => {
  const config = normalizeConfig({
    threshold: '30',
    critical_threshold: '50',
    hysteresis: '99',
    poll_interval_minutes: '0',
  });
  assert.equal(config.threshold, 30);
  assert.equal(config.critical_threshold, 29);
  assert.equal(config.hysteresis, 30);
  assert.equal(config.poll_interval_minutes, 1);
  assert.equal(normalizeConfig({ threshold: '' }).threshold, DEFAULT_CONFIG.threshold);
});

test('normalizeBase adds the scheme and drops paths and trailing slashes', () => {
  assert.equal(normalizeBase('192.168.1.10'), 'http://192.168.1.10');
  assert.equal(normalizeBase('http://gladys.local:8080/api/v1/'), 'http://gladys.local:8080');
  assert.equal(normalizeBase(''), '');
  assert.equal(normalizeBase('http://'), '');
});

test('resolveBase prefers the configured address, then the host API address', () => {
  const env = { GLADYS_HOST_API_URL: 'http://172.20.0.1:3000/integration-api' };
  assert.equal(resolveBase({ gladys_url: 'http://10.0.0.2' }, env), 'http://10.0.0.2');
  assert.equal(resolveBase({ gladys_url: '' }, env), 'http://172.20.0.1:3000');
  assert.equal(resolveBase({ gladys_url: '' }, {}), '');
});
