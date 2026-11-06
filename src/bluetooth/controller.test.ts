import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DeviceController,
  type BluetoothBridge,
  type ChooserUpdate,
} from './controller';
import { gattUuid, UUID } from './protocol';

class Characteristic extends EventTarget {
  value?: DataView;
  properties = { notify: true };
  startNotifications = vi.fn(async () => this);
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
const service = (id: number, characteristic: Characteristic) => ({
  uuid: gattUuid(id),
  getCharacteristics: async () => [characteristic],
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
