import {
  CadenceTracker,
  gattUuid,
  parseCSC,
  parseCyclingPower,
  parseHeartRate,
  parseIndoorBike,
  STALE_MS,
  UUID,
  type Measurement,
} from './protocol';
import { openFtmsPort } from './trainer-control';
import type { FtmsPort } from '../trainer/ftms';

export type DeviceRole = 'trainer' | 'heartRate';
export type DeviceChoice = { id: string; name: string };
export type ChooserUpdate = {
  requestId: string;
  devices: DeviceChoice[];
  closed: boolean;
};
export interface BluetoothBridge {
  begin(): Promise<string>;
  choose(id: string, deviceId: string | null): Promise<boolean>;
  end(id: string): Promise<boolean>;
  onDevices(listener: (update: ChooserUpdate) => void): () => void;
}
export type Reading = {
  value: number;
  at: number;
  source: string;
  priority: number;
};
export type DeviceState = {
  status: 'disconnected' | 'searching' | 'connecting' | 'connected' | 'error';
  name?: string;
  message: string;
  services: string[];
  power?: Reading;
  cadence?: Reading;
  heartRate?: Reading;
  connectedAt?: number;
  warning?: string;
};
export type DeviceSnapshot = {
  trainer: DeviceState;
  heartRate: DeviceState;
  chooser?: { role: DeviceRole; requestId: string; devices: DeviceChoice[] };
  selecting: boolean;
  now: number;
};
type Attempt = {
  active: boolean;
  role: DeviceRole;
  device?: BluetoothDevice;
  cleanup: (() => void)[];
  abort: () => void;
  controlLease?: object;
  controlRetired?: boolean;
  invalidateControl?: () => void;
};
const empty = (): DeviceState => ({
  status: 'disconnected',
  message: 'Choose a device to start.',
  services: [],
});
const serviceNames = new Map([
  [UUID.heartRate, 'Heart Rate'],
  [UUID.cyclingPower, 'Cycling Power'],
  [UUID.csc, 'Cycling Speed and Cadence'],
  [UUID.fitnessMachine, 'Fitness Machine'],
]);

export function connectionError(cause: unknown): string {
  const name = cause instanceof Error ? cause.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Bluetooth access was denied. Allow Dropped in your system Bluetooth privacy settings, then try again.';
  if (name === 'NotFoundError')
    return 'Search ended without a selection. Check that Bluetooth is on and the device is awake and broadcasting, then search again.';
  if (name === 'NetworkError')
    return 'The device could not connect. Bring it closer and disconnect it from other apps or computers, then retry.';
  if (name === 'NotSupportedError')
    return 'Bluetooth is unavailable in this runtime. Use the desktop app on macOS or Windows with a Bluetooth Low Energy adapter.';
  if (name === 'TimeoutError')
    return 'Connection timed out. Wake the device, free its Bluetooth connection in other apps, then retry.';
  if (name === 'CompatibilityError' && cause instanceof Error)
    return cause.message;
  return 'Bluetooth could not complete the request. Check system permissions and adapter availability, then retry.';
}
function compatibility(message: string) {
  return new DOMException(message, 'CompatibilityError');
}

