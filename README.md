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

The development server binds to `127.0.0.1:5173`. The Electron process and server stop together. The built app uses its own local `dropped://app/` protocol and runs without a server or internet connection.

`npm run dev:web` opens the reusable renderer through Vite. Browser preview data is stored in that browser's local storage and is separate from desktop data.

If a recent npm version requests installation-script approval, approve Electron and esbuild with `npm approve-scripts electron esbuild`, then run `npm rebuild electron esbuild`. Node 26 was observed to exit early while extracting the Electron archive; use Node 22 for installation and development.

## What works

- Onboarding collects a name, riding goal, experience, weekly limit, and daily availability. FTP is optional.
- The calendar shows one week at a time with previous/next controls, a today shortcut, and a link to the starter block. Add, reschedule, change, or remove a planned ride. Notes are saved with each ride.
- An editable profile keeps rider preferences consistent across the app. Existing rides stay in place when a profile changes; overbooked weeks are flagged.
- The library contains nine starter workouts with category filters and search. Details show interval lengths, FTP percentages, optional watt targets, and perceived-effort guidance.

Use **Command+1/2/3** on macOS or **Ctrl+1/2/3** on Windows/Linux for the calendar, library, and profile. Dialogs contain keyboard focus, close with Escape, and return focus to their opener. The desktop window supports resizing down to 900 by 650; the calendar scrolls horizontally when needed.

The sidebar scrolls within compact windows so the rider-profile control stays reachable. Launching another instance with the same data directory brings the existing window forward and preserves unfinished edits. Quit the running app before switching between development and packaged builds.

## How the starter plan works

The plan begins on the next Monday, or today when today is Monday, and covers four weeks. Each week is capped by both the weekly limit and each day's available minutes. Only whole workouts that fit are selected, so some time can remain unused.

Most riding is easy endurance. Regular or experienced riders pursuing endurance or climbing receive up to one tempo session per week when at least three days are available. New riders and consistency-focused riders start with easy sessions. The final week uses at most 75% of the available weekly budget and has no tempo sessions. With very limited availability, that final week can contain no workout because the shortest starter workout is 30 minutes.

These are deterministic starting rules. Goal and time inputs are used directly; FTP changes displayed power targets. There is no adaptive AI, readiness scoring, ride recording, or medical guidance. Calendar items are planned sessions, not completed rides or measured performance. The easy-time breakdown includes warm-ups and recoveries.

Scheduling rejects rides that exceed the current daily or weekly limit. Update the profile to change a limit. **Rebuild starter plan** asks for confirmation before replacing the entire calendar, including custom rides and notes.

## Local data and privacy

Desktop state is an atomically replaced `rider-state.json` file under Electron's per-user `userData` directory (normally `~/Library/Application Support/Dropped` on macOS). The renderer receives only `read` and `write` methods through a sandboxed, context-isolated preload bridge. It has no Node access. The app refuses external navigation, new windows, and permission requests.

An Electron single-instance lock gives each data directory one owning process. Saves are serialized within that process before replacing the file.

The file contains the rider profile and scheduled workouts in plain JSON, with owner-only permissions on platforms that support them. It is not encrypted. Back it up privately while the app is closed. No telemetry, third-party assets, remote fonts, or account services are used. Malformed data produces an error without replacing the original; failed saves leave the form available to retry.

`DROPPED_DATA_DIR` selects a separate data folder for tests or demonstrations. Keep test profiles synthetic and all test artifacts inside this private repository or private session storage.

## Check and package

```sh
npm run typecheck
npm run check:electron
npm run format:check
npm test
npm run test:desktop
npm run test:performance
npm run test:package
npm run package
```

`npm run package` produces an unpacked application in `release/`. The macOS build is unsigned for local development. Signing, notarization, installers, and automatic updates need a later release workflow.

### App icon

The app uses the selected **Ride day** artwork: a coral calendar with an ivory page and dark cyclist. `assets/icons/ride-day-source.png` preserves the approved original. Its SHA-256 is `1600f9e532f879d1204c19436bd9f436e4c6d52b3387f9e4562a95317747f95a`.

The derived 1024px PNG keeps the original transparent canvas and rounded corners. macOS packages use the multi-resolution ICNS; Windows embeds the ICO's 16, 24, 32, 48, 64, 128 and 256px frames. Linux windows use the PNG, which is bundled with the app. Development launches also set the macOS Dock icon. The artwork does not change the in-app palette or navigation.

Runtime PNG/ICO files are copied to the package's `resources/icons/` directory, outside the ASAR archive, so native icon loaders can read them directly.

The generated assets are committed, so normal builds need no image-processing tools. To regenerate them, use Python 3 with Pillow 11.3.0 and run `python3 scripts/generate-icons.py`. The script verifies the approved source hash before resizing; it preserves framing and colors without cropping or adding a background.

`npm run test:package` builds into the separate `release/icon-check/` directory, verifies the macOS bundle icon or Windows executable icon resources, and launches an isolated packaged-app icon smoke test. It leaves other bundles and rider data untouched.

The Electron E2E suite launches the production build with isolated synthetic rider data. It checks offline behavior and persistence by closing and reopening the desktop process. See [the coverage matrix](docs/testing.md) for exact coverage, performance measurement definitions, and manual review limits.

GitHub Actions runs on macOS, Ubuntu, and Windows for pull requests and pushes to `main`. It installs from the lockfile, checks TypeScript and Electron syntax, verifies formatting, runs domain tests, builds, and exercises Electron. Each platform also packages the app and runs the icon smoke test. Failure screenshots/traces, axe reports, and performance measurements stay in private Actions artifacts for seven days.

## Structure

`src/domain.ts` owns validation, workouts, date math, plan generation, and capacity checks. `src/storage.ts` adapts the desktop bridge or browser storage. React surfaces live in `src/`, while `electron/` owns the window, protocol, and persistence boundary. `e2e/` exercises the real desktop app. The original iOS repository is independent and unchanged.
