# Bluetooth devices and live readings

Open **Devices** (Command/Ctrl+4) and choose **Find trainer**. Select your trainer in the chooser, then connect it. Use **Find heart-rate source** to select a strap or watch. Both connections can remain active while you browse the calendar.

Every connection starts with your selection. **Change device** disconnects the previous source before searching; cancelling leaves that source disconnected. **Disconnect** ends that connection and clears its readings. After a dropout, **Retry search** asks you to select the device again. Closing or reloading the app ends both connections.

Readings stay in memory. Device names, identifiers and heart rate never enter rider-state storage or application logs. This milestone has no recording, cloud service, ANT+, ERG/resistance control, calibration, or firmware-update path. GATT notification subscriptions necessarily configure notifications; the app never writes a control-point characteristic.

## Supported paths

| Service                            | Measurement                        | Readings                                                                               |
| ---------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------- |
| Heart Rate `0x180D`                | Heart Rate Measurement `0x2A37`    | 8/16-bit bpm; optional fields are bounds-checked. Reported poor skin contact hides HR. |
| Cycling Power `0x1818`             | Cycling Power Measurement `0x2A63` | Signed watts, optional crank-derived cadence                                           |
| Cycling Speed and Cadence `0x1816` | CSC Measurement `0x2A5B`           | Crank-derived cadence; wheel revolutions are never treated as cadence                  |
| Fitness Machine `0x1826`           | Indoor Bike Data `0x2AD2`          | Signed watts and 0.5-rpm cadence when present                                          |

Discovery filters for these standard services. A device must advertise one of them to appear, then expose a notifying measurement to connect. A cadence-only device can connect, with power marked as unreported. Standard characteristics and notification properties are discovered after selection; firmware, marketing names, and a generic Bluetooth logo cannot establish support. Proprietary-only telemetry is unsupported. No undocumented Wahoo protocol is implemented.

Cycling Power takes precedence over FTMS power while fresh. Cadence prefers CSC, then Cycling Power crank data, then FTMS. A lower-priority source can supply a metric when the preferred source has never reported it or has gone stale. Embedded FTMS heart rate is discarded so it cannot overwrite the selected heart-rate source.

The UI updates at most four times per second. Each metric retains its own monotonic receipt timestamp. After five seconds without a valid update, the current number becomes `--` with a stale label. A connected device that has supplied no value is labeled **Not reported by device**. Zero watts and zero cadence remain valid values. For crank-based cadence, the first packet establishes a baseline; repeated fresh unchanged counters establish zero after three seconds. Packet silence never creates a zero. Timestamp and revolution rollover use unsigned 16-bit arithmetic; gaps of five seconds reset the baseline. Reset/out-of-order counters and rates above 300 rpm are discarded.

## Desktop requirements

macOS and Windows are the Bluetooth targets for this milestone. They require a Bluetooth Low Energy adapter, enabled Bluetooth, and system permission for Dropped. The macOS package contains both Bluetooth usage-description keys. The local macOS package remains unsigned, as before; release signing/notarization is separate work.

Linux packages continue to build and run the calendar/library. Linux physical Bluetooth is unsupported in this milestone because Electron/Chromium and BlueZ availability varies. The app detects missing Web Bluetooth or unavailable adapters and provides a recovery message. No experimental browser flags, sandbox changes, or permission bypasses are enabled. The ordinary browser preview directs you to the desktop app.

System permission must be granted by the user. On macOS, check **System Settings > Privacy & Security > Bluetooth** for the launched app; development runs may appear as Electron. On Windows, enable Bluetooth in **Settings > Bluetooth & devices**, confirm the adapter supports BLE and use its current vendor driver. Devices requiring a PIN or extra Windows/Linux pairing confirmation are unsupported; Electron's default rejects those requests. Fitness telemetry normally uses open GATT notification services.

## KICKR

