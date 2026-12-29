# Gladys Battery Watch

External integration for [Gladys Assistant](https://gladysassistant.com) (5.1+):

- a **dashboard widget** listing the battery devices below a threshold, grouped by severity, by room or not grouped;
- **scene triggers** `battery_low`, `battery_critical`, `battery_recovered`, `battery_silent` (`{{triggerEvent.data.device}}`, `room`, `level`, `severity`, `count`, `list`, `names`);
- a **scene action** "List low batteries" returning `count`, `has_low`, `list`, `names` to announce them or send them in a message.

The integration token is scoped to the integration's own devices, so the batteries of the other
integrations (Zigbee2MQTT, MQTT...) are read through the local Gladys REST API with an API key
(created by the "Link Gladys" button, or pasted by hand). GET requests only.

User documentation: [`docs/en.md`](docs/en.md) · [`docs/fr.md`](docs/fr.md).

## Develop

```bash
npm install
npm test            # node --test, no network
npm run lint
npm run format:check
```

Layout: `src/battery.js` (extraction, severities, hysteresis, events: pure logic),
`src/gladys-api.js` (local REST client), `src/watcher.js` (polling, scene events),
`src/state.js` and `src/keystore.js` (state and key in `/data`), `src/widgets.js` (widget content),
`index.js` (SDK wiring).

## Publish

1. The manifest `docker_image` points to `ghcr.io/jeanbruder/gladys-battery-watch`.
2. Build and push a multi-architecture image to a **public** `ghcr.io` package
   (the workflow in `.github/workflows` does it on a `vX.Y.Z` tag, or from the Release workflow).
3. The repository must be **public** and carry the `gladys-assistant-integration` topic.
