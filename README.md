# Dropped desktop

A local-first cycling training app built with Electron, React, and TypeScript. Set your available time, organize your training calendar, and see exactly what a workout asks of you.

## Run the desktop app

Use **Node.js 22 LTS** (the version in `.nvmrc`) and npm.

```sh
npm ci
npm run build
npm start
```

For development with hot reload:

```sh
npm run dev
```

The owner-only accessible workout-table pilot is opt-in at build time with
`VITE_ACCESSIBLE_INTERVAL_TABLE=true`; the default build keeps the current
layout and semantics.

The development server binds to `127.0.0.1:5173`. The Electron process and server stop together. The built app uses its own local `dropped://app/` protocol and runs without a server or internet connection.

`npm run dev:web` opens the reusable renderer through Vite. Browser preview data is stored in that browser's local storage and is separate from desktop data.

If a recent npm version requests installation-script approval, approve Electron and esbuild with `npm approve-scripts electron esbuild`, then run `npm rebuild electron esbuild`. Node 26 was observed to exit early while extracting the Electron archive; use Node 22 for installation and development.

## What works

- Onboarding collects a name, riding goal, experience, weekly limit, and daily availability. FTP is optional.
- The calendar shows one week at a time with previous/next controls, a today shortcut, and a link to the starter block. Add, reschedule, change, or remove a planned ride. Notes are saved with each ride.
- An editable profile keeps rider preferences consistent across the app. Existing rides stay in place when a profile changes; overbooked weeks are flagged.
- The library contains 60 original workouts across Endurance, Tempo, Sweet Spot, Threshold, VO2 Max and Recovery. Filter by zone and duration, or search names and training purpose. Results run shortest first, and filters stay selected when you return from a workout. Details show every interval, FTP percentages, optional watt targets and effort cues.
- Devices connects a selected Bluetooth trainer and heart-rate source concurrently, showing live power, advertised cadence and heart rate. Readings go stale after five seconds. During a recorded workout, fresh selected readings are saved locally. See [Bluetooth setup and hardware checks](docs/bluetooth.md) for KICKR/Garmin guidance, platform limits and supported standard services.

Use **Command+1/2/3/4** on macOS or **Ctrl+1/2/3/4** on Windows/Linux for the calendar, library, profile and devices. Dialogs contain keyboard focus, close with Escape, and return focus to their opener. The desktop window supports resizing down to 900 by 650; the calendar scrolls horizontally when needed.

The sidebar scrolls within compact windows so the rider-profile control stays reachable. Launching another instance with the same data directory brings the existing window forward and preserves unfinished edits. Quit the running app before switching between development and packaged builds.

## How the starter plan works

The plan begins on the next Monday, or today when today is Monday, and covers four weeks. Each week is capped by both the weekly limit and each day's available minutes. Only whole workouts that fit are selected, so some time can remain unused.

Most riding is easy endurance. Regular or experienced riders pursuing endurance or climbing receive up to one tempo session per week when at least three days are available. New riders and consistency-focused riders start with easy sessions. The final week uses at most 75% of the available weekly budget and has no tempo sessions. With very limited availability, that final week can contain no workout because the shortest starter workout is 30 minutes.

These are deterministic starting rules. Goal and time inputs are used directly; FTP changes displayed power targets. Calendar items describe planned sessions; Ride history separately stores actual execution and available measurements. The easy-time breakdown includes warm-ups and recoveries. Readiness scoring and medical guidance remain outside the app.

Starter plans continue to use only the original six Endurance and two Tempo prescriptions. The expanded library is available for manual scheduling; higher-intensity workouts never enter a starter plan automatically. Existing version-1 calendars retain all nine original workout IDs and their exact intervals, including Recovery. Some Endurance display names have changed to distinguish their durations.

Scheduling uses saved block limits within applied training weeks and profile limits elsewhere. **Rebuild starter plan** asks for confirmation before replacing the entire calendar, including custom rides and notes. Personal library entries and recorded rides remain saved.

## Workout player and ride history

Open a library or scheduled workout and choose **Start workout**. The player captures its intervals, scheduled notes and current FTP so later edits preserve the running prescription. It shows the interval countdown beside selected power, cadence and heart-rate readings. Missing or stale measurements stay explicitly unavailable.

Space pauses or resumes; N skips the current interval. F opens the finish confirmation, while Escape opens cancellation. These shortcuts leave focused controls and open dialogs alone. Navigation keeps the clock running. A timer gap longer than five seconds, a backwards monotonic clock or a wall-clock discrepancy pauses at the last observed position and grants no credit for the gap.

Desktop recording saves before execution begins. **Ride history** shows measured work, interval outcomes and FIT export, with an explicit option to resume unfinished rides at their saved position. Recovery stays paused and excludes downtime. Skips and early exits retain partial results; write errors pause execution until the rider retries saving and resumes. Browser preview provides a practice timer with no durable ride recording. See [recording and recovery](docs/ride-recording.md).

