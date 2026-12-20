// -----------------------------------------------------------------------------
// Client of the LOCAL Gladys REST API (not the integration SDK).
//
// Why: the integration token is scoped to the integration's own devices, so it
// cannot read the batteries of Zigbee2MQTT & co. The user gives the integration
// a Gladys API key instead (see linking in index.js), used for GET requests only.
// The key goes in the `authorization` header WITHOUT the "Bearer" prefix (that
// prefix is only for the access_token of a login).
//
//   POST /api/v1/login              email + password -> access_token (link only)
//   POST /api/v1/session/api_key    -> api_key
//   GET  /api/v1/device             devices with their features and last values
//   GET  /api/v1/room               rooms (name of a device's room)
// -----------------------------------------------------------------------------

const REQUEST_TIMEOUT_MS = 20_000;

export class GladysApiError extends Error {}

/** Normalize an address typed by the user: scheme added, no trailing slash, no /api path. */
export function normalizeBase(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(withScheme);
    return url.origin;
  } catch {
    return '';
  }
}

/**
 * The Gladys address: the one configured, otherwise the origin of the host API
 * address the container was given (a guess, shown by "Check the batteries now").
 */
export function resolveBase(config, env = process.env) {
  return normalizeBase(config.gladys_url) || normalizeBase(env.GLADYS_HOST_API_URL);
}

/**
 * `bearer: true` for a login access_token ("Bearer <token>"); an API key is sent
 * as the bare value of the `authorization` header, WITHOUT the Bearer prefix.
 */
async function request(
  base,
  path,
  { key, bearer = false, method = 'GET', body, fetchImpl = fetch } = {},
) {
  let response;
  try {
    response = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { Authorization: bearer ? `Bearer ${key}` : key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new GladysApiError(`Gladys unreachable at ${base} (${err.cause?.code ?? err.message})`, {
      cause: err,
    });
  }
  if (response.status === 401 || response.status === 403) {
    throw new GladysApiError(`Gladys refused the credentials (HTTP ${response.status})`);
  }
  if (!response.ok) {
    throw new GladysApiError(`Gladys answered HTTP ${response.status} on ${path}`);
  }
  try {
    return await response.json();
  } catch (err) {
    throw new GladysApiError(`Unexpected answer from ${path} (not JSON): wrong address?`, {
      cause: err,
    });
  }
}

/** Log in once and create an API key; the password is never kept. */
export async function createApiKey(base, { email, password }, { fetchImpl = fetch } = {}) {
  const session = await request(base, '/api/v1/login', {
    method: 'POST',
    body: { email, password },
    fetchImpl,
  });
  if (!session?.access_token) {
    throw new GladysApiError(
      'Login incomplete (two-factor authentication enabled?): paste an API key by hand instead.',
    );
  }
  const created = await request(base, '/api/v1/session/api_key', {
    method: 'POST',
    key: session.access_token,
    bearer: true,
    body: { useragent: 'Battery Watch' },
    fetchImpl,
  });
  if (!created?.api_key) throw new GladysApiError('Gladys did not return an API key');
  return created.api_key;
}

/**
 * Read the devices and the rooms. Rooms are optional: without them, devices
 * have no room name but the check still works.
 */
export async function fetchDevices(base, key, { fetchImpl = fetch } = {}) {
  const devices = await request(base, '/api/v1/device', { key, fetchImpl });
  if (!Array.isArray(devices)) {
    throw new GladysApiError('Unexpected answer from /api/v1/device');
  }
  const rooms = await request(base, '/api/v1/room', { key, fetchImpl }).catch(() => []);
  return { devices, rooms: Array.isArray(rooms) ? rooms : [] };
}
