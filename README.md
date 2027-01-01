# ioBroker.heizungsmodi

[Deutsche Dokumentation / German documentation](README_DE.md)

Calendar based heating mode control for ioBroker.

The adapter evaluates Google Calendar/iCal entries or ioBroker calendar states and writes the configured operating mode to a target state, for example the operating mode state of a heating or heat pump adapter.

## Features

- TypeScript adapter structure
- JSON Config admin UI for ioBroker Admin 6+
- Calendar source table with:
  - ioBroker state source, for example from an existing iCal/Google Calendar adapter
  - private Google Calendar iCal URL source
- State selector/search field for ioBroker state IDs via JSON Config `objectId`
- Rule table with configurable comparisons:
  - contains
  - equals
  - starts with
  - ends with
  - regular expression
- Priority based rule evaluation
- Target value mapping for enum states: if the target state defines `common.states`, a label such as `AUTOMATIK` can be mapped to the matching enum key automatically
- Dry-run mode enabled by default
- Scheduled evaluation on every instance start (default every 15 minutes). The historical forceEvaluation state cannot wake a stopped scheduled instance.

## Typical setup

1. Install the adapter.
2. Keep **Dry-run** enabled.
3. Configure the target state for the heating operating mode.
4. Add a calendar source:
   - `source = ioBroker state`: select the state with the object ID search field.
   - `source = Google/iCal URL`: paste the private iCal URL from Google Calendar.
5. Add rules, for example:

| Calendar ID | Field | Comparison | Search text | Heating mode/value | Priority |
|---|---|---|---|---|---:|
| home | title | contains | Urlaub | ABSENKBETRIEB | 200 |
| home | title | contains | Homeoffice | TAGBETRIEB | 100 |
| home | all | contains | Warmwasser | WARMWASSER | 100 |

6. Check the result states under `heizungsmodi.0.result.*`.
7. Disable **Dry-run** only after the result is correct.

## Values for the heating mode

The adapter writes the configured rule value to the selected target state. If the target state is numeric and defines enum states, labels can be used directly. Example:

```json
"states": {
  "0": "AUTOMATIK",
  "1": "BEREITSCHAFT",
  "2": "TAGBETRIEB"
}
```

If the rule value is `TAGBETRIEB`, the adapter writes `2` to the numeric target state.

## Calendar source behavior

### ioBroker state source

The adapter can read text, JSON objects or JSON arrays from a configured state. For JSON entries it checks common fields such as `title`, `summary`, `description`, `location`, `start` and `end`. If no start/end can be found, the entry is treated as currently relevant.

### Google/iCal URL source

The adapter downloads the iCal feed and evaluates active events. Recurring events are expanded when `node-ical` provides an RRULE object.

## Important safety note

Heating modess can have real consequences. Keep dry-run enabled until you have verified the rules and target state mapping. Prefer writing to a command/control state, not to a read-only status state.

## Development

```bash
npm install
npm run build
npm test
```

Useful checks before publishing:

```bash
npm run lint
npm run test:package
npm pack --dry-run
```

For repository admission, run the official adapter checker after pushing the repository.

## Changelog
### 0.6.0

* Fixed ioBroker install metadata (`instanceObjects`).
* Added license metadata for repository checks.
* Instances are disabled by default until configured.


### 0.5.0

- Initial TypeScript version
- JSON Config admin UI
- Calendar source and rule tables
- Dry-run and runtime result states

## License

MIT


### Stiebel ISG operating modes

This custom build contains predefined operating modes for the target state `stiebel-isg.0.Start.val39`:

| Value | Mode |
|---:|---|
| 0 | NOTBETRIEB |
| 1 | BEREITSCHAFT |
| 3 | TAGBETRIEB |
| 4 | ABSENKBETRIEB |
| 5 | WARMWASSER |
| 11 | AUTOMATIK |
| 14 | HANDBETRIEB |

The adapter writes the numeric value expected by the target state.

## RAM-saving scheduled mode

Since version 0.6.5 the adapter runs in ioBroker `schedule` mode. It does not stay alive permanently. It starts according to the instance schedule, evaluates the calendar once, writes the operating mode if required, and stops again. Configure the rhythm in the instance schedule.

## Optional hot-water scheduling (0.7.0)

The **Hot water** tab provides an independent, opt-in weekly ISG program for
the LWZ 403 SOL. Since 0.7.1, either enter the family calendar iCal URL
(which takes priority and is stored securely), or select today's
`calendar.0` family calendar event state. Configure the ISG address and local credentials, and keep both dry-run
switches enabled initially. A configurable public HTTPS iCal feed and
holiday title allow-list identify Baden-Württemberg holidays. Vacation at
home and holidays use 07:00–22:00 by default; absence takes precedence.
The standard Mon–Thu, Friday and weekend windows are editable. Optional outdoor-temperature summer profiles are available from version 0.8.0.

Only the current weekday is overridden; subsequent runs restore the
configured standard on the other weekdays. Manual schedule deviations
are overwritten when live control is enabled. The adapter saves an original
program backup before the first write, writes only if the read program differs,
and verifies the result. Inspect the `warmwater.*` states; invalid or missing
calendar/ISG data prevents writing. Disabling the feature leaves the last
program in the ISG; restore it manually if necessary. Both dry-run switches
must be off before any live write. See [German setup](README_DE.md) for details.

## Help (0.8.1)