Optional [ERG trainer control](docs/erg-control.md) uses the already-selected FTMS trainer. Choose **Prepare ERG**, review the power ceiling and give separate consent to enable it. Page navigation and pause/skip/end disengage control. Reconnecting and resuming require fresh consent. Physical trainer behavior remains unverified.

## Personal workouts and training adjustments

Duplicate a workout to edit its intervals, approve a shorter version, or import a supported ZWO file through **Import ZWO**. Personal and Favorites filters keep those workouts accessible. Scheduled personal workouts retain the captured revision after their source changes or is removed. See [supported imports and customization](docs/workout-customization.md).

Optional effort feedback appears after a saved ride and in Ride history. **Training adjustments** reviews local evidence for a selected plan; each proposed change requires explicit acceptance and can be undone while its evidence and calendar remain valid. Saving feedback leaves the plan unchanged. See [local adaptation rules and limits](docs/local-adaptations.md).

## Training plan builder

Choose **Build a plan** from the calendar to create a block, review every week and confirm before adding it. Existing onboarding and the separately confirmed starter rebuild retain their original scheduling rules.

The builder accepts a Monday start, a 4/8/12-week block, daily minute limits and a weekly ceiling from 0.5 to 15 hours. Riders enter their recent average hours separately. An optional event must fit within the chosen block and allow at least four calendar weeks; a distance or climbing goal is required. Event preparation ends before the event, with lighter weeks wherever the final seven days fall. Event duration, terrain and readiness require the rider's judgment.

Mostly easy is available to every experience level. New/returning riders and consistency goals receive easy riding throughout. Sweet-spot focus needs three riding days, three available hours and two recent hours. Polarized needs an experienced rider with four riding days, five available hours and four recent hours. Focused styles schedule at most one demanding day per build week. Every tempo-or-harder block counts as demanding, including a saved personal prescription.

Weekly volume starts from recent riding, with a 60-minute starting allowance for riders coming from zero, bounded by available time. New riders also have a two-hour initial ceiling. Subsequent build weeks add at most the greater of 15 minutes or 10% of the preceding build week's scheduled time. Every fourth week uses at most 65% of that time; a new cycle resumes the preceding build volume. Library granularity can leave unused time or a full rest week. New riders' individual rides start at 45 minutes and are capped at 60 minutes later in the block; regular and experienced riders have 120- and 150-minute single-ride ceilings.

The planner preserves all existing rides and avoids their occupied dates. Existing rides count toward daily and weekly limits. A conflicting ride blocks the preview with an explanation. Demanding work requires two clear calendar days around other demanding rides, including across block boundaries. An unfillable focused session becomes easy riding with a visible warning. Applying a plan rechecks the full calendar fingerprint, regenerates the proposed additions and rejects altered or stale previews.

`src/planning-schema.ts` owns the dependency-free `PlanInput`, `PlanWeek` and `AppliedPlan` schemas. Version-2 storage persists `trainingPlans` with the appended sessions in one atomic save. `AppliedPlan.sessionIds` supplies provenance while the legacy session `source` stays `manual`; `weeks` preserves each phase and volume ceiling. Saved profile preferences remain unchanged. Calendar warnings and edits use the limits of applicable plan weeks, including preserved manual rides in those weeks. Adding another plan checks the combined calendar against every overlapping block. The validator resolves saved workout snapshots through `resolveSessionWorkout`, so later library edits leave historical prescriptions intact.

