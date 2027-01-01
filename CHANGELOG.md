# Changelog

## 0.9.0

- Optional Shuttercontrol calendar exceptions per group, configurable New Year and one-day manual times.
- Guarded partial configuration patches, write-ahead restore backup, alarm checks, conflict detection, dry-run, Admin setup and tests.

## 0.8.2

- Evaluate shared rules by precise timed calendar intervals; retain all-day and separate-mode behavior.
- Add configurable return lead (120 minutes by default), pre-return hot-water preparation including overnight and arrival-day home profile.
- Compile current-day ISG quarter-hour program, reject schedules needing more than three windows, add tests and update embedded help.

## 0.8.1

- Show the full German and English documentation directly in the offline Admin Help tab; retain the external GitHub links.
- Add dependency-free generation and synchronization check for the embedded guide. No change to control logic.

## 0.8.0

- Optional shared daily calendar rules for heating mode and hot-water profiles; absence priority, optional holiday source and explicit default heating mode.
- Configurable outdoor temperature hysteresis and persistent season selection, with separate editable summer windows and invalid/stale sensor handling.
- New shared dry-run protects both outputs; existing separate configuration remains available. Calendar inputs consolidated in Calendar; German documentation and status states expanded.

## 0.7.2

- Add German documentation with daily rollover, absence priority, setup, status meanings and troubleshooting.
- Add a direct Help tab in instance configuration and declare language-specific documentation in adapter metadata. No runtime logic changes.

## 0.7.1

- Direct family calendar iCal source for hot-water scheduling, with the existing calendar.0 state as an alternative. Family URL is encrypted and protected.

## 0.7.0

- Optional Stiebel ISG hot-water weekly program, vacation/holiday override, configurable time windows, dry-run, persistent original program backup and read-back verification.

## 0.6.5 (2026-04-30)

- Switch adapter to ioBroker `schedule` mode to reduce permanent RAM usage.
- Remove the internal polling timer; the adapter evaluates the calendar once per scheduled start and stops again.
- Add Admin UI hint explaining that the rhythm is configured via the ioBroker instance schedule.

## 0.6.4 (2026-04-29)

- Fix TypeScript build for GitHub URL installation.
- Keep simplified one-calendar configuration.

## 0.6.3 (2026-04-29)

- Simplified calendar configuration to one direct Google/iCal URL.
- Calendar URL is no longer marked as encrypted in JSON-Config so it remains readable/editable in the Admin form.
- Allows negative end offset values, e.g. `-60` to end the matching mode 60 minutes before the event ends.

## 0.6.2 (2026-04-29)

- Added predefined Stiebel ISG operating modes: 0 NOTBETRIEB, 1 BEREITSCHAFT, 3 TAGBETRIEB, 4 ABSENKBETRIEB, 5 WARMWASSER, 11 AUTOMATIK, 14 HANDBETRIEB.
- Default target state set to `stiebel-isg.0.Start.val39`.
- Rule target value and default mode are dropdowns instead of free text.

## 0.6.1 (2026-04-29)

- Simplified calendar configuration for direct Google iCal usage.

## 0.6.0 (2026-04-29)

- Rename adapter to `heizungsmodi` to avoid conflict with the existing public `heizungssteuerung` adapter.

## 0.5.0 (2026-04-29)

- Initial TypeScript version.
