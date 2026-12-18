# Desktop coverage and review guide

All fixtures use synthetic riders in temporary, isolated data folders. The main desktop suite opens the production Electron app, writes through its preload/IPC bridge, and relaunches it to verify disk persistence. The player component suite uses a separate Electron fixture described below.

## Coverage matrix

| Surface or boundary | Automated coverage                                                                                                                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Onboarding          | Empty name, unavailable week, invalid FTP, all three steps, generated block, profile saved across an Electron restart                                                                                                                                                                       |
| Calendar            | Previous/next week, Today, plan-start link, empty week, open scheduled workout                                                                                                                                                                                                              |
| Scheduling          | Empty date, off day, daily limit, weekly limit, add ride, change workout/date/notes, cancel removal, confirmed removal                                                                                                                                                                      |
| Profile             | Keyboard navigation, editing name and weekly limit, saved preferences across restart, rebuild cancel, rebuild using new limits                                                                                                                                                              |
| Workout details     | Library filters/search, interval count, watt and percentage targets; changing a scheduled workout immediately updates heading, duration, effort and chart, and reopens the editor with the saved choice                                                                                     |
| Keyboard            | Command/Ctrl navigation shortcuts, Escape closes dialog, focus returns to opener, Tab stays within the ride editor                                                                                                                                                                          |
| Resizing            | 900x700 and minimum 900x650 outer Electron windows, usable detail action, no document-level horizontal overflow; keyboard access to the scrolling sidebar footer and navigation                                                                                                             |
| Offline             | Production reload and edits without network; assert the edited ride by ID on disk before and after restart, compare IPC state, and reopen that same calendar date                                                                                                                           |
| Multiple launches   | A second process exits while the owner restores its window, retains unsaved profile input and preserves confirmed notes through the next save; macOS reopens a closed window                                                                                                                |
| Storage failures    | Invalid saved state preserved; failed atomic replacement surfaces an error, retains the edit, and supports retry                                                                                                                                                                            |
| Security boundary   | No renderer Node globals, exact state/chooser bridge method allowlist, invalid writes rejected, untrusted window denied, external navigation/new windows blocked; an online renderer emits a `connect-src` violation for a fixture reachable through both Node and Electron's network stack |
| Bluetooth           | Synthetic transport through the real Electron chooser; explicit selection/cancel, concurrent trainer/HR, switching HR, stale values/zero, dropout/retry, denied/unavailable/busy/unsupported states, no control writes, unchanged rider file, accessibility and compact layout              |
| Content safety      | User-authored HTML-like notes render as literal text                                                                                                                                                                                                                                        |
| Accessibility       | axe WCAG 2 A/AA and 2.1 A/AA scans across main surfaces and minimum-height detail; computed contrast for secondary text, actions, hover/selected states, input borders, chart fills and keyboard focus                                                                                      |
| Performance         | Cold process launch to visible heading and loaded fonts, library navigation, week navigation with 1,000 saved sessions                                                                                                                                                                      |
| Development entry   | Electron loads the Vite renderer with its CSP and advances through onboarding; packaged runs skip this development-only check                                                                                                                                                               |
| App icon            | Development and packaged launches load the selected artwork; packaged PNG/ICO hashes match the committed assets, PNG is 1024px with transparent corners and the source's center alpha of 254, and the platform runtime icon decodes successfully                                            |

Domain tests additionally enumerate all 127 nonempty availability patterns at five time budgets. They check daily and weekly limits, reduced final-week volume, at most one demanding session, new-rider behavior and selection from the original starter pool. Catalogue checks cover 60 unique IDs, names and numeric interval recipes, independently listed duration totals, finite positive blocks, zone-appropriate main work, progressive warm-ups for demanding rides, duration variety within every zone, and compatibility with all nine original prescriptions.

Expanded-library E2E cases exercise every category and count, combined duration and purpose searches, an empty result and reset, and retained filters after details. They compare every card duration with its validated recipe. A 900x650 case checks that the zone controls remain reachable without document overflow. An offline case loads all original saved IDs, schedules VO2 work, edits it to Threshold, verifies disk persistence across restart, and checks above-FTP chart bounds, percentage targets, effort cues and watt targets with optional FTP. Named screenshots use only synthetic rider data.

## Plan builder coverage

`src/planning.test.ts` checks sparse and dense availability across experience levels, recent workloads and 0.5-15-hour ceilings. It verifies exact per-day/per-week limits, gradual volume ceilings, recovery weeks, intensity suitability, date/event conflicts, year/DST boundaries and demanding-day spacing across block boundaries. Application cases retain existing rides and notes, count saved snapshot prescriptions, reject stale or modified previews and prevent duplicate application or calendar overflow. Existing starter/library tests continue to run unchanged.

`npx playwright test e2e/planning.spec.ts` exercises the real `PlanBuilder` component in a hidden, isolated Electron fixture served by Vite on loopback. It covers create/preview/confirmation/apply, local persistence across a renderer reload, protected manual rides, calendar changes while previewing, failed saves and retry, keyboard controls, a 900x650 layout and axe scans. It writes named screenshots to the private `DROPPED_EVIDENCE_DIR` when configured. The fixture has its own synthetic data directory, storage key and test controls; it never opens the live application data.

