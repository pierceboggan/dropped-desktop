# Local ride recordings

Ride journals are independent of the rider profile and calendar. Each journal
contains the workout prescription, its revision and category, the FTP at
start, optional scheduled-session metadata, and ordered recording events.
Editing or deleting a personal workout leaves its recorded prescription intact.

## Rider-state migration and integration

The existing `rider-state.json` moves from version 1 to version 2 in memory on
load. Reading leaves the original bytes intact. The next explicit save writes
the profile and calendar together with personal workouts, favorites, training
plans, effort feedback and adaptation receipts. The renderer validates the
canonical v2 schema before sending that single document; native IPC rejects
legacy-shaped writes. Replacement syncs a temporary file before renaming it
over the existing document, then syncs the directory on POSIX. A rejected
schema or pre-rename write failure leaves the previous document in place.
An error after rename can mean the new document reached disk without an
acknowledgement.

Scheduled rides and adaptation receipts retain validated workout snapshots,
including built-in snapshots. Personal-workout sessions require a matching
snapshot and remain valid after the personal source is deleted. Starter-plan
replacement must preserve unrelated v2 collections.

`getRideAPI()` returns the production `window.dropped.rides` bridge or `null`
in a browser. App integration must show that recording requires the desktop
app when this is null. It must route player commands through
`RecordingController`, subscribe to its `preparing`, `error` and `recording`
status, and expose explicit retry after a save failure. The nested recording
status supplies pending-event count, the last saved timestamp and the latest
summary.
App navigation and mounting History remain the player integration stage.

## Saving and recovery

The main process owns `rides/v1/<ride UUID>.jsonl` under the selected Electron
data directory. The renderer can create, append, list, read and export rides
through narrow IPC methods. It cannot supply a filesystem path. A native save
dialog selects the FIT export destination.

Creation writes an owner-only temporary file, syncs its contents, then links
the journal into place without replacing an existing ride. Appends serialize
through one main-process queue. Each append is a complete JSON line containing
at most 30 events and a SHA-256 chain checksum. The save promise resolves only
after writing and syncing the journal. POSIX creation also syncs the containing
directory. Windows supports file syncing but Node cannot sync its directory
entry, so sudden power loss can still lose a newly created filename there.
Filesystem and hardware behavior can impose additional limits.

The recorder samples selected device readings at most once per second and
flushes every five seconds. Finishing requests an immediate flush; starting
waits for its initial paused checkpoint to save before running. A sudden
renderer or process exit can lose the current buffered interval, ordinarily
up to five seconds plus outstanding write latency. A stalled or failed write
pauses the player and exposes a retry action. The writer holds at most 30
pending/in-flight events. The adapter can retain up to 30 additional lifecycle
events while preparing or handling a failure. Resuming requires the rider's
explicit action after saving succeeds.

An identical retry of the latest batch is idempotent, including after a sync
error whose write reached disk. Conflicting or older sequence payloads fail.
A restart replays complete validated batches. A complete unacknowledged batch
can also be recovered if it survived. An incomplete final line is excluded
from the recovered checkpoint and reported in History. Before a later append,
the exact partial bytes are saved and synced to an owner-only `.torn-<UUID>`
file, then the original journal is truncated to its validated prefix. A
checksum failure or malformed complete line blocks that ride without changing
its file. History reports damaged rides separately.

Unfinished recordings can restore the player paused at the last durable
position. Skipped intervals remain skipped. Explicit Resume creates a new clock
anchor; app downtime adds neither elapsed recording time nor active time.
Device reconnection is explicit, and this layer never arms or writes to a
trainer. Keeping the saved portion as interrupted makes the ride terminal.
Completed and deliberately interrupted rides cannot be resumed.

There is a 24-hour elapsed-recording limit, a 100,000-event limit and a 64 MiB
limit per journal. The data directory supports 5,000 ride journals. Limits
produce errors; recordings are never automatically evicted. Journal replay
streams bounded chunks and retains interval aggregates rather than every sample.

## Time, readings and review

Events store an ordered journal sequence, a Unix-millisecond timestamp,
elapsed recording milliseconds and active milliseconds. Active time excludes
pauses. The player's execution sequence is stored separately so recovery can
continue lifecycle events without replaying old ones. Whole engine commands
are recorded together, preserving consistent interval outcomes and positions.

