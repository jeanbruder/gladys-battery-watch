import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GladysApiError, createApiKey, fetchDevices } from '../src/gladys-api.js';

const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });

test('an API key is sent as the bare authorization header, without Bearer', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, headers: options.headers });
    return json(url.endsWith('/device') ? [] : []);
  };
  await fetchDevices('http://gladys.test', 'KEY123', { fetchImpl });
  assert.deepEqual(
    calls.map((c) => [c.url, c.headers.Authorization]),
    [
      ['http://gladys.test/api/v1/device', 'KEY123'],
      ['http://gladys.test/api/v1/room', 'KEY123'],
    ],
  );
});

test('linking: login, then the API key is created with the access_token as Bearer', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, auth: options.headers.Authorization, body: options.body });
    if (url.endsWith('/login')) return json({ access_token: 'ACCESS' });
    return json({ api_key: 'APIKEY', session_id: 's1' });
  };
  const key = await createApiKey('http://g', { email: 'a@b.c', password: 'pw' }, { fetchImpl });
  assert.equal(key, 'APIKEY');
  assert.equal(calls[0].auth, undefined);
  assert.equal(calls[1].auth, 'Bearer ACCESS');
});

test('a refused key and an unexpected answer give clear errors', async () => {
  await assert.rejects(
    fetchDevices('http://g', 'k', { fetchImpl: async () => json({}, 401) }),
    (err) => err instanceof GladysApiError && /HTTP 401/.test(err.message),
  );
  await assert.rejects(
    fetchDevices('http://g', 'k', { fetchImpl: async () => json({ not: 'an array' }) }),
    /Unexpected answer/,
  );
  await assert.rejects(
    createApiKey('http://g', { email: 'a', password: 'b' }, { fetchImpl: async () => json({}) }),
    /two-factor/,
  );
});
