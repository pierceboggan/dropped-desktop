import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Bluetooth, HeartPulse, Radio, Zap } from 'lucide-react';
import { Modal } from './components';
import {
  DeviceController,
  type DeviceRole,
  type DeviceState,
  type Reading,
} from './bluetooth/controller';
import { STALE_MS } from './bluetooth/protocol';

export function useDevices() {
  const [controller] = useState(
    () => new DeviceController(navigator.bluetooth, window.dropped?.bluetooth),
  );
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  useEffect(() => {
    controller.start();
    const timer = setInterval(() => controller.tick(), 250);
    return () => {
      clearInterval(timer);
      controller.stop();
    };
  }, [controller]);
  return { controller, snapshot };
}
function Metric({
  label,
  unit,
  reading,
  device,
  now,
}: {
  label: string;
  unit: string;
  reading?: Reading;
  device: DeviceState;
  now: number;
}) {
  const live =
    device.status === 'connected' && reading && now - reading.at < STALE_MS;
  const waiting =
    device.connectedAt !== undefined && now - device.connectedAt < STALE_MS;
  const state = reading
    ? `Stale · last received ${Math.floor((now - reading.at) / 1000)}s ago`
    : device.status === 'connected'
      ? waiting
        ? 'Waiting for first reading'
        : 'Not reported by device'
      : 'Connect a source';
  return (
    <div
      className={`device-metric ${live ? 'is-live' : ''}`}
      aria-label={label}
    >
      <dt>
        {label} <span>{unit}</span>
      </dt>
      <dd className="metric-value">
        {live ? (
          Math.round(reading.value)
        ) : (
          <span aria-label="No current reading">--</span>
        )}
      </dd>
      <dd className="metric-meta">
        <p>{live ? 'Live · received within 5s' : state}</p>
        <small>{reading?.source ?? 'Bluetooth telemetry'}</small>
      </dd>
    </div>
  );
}
export default function Devices({
  devices,
}: {
  devices: ReturnType<typeof useDevices>;
}) {
  const { controller, snapshot } = devices;
  const searchButtons = useRef<Partial<Record<DeviceRole, HTMLButtonElement>>>(
    {},
  );
  const searchRole = useRef<DeviceRole | undefined>(undefined);
  useEffect(() => {
    if (snapshot.selecting || !searchRole.current) return;
    searchButtons.current[searchRole.current]?.focus();
    searchRole.current = undefined;
  }, [snapshot.selecting]);
  return (
    <div className="devices-page">
      <div className="page-heading">
        <div>
          <h1>Devices</h1>
          <p>Connect your trainer and choose a heart-rate source.</p>
        </div>
        <span className="device-mode">
          <Radio size={16} /> Readings only
        </span>
      </div>
      <section className="live-readings" aria-labelledby="readings-title">
        <div className="readings-heading">
          <h2 id="readings-title">Live readings</h2>
          <span>Kept in memory on this computer</span>
        </div>
        <dl className="device-metrics">
          <Metric
            label="Power"
            unit="W"
            reading={snapshot.trainer.power}
            device={snapshot.trainer}
            now={snapshot.now}
          />
          <Metric
            label="Cadence"
            unit="rpm"
            reading={snapshot.trainer.cadence}
            device={snapshot.trainer}
            now={snapshot.now}
          />
          <Metric
            label="Heart rate"
            unit="bpm"
            reading={snapshot.heartRate.heartRate}
            device={snapshot.heartRate}
            now={snapshot.now}
          />
        </dl>
        <p className="device-footnote">
          Cadence appears when the trainer reports it. Readings pause after 5
          seconds without fresh data.
        </p>
      </section>
      <section className="device-connections" aria-label="Device connections">
        {(['trainer', 'heartRate'] as const).map((role) => {
          const device = snapshot[role];
          const title = role === 'trainer' ? 'Trainer' : 'Heart-rate source';
          const active =
            device.status === 'connected' || device.status === 'connecting';
          return (
            <section className="device-row" key={role} aria-label={title}>
              <div className="device-row-icon">
                {role === 'trainer' ? (
                  <Zap size={22} />
                ) : (
                  <HeartPulse size={22} />
                )}
              </div>
              <div className="device-row-body">
                <h2>{title}</h2>
                <strong className="device-name">
                  {device.name ?? 'No device selected'}
                </strong>
                <p className="device-status" role="status">
                  {device.status === 'connected' ? 'Connected' : device.message}
                </p>
                {device.services.length > 0 && (
                  <p className="device-services">
                    {device.services.join(' · ')}
                  </p>
                )}
                {device.warning && (
                  <p className="device-warning" role="alert">
                    {device.warning}
                  </p>
                )}
              </div>
              <div className="device-actions">
                <button
                  ref={(button) => {
                    if (button) searchButtons.current[role] = button;
                    else delete searchButtons.current[role];
                  }}
                  className={`button ${active ? 'secondary' : 'primary'}`}
                  disabled={snapshot.selecting}
                  onClick={() => {
                    searchRole.current = role;
                    void controller.connect(role);
                  }}
                >
                  <Bluetooth size={16} />
                  {active
                    ? 'Change device'
                    : device.status === 'error'
                      ? 'Retry search'
                      : role === 'trainer'
                        ? 'Find trainer'
                        : 'Find heart-rate source'}
                </button>
                {active && (
                  <button
                    className="text-button"
                    onClick={() => controller.disconnect(role)}
                  >
                    Disconnect
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </section>
      <details className="pairing-help">
        <summary>Pairing help for KICKR and Garmin</summary>
        <div>
          <h3>Wake your trainer</h3>
          <p>
            Power on your KICKR and turn the pedals. Free its Bluetooth
            connection in other apps before searching. Connection limits and
            cadence support depend on its generation and firmware.
          </p>
          <h3>Choose your heart-rate source</h3>
          <p>
            Wear and wake your Garmin strap. Bluetooth support varies by HRM
            model. For your Fenix, hold MENU, then open Sensors &amp;
            Accessories &gt; Wrist Heart Rate &gt; Broadcast Heart Rate and
            press START. Press STOP on the watch when finished. Bluetooth
            broadcast must be supported by your watch and firmware.
          </p>
          <p>
            Select either the watch or strap here. Changing the source
            disconnects the previous one.
          </p>
          <h3>When a device is missing</h3>
          <p>
            Enable Bluetooth and allow Dropped in system Bluetooth privacy
            settings. Move the device closer and close other apps using it.
            Search shows devices advertising standard cycling or heart-rate
            services. ANT+ and proprietary-only services are outside this
            release.
          </p>
          <p>
            Desktop Bluetooth targets macOS and Windows. Linux availability
            depends on Chromium and BlueZ and is unsupported in this milestone.
            Exact hardware compatibility still needs a check with your devices.
          </p>
        </div>
      </details>
      <p className="device-privacy">
        Connections stay active while you browse your calendar. Disconnect here
        or quit Dropped to end them. This screen does not control resistance or
        record a workout.
      </p>
      {snapshot.chooser && (
        <DeviceChooser
          role={snapshot.chooser.role}
          choices={snapshot.chooser.devices}
          onChoose={(id) => void controller.choose(id)}
          onCancel={() => void controller.cancel()}
        />
      )}
    </div>
  );
}
function DeviceChooser({
  role,
  choices,
  onChoose,
  onCancel,
}: {
  role: DeviceRole;
  choices: { id: string; name: string }[];
  onChoose: (id: string) => void;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState('');
  const [choosing, setChoosing] = useState(false);
  return (
    <Modal
      title={
        role === 'trainer'
          ? 'Choose your trainer'
          : 'Choose your heart-rate source'
      }
      onClose={onCancel}
    >
      <div className="bluetooth-chooser">
        <p>
          Choose the device you want to use. The search ends after 30 seconds.
        </p>
        <p role="status">
          {choices.length
            ? `${choices.length} nearby devices found`
            : 'No matching devices yet. Wake your device and check Bluetooth is on.'}
        </p>
        <fieldset>
          <legend>Nearby devices</legend>
          {choices.map((choice, index) => (
            <label className="bluetooth-choice" key={choice.id}>
              <input
                type="radio"
                name="bluetooth-device"
                value={choice.id}
                checked={selected === choice.id}
                onChange={() => setSelected(choice.id)}
              />
              <span>
                {choice.name}
                <small>Nearby device {index + 1}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="modal-actions">
          <button className="button secondary" onClick={onCancel}>
            Cancel search
          </button>
          <button
            className="button primary"
            disabled={
              choosing || !choices.some((choice) => choice.id === selected)
            }
            onClick={() => {
              setChoosing(true);
              onChoose(selected);
            }}
          >
            Connect selected device
          </button>
        </div>
      </div>
    </Modal>
  );
}
