# ERG trainer control

Implementation status: ERG is integrated into the workout player. Connect a
compatible trainer on Devices, start a workout, then choose **Prepare ERG**.
Preparation checks capabilities without changing resistance. Review the ceiling
and takeover consent before choosing **Enable ERG**. Production App coverage uses
simulated GATT devices; physical KICKR behavior remains unverified.

## Protocol and hardware limits

Dropped uses Bluetooth Fitness Machine Service (FTMS), service `0x1826`.
The implementation follows [Bluetooth SIG FTMS 1.0.1](https://www.bluetooth.com/specifications/specs/html/?src=ftms-v1-0-1_1756429637/FTMS_v1.0.1/out/en/index-en.html), especially sections 4.3, 4.14, 4.16 and 4.17.

The selected trainer must expose:

| Characteristic                         | Requirement                                                            |
| -------------------------------------- | ---------------------------------------------------------------------- |
| Fitness Machine Feature `0x2ACC`       | Readable; target-setting bit 3 advertises power control                |
| Supported Power Range `0x2AD8`         | Readable; valid signed minimum/maximum and unsigned increment in watts |
| Fitness Machine Control Point `0x2AD9` | Write with response and indications                                    |
| Fitness Machine Status `0x2ADA`        | Notifications, including control-permission loss                       |

The production adapter also verifies a notifying Indoor Bike Data (`0x2AD2`)
characteristic on the selected FTMS service to avoid issuing Start to another
kind of fitness machine.

Power increments above 25 W and minimum powers above 50 W are unsupported by the conservative starting ramp. Fresh trainer power and cadence are required throughout control.

The name "KICKR" alone cannot establish compatibility. Wahoo's [KICKR v4 release notes](https://support.wahoofitness.com/hc/en-us/articles/360000219840-KICKR-v4-2018-Firmware-Release-Notes) identify firmware 3.5.1 as the addition of FTMS support. Other generations and firmware must pass discovery and capability checks. Proprietary Wahoo commands, ANT+, calibration and firmware changes are outside this feature. The user's exact KICKR generation and firmware remain physically unverified.

Wahoo's [ERG guide](https://support.wahoofitness.com/hc/en-us/articles/4402565516946-A-Guide-to-using-ERG-mode) explains how falling cadence causes increasing resistance and advises stopping pedaling if ERG locks down. Hardware response times vary; the guide gives roughly 3 to 5 seconds for some higher-end trainers.

## Consent and limits

Connecting for telemetry sends no trainer-control commands. The rider must select a ceiling, acknowledge that Dropped may take control from another app or device, and choose **Enable ERG**. Consent is consumed by that attempt and is never persisted. A running workout with captured FTP, fresh power and cadence at least 50 rpm is required.

The app's ceiling range is 50 to 600 W. These product guardrails do not establish an individual rider's safe workload. A target outside the trainer's supported range or above the rider's ceiling disarms control with a visible reason. Targets are quantized downward to the advertised increment.

Control begins with Request Control (`00`), then a target of at most 50 W (`05`, signed little-endian watts), then Start (`07`). Subsequent increases are limited to 25 W per second; decreases apply as soon as the outstanding procedure finishes. Latest workout targets replace superseded targets rather than building a backlog. Routine interval transitions remain armed and use this ramp.

## Disengagement and uncertainty

**Disengage ERG** clears the armed state synchronously. An already-submitted command may still complete. Reset (`01`) is the next procedure after that command's response. FTMS Reset restores the trainer's defaults and relinquishes control permission. It does not specify zero physical resistance. The app displays reset acknowledgement only after both the GATT write and matching successful result indication.

Pause, skip, stop, finish, cancellation, a changed workout, stale power/cadence, cadence below 50 rpm and a stale player heartbeat all disarm control. Freshness expires at 3 seconds, checked every 250 ms and before control operations. Resuming requires explicit consent again. Disconnects invalidate the connection-scoped channel; reconnecting never re-arms or resends a target.

Any external mode/target change or control-permission-loss status retires control for that connection. Dropped does not compete to regain ownership.

Only one FTMS procedure runs at a time. Each procedure has a 3-second application deadline covering the write and indication. Write failures, timeouts and malformed/mismatched responses retire the channel. The app then cannot safely send a reset because the previous procedure's outcome is unknown. A failed reset remains **unconfirmed**. Stop pedaling if resistance feels wrong; wait for the trainer and use its documented manual recovery procedure before reconnecting.

An application watchdog cannot run during renderer freezes, OS sleep, application termination or power loss. Bluetooth disconnection is not proof of resistance release. Hardware response and the rider's physical override remain essential. No production software claim here substitutes for physical verification.

## Integration boundary

The Bluetooth owner retains the selected device, connection and permissions. `DeviceController.openTrainerControl(): Promise<FtmsPort>` prepares one exclusive control session on the already-connected trainer. It reads capability bytes and subscribes to control/status indications within a five-second discovery deadline. Acquisition sends no control commands and never pairs or connects a second time. Raw GATT stays private.

The port exposes opaque `id`, copied `feature` and `powerRange` values, `isCurrent()`, `writeControl(bytes)`, `onControl(listener)`, `onStatus(listener)`, `onInvalidated(listener)`, `retire()` and `close()`. Each subscription returns an unsubscribe function. `writeControl` accepts only validated request-control, set-power, start and reset packets with response/status listeners installed. It submits the GATT write synchronously; the ERG channel owns procedure serialization and result handling. Use `new ErgController(port)` and render `ErgControls` with that controller. Surface rejected acquisition promises to the rider.

Every operation is bound to the exact selected connection attempt and its exclusive lease. Manual disconnect, source replacement, device dropout and app teardown invalidate the lease synchronously. An old port cannot write to or close its replacement. `ErgController.dispose()` disarms and attempts reset before closing its port. A normal port close removes only its control/status listeners and leaves telemetry connected; it does not itself reset resistance. Notifications remain enabled on the shared connection until disconnect, avoiding a delayed unsubscribe that could affect a successor lease.

Discovery failure or any ambiguous command outcome retires control for the entire connection attempt. Closing and reopening a controller cannot bypass that requirement; reconnect is required. Reconnection creates fresh unarmed state with new consent. Capabilities and control ownership are never stored with rider data.

`TrainerControl` takes `{ player: PlayerController, devices: DeviceController, ref?: Ref<TrainerControlHandle> }`. App mounts it persistently with its shared controller instances, hides its surface away from the workout page, and calls `ref.current?.disengage(reason)` synchronously before route changes, including keyboard shortcuts. It renders a separate **Prepare ERG** action followed by the ceiling/consent controls. Acquisition errors remain visible. Cancellation ignores late discovery results and closes their lease without writing.

The binding feeds `ErgInput` from the settled player snapshot with running/paused/ended lifecycle, execution ID, monotonic heartbeat, the current watt target and fresh trainer readings. A skipped interval increments `skipSequence`. Player events synchronously disengage on pause, skip and end; intermediate interval-ended snapshots never submit targets. App navigation must call `disengage()` before changing surfaces. Disposal immediately disables targets and keeps the response listener until the reset attempt settles.

A restored workout stays paused at its durable saved position. On observing recovery, the binding calls `DeviceController.requireTrainerReconnect()` to retire the selected attempt's control lease while preserving telemetry. This requirement survives component remount after Resume; closing and reopening a controller cannot bypass it. A fresh connection, explicit workout Resume and separate ERG consent are required. The binding never replays control events or recreates a lease automatically.

## Automated coverage

`e2e/erg-production.spec.ts` runs the built App with its production Electron bridge
and isolated rider/recording files. Its synthetic GATT replacement never calls the
browser's real Bluetooth object. Five real-clock cases cover separate preparation
and consent, pause/skip/finish, all six navigation destinations and four page
shortcuts, navigation during an outstanding power command, connection loss during
reset, cadence drop, and durable restart with paused recovery. Reconnecting and
resuming leave control off until the rider consents again. Connection counts
verify that preparation and navigation share the selected GATT connection.

Six additional isolated Electron scenarios run `TrainerControl`, the player,
Bluetooth controller and FTMS adapter together. They cover stale telemetry,
external control loss, connection replacement, held responses and recovery
without requiring persistent storage.

Focused unit regressions also cover discovery timeout, malformed capabilities,
closed/replaced leases, command retirement across remount, the exact outgoing-target
interval-boundary race and the restore/Resume/remount reconnect requirement.
Run `npm run build` followed by
`npx playwright test e2e/erg-production.spec.ts e2e/erg.spec.ts` on a supported
Node version. These checks use synthetic trainers; physical response remains a
separate verification boundary.

## User-present physical verification

All automated tests use simulated transports and synthetic values. No physical trainer commands have been sent during implementation.

Before any physical test, obtain explicit approval for that single bounded test from the rider who is present at the bike. Record model, firmware, app build, advertised range and Bluetooth capability results privately. Ask the rider to close other controlling apps, choose a comfortable gear and confirm a reachable manual override. Keep approval tied to the exact power ceiling, duration and actions. Do not autonomously start a test.

Use an initial ceiling of **100 W or lower**, a **maximum two-minute duration**, and targets agreed with the rider. Confirm those bounds suit the rider before proceeding. The observer must be able to stop the test immediately. Abort on unexpected resistance, discomfort, delayed commands or ambiguous UI.

| Check                                               | Expected observation                                                                                             |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Connect without opting in                           | Telemetry only; no resistance command                                                                            |
| Consent and enable at steady cadence above 50 rpm   | Request/target/start acknowledgements; initial target at most 50 W; increases at most 25 W each second           |
| Manual override during an increase                  | Armed indicator clears immediately; new targets stop; reset acknowledgement is distinct from observed resistance |
| Pause while riding                                  | Targets cease, reset is attempted, and resume remains disarmed                                                   |
| Skip and stop/finish                                | Disarm before another interval target; explicit opt-in required                                                  |
| Brief cadence drop below 50 rpm                     | Disarm and reset attempt; recovery does not re-arm                                                               |
| Simulated stale input                               | Stop sending test telemetry while connection remains; disarm within the 3-second threshold plus timer scheduling |
| User-approved connection loss                       | Armed state clears; release remains unknown; reconnect alone sends no commands                                   |
| User-approved connection loss during a target/reset | No success claim for the unresolved command; no replay after reconnect                                           |
| Another controller takes ownership                  | Permission-loss status stops Dropped control without a retry                                                     |

Connection-loss and second-controller checks need their own explicit approval because they can leave resistance applied. Prefer the simulated tests first. Keep physical evidence private and distinguish protocol acknowledgement from the rider's observation. Record any unsupported characteristic, refused command and physical recovery behavior. This matrix remains unverified on physical hardware.