These dose and eligibility rules are conservative product choices. The [2024 systematic review of intensity distributions](https://pmc.ncbi.nlm.nih.gov/articles/PMC11329428/) reports a small VO2peak benefit for polarized training across 17 studies, clearest in highly trained athletes and shorter interventions; time-trial results were similar across distributions. Its physiological zones differ from FTP categories. The review does not validate this planner or establish sweet spot as universally optimal. Medical readiness and individual recovery remain outside the builder's assessment.

## Workout library

| Category   | Workouts | Main-work guide                           |
| ---------- | -------: | ----------------------------------------- |
| Endurance  |       14 | 55-75% FTP; conversational riding         |
| Tempo      |       10 | 76-87% FTP; controlled sustained pressure |
| Sweet Spot |       12 | 88-94% FTP; firm sub-threshold work       |
| Threshold  |       10 | 95-105% FTP; demanding work around FTP    |
| VO2 Max    |       10 | 106-120% FTP; short, hard repeats         |
| Recovery   |        4 | Below 55% FTP; light spinning             |

Rides range from 20 to 150 minutes. Each duration includes every warm-up, recovery and cool-down. Interval profiles vary through steady stretches, repeated efforts and stepped blocks. Categories describe the main work, so a short VO2 session remains VO2 even when its easy portions lower the average power.

These are general training guides. Zone boundaries and perceived effort vary between riders; a saved FTP is a user-provided estimate. FTP stays optional, with breathing cues and approximate work-interval effort shown in details. Choose sessions suited to your experience, build toward longer or harder intervals gradually, and allow easy days between demanding sessions. Time-budget checks do not assess readiness or recovery.

TrainerRoad's public [workout profiles overview](https://www.trainerroad.com/blog/workout-profiles-build-specific-fitness/) inspired the organization by zone and interval structure. Its public [power-zone guide](https://www.trainerroad.com/blog/cycling-power-zones-training-zones-explained/) supplies context for the intensity ranges. Names, descriptions and recipes here were authored for Dropped. No proprietary catalogue, progression scoring or adaptive workout selection is included.

## Local data and privacy

Desktop state is an atomically replaced `rider-state.json` file under Electron's per-user `userData` directory (normally `~/Library/Application Support/Dropped` on macOS). Version 2 preserves profiles and calendars alongside personal workouts, favorites and applied plans. Durable ride journals live under `rides/v1/`. The sandboxed, context-isolated preload bridge exposes bounded state, ride and Bluetooth chooser methods. The renderer has no Node access. The app refuses external navigation, new windows, frames and generic permission requests. Bluetooth requires explicit device selection.

An Electron single-instance lock gives each data directory one owning process. Saves are serialized within that process before replacing the file.

Rider state and ride journals are stored as unencrypted JSON with owner-only permissions on platforms that support them. Back up the data folder privately while the app is closed. Usage analytics, remote fonts and account services are absent. Malformed data produces an error without replacing the original; failed saves leave the form available to retry.

`DROPPED_DATA_DIR` selects a separate data folder for tests or demonstrations. Keep test profiles synthetic and all test artifacts inside this private repository or private session storage.

## Check and package

```sh
npm run typecheck
npm run check:electron
npm run lint
npm run format:check
npm test
npm run test:coverage
npm run test:desktop
npm run test:performance
npm run test:package
npm run package
```

Use Node 22 and `npm ci` first. `npm test` runs the Vitest unit suite;
`npm run test:coverage` also prints a source coverage summary and writes HTML
and LCOV reports to `coverage/`. The report covers renderer and Electron source
in the unit process, not the separate desktop E2E runs; unexercised files are
included. Open `coverage/index.html` for line details.

`npm run package` produces an unpacked application in `release/`. The macOS build is unsigned for local development. Signing, notarization, installers, and automatic updates need a later release workflow.

### App icon

The app uses the selected **Ride day** artwork: a coral calendar with an ivory page and dark cyclist. `assets/icons/ride-day-source.png` preserves the approved original. Its SHA-256 is `1600f9e532f879d1204c19436bd9f436e4c6d52b3387f9e4562a95317747f95a`.

The derived 1024px PNG keeps the original transparent canvas and rounded corners. macOS packages use the multi-resolution ICNS; Windows embeds the ICO's 16, 24, 32, 48, 64, 128 and 256px frames. Linux windows use the PNG, which is bundled with the app. Development launches also set the macOS Dock icon. The artwork does not change the in-app palette or navigation.

Runtime PNG/ICO files are copied to the package's `resources/icons/` directory, outside the ASAR archive, so native icon loaders can read them directly.

The generated assets are committed, so normal builds need no image-processing tools. To regenerate them, use Python 3 with Pillow 11.3.0 and run `python3 scripts/generate-icons.py`. The script verifies the approved source hash before resizing; it preserves framing and colors without cropping or adding a background.

`npm run test:package` builds into the separate `release/icon-check/` directory, verifies the macOS bundle icon and Bluetooth usage descriptions or Windows executable icon resources, and exercises the production features in isolated packaged-app tests with synthetic devices and rider data. It leaves other bundles and rider data untouched.

The Electron E2E suite launches the production build with isolated synthetic rider data. It checks offline behavior and persistence by closing and reopening the desktop process. See [the coverage matrix](docs/testing.md) for exact coverage, performance measurement definitions, and manual review limits.

GitHub Actions runs on macOS, Ubuntu, and Windows for pull requests and pushes to `main`. It installs from the lockfile, runs ESLint, checks TypeScript and Electron syntax, verifies formatting, runs unit tests, builds, and exercises Electron. Linux also uploads the unit coverage report. Each platform packages the app and runs the isolated production cases. Coverage, failure screenshots/traces, axe reports, and performance measurements stay in Actions artifacts for seven days.

## Structure

`src/workouts.ts` owns the catalogue, shared zone definitions and fixed starter-workout pool, re-exported through `src/domain.ts`. The domain module handles validation, date math, plan generation and capacity checks. `src/storage.ts` adapts the desktop bridge or browser storage. React surfaces live in `src/`, while `electron/` owns the window, protocol, and persistence boundary. `e2e/` exercises the real desktop app. The original iOS repository is independent and unchanged.