`npx playwright test e2e/planning-production.spec.ts` exercises **Build a plan** in the production Electron app and writes through its preload/IPC bridge. It verifies preview confirmation, append-only application, a full process restart retaining v2 plan metadata and personal prescriptions, failed disk writes with a single retry, and preservation of unrelated rider collections. Calendar cases use block availability that differs from saved profile preferences, reject daily/weekly overload and protect recovery weeks. A second overlapping plan cannot weaken an existing block's limits. Production preview and calendar surfaces receive axe scans; screenshots stay in the private evidence directory.

Two integration regressions cover authoritative saves and block boundaries. An external calendar change after preview forces a fresh preview and preserves the external notes/profile changes on retry. Adding a demanding ride just outside a block revalidates nearby preserved manual rides inside its weeks, even when they are absent from the plan's generated membership list.

The canonical v2 unit cases count personal snapshots after their original library entry is deleted, reject missing/mismatched snapshots and detect snapshot-only changes after preview. Interval intensity determines demanding-day spacing even when a personal category label is misleading. These checks cover app behavior; clinical safety and individualized training effectiveness remain outside their scope.

## Player component coverage

`src/player/` owns execution and its controlled UI. Its clock counts elapsed `performance.now()` time while running. Delayed observations up to five seconds cross interval boundaries at their exact elapsed positions. Longer gaps, a backwards monotonic clock, or a wall/monotonic delta difference over two seconds pause at the last observation and credit none of the gap. This conservative policy covers platforms where the monotonic clock stops during sleep. Timely observations continue across app-page navigation. Paused and skipped time never counts as completed work.

Unit tests cover interval boundaries, pause/resume, skip/finish/cancel, optional FTP, telemetry expiry, immutable prescriptions, and ordered event delivery. Recovery tests serialize unfinished checkpoints and restore them paused with the original identity and event sequence. They verify downtime exclusion, no replay at interval boundaries, rejection of terminal/corrupt checkpoints, and explicit resume. Recording owns durable files and the recovery offer; these tests exercise the player side of that boundary.

`e2e/player.spec.ts` mounts the production player component and hook in an isolated Electron fixture served over loopback. It checks keyboard controls, navigation while timing continues, suspended timers, paused recovery with explicit resume, missing FTP, stale/disconnected readings, and axe at 1440x960 and 900x650 renderer sizes. The fixture labels every screenshot **SIMULATED MEASUREMENTS** and never connects to sensors. Its pages and temporary data directories remain separate from the production app. Run it with `npx playwright test e2e/player.spec.ts`.

`e2e/player-production.spec.ts` launches the production App and uses its real rider-state and ride-journal IPC. It verifies stable scheduled snapshots, navigation while timing continues, pause exclusion, skipped and aborted results, explicit paused recovery across process restart, and a real journal-write failure followed by retry. Selected synthetic trainer/HR readings expire in the UI; the telemetry scenario checks zero trainer writes and axe at both supported desktop sizes. Private screenshots carry **SIMULATED MEASUREMENTS**.

The App owns one device controller and keeps trainer control mounted across routes. Every page-navigation path disengages ERG before changing the page; prepare and enable require separate actions. The synthetic ERG suite exercises the real adapter and player binding. Real sleep/wake on each OS, physical sensor timing, resistance behavior, and screen-reader announcements require manual review.

## Commands

Use Node 22 and `npm ci`.

```sh
npm run test:desktop
npm run test:performance
npm run test:package
```

For Linux without a display, use `xvfb-run --auto-servernum npm run test:desktop`. Run only the underlying suite after an existing production build with `npx playwright test`.

The duplicate-launch helper obtains the executable from Electron's `process.execPath`; Playwright's parent process can be a shell on Windows. Both Linux test processes use Playwright's `--no-sandbox` launch setting because the hosted runner does not configure Chromium's SUID helper. This flag is confined to the E2E harness. Production window settings remain sandboxed, and these Linux runs do not establish OS-level sandbox coverage.

`DROPPED_EVIDENCE_DIR=/absolute/private/path` also copies named screenshots and performance metrics to a local evidence folder. This path must be private. Tests normally write to `test-results/` and `playwright-report/`, both ignored by Git. Failure traces contain rendered synthetic state; avoid adapting these fixtures to real rider information.

Set `DROPPED_EXECUTABLE` to an unpacked application's executable to run the same suite against a packaged build. On macOS this is `release/mac-arm64/Dropped.app/Contents/MacOS/Dropped` on Apple Silicon, or the corresponding x64 path.

`npm run test:package` builds the current platform into `release/icon-check/`, with publishing disabled. On macOS it reads `CFBundleIconFile` through `plutil` and compares the referenced ICNS to the committed file. On Windows it parses PE resources and checks that one icon group contains every approved ICO frame with matching dimensions and bytes. Linux's unpacked target has no installer or desktop-entry integration; its window icon is loaded from the bundled PNG. All platforms then launch the packaged executable for icon, synthetic Bluetooth and production feature cases, including ride persistence, player recovery, planner/customization, adaptation consent and synthetic ERG. Separate evidence stays under `test-results/packaged/` and `playwright-report/packaged/`. The macOS check also verifies both Bluetooth usage-description keys.

