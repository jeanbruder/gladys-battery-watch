# Changelog

All notable changes to this integration are documented here.

## [Unreleased]

### Changed

- The integration declares the `local` transport: it only talks to the Gladys API of the instance, so the catalog's Local filter now lists it.

## [1.1.0] - 2026-12-29

### Added

- Silence detection: a device that sends nothing for 48 hours (configurable, per device too) is listed as silent. A dead battery often leaves the last level frozen in Gladys.
- Scene trigger `battery_silent` and scene action output `silent_count`.
- Smoke, CO and leak sensors are watched even without a battery feature.

## [1.0.1] - 2026-12-20

### Fixed

- Reading the devices with a Gladys API key failed with HTTP 401: the key is now sent without the `Bearer` prefix.

### Changed

- The password field of "Link Gladys" is now masked.
- The integration declares the `notifications` and `services` categories.

## [1.0.0]

### Added

- Dashboard widget "Low batteries": the battery devices below the threshold, grouped by severity, by room or not grouped.
- Scene triggers `battery_low`, `battery_critical` and `battery_recovered` (one event per transition, with a recovery margin).
- Scene action "List low batteries" returning `count`, `has_low`, `list` and `names`, to announce them or send them in a message.
- Configurable low battery and critical thresholds, check interval and ignored devices.
- "Link Gladys" button: creates a local Gladys API key without any command line (the password is never stored).

[Unreleased]: https://github.com/jeanbruder/gladys-battery-watch/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/jeanbruder/gladys-battery-watch/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/jeanbruder/gladys-battery-watch/compare/v1.0.0...v1.0.1