[Wahoo documents Bluetooth support](https://support.wahoofitness.com/hc/en-us/articles/4409281095058-Device-Compatibility-for-Wahoo-smart-trainers-KICKR), but the exact generation and firmware determine telemetry capabilities. This app probes standard services, so FTMS and cadence are optional. If no compatible service appears, report your KICKR generation/firmware and the message shown here; proprietary support needs a documented protocol before implementation.

Power on the trainer, turn the pedals and bring it near the computer. Free existing Bluetooth connections when discovery or connection fails. [Wahoo's multiperipheral list](https://support.wahoofitness.com/hc/en-us/articles/360014828799-Which-Wahoo-products-offer-Multiperipheral-Bluetooth-connections) includes KICKR v4 (2018) with firmware 3.4.69 or newer and later versions; CORE needs firmware 1.0.11 or newer. Listed products support up to three peers, with only one app per peer. Older units can be limited to one Bluetooth peer. Start troubleshooting with all other trainer apps disconnected.

## Garmin strap and Fenix 7S

[Garmin's official Bluetooth broadcast list](https://support.garmin.com/en-SG/?faq=Zj1947s6pqAHzBCAhLhrC9) includes the **fenix 7 series**, which covers the Fenix 7S family. The list also includes HRM-Dual, HRM-Fit, HRM-Pro, HRM-Pro Plus, HRM 200 and HRM 600. **“Garmin HRM” alone does not identify a Bluetooth-compatible strap.** Check the exact model and its current manual. Newer straps can have secure/open modes; Garmin notes its broadcast HR path uses open connections.

Wear and wake the strap according to its manual. On the Fenix 7S, [Garmin's broadcast instructions](https://www8.garmin.com/manuals-apac/webhelp/fenix7series/EN-SG/GUID-B1DD1007-6861-41DF-8D6E-DB639A8624BB-1171.html) are: hold **MENU > Sensors & Accessories > Wrist Heart Rate > Broadcast Heart Rate**, then press **START**. Press **STOP** to end broadcast. Broadcast consumes watch battery.

Both sources can appear in the chooser. Select the one you want. Dropped subscribes to one HR source at a time; it removes the previous listener and disconnects that source before a switch. Official family-level Bluetooth support does not establish physical compatibility with this implementation.

## User-driven hardware check

Physical discovery is excluded from automation. This PR has **no physical-device verification**.

1. Note the computer OS, BLE adapter, exact Garmin strap model, and KICKR generation/firmware. Use a separate data directory for a private hardware check if preserving your working calendar is important. Keep rider data and screenshots private.
2. Launch the packaged app yourself and allow its Bluetooth prompt if you choose. Enable broadcast on the chosen Garmin source and free the trainer's connections in other apps.
3. Open Devices, choose the KICKR explicitly, then select your Garmin source. Confirm the displayed names and service labels. Turn the pedals and compare watts/cadence against a trusted display. Cadence may remain unreported on some trainers.
4. With the strap selected, enable watch broadcast, switch the HR source to the watch and confirm the displayed name and current bpm. The old source must disconnect. Switch back if desired.
5. Stop pedaling while keeping the trainer awake. Confirm a fresh reported zero or crank-derived coasting zero. Turn off or move the sensor out of range; confirm stale/missing readings within five seconds or a connection-lost message.
6. Retry by selecting the device again. Cancel a scan and repeat it. Deny a system prompt once if you wish to check the recovery path, then restore permission yourself in OS settings.
7. Disconnect both sources and stop watch broadcast. Record which service path worked, any missing metrics and the exact device/firmware/OS combination. These checks must never issue resistance, simulation, calibration or control-point writes.

## Boundary and verification

Electron 39's [`select-bluetooth-device` event](https://github.com/electron/electron/blob/v39.8.10/shell/browser/lib/bluetooth_chooser.cc) is the Bluetooth authorization boundary. Its default selects the first device, so every event is prevented. A trusted top-frame IPC call opens a 30-second chooser; only an ID from its latest bounded list can settle its callback. Token checks reject unknown/stale IDs. Cancel, navigation, reload, window close and renderer loss clear pending callbacks. The renderer exposes no raw IPC, device grants are not persisted, and generic permission request/check handlers still deny everything. CSP blocks frames and keeps all previous restrictions.

Unit tests cover packet flags, optional field lengths, malformed packets, signed and zero readings, rollover, stall behavior, source arbitration, cancellation and late events. Electron tests install a synthetic `navigator.bluetooth` **from the test harness before renderer startup** and send simulated device lists through the real main-process chooser. The production bundle has no simulator toggle or transport injection. Tests exercise explicit selection, cancellation, denial, missing/busy devices, concurrent sources, switches, stale values, dropout/reconnect, local-data preservation, the IPC boundary and accessibility. Fake write methods fail if called. Packaged smoke runs those same simulated tests on each CI platform and checks the macOS usage-description keys.

Simulation covers the app, parsers and chooser integration. It does not cover OS permission dialogs, adapter drivers, RF discovery, actual GATT behavior, or a specific trainer/strap/watch. Electron 39.8.10 does not expose the CDP `BluetoothEmulation.enable` command, so the real Chromium Bluetooth request/notification pipeline still requires the user-driven hardware check.

## Protocol references

- [Bluetooth SIG assigned service UUIDs](https://bitbucket.org/bluetooth-SIG/public/src/main/assigned_numbers/uuids/service_uuids.yaml) and [characteristic UUIDs](https://bitbucket.org/bluetooth-SIG/public/src/main/assigned_numbers/uuids/characteristic_uuids.yaml).
- [SIG Heart Rate Measurement definition](https://bitbucket.org/bluetooth-SIG/public/src/main/gss/org.bluetooth.characteristic.heart_rate_measurement.yaml) and [Heart Rate Service](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/HRS_v1.0/out/en/index-en.html).
- [SIG Cycling Power Measurement definition](https://bitbucket.org/bluetooth-SIG/public/src/main/gss/org.bluetooth.characteristic.cycling_power_measurement.yaml).
- [Cycling Speed and Cadence Service](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/CSCS_v1.0/out/en/index-en.html), especially crank event timing at 1/1024 second.
- [SIG Indoor Bike Data definition](https://bitbucket.org/bluetooth-SIG/public/src/main/gss/org.bluetooth.characteristic.indoor_bike_data.yaml). Bit 1 is average speed; bit 2 is instantaneous cadence. Current SIG data uses one resistance byte. The [older SIG XML mirror](https://github.com/oesmith/gatt-xml/blob/master/org.bluetooth.characteristic.indoor_bike_data.xml) uses two bytes and contains swapped bit labels. The parser follows current SIG flags and accepts either resistance width only when the exact flag-derived length matches, rejecting other lengths. Resistance is consumed solely to locate the following telemetry fields.
- [Electron device access guidance](https://www.electronjs.org/docs/latest/tutorial/devices) and [Electron 39 pairing behavior](https://github.com/electron/electron/blob/v39.8.10/docs/api/session.md#sessetbluetoothpairinghandlerhandler-windows-linux).