The icon case attaches the PNG and its measured properties. Native OS icon caching, Dock/taskbar appearance at different display scales, and installed Linux desktop entries still require manual review. The approved artwork's transparent margin is preserved when generating smaller representations.

Windows PE icon groups encode a 256px dimension as zero. The package check normalizes that sentinel while retaining the exact frame count and byte comparisons. `npm run test:package-icons` round-trips the approved ICO through PE resources on any host and checks that missing frames, altered dimensions and changed payloads still fail. These cases also run at the start of `npm run test:package`.

On a shared desktop, run with `DROPPED_BACKGROUND_TESTS=1` to avoid taking keyboard focus from the user. This mode requires an explicit `DROPPED_DATA_DIR`, which the test harness supplies. Initial windows stay hidden; the duplicate-launch case shows its window without activating it. CI leaves this option unset to exercise normal window activation. Background-mode timing measurements should be compared only with other background-mode runs.

## Accessibility scope

Axe scans the real Electron renderer using legacy mode because Electron cannot create the auxiliary page used by axe's default runner. The app has no frames. The reports retain both violations and incomplete checks so manual work remains visible.

Automation checks common contrast, semantic, and accessible-name problems. It does not establish complete WCAG compliance. Manual review remains necessary for VoiceOver/NVDA announcements, reading order, graph comprehension without vision, reduced motion, operating-system scaling, high-contrast mode, and longer translations. Current keyboard tests cover core navigation and dialog focus; they are not an exhaustive audit of every key combination.

Validation field associations are behind the default-off `VITE_ACCESSIBLE_VALIDATION_PILOT` flag for the owner-only pilot. Schedule conflicts remain form-level warnings because they can be caused by either the selected workout or its date. Run `VITE_ACCESSIBLE_VALIDATION_PILOT=true npm run build`, then `VITE_ACCESSIBLE_VALIDATION_PILOT=true npx playwright test e2e/desktop.spec.ts --grep "validation pilot"` to verify focus, field descriptions, form-level schedule conflicts and clearing after correction.

Computed contrast reports retain the rendered colors and each measured ratio. Text checks require at least 4.5:1; control borders, selected indicators, chart fills and focus outlines require 3:1. Hover checks run with reduced motion so they measure the final state. The offline restart case retains synthetic pre-restart state and its first-process trace to distinguish persistence failures from reopening the wrong calendar item.

The offline restart case delays its fixture's main-process write by 250ms, then waits for the editor to close and the detail page's saved-note paragraph before reading disk or exiting. A Windows trace showed that the previous unscoped text locator matched the textarea while the save was still pending. A visible edit is insufficient evidence of a completed save.

Minimum-height checks record every edge of the focused sidebar control against the sidebar and viewport, allowing at most one CSS pixel of scroll-offset rounding. Contrast scans and keyboard navigation run after those bounds assertions.

## Security scope

The suite verifies representative IPC, CSP, and renderer-isolation boundaries. It does not prove complete application security. Review the protocol path handling, main-process message validation, dependency advisories, release signing, filesystem permissions, and malicious-data limits when changing those areas.

Production is offline. Browser development permits a loopback WebSocket for Vite, which is not a hosted service. Rider data is unencrypted on disk. Bluetooth telemetry stays in memory; generic permissions remain denied. This release has no authentication, external links or update channel. [Bluetooth coverage and hardware-check steps](bluetooth.md) distinguish synthetic transport coverage from unverified physical devices and OS permission flows.

## Performance method

Each performance run uses a fresh data folder and a 1,000-session fixture spread across 1,000 dates. The metrics file records the host platform and Electron version, startup time, and navigation/calendar timings for the same workload with renderer CPU throttling disabled and enabled at a four-times slowdown using Playwright CDP:

- `startupMs`: process launch through first visible heading and font readiness, before the CDP throttle is applied.
- `cpuThrottleRate`: the enabled renderer CPU slowdown rate (`4`); the unthrottled run uses rate `1`.
- `unthrottled` and `throttled`: each has `navigationMs` (clicking the workout library through rendering all 60 workout cards) and `calendarMs` (returning to the calendar and advancing a week through visibility of seven sessions).

Measurements include Playwright input and assertion overhead. Throttled timings are informational and have no CI thresholds. Run several times on the same machine for comparisons; a single value is not a percentile or a hardware-independent claim.

The current gates (15 seconds startup, 3 seconds navigation, 5 seconds calendar) are generous regression guards for shared CI machines. They are not product latency targets. Nightly performance reviews should inspect the JSON and compare repeated measurements before proposing changes. Dense same-day schedules, long-running memory growth, battery use, and low-end hardware remain manual or future benchmarks.

## CI and review

The private repository's Actions workflow runs on macOS, Linux, and Windows. Failure screenshots and traces, accessibility JSON, and performance JSON are retained for seven days. Independent reviewers should inspect the current PR head and its own checks; a passing earlier revision is insufficient. Signing and notarization are outside this development build.
