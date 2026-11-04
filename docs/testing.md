# Desktop coverage and review guide

All fixtures use synthetic riders in temporary, isolated data folders. The suite opens the production Electron app, writes through its preload/IPC bridge, and relaunches it to verify disk persistence.

## Coverage matrix

| Surface or boundary | Automated coverage                                                                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Onboarding          | Empty name, unavailable week, invalid FTP, all three steps, generated block, profile saved across an Electron restart                                                                                 |
| Calendar            | Previous/next week, Today, plan-start link, empty week, open scheduled workout                                                                                                                        |
| Scheduling          | Empty date, off day, daily limit, weekly limit, add ride, change workout/date/notes, cancel removal, confirmed removal                                                                                |
| Profile             | Keyboard navigation, editing name and weekly limit, saved preferences across restart, rebuild cancel, rebuild using new limits                                                                        |
| Workout details     | Library category filtering, search and empty results, exact interval count, watt targets from FTP, percentage targets without FTP                                                                     |
| Keyboard            | Command/Ctrl navigation shortcuts, Escape closes dialog, focus returns to opener, Tab stays within the ride editor                                                                                    |
| Resizing            | 900x700 Electron window, usable detail action, no document-level horizontal overflow                                                                                                                  |
| Offline             | Production reload, edit notes without network, close/relaunch and read the saved note                                                                                                                 |
| Storage failures    | Invalid saved state preserved; failed atomic replacement surfaces an error, retains the edit, and supports retry                                                                                      |
| Security boundary   | No renderer `require` or `process`, two-method bridge, oversized and unsupported writes rejected, untrusted window cannot read state, external navigation/new windows blocked, external fetch blocked |
| Content safety      | User-authored HTML-like notes render as literal text                                                                                                                                                  |
| Accessibility       | axe WCAG 2 A/AA and 2.1 A/AA rules across onboarding steps, calendar, scheduling dialog, profile and editor, library, workout detail, compact detail                                                  |
| Performance         | Cold process launch to visible heading and loaded fonts, library navigation, week navigation with 1,000 saved sessions                                                                                |
| Development entry   | Electron loads the Vite renderer with its CSP and advances through onboarding; packaged runs skip this development-only check                                                                         |

Domain tests additionally enumerate all 127 nonempty availability patterns at five time budgets. They check daily and weekly limits, reduced final-week volume, at most one demanding session, new-rider behavior, local date arithmetic, and interval-duration consistency.

## Commands

Use Node 22 and `npm ci`.

```sh
npm run test:desktop
npm run test:performance
```

For Linux without a display, use `xvfb-run --auto-servernum npm run test:desktop`. Run only the underlying suite after an existing production build with `npx playwright test`.

`DROPPED_EVIDENCE_DIR=/absolute/private/path` also copies named screenshots and performance metrics to a local evidence folder. This path must be private. Tests normally write to `test-results/` and `playwright-report/`, both ignored by Git. Failure traces contain rendered synthetic state; avoid adapting these fixtures to real rider information.

Set `DROPPED_EXECUTABLE` to an unpacked application's executable to run the same suite against a packaged build. On macOS this is `release/mac-arm64/Dropped.app/Contents/MacOS/Dropped` on Apple Silicon, or the corresponding x64 path.

## Accessibility scope

Axe scans the real Electron renderer using legacy mode because Electron cannot create the auxiliary page used by axe's default runner. The app has no frames. The reports retain both violations and incomplete checks so manual work remains visible.

Automation checks common contrast, semantic, and accessible-name problems. It does not establish complete WCAG compliance. Manual review remains necessary for VoiceOver/NVDA announcements, reading order, graph comprehension without vision, reduced motion, operating-system scaling, high-contrast mode, and longer translations. Current keyboard tests cover core navigation and dialog focus; they are not an exhaustive audit of every key combination.

## Security scope

The suite verifies representative IPC, CSP, and renderer-isolation boundaries. It does not prove complete application security. Review the protocol path handling, main-process message validation, dependency advisories, release signing, filesystem permissions, and malicious-data limits when changing those areas.

Production is offline. Browser development permits a loopback WebSocket for Vite, which is not a hosted service. Rider data is unencrypted on disk. This first release has no authentication, sensors, external links, or update channel.

## Performance method

Each performance run uses a fresh data folder and a 1,000-session fixture spread across 1,000 dates. The metrics file records the host platform and Electron version with:

- `startupMs`: process launch through first visible heading and font readiness.
- `navigationMs`: clicking the workout library through visibility of all nine workouts.
- `calendarMs`: returning to the calendar and advancing a week through visibility of seven sessions.

Measurements include Playwright input and assertion overhead. Run several times on the same machine for comparisons; a single value is not a percentile or a hardware-independent claim.

The current gates (15 seconds startup, 3 seconds navigation, 5 seconds calendar) are generous regression guards for shared CI machines. They are not product latency targets. Nightly performance reviews should inspect the JSON and compare repeated measurements before proposing changes. Dense same-day schedules, long-running memory growth, battery use, and low-end hardware remain manual or future benchmarks.

## CI and review

The private repository's Actions workflow runs on macOS, Linux, and Windows. Failure screenshots and traces, accessibility JSON, and performance JSON are retained for seven days. Independent reviewers should inspect the current PR head and its own checks; a passing earlier revision is insufficient. Signing and notarization are outside this development build.