Bluetooth's monotonic measurement timestamps are translated with an explicit
Unix/monotonic clock anchor. Fresh, stale and missing values stay distinct.
Active and inactive durations are quantized separately to integer milliseconds,
then summed for elapsed time. Sample observation times use the same quantized
event clock, so fractional runtime ticks preserve ordering and duration bounds.
Measured zero is valid. Disconnected sources produce missing readings; stale
values stay in the local journal with their observation time.
Heart rate comes exclusively from the selected heart-rate source; trainer
heart-rate readings never replace missing readings from that source.

History compares actual interval time with the original prescription. It
reports completed, skipped, aborted, partial and unstarted work separately.
Measured averages include only fresh readings, weighted by at most one second
of newly recorded active time per sample. Coverage exposes unmeasured time.
Missing or stale readings contribute neither measured zero nor inferred work.

## FIT export and license

The encoder is [`fit-file-parser` 6.2.5](https://github.com/jimmykane/fit-parser),
distributed under its MIT license. Its package retains the license notice.
Garmin's SDK is not a dependency and none of its source is bundled.
Field definitions and scales follow the library's MIT interoperability profile.
The [encoder guide](https://jimmykane.github.io/fit-parser/documents/Encode_FIT_files.html)
documents the profile-agnostic API. FIT 2.0 is selected explicitly because this
package version's default header byte predates the upstream correction.

Exports contain a file ID, timestamped records, timer events, actual interval
laps, a cycling/indoor-cycling session and one activity summary. Missing and
stale measurements are omitted from FIT records. A timestamp-only record is
used when no device sample was saved. No speed, distance, location or calories
are fabricated. FIT timer duration uses active time; FIT elapsed duration follows
wall timestamps and therefore includes a recovery gap between launches.
Subsecond durations are preserved in millisecond-scaled fields; FIT timestamps
and power/cadence/heart-rate values use their standard integer precision.

FIT exports are generated only on request. Strava uploads are a separate,
owner-only opt-in: the `DROPPED_STRAVA_EXPORT` feature flag defaults off and
must be set to `1` in the local launch environment, together with
`DROPPED_STRAVA_CLIENT_ID` and `DROPPED_STRAVA_CLIENT_SECRET`. Set this only
for the owner's local installation; this desktop app has no user or account
roles. Create a Strava API application, configure its authorization callback
domain as `127.0.0.1`, then launch Dropped with those three variables set (for
example, `DROPPED_STRAVA_EXPORT=1 DROPPED_STRAVA_CLIENT_ID=... DROPPED_STRAVA_CLIENT_SECRET=... npm start`).
The app requests only `activity:write`, opens Strava authorization in the
system browser, and receives the one-time callback on a temporary loopback
port. The client secret stays in the main process and must not be committed or
bundled. OAuth tokens are stored in `strava-auth.json` under the app data
directory with owner-only file permissions where supported; they are local
plaintext secrets.
Only completed rides can upload. Upload failures leave the original journal
unchanged and the existing Export FIT action remains available as a fallback.

Journals and FIT exports contain local fitness measurements in plain
text/binary form and are not encrypted. Keep backups private.

## Evidence and limits

Focused tests cover timestamp validation, missing/stale/zero readings, skipped
work, bounded buffering, sync failures, idempotent retries, corruption and torn
tails. Player-adapter tests use the real engine and temporary journal store.
FIT tests use strict CRC/structure validation and assert decoded records,
laps, timers and session durations, including recovery gaps.

The isolated hidden-Electron fixture exercises History, its accessibility,
native-dialog export and explicit paused recovery using synthetic data.
It uses a dedicated test preload and loopback page. Separate production-Electron
tests cover the actual preload, legacy migration through a profile save,
relaunch recovery, exact retry, FIT decode and rejected IPC requests.
The package smoke suite repeats those checks inside the packaged executable.
Production App navigation remains the player-owned integration stage.
Hardware interoperability and actual BLE devices remain outside the synthetic
evidence. Bluetooth telemetry is implemented for macOS and Windows; Linux
Bluetooth remains unsupported. Recordings and exports can still be exercised
with missing readings on Linux.