export class DeviceController {
  private snapshot: DeviceSnapshot = {
    trainer: empty(),
    heartRate: empty(),
    selecting: false,
    now: 0,
  };
  private listeners = new Set<() => void>();
  private attempts: Partial<Record<DeviceRole, Attempt>> = {};
  private owners = new WeakMap<BluetoothDevice, Attempt>();
  private scan?: { role: DeviceRole; cancelled: boolean; requestId?: string };
  private unsubscribe?: () => void;
  constructor(
    private bluetooth: Bluetooth | undefined,
    private bridge: BluetoothBridge | undefined,
    private clock = () => performance.now(),
  ) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  async openTrainerControl(): Promise<FtmsPort> {
    const attempt = this.attempts.trainer;
    const device = attempt?.device;
    const server = device?.gatt;
    if (
      !attempt?.active ||
      !device ||
      !server?.connected ||
      this.snapshot.trainer.status !== 'connected' ||
      this.owners.get(device) !== attempt
    )
      throw new Error('Select and connect a trainer before preparing ERG.');
    if (attempt.controlRetired)
      throw new Error('Reconnect the trainer before preparing ERG again.');
    if (attempt.controlLease)
      throw new Error('This trainer already has an ERG control session.');
    const lease = {};
    attempt.controlLease = lease;
    return openFtmsPort(server, {
      id: lease,
      isCurrent: () =>
        attempt.active &&
        this.attempts.trainer === attempt &&
        this.owners.get(device) === attempt &&
        attempt.controlLease === lease,
      onInvalidated: (listener) => {
        attempt.cleanup.push(listener);
        attempt.invalidateControl = listener;
        return () => {
          if (attempt.invalidateControl === listener)
            attempt.invalidateControl = undefined;
          const index = attempt.cleanup.indexOf(listener);
          if (index >= 0) attempt.cleanup.splice(index, 1);
        };
      },
      release: () => {
        if (attempt.controlLease === lease) attempt.controlLease = undefined;
      },
      retire: () => {
        if (attempt.controlLease === lease) attempt.controlRetired = true;
      },
    });
  }
  requireTrainerReconnect() {
    const attempt = this.attempts.trainer;
    if (!attempt?.active) return;
    attempt.controlRetired = true;
    attempt.invalidateControl?.();
  }
  start() {
    this.unsubscribe = this.bridge?.onDevices((update) => {
      if (this.scan?.requestId !== update.requestId) return;
      this.snapshot = {
        ...this.snapshot,
        chooser: update.closed
          ? undefined
          : {
              role: this.scan.role,
              requestId: update.requestId,
              devices: update.devices,
            },
      };
      this.emit();
    });
  }
  tick() {
    if (
      this.snapshot.trainer.status !== 'connected' &&
      this.snapshot.heartRate.status !== 'connected'
    )
      return;
    this.snapshot = { ...this.snapshot, now: this.clock() };
    this.emit();
  }
  private emit() {
    this.listeners.forEach((listener) => listener());
  }
  private set(role: DeviceRole, next: DeviceState, notify = true) {
    this.snapshot = { ...this.snapshot, [role]: next, now: this.clock() };
    if (notify) this.emit();
  }
  private release(attempt?: Attempt) {
    if (!attempt) return;
    attempt.active = false;
    attempt.abort();
    for (const cleanup of attempt.cleanup.splice(0)) {
      try {
        cleanup();
      } catch (error) {
        console.error('Bluetooth connection cleanup failed:', error);
      }
    }
    if (attempt.device && this.owners.get(attempt.device) === attempt) {
      attempt.device.gatt?.disconnect();
      this.owners.delete(attempt.device);
    }
  }
  disconnect(role: DeviceRole) {
    this.release(this.attempts[role]);
    delete this.attempts[role];
    this.set(role, {
      ...empty(),
      message: 'Disconnected. Search again to reconnect.',
    });
    if (this.scan?.role === role) void this.cancel();
  }
  async cancel() {
    const scan = this.scan;
    if (!scan) return;
    scan.cancelled = true;
    this.snapshot = { ...this.snapshot, chooser: undefined };
    this.set(scan.role, { ...empty(), message: 'Search cancelled.' });
    try {
      if (scan.requestId) await this.bridge?.end(scan.requestId);
    } catch (cause) {
      this.set(scan.role, {
        ...empty(),
        status: 'error',
        message: connectionError(cause),
      });
    }
  }
  async choose(id: string) {
    const chooser = this.snapshot.chooser;
    if (!chooser) return;
    try {
      await this.bridge?.choose(chooser.requestId, id);
    } catch {
      this.set(chooser.role, {
        ...this.snapshot[chooser.role],
        warning: 'That selection expired. Cancel and search again.',
      });
    }
  }
  async connect(role: DeviceRole) {
    if (this.scan) return;
    this.disconnect(role);
    const scan = {
      role,
      cancelled: false,
      requestId: undefined as string | undefined,
    };
    this.scan = scan;
    this.snapshot = { ...this.snapshot, selecting: true };
    this.set(role, {
      ...empty(),
      status: 'searching',
      message: 'Looking for nearby Bluetooth devices...',
    });
    try {
      if (!this.bluetooth || !this.bridge)
        throw new DOMException('', 'NotSupportedError');
      if (!(await this.bluetooth.getAvailability()))
        throw compatibility(
          'Bluetooth is unavailable or turned off. Enable your Bluetooth Low Energy adapter and allow Dropped in system privacy settings, then retry. Linux Bluetooth is not supported in this milestone.',
        );
      if (scan.cancelled) return;
      scan.requestId = await this.bridge.begin();
      if (scan.cancelled) {
        await this.bridge.end(scan.requestId);
        return;
      }
      this.snapshot = {
        ...this.snapshot,
        chooser: { role, requestId: scan.requestId, devices: [] },
      };
      this.emit();
      const services =
        role === 'heartRate'
          ? [UUID.heartRate]
          : [UUID.cyclingPower, UUID.csc, UUID.fitnessMachine];
      const device = await this.bluetooth.requestDevice({
        filters: services.map((service) => ({ services: [service] })),
        optionalServices: services,
      });
      if (scan.cancelled) return;
      const other = this.attempts[role === 'trainer' ? 'heartRate' : 'trainer'];
      if (other?.active && other.device?.id === device.id)
        throw compatibility(
          'This device is already used by the other connection. Choose a separate device for this source.',
        );
      await this.attach(role, device);
    } catch (cause) {
      if (!scan.cancelled)
        this.set(role, {
          ...empty(),
          status: 'error',
          message: connectionError(cause),
        });
    } finally {
      try {
        if (scan.requestId) await this.bridge?.end(scan.requestId);
      } catch {
        this.set(role, {
          ...this.snapshot[role],
          warning:
            'Bluetooth search cleanup failed. Reload the app before searching again.',
        });
      }
      if (this.scan === scan) {
        this.scan = undefined;
        this.snapshot = {
          ...this.snapshot,
          selecting: false,
          chooser: undefined,
        };
        this.emit();
      }
    }
  }
  private async attach(role: DeviceRole, device: BluetoothDevice) {
    let abort = () => {};
    const cancelled = new Promise<never>((_resolve, reject) => {
      abort = () => reject(new DOMException('', 'AbortError'));
    });
    const attempt: Attempt = { role, device, active: true, cleanup: [], abort };
    this.attempts[role] = attempt;
    this.owners.set(device, attempt);
    this.set(role, {
      ...empty(),
      name: device.name?.slice(0, 100) || 'Unnamed device',
      status: 'connecting',
      message: 'Connecting and checking telemetry services...',
    });
    const dropped = () => {
      if (!attempt.active) return;
      this.release(attempt);
      this.set(role, {
        ...empty(),
        name: device.name?.slice(0, 100),
        status: 'error',
        message:
          'Connection lost. Wake the device and search again to reconnect.',
      });
    };
    device.addEventListener('gattserverdisconnected', dropped);
    attempt.cleanup.push(() =>
      device.removeEventListener('gattserverdisconnected', dropped),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.subscribeDevice(attempt),
        cancelled,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new DOMException('', 'TimeoutError')),
            15_000,
          );
        }),
      ]);
      if (attempt.active)
        this.set(role, {
          ...this.snapshot[role],
          status: 'connected',
          connectedAt: this.clock(),
          message: 'Connected. Waiting for readings.',
        });
    } catch (cause) {
      if (attempt.active) {
        this.release(attempt);
        throw cause;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  private async subscribeDevice(attempt: Attempt) {
    const device = attempt.device!;
    if (!device.gatt) throw new DOMException('', 'NotSupportedError');
    const server = await device.gatt.connect();
    if (!attempt.active) {
      if (this.owners.get(device) === attempt || !this.owners.has(device))
        server.disconnect();
      return;
    }
    const services = await server.getPrimaryServices();
    let subscribed = 0;
    const warnings = new Map<string, string>();
    for (const [serviceId, characteristicId, parse, priority] of [
      [UUID.heartRate, UUID.heartMeasurement, undefined, 1],
      [UUID.cyclingPower, UUID.powerMeasurement, parseCyclingPower, 2],
      [UUID.csc, UUID.cscMeasurement, parseCSC, 3],
      [UUID.fitnessMachine, UUID.indoorBike, parseIndoorBike, 1],
    ] as const) {
      if (!attempt.active) return;
      if ((attempt.role === 'heartRate') !== (serviceId === UUID.heartRate))
        continue;
      const service = services.find(
        (item) => item.uuid === gattUuid(serviceId),
      );
      if (!service) continue;
      const characteristics = await service.getCharacteristics();
      if (!attempt.active) return;
      const characteristic = characteristics.find(
        (item) => item.uuid === gattUuid(characteristicId),
      );
      if (!characteristic?.properties.notify) continue;
      const source = serviceNames.get(serviceId)!;
      const cadence = new CadenceTracker();
      const receive = () => {
        if (!attempt.active || !characteristic.value) return;
        const now = this.clock();
        const next = { ...this.snapshot[attempt.role] };
        const setReading = (
          key: 'power' | 'cadence' | 'heartRate',
          value: number | undefined,
        ) => {
          if (value === undefined) return;
          const current = next[key];
          if (
            !current ||
            priority >= current.priority ||
            now - current.at >= STALE_MS
          )
            next[key] = { value, at: now, source, priority };
        };
        try {
          if (parse) {
            const measurement: Measurement = parse(characteristic.value);
            setReading('power', measurement.power);
            setReading(
              'cadence',
              measurement.crank
                ? cadence.update(measurement.crank, now)
                : measurement.cadence,
            );
          } else {
            const measurement = parseHeartRate(characteristic.value);
            if (measurement.contact === false) {
              next.heartRate = undefined;
              warnings.set(
                source,
                'Heart-rate sensor reports poor skin contact. Adjust its fit.',
              );
            } else {
              setReading('heartRate', measurement.heartRate);
              warnings.delete(source);
            }
          }
          if (parse) warnings.delete(source);
        } catch {
          for (const key of ['power', 'cadence', 'heartRate'] as const)
            if (next[key]?.source === source) next[key] = undefined;
          warnings.set(
            source,
            `${source} sent an invalid measurement. Waiting for a valid packet; check device firmware if this continues.`,
          );
        }
        next.warning = [...warnings.values()].join(' ') || undefined;
        this.set(attempt.role, next, false);
      };
      characteristic.addEventListener('characteristicvaluechanged', receive);
      attempt.cleanup.push(() =>
        characteristic.removeEventListener(
          'characteristicvaluechanged',
          receive,
        ),
      );
      await characteristic.startNotifications();
      if (!attempt.active) return;
      subscribed++;
      this.set(attempt.role, {
        ...this.snapshot[attempt.role],
        services: [...this.snapshot[attempt.role].services, source],
      });
    }
    if (!subscribed)
      throw compatibility(
        attempt.role === 'heartRate'
          ? 'This device has no notifying standard Heart Rate measurement. Enable heart-rate broadcast or choose a Bluetooth-compatible strap.'
          : 'No supported telemetry found. This trainer must expose notifying Cycling Power, Cycling Speed and Cadence, or FTMS Indoor Bike Data. Proprietary-only trainers are unsupported.',
      );
  }
  stop() {
    void this.cancel();
    this.release(this.attempts.trainer);
    this.release(this.attempts.heartRate);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }
}