The instance configuration includes a **Help** tab displaying the full documentation locally in the Admin language, even without an internet connection. Direct links to the repository are still available. The German guide explains the daily rollover, configuration, troubleshooting and all status values. After editing a guide, run `npm run docs:admin` to regenerate the embedded help; `npm run docs:check` verifies that it matches.

In legacy separate mode, absence ("Urlaub abwesend") takes priority over vacation and holidays and restores the standard weekly profile. In shared mode, absence may select standby and no comfort slots for the current day.


## Shared rules and automatic seasonal profiles (0.8.0)

Enable **Shared calendar rules** under General to opt in. Legacy separate rules and credentials are retained. The protected family iCal URL (or alternative calendar.0 state) is now in Calendar; the shared rule table uses this one family source. Public holidays are optional and add a synthetic "Feiertag" title if needed.

| Priority | Title match | Heating mode | Hot water |
|---:|---|---|---|
| 300 | contains Urlaub abwesend | 1 BEREITSCHAFT | No comfort slots during absence |
| 200 | contains Urlaub | 11 AUTOMATIK | At-home profile during event |
| 100 | equals Feiertag | 11 AUTOMATIK | At-home profile during event |
| Default | No match | Configurable, initially 11 | Seasonal baseline |

The highest matching rule determines both outputs. A shared dry-run protects both; keep it on and inspect result.* and warmwater.*. General and hot-water dry-runs also protect shared writes. Legacy mode remains the default. Since 0.8.2, shared rules evaluate timed calendar events by their exact start/end in Europe/Berlin. All-day events retain their behavior; the legacy separate heating-mode offsets do not apply.

The optional summer profile switches at 20 °C and returns to winter below 18 °C by default. Thresholds, temperature state, maximum sensor age (120 minutes) and Mo–Thu, Friday and weekend windows (all 16:00–22:00 initially) are configurable. The previous season persists across restarts and invalid/missing/stale temperature data. Without a persisted season winter is used. Home/holiday and absence exceptions override today's baseline. Season automation affects hot-water windows only. Inspect warmwater.season, outdoorTemperature, temperatureStatus, seasonLastChange and profile.

An empty day's comfort windows are encoded as three unused slots. This is tested against a simulated ISG only, not a physical LWZ. It is not a guarantee of no water heating; appliance settings remain active. Standby also affects space heating. Verify dry-run and actual device behavior before relying on absence automation.


## Timed calendar events and return preparation (0.8.2)

Under Rules, **Return lead (minutes)** defaults to 120. For an explicit timed absence (a rule with the off profile), the adapter ends standby that many minutes before the event ends, switches to the configured default heating mode (normally 11 AUTOMATIK) and enables hot-water comfort during preparation, even outside the regular home windows. Then the configured home profile applies until the end of the arrival day. For example, an absence ending at noon triggers preparation from 10:00, followed by the home profile until 22:00 by default. A timed vacation at home from noon affects only its actual interval. All-day absence is unchanged and does not receive early preparation. A lead of zero starts the home profile at arrival; a lead longer than the event is clamped to event start, so standby may be skipped. Other matching rules keep their priorities.

The heating mode is evaluated on each scheduled start (default every 15 minutes). The hot-water program for today incorporates known timed events in advance; other days remain on the seasonal baseline. Any ISG quarter-hour partially covered by absence stays off; home or preparation can extend to quarter-hour boundaries. If more than three comfort windows are required, the adapter reports an error and does not write the ISG program; heating mode is still evaluated. Return preparation can span midnight. Actual hot-water temperature on arrival is not guaranteed. Direct family iCal is recommended; a calendar.0 state must contain unambiguous event times for timed control; title-only entries remain whole-day. Today-only states may not include overnight return preparation. Inspect result.activeRule, warmwater.reason (including return-home) and warmwater.desiredProgram in dry-run.

## Shutter opening exceptions (0.9.0)

The optional **Shutters** tab reuses the configured family calendar without changing existing heating/hot-water rules. Disabled and dry-run by default; both general and shutter dry-run must be off for live writes. Replace the generic names in the two disabled illness rule templates in your own Admin configuration and enable them. The calendar-title rules use exact, case-insensitive matches (semicolon-separated alternatives); sick-day templates affect Mon–Fri. All-day/multi-day events and timed events overlapping the morning before 10:00 are supported. Blank times leave a group unchanged, matching rules and manual overrides combine by latest time, and New Year's Day can delay all groups annually. Set `shutters.manualDate` (YYYY-MM-DD) and `shutters.manualLiving`, `shutters.manualSleep`, `shutters.manualChildren` (HH:MM) for a one-day exception. Times must be 06:00–14:00. No new delay after the earliest regular opening time; already applied delays remain until the next day.

Only twelve scalar W/WE opening time fields of Shuttercontrol 3.0.x are patched; no actuator or alarm commands. External configuration changes may restart Shuttercontrol and are not a documented live scheduling API. Active or unreadable configured alarms block changes. Independently time-limited frost protection must still cover delayed openings. The original values are journalled in `shutters.backup` before patching, read back and restored on the next day. Unexpected external changes stop writes. Disable the feature with dry-run off and wait for a scheduled run to restore. Turning dry-run on blocks all configuration writes, including restorations; do not uninstall while a backup is active. Check `shutters.desired`, `shutters.status`, and `shutters.lastError`. The normal 15-minute polling interval applies. Test manually and back up the local configuration before enabling. Read-back verifies configuration, not physical movement.
