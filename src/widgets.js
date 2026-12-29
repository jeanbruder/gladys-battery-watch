// -----------------------------------------------------------------------------
// Dashboard widget (Gladys 5.1+): the devices below the threshold, as tiles +
// one `card-list`. It only reads the cache kept by the watcher: no network call.
//
// The widget vocabulary has no group header, so a group is shown twice:
//   - by a tile (count per severity, or per room);
//   - by the order of the list (sorted by group, the group in each subtitle).
// Budget: 8 components at most, 6 tiles: tiles (<= 6) + 1 list + 1 caption.
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { compareLow, levelText, silentText, sortLow } from './battery.js';
import { clip } from './text.js';
import { WIDGET_KEY } from './watcher.js';

export const GROUPS = ['severity', 'room', 'none'];
const LIST_MAX_ITEMS = 8; // card-list "list" display limit
const MAX_TILES = 6;

const NO_ROOM = { en: 'No room', fr: 'Sans pièce' };
const SEVERITY_LABEL = {
  critical: { en: 'Critical', fr: 'Critique' },
  low: { en: 'Low', fr: 'Faible' },
  silent: { en: 'Silent', fr: 'Muet' },
};
const SEVERITY_COLOR = {
  critical: WIDGET_COLORS.DANGER,
  silent: WIDGET_COLORS.DANGER,
  low: WIDGET_COLORS.WARNING,
};
/** A silent device has a stale level: silence is what is shown. */
const statusOf = (entry) => (entry.silent ? 'silent' : entry.severity);
const badgeText = (entry) => {
  if (entry.silent) {
    const age = silentText(entry);
    return { en: `Silent ${age}`, fr: `Muet ${age.replace(' d', ' j')}` };
  }
  return entry.level === null ? SEVERITY_LABEL[entry.severity] : levelText(entry);
};

const text = (message) => ({
  ttl_seconds: 60,
  components: [{ type: 'text', variant: 'body', text: message }],
});

export function maxItems(settings) {
  const requested = Number(settings.max_items);
  return Number.isFinite(requested) && settings.max_items !== ''
    ? Math.min(LIST_MAX_ITEMS, Math.max(1, Math.round(requested)))
    : LIST_MAX_ITEMS;
}

export const groupOf = (settings) =>
  GROUPS.includes(settings.group_by) ? settings.group_by : 'severity';

function toCard(entry) {
  const where = [entry.room, entry.integration].filter(Boolean).join(' · ');
  const card = {
    title: clip(entry.name, 60),
    badge: {
      text: badgeText(entry),
      color: SEVERITY_COLOR[statusOf(entry)],
    },
  };
  if (entry.room) card.subtitle = clip(entry.room, 60);
  if (where) card.description = clip(where, 200);
  return card;
}

