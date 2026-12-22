import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  connectionError,
  DeviceController,
  type BluetoothBridge,
  type ChooserUpdate,
} from './controller';
import { gattUuid, UUID } from './protocol';
import { FTMS_DISCOVERY_TIMEOUT_MS } from './trainer-control';
import { ErgController, type ErgInput } from '../trainer/controller';
import { COMMAND_TIMEOUT_MS } from '../trainer/ftms';

class Characteristic extends EventTarget {
  value?: DataView;
  properties = { notify: true, read: true, write: true, indicate: true };
  startNotifications = vi.fn(async () => this);
  readValue = vi.fn(async () => this.value ?? new DataView(new ArrayBuffer(0)));
  writeValueWithResponse = vi.fn(async (_value: Uint8Array) => {});
  constructor(readonly uuid: string) {
    super();
  }
  packet(...bytes: number[]) {
    this.value = new DataView(Uint8Array.from(bytes).buffer);
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}
class Device extends EventTarget {
  name = 'Synthetic device';
  gatt = {
    connected: false,
    connect: vi.fn(async () => {
      this.gatt.connected = true;
      return this.gatt;
    }),
    disconnect: vi.fn(() => {
      this.gatt.connected = false;
      this.dispatchEvent(new Event('gattserverdisconnected'));
    }),
    getPrimaryServices: vi.fn(async () => this.services),
  };
  constructor(
    readonly id: string,
    readonly services: {
      uuid: string;
      getCharacteristics(): Promise<Characteristic[]>;
    }[],
  ) {
    super();
  }
}
const service = (id: number, ...characteristics: Characteristic[]) => ({
  uuid: gattUuid(id),
  getCharacteristics: async () => characteristics,
});

function ftmsTrainer() {
  const feature = new Characteristic(gattUuid(0x2acc));
  feature.packet(2, 0x40, 0, 0, 8, 0, 0, 0);
  const range = new Characteristic(gattUuid(0x2ad8));
  range.packet(0, 0, 0xd0, 7, 1, 0);
  const control = new Characteristic(gattUuid(0x2ad9));
  const status = new Characteristic(gattUuid(0x2ada));
  const bike = new Characteristic(gattUuid(UUID.indoorBike));
  const device = new Device('trainer', [
    service(UUID.fitnessMachine, feature, range, control, status, bike),
  ]);
  return { feature, range, control, status, bike, device };
}
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

describe('Bluetooth connection error guidance', () => {
  it.each([
    [
      'NotAllowedError',
      'Bluetooth access was denied. Allow Dropped in your system Bluetooth privacy settings, then try again.',
    ],
    [
      'SecurityError',
      'Bluetooth access was denied. Allow Dropped in your system Bluetooth privacy settings, then try again.',
    ],
    [
      'NotFoundError',
      'Search ended without a selection. Check that Bluetooth is on and the device is awake and broadcasting, then search again.',
    ],
    [
      'NetworkError',
      'The device could not connect. Bring it closer and disconnect it from other apps or computers, then retry.',
    ],
    [
      'NotSupportedError',
      'Bluetooth is unavailable in this runtime. Use the desktop app on macOS or Windows with a Bluetooth Low Energy adapter.',
    ],
    [
      'TimeoutError',
      'Connection timed out. Wake the device, free its Bluetooth connection in other apps, then retry.',
    ],
  ])('maps %s to specific recovery guidance', (name, message) => {
    const cause = new Error();
    cause.name = name;
    expect(connectionError(cause)).toBe(message);
  });

  it('preserves compatibility guidance and uses generic guidance for unknown causes', () => {
    const compatibility = new Error('This trainer does not support FTMS.');
    compatibility.name = 'CompatibilityError';
    expect(connectionError(compatibility)).toBe(compatibility.message);

    const generic =
      'Bluetooth could not complete the request. Check system permissions and adapter availability, then retry.';
    const unknown = new Error('Unexpected browser failure.');
    expect(connectionError(unknown)).toBe(generic);
    expect(connectionError({ name: 'NetworkError' })).toBe(generic);
  });
});

async function connectedTrainer() {
  const test = setup();
  const trainer = ftmsTrainer();
  const connecting = test.controller.connect('trainer');
  await test.flush();
  test.pick(trainer.device);
  await connecting;
  expect(test.controller.getSnapshot().trainer.status).toBe('connected');
  return { ...test, ...trainer };
}

describe('selected trainer FTMS adapter', () => {
  it('uses the existing connection, checks capabilities without writing and preserves telemetry on close', async () => {
    const test = await connectedTrainer();
    const port = await test.controller.openTrainerControl();
    expect(port.isCurrent()).toBe(true);
    expect(test.device.gatt.connect).toHaveBeenCalledOnce();
    expect(test.bluetooth.requestDevice).toHaveBeenCalledOnce();
    expect(test.control.writeValueWithResponse).not.toHaveBeenCalled();
    const received = vi.fn();
    port.onControl(received);
    test.control.packet(0x80, 0, 1);
    expect(received).toHaveBeenCalledOnce();
    const exposed = port.feature;
    exposed.setUint8(4, 0);
    expect(port.feature.getUint8(4)).toBe(8);
    port.close();
    test.control.packet(0x80, 0, 1);
    test.bike.packet(0x45, 0, 160, 0, 100, 0);
    expect(received).toHaveBeenCalledOnce();
    expect(test.controller.getSnapshot().trainer.power?.value).toBe(100);
    expect(test.device.gatt.connected).toBe(true);
    expect(test.device.gatt.disconnect).not.toHaveBeenCalled();
    const next = await test.controller.openTrainerControl();
    port.close();
    port.retire();
    expect(next.id).not.toBe(port.id);
    expect(next.isCurrent()).toBe(true);
    next.close();
    const third = await test.controller.openTrainerControl();
    third.close();
    test.controller.stop();
  });

  it('rejects absent, unconnected and concurrent acquisitions', async () => {
    const test = setup();
    await expect(test.controller.openTrainerControl()).rejects.toThrow(
      /connect/,
    );
    test.controller.stop();
    const selected = await connectedTrainer();
    const opening = selected.controller.openTrainerControl();
    await expect(selected.controller.openTrainerControl()).rejects.toThrow(
      /already/,
    );
    const port = await opening;
    await expect(selected.controller.openTrainerControl()).rejects.toThrow(
      /already/,
    );
    port.close();
    selected.controller.stop();
  });

  it.each([
    ['feature', 'read'],
    ['range', 'read'],
    ['control', 'write'],
    ['control', 'indicate'],
    ['status', 'notify'],
    ['bike', 'notify'],
  ] as const)(
    'rejects missing %s %s capability before enabling commands',
    async (name, property) => {
      const test = await connectedTrainer();
      test[name].properties[property] = false;
      await expect(test.controller.openTrainerControl()).rejects.toThrow(
        /ERG requires/,
      );
      expect(test.control.writeValueWithResponse).not.toHaveBeenCalled();
      expect(test.device.gatt.connected).toBe(true);
      await expect(test.controller.openTrainerControl()).rejects.toThrow(
        /Reconnect/,
      );
      test.controller.stop();
    },
  );

  it.each(['feature', 'range', 'control', 'status', 'bike'] as const)(
    'rejects when the required FTMS %s characteristic is missing',
    async (missing) => {
      const test = await connectedTrainer();
      const characteristics = [
        test.feature,
        test.range,
        test.control,
        test.status,
        test.bike,
      ].filter((characteristic) => characteristic !== test[missing]);
      test.device.services[0] = service(
        UUID.fitnessMachine,
        ...characteristics,
      );
      await expect(test.controller.openTrainerControl()).rejects.toThrow(
        /ERG requires/,
      );
      expect(test.control.startNotifications).not.toHaveBeenCalled();
      expect(test.control.writeValueWithResponse).not.toHaveBeenCalled();
      test.controller.stop();
    },
  );

  it.each([
    ['feature', [0, 0, 0, 0, 0, 0, 0, 0]],
    ['range', [0, 0, 0xd0, 7, 0, 0]],
    ['range', [0, 0, 0xd0, 7, 26, 0]],
    ['range', [60, 0, 0xd0, 7, 1, 0]],
  ] as const)(
    'rejects unsupported features/ranges %s %j',
    async (name, bytes) => {
      const test = await connectedTrainer();
      test[name].packet(...bytes);
      await expect(test.controller.openTrainerControl()).rejects.toThrow();
      expect(test.control.startNotifications).not.toHaveBeenCalled();
      expect(test.control.writeValueWithResponse).not.toHaveBeenCalled();
      test.controller.stop();
    },
  );

  it('rejects proprietary-only telemetry trainers and other FTMS machine types', async () => {
    const test = await connectedTrainer();
    test.device.services[0] = service(UUID.cyclingPower, test.bike);
    await expect(test.controller.openTrainerControl()).rejects.toThrow(
      /no standard FTMS/,
    );
    test.controller.stop();
  });

  it('cleans up when the selected connection is invalidated during discovery', async () => {
    const test = await connectedTrainer();
    const priorServiceReads =
      test.device.gatt.getPrimaryServices.mock.calls.length;
    let finish!: (services: typeof test.device.services) => void;
    test.device.gatt.getPrimaryServices.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const failed = test.controller.openTrainerControl().then(
      () => undefined,
      (error: unknown) => error,
    );
    await settle();
    expect(test.device.gatt.getPrimaryServices).toHaveBeenCalledTimes(
      priorServiceReads + 1,
    );
    test.controller.disconnect('trainer');
    const error = await failed;
    expect(error).toMatchObject({
      message: expect.stringMatching(/cancelled/),
    });

    const reconnecting = test.controller.connect('trainer');
    await test.flush();
    test.pick(test.device);
    await reconnecting;
    finish(test.device.services);
    await settle();
    expect(test.feature.readValue).not.toHaveBeenCalled();
    expect(test.control.startNotifications).not.toHaveBeenCalled();

    const current = await test.controller.openTrainerControl();
    expect(current.isCurrent()).toBe(true);
    current.close();
    test.controller.stop();
  });

  it.each(['disconnect', 'replace', 'stop', 'drop'] as const)(
    'invalidates synchronously on %s and rejects old writes/notifications',
    async (operation) => {
      const test = await connectedTrainer();
      const port = await test.controller.openTrainerControl();
      const invalidated = vi.fn();
      const control = vi.fn();
      port.onInvalidated(invalidated);
      port.onControl(control);
      port.onStatus(() => {});
      if (operation === 'disconnect') test.controller.disconnect('trainer');
      if (operation === 'stop') test.controller.stop();
      if (operation === 'drop') test.device.gatt.disconnect();
      if (operation === 'replace') {
        const replacing = test.controller.connect('trainer');
        expect(port.isCurrent()).toBe(false);
        await test.flush();
        test.pick(test.device);
        await replacing;
        const next = await test.controller.openTrainerControl();
        expect(next.isCurrent()).toBe(true);
        port.close();
        expect(next.isCurrent()).toBe(true);
        next.close();
      }
      expect(port.isCurrent()).toBe(false);
      expect(invalidated).toHaveBeenCalledOnce();
      expect(() => port.writeControl(Uint8Array.of(0))).toThrow(/changed/);
      test.control.packet(0x80, 0, 1);
      expect(control).not.toHaveBeenCalled();
      expect(test.control.writeValueWithResponse).not.toHaveBeenCalled();
      test.controller.stop();
    },
  );

  it('bounds capability discovery and ignores late completion without disabling telemetry', async () => {
    vi.useFakeTimers();
    const test = await connectedTrainer();
    let finish!: (value: DataView) => void;
    test.feature.readValue.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const failed = expect(test.controller.openTrainerControl()).rejects.toThrow(
      /timed out/,
    );
    await vi.advanceTimersByTimeAsync(FTMS_DISCOVERY_TIMEOUT_MS);
    await failed;
    finish(test.feature.value!);
    await settle();
    expect(test.control.startNotifications).not.toHaveBeenCalled();
    expect(test.device.gatt.connected).toBe(true);
    await expect(test.controller.openTrainerControl()).rejects.toThrow(
      /Reconnect/,
    );
    test.controller.stop();
  });

  it('cleans delayed notification setup without touching a reconnected successor', async () => {
    const test = await connectedTrainer();
    let finish!: (value: Characteristic) => void;
    test.control.startNotifications.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const old = expect(test.controller.openTrainerControl()).rejects.toThrow(
      /cancelled/,
    );
    await settle();
    expect(test.control.startNotifications).toHaveBeenCalledOnce();
    test.controller.disconnect('trainer');
    await old;
    const connecting = test.controller.connect('trainer');
    await test.flush();
    test.pick(test.device);
    await connecting;
    const current = await test.controller.openTrainerControl();
    const listener = vi.fn();
    current.onControl(listener);
    finish(test.control);
    await settle();
    test.control.packet(0x80, 0, 1);
    expect(listener).toHaveBeenCalledOnce();
    expect(current.isCurrent()).toBe(true);
    current.close();
    test.controller.stop();
  });

  it('bounds command surface, validates watts and submits synchronously with a copied buffer', async () => {
    const test = await connectedTrainer();
    const port = await test.controller.openTrainerControl();
    expect(() => port.writeControl(Uint8Array.of(0))).toThrow(/listeners/);
    port.onControl(() => {});
    port.onStatus(() => {});
    for (const command of [[0x13], [0, 1], [5, 0, 0], [5, 0x59, 2], [5], []])
      expect(() => port.writeControl(Uint8Array.from(command))).toThrow();
    let finish!: () => void;
    test.control.writeValueWithResponse.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const command = Uint8Array.of(5, 100, 0);
    const pending = port.writeControl(command);
    command[1] = 200;
    expect(test.control.writeValueWithResponse).toHaveBeenCalledExactlyOnceWith(
      Uint8Array.of(5, 100, 0),
    );
    expect(() => port.writeControl(Uint8Array.of(1))).toThrow(/pending/);
    finish();
    await pending;
    port.close();
    test.controller.stop();
  });

  it('retires unresolved command sessions across close/reopen without dropping telemetry', async () => {
    vi.useFakeTimers();
    const test = await connectedTrainer();
    const port = await test.controller.openTrainerControl();
    const erg = new ErgController(port, () => 100);
    const input: ErgInput = {
      lifecycle: 'running',
      rideId: 'test',
      skipSequence: 0,
      targetWatts: 150,
      at: 100,
      cadence: { value: 80, at: 100 },
      power: { value: 100, at: 100 },
    };
    erg.update(input);
    expect(test.control.writeValueWithResponse).not.toHaveBeenCalled();
    erg.arm(200, true);
    await settle();
    expect(test.control.writeValueWithResponse).toHaveBeenCalledExactlyOnceWith(
      Uint8Array.of(0),
    );
    await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS);
    expect(erg.getSnapshot()).toMatchObject({
      armed: false,
      phase: 'fault',
      release: 'unconfirmed',
    });
    erg.dispose();
    await expect(test.controller.openTrainerControl()).rejects.toThrow(
      /Reconnect/,
    );
    expect(test.device.gatt.connected).toBe(true);
    test.controller.stop();
  });

  it('keeps restored-ride retirement on the selected attempt across controller remounts', async () => {
    const test = await connectedTrainer();
    const port = await test.controller.openTrainerControl();
    const invalidated = vi.fn();
    port.onInvalidated(invalidated);
    test.controller.requireTrainerReconnect();
    expect(invalidated).toHaveBeenCalledOnce();
    expect(port.isCurrent()).toBe(false);
    port.close();
    await expect(test.controller.openTrainerControl()).rejects.toThrow(
      /Reconnect/,
    );
    expect(test.device.gatt.connected).toBe(true);
    const reconnect = test.controller.connect('trainer');
    await test.flush();
    test.pick(test.device);
    await reconnect;
    const fresh = await test.controller.openTrainerControl();
    expect(fresh.isCurrent()).toBe(true);
    expect(test.control.writeValueWithResponse).not.toHaveBeenCalled();
    fresh.close();
    test.controller.stop();
  });

  it('does not interrupt teardown if an invalidation subscriber throws', async () => {
    const test = await connectedTrainer();
    const port = await test.controller.openTrainerControl();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const listener = vi.fn();
    port.onInvalidated(() => {
      throw new Error('test listener');
    });
    port.onInvalidated(listener);
    test.controller.disconnect('trainer');
    expect(listener).toHaveBeenCalledOnce();
    expect(test.device.gatt.connected).toBe(false);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    test.controller.stop();
  });

  it('runs real ERG lifecycle over the selected GATT adapter and retains telemetry after a clean reset', async () => {
    const test = await connectedTrainer();
    let now = 100;
    test.control.writeValueWithResponse.mockImplementation(async (bytes) => {
      test.control.packet(0x80, bytes[0], 1);
    });
    const erg = new ErgController(
      await test.controller.openTrainerControl(),
      () => now,
    );
    const feed = (lifecycle: ErgInput['lifecycle'] = 'running') => {
      test.setNow(now);
      test.bike.packet(0x45, 0, 160, 0, 100, 0);
      const trainer = test.controller.getSnapshot().trainer;
      erg.update({
        lifecycle,
        rideId: 'live-fixture',
        skipSequence: 0,
        targetWatts: 150,
        at: now,
        cadence: trainer.cadence ?? null,
        power: trainer.power ?? null,
      });
    };
    feed();
    expect(test.control.writeValueWithResponse).not.toHaveBeenCalled();
    erg.arm(200, true);
    await settle();
    expect(
      test.control.writeValueWithResponse.mock.calls.map(([bytes]) => [
        ...bytes,
      ]),
    ).toEqual([[0], [5, 50, 0], [7]]);
    now += 1000;
    feed();
    await settle();
    expect(erg.getSnapshot().acknowledgedWatts).toBe(75);
    feed('paused');
    expect(erg.getSnapshot().armed).toBe(false);
    await settle();
    expect(erg.getSnapshot().release).toBe('acknowledged');
    feed();
    expect(erg.getSnapshot().armed).toBe(false);
    erg.dispose();
    await settle();
    const fresh = new ErgController(
      await test.controller.openTrainerControl(),
      () => now,
    );
    expect(fresh.getSnapshot().armed).toBe(false);
    expect(test.device.gatt.connected).toBe(true);
    expect(test.device.gatt.connect).toHaveBeenCalledOnce();
    fresh.dispose();
    test.controller.stop();
  });

  it('retires a failed write and rejects a late write completion after device replacement', async () => {
    const test = await connectedTrainer();
    const first = await test.controller.openTrainerControl();
    first.onControl(() => {});
    first.onStatus(() => {});
    test.control.writeValueWithResponse.mockRejectedValueOnce(
      new Error('GATT error'),
    );
    await expect(first.writeControl(Uint8Array.of(0))).rejects.toThrow(
      'GATT error',
    );
    await expect(test.controller.openTrainerControl()).rejects.toThrow(
      /Reconnect/,
    );
    const connecting = test.controller.connect('trainer');
    await test.flush();
    test.pick(test.device);
    await connecting;
    const second = await test.controller.openTrainerControl();
    second.onControl(() => {});
    second.onStatus(() => {});
    let finish!: () => void;
    test.control.writeValueWithResponse.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = expect(
      second.writeControl(Uint8Array.of(0)),
    ).rejects.toThrow(/changed/);
    test.controller.disconnect('trainer');
    finish();
    await pending;
    expect(second.isCurrent()).toBe(false);
    test.controller.stop();
  });
});
function setup() {
  let now = 0;
  let update: ((data: ChooserUpdate) => void) | undefined;
  let select: ((device: BluetoothDevice) => void) | undefined;
  let reject: ((cause: Error) => void) | undefined;
  const bluetooth = {
    getAvailability: vi.fn(async () => true),
    requestDevice: vi.fn(
      () =>
        new Promise<BluetoothDevice>((resolve, fail) => {
          select = resolve;
          reject = fail;
        }),
    ),
  };
  let index = 0;
  const bridge: BluetoothBridge = {
    begin: vi.fn(async () => `scan-${++index}`),
    choose: vi.fn(async () => true),
    end: vi.fn(async () => {
      reject?.(new DOMException('', 'NotFoundError'));
      return true;
    }),
    onDevices: (listener) => {
      update = listener;
      return () => {
        update = undefined;
      };
    },
  };
  // The fake implements only the GATT surface exercised by the controller.
  const controller = new DeviceController(
    bluetooth as unknown as Bluetooth,
    bridge,
    () => now,
  );
  controller.start();
  const pick = (device: Device) =>
    select!(device as unknown as BluetoothDevice);
  const flush = async () => {
    await vi.waitFor(() =>
      expect(controller.getSnapshot().chooser).toBeDefined(),
    );
  };
  return {
    controller,
    bluetooth,
    bridge,
    pick,
    flush,
    setNow: (value: number) => {
      now = value;
    },
    update: (data: ChooserUpdate) => update?.(data),
  };
}
afterEach(() => vi.useRealTimers());
describe('device lifecycle', () => {
  it.each([
    ['NotAllowedError', 'access was denied'],
    ['SecurityError', 'access was denied'],
    ['NotFoundError', 'without a selection'],
    ['NetworkError', 'could not connect'],
    ['NotSupportedError', 'unavailable in this runtime'],
    ['TimeoutError', 'timed out'],
  ])('provides actionable guidance for %s', (name, guidance) => {
    expect(connectionError(new DOMException('', name))).toContain(guidance);
  });

  it('surfaces a failed device connection and permits a fresh retry', async () => {
    const test = setup();
    const failed = new Device('failed', []);
    failed.gatt.connect.mockRejectedValueOnce(
      new DOMException('', 'NetworkError'),
    );
    const first = test.controller.connect('trainer');
    await test.flush();
    test.pick(failed);
    await first;
    expect(test.controller.getSnapshot().trainer).toMatchObject({
      status: 'error',
      message: expect.stringContaining('could not connect'),
    });
    expect(failed.gatt.disconnect).toHaveBeenCalled();

    const power = new Characteristic(gattUuid(UUID.powerMeasurement));
    const retry = test.controller.connect('trainer');
    await test.flush();
    test.pick(new Device('retry', [service(UUID.cyclingPower, power)]));
    await retry;
    power.packet(0, 0, 200, 0);
    expect(test.controller.getSnapshot().trainer.power?.value).toBe(200);
    test.controller.stop();
  });

  it('rejects a heart-rate device without notifying measurements', async () => {
    const test = setup();
    const hr = new Characteristic(gattUuid(UUID.heartMeasurement));
    hr.properties.notify = false;
    const device = new Device('no-notify', [service(UUID.heartRate, hr)]);
    const connecting = test.controller.connect('heartRate');
    await test.flush();
    test.pick(device);
    await connecting;
    expect(test.controller.getSnapshot().heartRate).toMatchObject({
      status: 'error',
      message: expect.stringContaining('no notifying standard Heart Rate'),
    });
    expect(hr.startNotifications).not.toHaveBeenCalled();
    expect(device.gatt.disconnect).toHaveBeenCalled();
    test.controller.stop();
  });

  it('cancels while opening the chooser and closes a late request without starting discovery', async () => {
    const test = setup();
    let finish!: (id: string) => void;
    vi.mocked(test.bridge.begin).mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const connecting = test.controller.connect('trainer');
    await vi.waitFor(() => expect(test.bridge.begin).toHaveBeenCalledOnce());
    await test.controller.cancel();
    finish('late-scan');
    await connecting;
    expect(test.bridge.end).toHaveBeenCalledWith('late-scan');
    expect(test.bluetooth.requestDevice).not.toHaveBeenCalled();
    expect(test.controller.getSnapshot()).toMatchObject({
      selecting: false,
      trainer: { status: 'disconnected', message: 'Search cancelled.' },
    });
    test.controller.stop();
  });

  it('keeps the active search when another role requests discovery and rejects expired choices', async () => {
    const test = setup();
    const connecting = test.controller.connect('trainer');
    await test.flush();
    await test.controller.connect('heartRate');
    expect(test.bluetooth.requestDevice).toHaveBeenCalledOnce();
    test.update({
      requestId: 'scan-1',
      closed: false,
      devices: [{ id: 'trainer', name: 'Trainer' }],
    });
    expect(test.controller.getSnapshot().chooser?.devices).toHaveLength(1);
    vi.mocked(test.bridge.choose).mockRejectedValueOnce(new Error('expired'));
    await test.controller.choose('trainer');
    expect(test.controller.getSnapshot().trainer.warning).toContain(
      'selection expired',
    );
    await test.controller.cancel();
    await connecting;
    expect(test.controller.getSnapshot().chooser).toBeUndefined();
    test.controller.stop();
  });

  it('rejects selecting a device already used by the other role without interrupting it', async () => {
    const test = setup();
    const hr = new Characteristic(gattUuid(UUID.heartMeasurement));
    const device = new Device('shared', [service(UUID.heartRate, hr)]);
    const first = test.controller.connect('heartRate');
    await test.flush();
    test.pick(device);
    await first;
    const second = test.controller.connect('trainer');
    await test.flush();
    test.pick(device);
    await second;
    expect(test.controller.getSnapshot().trainer.message).toContain(
      'already used by the other connection',
    );
    expect(test.controller.getSnapshot().heartRate.status).toBe('connected');
    hr.packet(0, 130);
    expect(test.controller.getSnapshot().heartRate.heartRate?.value).toBe(130);
    expect(device.gatt.disconnect).not.toHaveBeenCalled();
    test.controller.stop();
  });

  it('surfaces discovery cleanup failures while preserving a successful connection', async () => {
    const test = setup();
    vi.mocked(test.bridge.end).mockRejectedValueOnce(new Error('cleanup'));
    const hr = new Characteristic(gattUuid(UUID.heartMeasurement));
    const connecting = test.controller.connect('heartRate');
    await test.flush();
    test.pick(new Device('strap', [service(UUID.heartRate, hr)]));
    await connecting;
    expect(test.controller.getSnapshot().heartRate).toMatchObject({
      status: 'connected',
      warning: expect.stringContaining('search cleanup failed'),
    });
    expect(test.controller.getSnapshot().selecting).toBe(false);
    test.controller.stop();
  });

  it('keeps trainer and explicitly selected HR separate, switches source and rejects late notifications', async () => {
    const test = setup();
    const power = new Characteristic(gattUuid(UUID.powerMeasurement));
    const strap = new Characteristic(gattUuid(UUID.heartMeasurement));
    const watch = new Characteristic(gattUuid(UUID.heartMeasurement));
    const trainer = new Device('trainer', [service(UUID.cyclingPower, power)]);
    const first = new Device('strap', [service(UUID.heartRate, strap)]);
    const second = new Device('watch', [service(UUID.heartRate, watch)]);
    for (const [role, device] of [
      ['trainer', trainer],
      ['heartRate', first],
    ] as const) {
      const connect = test.controller.connect(role);
      await test.flush();
      test.pick(device);
      await connect;
    }
    test.setNow(100);
    power.packet(0, 0, 210, 0);
    strap.packet(0, 142);
    expect(test.controller.getSnapshot().trainer.power?.value).toBe(210);
    expect(test.controller.getSnapshot().heartRate.heartRate?.value).toBe(142);
    const switchSource = test.controller.connect('heartRate');
    expect(first.gatt.disconnect).toHaveBeenCalled();
    expect(test.controller.getSnapshot().heartRate.heartRate).toBeUndefined();
    await test.flush();
    test.pick(second);
    await switchSource;
    watch.packet(0, 150);
    strap.packet(0, 200);
    expect(test.controller.getSnapshot().heartRate.heartRate?.value).toBe(150);
    expect(test.controller.getSnapshot().trainer.power?.value).toBe(210);
    second.gatt.disconnect();
    watch.packet(0, 201);
    expect(test.controller.getSnapshot().heartRate.status).toBe('error');
    expect(test.controller.getSnapshot().heartRate.heartRate).toBeUndefined();
    test.controller.stop();
  });
  it('handles missing services, malformed notifications, skin contact and cleanup', async () => {
    const test = setup();
    const empty = new Device('empty', []);
    let task = test.controller.connect('trainer');
    await test.flush();
    test.pick(empty);
    await task;
    expect(test.controller.getSnapshot().trainer.message).toContain(
      'No supported telemetry',
    );
    expect(empty.gatt.disconnect).toHaveBeenCalled();
    const hr = new Characteristic(gattUuid(UUID.heartMeasurement));
    const device = new Device('hr', [service(UUID.heartRate, hr)]);
    task = test.controller.connect('heartRate');
    await test.flush();
    test.pick(device);
    await task;
    hr.packet(6, 120);
    hr.packet(4, 120);
    expect(test.controller.getSnapshot().heartRate.heartRate).toBeUndefined();
    expect(test.controller.getSnapshot().heartRate.warning).toContain(
      'skin contact',
    );
    hr.packet(1);
    expect(test.controller.getSnapshot().heartRate.warning).toContain(
      'invalid measurement',
    );
    hr.packet(0, 0);
    expect(test.controller.getSnapshot().heartRate.heartRate?.value).toBe(0);
    expect(test.controller.getSnapshot().heartRate.warning).toBeUndefined();
    test.controller.disconnect('heartRate');
    hr.packet(0, 180);
    expect(test.controller.getSnapshot().heartRate.heartRate).toBeUndefined();
    test.controller.stop();
  });
  it('cancels selection, ignores stale chooser updates and disconnects a late GATT connect', async () => {
    const test = setup();
    const cancelled = test.controller.connect('heartRate');
    await test.flush();
    test.update({
      requestId: 'stale',
      closed: false,
      devices: [{ id: 'wrong', name: 'wrong' }],
    });
    expect(test.controller.getSnapshot().chooser?.devices).toEqual([]);
    await test.controller.cancel();
    await cancelled;
    expect(test.controller.getSnapshot().heartRate.message).toBe(
      'Search cancelled.',
    );
    const device = new Device('delayed', []);
    let finish!: (value: typeof device.gatt) => void;
    device.gatt.connect.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const connecting = test.controller.connect('trainer');
    await test.flush();
    test.pick(device);
    await vi.waitFor(() => expect(device.gatt.connect).toHaveBeenCalled());
    test.controller.disconnect('trainer');
    await connecting;
    finish(device.gatt);
    await vi.waitFor(() =>
      expect(device.gatt.disconnect).toHaveBeenCalledTimes(2),
    );
    expect(test.controller.getSnapshot().trainer.status).toBe('disconnected');
    test.controller.stop();
  });
  it('preserves independent per-metric timestamps and falls back when a preferred source goes stale', async () => {
    const test = setup();
    const cp = new Characteristic(gattUuid(UUID.powerMeasurement));
    const ftms = new Characteristic(gattUuid(UUID.indoorBike));
    const device = new Device('trainer', [
      service(UUID.cyclingPower, cp),
      service(UUID.fitnessMachine, ftms),
    ]);
    const connecting = test.controller.connect('trainer');
    await test.flush();
    test.pick(device);
    await connecting;
    cp.packet(0, 0, 200, 0);
    test.setNow(1000);
    ftms.packet(0x45, 2, 180, 0, 220, 0, 155);
    expect(test.controller.getSnapshot().trainer.power?.value).toBe(200);
    expect(test.controller.getSnapshot().trainer.cadence?.value).toBe(90);
    expect(test.controller.getSnapshot().heartRate.heartRate).toBeUndefined();
    test.setNow(6000);
    ftms.packet(0x41, 0, 230, 0);
    expect(test.controller.getSnapshot().trainer.power?.value).toBe(230);
    expect(test.controller.getSnapshot().trainer.cadence?.at).toBe(1000);
    test.controller.stop();
  });
  it('reports unsupported and unavailable runtimes without opening discovery', async () => {
    const test = setup();
    test.bluetooth.getAvailability.mockResolvedValue(false);
    await test.controller.connect('trainer');
    expect(test.controller.getSnapshot().trainer.message).toContain(
      'unavailable',
    );
    expect(test.bluetooth.requestDevice).not.toHaveBeenCalled();
    const controller = new DeviceController(undefined, test.bridge);
    await controller.connect('heartRate');
    expect(controller.getSnapshot().heartRate.message).toContain(
      'unavailable in this runtime',
    );
    test.controller.stop();
  });
  it('times out a pending setup and ignores its late completion', async () => {
    vi.useFakeTimers();
    const test = setup();
    const device = new Device('timeout', []);
    let finish!: (value: typeof device.gatt) => void;
    device.gatt.connect.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const connecting = test.controller.connect('trainer');
    await test.flush();
    test.pick(device);
    await vi.waitFor(() => expect(device.gatt.connect).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(15_001);
    await connecting;
    expect(test.controller.getSnapshot().trainer.message).toContain(
      'timed out',
    );
    finish(device.gatt);
    await vi.waitFor(() =>
      expect(device.gatt.disconnect).toHaveBeenCalledTimes(2),
    );
    expect(test.controller.getSnapshot().trainer.status).toBe('error');
    test.controller.stop();
  });
  it('removes pending notification listeners on cancellation and keeps subsequent attempts independent', async () => {
    const test = setup();
    const old = new Characteristic(gattUuid(UUID.heartMeasurement));
    let finish!: (value: Characteristic) => void;
    old.startNotifications.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const device = new Device('old', [service(UUID.heartRate, old)]);
    const connecting = test.controller.connect('heartRate');
    await test.flush();
    test.pick(device);
    await vi.waitFor(() => expect(old.startNotifications).toHaveBeenCalled());
    test.controller.disconnect('heartRate');
    await connecting;
    const current = new Characteristic(gattUuid(UUID.heartMeasurement));
    const retry = test.controller.connect('heartRate');
    await test.flush();
    test.pick(new Device('new', [service(UUID.heartRate, current)]));
    await retry;
    finish(old);
    current.packet(0, 130);
    old.packet(0, 200);
    expect(test.controller.getSnapshot().heartRate.heartRate?.value).toBe(130);
    expect(test.controller.getSnapshot().heartRate.services).toEqual([
      'Heart Rate',
    ]);
    test.controller.stop();
  });
});
