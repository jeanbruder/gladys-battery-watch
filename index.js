// -----------------------------------------------------------------------------
// Entry point of the "Battery Watch" external integration.
// Handlers are registered BEFORE connect(). The SDK reads GLADYS_HOST_API_URL,
// GLADYS_INTEGRATION_TOKEN and GLADYS_INTEGRATION_SELECTOR by itself.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { filterLow, formatList, formatNames } from './src/battery.js';
import { normalizeConfig } from './src/config.js';
import { GladysApiError, createApiKey, resolveBase } from './src/gladys-api.js';
import { KeyStore } from './src/keystore.js';
import { StateStore } from './src/state.js';
import { BatteryWatcher, WIDGET_KEY } from './src/watcher.js';
import { createWidgets } from './src/widgets.js';

const gladys = new GladysIntegration();
const store = new StateStore();
const keys = new KeyStore();
let config = normalizeConfig();

// The key pasted by hand wins; otherwise the one created by "Link Gladys",
// and only for the Gladys address it was created for.
const getKey = (cfg, base) => cfg.api_key || keys.keyFor(base);

const watcher = new BatteryWatcher({ gladys, store, getConfig: () => config, getKey });
const widgets = createWidgets({ store, watcher });

const msg = (en, fr) => ({ en, fr });
const isTrue = (value) => value === true || value === 'true';

// --- Widget content ----------------------------------------------------------
for (const [key, widget] of Object.entries(widgets)) {
  gladys.onWidgetGet(key, (request) => widget.get(request));
}

// --- Scene action: the list of the devices below the threshold ---------------
// Uses the last read (never reads Gladys itself once data exists: an action must
// never cause an event). The first read, if none was made yet, is a silent baseline.
gladys.onSceneAction('list_low_batteries', async (fields) => {
  if (!store.state.checkedAt) await watcher.check();
  if (!store.state.checkedAt) {
    throw new Error(watcher.lastError ?? 'No battery data yet');
  }
  const list = filterLow(watcher.lowList(), {
    room: fields.room,
    criticalOnly: isTrue(fields.critical_only),
  });
  return {
    count: list.length,
    silent_count: list.filter((e) => e.silent).length,
    has_low: list.length > 0,
    list: formatList(list, config.silent_label),
    names: formatNames(list),
  };
});

// --- Buttons of the Configuration screen -------------------------------------
gladys.onAction('check_now', async () => {
  const result = await watcher.check();
  if (!result.ok) throw new Error(result.error);
  return msg(
    `Gladys reachable at ${result.base}: ${result.total} device(s) watched, ${result.low} low or silent` +
      (result.baseline ? ' (first read: no notification).' : '.'),
    `Gladys joignable sur ${result.base} : ${result.total} appareil(s) surveillé(s), ${result.low} faible(s) ou sans nouvelles` +
      (result.baseline ? ' (première lecture : aucune notification).' : '.'),
  );
});

gladys.onAction('link_gladys', async ({ email, password } = {}) => {
  const base = resolveBase(config);
  if (!base) throw new Error('Gladys address unknown: fill in "Gladys address" and save first.');
  let key;
  try {
    key = await createApiKey(base, {
      email: String(email ?? '').trim(),
      password: String(password ?? ''),
    });
  } catch (err) {
    throw err instanceof GladysApiError
      ? err
      : new Error(String(err?.message ?? err), { cause: err });
  }
  await keys.save(base, key);
  const result = await watcher.check();
  if (!result.ok) {
    return msg(
      `Gladys linked, but reading the devices failed: ${result.error}`,
      `Gladys relié, mais la lecture des appareils a échoué : ${result.error}`,
    );
  }
  return msg(
    `Gladys linked (${base}): ${result.total} device(s) watched, ${result.low} low or silent.`,
    `Gladys relié (${base}) : ${result.total} appareil(s) surveillé(s), ${result.low} faible(s) ou sans nouvelles.`,
  );
});

gladys.onAction('unlink_gladys', async () => {
  await keys.clear();
  await watcher.check().catch(() => {});
  return msg(
    'Gladys unlinked: the key was deleted from the integration. You can also revoke it in Gladys (Settings > My account).',
    "Gladys délié : la clé a été supprimée de l'intégration. Vous pouvez aussi la révoquer dans Gladys (Paramètres > Mon compte).",
  );
});

// --- Configuration changed by the user ---------------------------------------
gladys.onConfigUpdated(async (newConfig) => {
  logger.info('onConfigUpdated -> restarting the watcher');
  config = normalizeConfig(newConfig);
  await watcher.start();
});

// --- Connection lifecycle ----------------------------------------------------
gladys.on('connected', async () => {
  try {
    config = normalizeConfig(await gladys.getConfig());
    await store.load();
    await keys.load();
    await watcher.start();
  } catch (err) {
    logger.error('Post-connection initialization failed', err);
    await gladys
      .setConnectionStatus(false, {
        en: 'Initialization failed, check the integration logs.',
        fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
      })
      .catch(() => {});
  }
});

gladys.on('disconnected', () => watcher.stop());

gladys.handleShutdown((signal) => {
  logger.info(`Received ${signal} -> graceful shutdown`);
  watcher.stop();
});

logger.info(`Starting the Battery Watch integration (widget ${WIDGET_KEY})...`);
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
