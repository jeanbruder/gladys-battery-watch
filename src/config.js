// Defaults mirror the manifest `config_schema` defaults (test/manifest.test.js checks it).
export const DEFAULT_CONFIG = {
  gladys_url: '', // empty = derived from the address the container reaches Gladys with
  api_key: '',
  threshold: 20,
  critical_threshold: 10,
  hysteresis: 5,
  poll_interval_minutes: 10,
  silence_hours: 48,
  silence_overrides: '',
  silent_label: 'sans nouvelles',
  excluded: '',
};

export const MIN_INTERVAL_MINUTES = 1;
export const MAX_INTERVAL_MINUTES = 1440;
export const MAX_SILENCE_HOURS = 720;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

function bounded(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && value !== '' && value !== null
    ? Math.min(max, Math.max(min, Math.round(number)))
    : fallback;
}

/**
 * Merge the user config with the defaults and force the types: a form can
 * deliver numbers as strings, and a cleared field as an empty string.
 * The critical threshold is always strictly below the low battery threshold.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const threshold = bounded(raw.threshold, 1, 100, DEFAULT_CONFIG.threshold);
  const critical = Math.min(
    threshold - 1,
    bounded(raw.critical_threshold, 0, 99, DEFAULT_CONFIG.critical_threshold),
  );
  return {
    gladys_url: text(raw.gladys_url),
    api_key: text(raw.api_key),
    threshold,
    critical_threshold: critical,
    hysteresis: bounded(raw.hysteresis, 0, 30, DEFAULT_CONFIG.hysteresis),
    poll_interval_minutes: bounded(
      raw.poll_interval_minutes,
      MIN_INTERVAL_MINUTES,
      MAX_INTERVAL_MINUTES,
      DEFAULT_CONFIG.poll_interval_minutes,
    ),
    silence_hours: bounded(raw.silence_hours, 0, MAX_SILENCE_HOURS, DEFAULT_CONFIG.silence_hours),
    silence_overrides: text(raw.silence_overrides),
    silent_label: text(raw.silent_label) || DEFAULT_CONFIG.silent_label,
    excluded: text(raw.excluded),
  };
}

/** The ignored devices, lowercased (names or selectors). */
export function excludedList(config) {
  return config.excluded
    .split(/[,;\n]/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

/** "Remote=0; Smoke detector=26" -> lowercased name or selector -> hours. */
export function silenceOverrides(config) {
  const result = new Map();
  for (const item of String(config.silence_overrides ?? '').split(/[;,\n]/)) {
    const at = item.lastIndexOf('=');
    const name = item.slice(0, at).trim().toLowerCase();
    const value = item.slice(at + 1).trim();
    const hours = Number(value);
    if (at > 0 && name && value !== '' && Number.isFinite(hours) && hours >= 0) {
      result.set(name, Math.min(MAX_SILENCE_HOURS, hours));
    }
  }
  return result;
}
