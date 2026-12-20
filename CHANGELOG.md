# Changelog

All notable changes to this integration are documented here.

## [Unreleased]

## [1.0.0]

### Added

- Dashboard widget "Low batteries": the battery devices below the threshold, grouped by severity, by room or not grouped.
- Scene triggers `battery_low`, `battery_critical` and `battery_recovered` (one event per transition, with a recovery margin).
- Scene action "List low batteries" returning `count`, `has_low`, `list` and `names`, to announce them or send them in a message.
- Configurable low battery and critical thresholds, check interval and ignored devices.
- "Link Gladys" button: creates a local Gladys API key without any command line (the password is never stored).
