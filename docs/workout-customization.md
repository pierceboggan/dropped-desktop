# Personal workouts and ZWO import

Personal workouts stay in the local rider state. A duplicate receives a new
`personal-<UUID>` ID. Saving an existing personal workout advances its revision.
Built-in IDs and recipes remain unchanged. Favorites refer to built-in or personal
IDs and do not schedule rides.

Scheduling captures `snapshotWorkout(workout)` in `session.workoutSnapshot`.
`resolveSessionWorkout(session)` uses that snapshot and checks its ID. Only legacy
built-in sessions can resolve without a snapshot. Later source edits leave the
scheduled prescription unchanged; a new schedule uses the latest source.
Recorded rides capture their own prescription and FTP at start.

The editor permits whole-minute intervals from 1 to 180 minutes and whole-percent
targets from 0 to 120% FTP. Workouts contain 1 to 256 intervals and total 5 to 360
minutes. The local collection permits up to 200 personal workouts. The displayed
training zone follows the highest target.

## Using the library

Open a workout and choose **Duplicate workout** to create an editable personal
copy. **Edit personal workout** updates that source for future schedules.
The library's **Personal** and **Favorites** filters work together with the zone,
duration and text filters. **Add favorite** and **Remove favorite** save locally.
**Import ZWO** opens a file picker and requires review before saving.

Existing scheduled rides display their saved name and prescription after the
source changes. Editing their date or notes retains that snapshot. A new schedule
captures the current revision. A scheduled personal workout also remains usable
when its source is absent from the library.

## Shortening

Shortening produces a proposal that requires approval, followed by a save.
It preserves preparation, cool-down, recoveries, interval order, repeat count and
intensities. Each main interval retains at least 75% of its current duration,
rounded up to a whole minute. Minimum main intervals are 5 minutes for recovery,
10 for endurance, 6 for tempo/sweet spot, 4 for threshold and 1 for VO2.
An already shorter interval stays unchanged.

A recipe needs an identifiable easy start and cool-down. Personal definitions keep
an optional `shorteningRoles` array alongside their blocks so renaming an interval
or editing intensity never turns a recovery into main work. Built-in copies retain
their preparation and recovery roles. Imported `Warmup`, `Cooldown` and
`IntervalsT` identify roles explicitly; a general `SteadyState` or flat `Ramp`
has an unknown role and disables automatic shortening. Missing roles also disable
automatic shortening. Roles are editing metadata, separate from a scheduled
prescription snapshot.

Mixed-zone main work, such as over-under intervals, is refused because shortening
only one zone would change its pattern. Targets that exceed these limits are
refused with the shortest supported duration. The rule protects
the structure of the existing session; it does not promise equivalent training
benefit or assess a rider's health/readiness. Manual edits remain the rider's
responsibility.

## Supported ZWO subset

Import reads a user-selected file locally with no network requests. Power values
are fractions of FTP and durations are seconds in the input.

| Element                                     | Supported attributes and behavior                                                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `workout_file`                              | One root, no attributes                                                                                                        |
| `name`, `description`                       | Bounded plain text; markup is never interpreted                                                                                |
| `sportType`, `durationType`                 | `bike` and `time`; absent sport type produces a warning                                                                        |
| `workout`                                   | Ordered supported intervals, no attributes                                                                                     |
| `SteadyState`                               | `Duration`, `Power`                                                                                                            |
| `IntervalsT`                                | Required `Repeat`, `OnDuration`, `OffDuration`, `OnPower`, `OffPower`; 1-64 repeats, including recovery after the final repeat |
| `Warmup`, `Cooldown`, `Ramp`                | `Duration`, `PowerLow`, `PowerHigh`, only when both powers are equal                                                           |
| `author`, `category`, `subcategory`, `tags` | Validated as bounded metadata, omitted with a warning                                                                          |
| `textevent`                                 | `timeoffset`, `message`, `duration`, `y`; omitted with a warning and explicit import review                                    |

Durations must be multiples of 60 seconds, power must map exactly to an integer
percentage, and both on/off intervals must be positive. Fractional-minute steps,
true ramps, free rides, distance/running prescriptions, FTP overrides, cadence,
power ranges, tests and other unknown steps/attributes cause rejection of the
whole file. They are never flattened into a different session.
Descriptions render as escaped React text. Timed text is never executed.

The importer caps the UTF-8 input at 128 KiB, XML at 2,048 nodes/eight levels and
expanded intervals at the workout limits above. DTDs, entity declarations,
processing instructions and namespaces are rejected. Only the standard XML
entities and numeric character references are decoded by the XML parser.
Malformed XML errors stop import; no partial workout is saved.

Format semantics were checked against
[GoldenCheetah's ZWO reader](https://github.com/GoldenCheetah/GoldenCheetah/blob/master/src/Train/ZwoParser.cpp)
and the observed field inventory in the
[Zwift workout file reference](https://github.com/h4l/zwift-workout-file-reference/blob/master/zwift_workout_file_tag_reference.md).
These are community-maintained references, rather than a complete official
Zwift schema. Tests use synthetic recipes written for this repository.

## Persistence

`personal-workouts.ts` exports the schemas, clone/lookup helpers, revision-aware
save transformation and favorite toggle. `WorkoutCustomization` is controlled:
pass an editable personal draft (use `duplicateWorkout` for a built-in), or
`initial={null}` to import. Its `onSave` callback belongs to the existing state
writer. It never writes storage itself.

The single rider-state v2 migration preserves v1 calendar/profile values and adds
empty collections for personal definitions and favorites. Loading v1 data leaves
its original file untouched until the next successful save. State validation
requires favorites to resolve within the current catalogue, personal sessions to
carry matching snapshots, and unique session IDs. Library lookups use
`findWorkout(id, personalWorkouts)`; calendar, capacity and player lookups use
`resolveSessionWorkout(session)`. Rebuilding a starter calendar preserves
personal definitions/favorites.

## Coverage

`src/personal-workout-persistence.test.ts` checks migration and exact source/snapshot
round-trips through both browser local storage and the desktop bridge. It includes
imported roles, favorite IDs and capacity calculations after a source edit.

`e2e/personal-library.spec.ts` uses the production Electron app with isolated
synthetic rider files and offline networking. It exercises duplicate/edit/shorten
approval, favorite filtering/removal, new-versus-existing scheduled revisions,
notes/date edits, missing source definitions and restart persistence. The import
flow rejects DTDs, requires explicit review, preserves exact supported intervals,
and renders HTML-like descriptions as text.

`e2e/workout-customization.spec.ts` covers the controlled editor's refusal and
failed-save behavior. Fixture windows follow `DROPPED_BACKGROUND_TESTS=1` for
background runs on shared desktops. Private screenshots can be retained through
`DROPPED_EVIDENCE_DIR`; all fixtures remain synthetic.

The local integration evidence was captured on macOS with Node 22. Cross-platform
CI and physical trainer behavior belong to the combined PR's validation.