/** Tiles of the grouping: per severity, per room (5 + "Others"), or just the total. */
function tiles(low, total, group) {
  const monitored = {
    type: 'value',
    value: total,
    label: { en: 'Monitored', fr: 'Surveillés' },
    icon: 'battery',
    color: WIDGET_COLORS.NEUTRAL,
  };
  if (group === 'room') {
    const byRoom = new Map();
    for (const entry of low) {
      const name = entry.room || null;
      const byGroup = byRoom.get(name) ?? { name, count: 0, worst: 'low' };
      byGroup.count += 1;
      if (entry.severity === 'critical' || entry.silent) byGroup.worst = 'critical';
      byRoom.set(name, byGroup);
    }
    const rooms = [...byRoom.values()].sort(
      (a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name)),
    );
    const shown = rooms.length > MAX_TILES ? rooms.slice(0, MAX_TILES - 1) : rooms;
    const result = shown.map((r) => ({
      type: 'value',
      value: r.count,
      label: r.name ? clip(r.name, 24) : NO_ROOM,
      icon: 'home',
      color: SEVERITY_COLOR[r.worst],
    }));
    if (rooms.length > shown.length) {
      const others = rooms.slice(shown.length).reduce((sum, r) => sum + r.count, 0);
      result.push({
        type: 'value',
        value: others,
        label: { en: 'Other rooms', fr: 'Autres pièces' },
        icon: 'home',
        color: WIDGET_COLORS.WARNING,
      });
    }
    return result;
  }
  if (group === 'none') {
    return [
      {
        type: 'value',
        value: low.length,
        label: { en: 'To check', fr: 'À vérifier' },
        icon: 'battery',
        color: low.some((e) => e.severity === 'critical' || e.silent)
          ? WIDGET_COLORS.DANGER
          : WIDGET_COLORS.WARNING,
      },
      monitored,
    ];
  }
  return [
    {
      type: 'value',
      value: low.filter((e) => statusOf(e) === 'critical').length,
      label: SEVERITY_LABEL.critical,
      icon: 'alert-triangle',
      color: WIDGET_COLORS.DANGER,
    },
    ...(low.some((e) => e.silent)
      ? [
          {
            type: 'value',
            value: low.filter((e) => statusOf(e) === 'silent').length,
            label: SEVERITY_LABEL.silent,
            icon: 'alert-triangle',
            color: WIDGET_COLORS.DANGER,
          },
        ]
      : []),
    {
      type: 'value',
      value: low.filter((e) => statusOf(e) === 'low').length,
      label: SEVERITY_LABEL.low,
      icon: 'battery',
      color: WIDGET_COLORS.WARNING,
    },
    monitored,
  ];
}

/** The list order of each grouping (the group is also in each subtitle). */
export function orderFor(low, group) {
  if (group === 'room') {
    // Rooms by name (devices without a room last), then the usual order inside a room.
    return [...low].sort(
      (a, b) =>
        (a.room ? 0 : 1) - (b.room ? 0 : 1) || a.room.localeCompare(b.room) || compareLow(a, b),
    );
  }
  return sortLow(low);
}

export function buildContent({ state, settings = {}, lastError = null }) {
  const entries = state.entries;
  if (entries.length === 0) {
    return text(
      lastError
        ? {
            en: 'Gladys cannot be read. Check the integration configuration.',
            fr: "Gladys est illisible. Vérifiez la configuration de l'intégration.",
          }
        : state.checkedAt
          ? {
              en: 'No battery device found in Gladys.',
              fr: 'Aucun appareil à pile trouvé dans Gladys.',
            }
          : { en: 'No data yet.', fr: 'Aucune donnée pour le moment.' },
    );
  }
  const group = groupOf(settings);
  const low = sortLow(entries.filter((e) => e.severity || e.silent));
  if (low.length === 0) {
    return {
      ttl_seconds: 120,
      components: [
        {
          type: 'value',
          value: entries.length,
          label: { en: 'Monitored', fr: 'Surveillés' },
          icon: 'battery',
          color: WIDGET_COLORS.SUCCESS,
        },
        {
          type: 'text',
          variant: 'body',
          text: { en: 'All batteries are fine.', fr: 'Toutes les piles sont bonnes.' },
        },
      ],
    };
  }
  const limit = maxItems(settings);
  const ordered = orderFor(low, group);
  const components = [
    ...tiles(low, entries.length, group),
    { type: 'card-list', display: 'list', items: ordered.slice(0, limit).map(toCard) },
  ];
  if (ordered.length > limit) {
    const more = ordered.length - limit;
    components.push({
      type: 'text',
      variant: 'caption',
      text: { en: `+ ${more} more`, fr: `+ ${more} autre(s)` },
    });
  }
  return { ttl_seconds: 120, components };
}

/** Widgets keyed by the manifest widget key. */
export function createWidgets({ store, watcher }) {
  return {
    [WIDGET_KEY]: {
      async get({ settings }) {
        // Cold start (nothing cached yet): do one read instead of an empty card.
        if (!store.state.checkedAt && !watcher.lastError) {
          await watcher.check();
        }
        return buildContent({ state: store.state, settings, lastError: watcher.lastError });
      },
    },
  };
}
