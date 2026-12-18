import { afterEach, describe, expect, it, vi } from 'vitest';
import { gattUuid, UUID } from './protocol';
import { openFtmsPort } from './trainer-control';

class Characteristic extends EventTarget {
  value?: DataView;
  properties = { notify: true, read: true, write: true, indicate: true };
  startNotifications = vi.fn(async () => this);
  readValue = vi.fn(async () => this.value ?? new DataView(new ArrayBuffer(0)));

  constructor(readonly uuid: string) {
    super();
  }

  packet(...bytes: number[]) {
    this.value = new DataView(Uint8Array.from(bytes).buffer);
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

function dataView(...bytes: number[]) {
  return new DataView(Uint8Array.from(bytes).buffer);
}

function setup() {
  const feature = new Characteristic(gattUuid(0x2acc));
  feature.value = dataView(2, 0x40, 0, 0, 8, 0, 0, 0);
  const range = new Characteristic(gattUuid(0x2ad8));
  range.value = dataView(0, 0, 0xd0, 7, 1, 0);
  const control = new Characteristic(gattUuid(0x2ad9));
  const status = new Characteristic(gattUuid(0x2ada));
  const bike = new Characteristic(gattUuid(UUID.indoorBike));
  const service = {
    uuid: gattUuid(UUID.fitnessMachine),
    getCharacteristics: vi.fn(async () => [
      feature,
      range,
      control,
      status,
      bike,
    ]),
  };
  const server = {
    connected: true,
    getPrimaryServices: vi.fn(async () => [service]),
  } as unknown as BluetoothRemoteGATTServer;
  let current = true;
  const invalidationListeners = new Set<() => void>();
  const binding = {
    id: {},
    isCurrent: () => current,
    onInvalidated: vi.fn((listener: () => void) => {
      invalidationListeners.add(listener);
      return () => invalidationListeners.delete(listener);
    }),
    release: vi.fn(() => {
      current = false;
    }),
    retire: vi.fn(),
  };
  return {
    server,
    binding,
    feature,
    range,
    control,
    status,
    bike,
    invalidationListeners,
    invalidate() {
      current = false;
      for (const listener of [...invalidationListeners]) listener();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('openFtmsPort', () => {
  it('discovers FTMS capabilities, enables notifications, and releases its binding on close', async () => {
    const test = setup();
    const removeControlListener = vi.spyOn(test.control, 'removeEventListener');
    const removeStatusListener = vi.spyOn(test.status, 'removeEventListener');
    const port = await openFtmsPort(test.server, test.binding);
    const onControl = vi.fn();
    const onStatus = vi.fn();

    expect(port.isCurrent()).toBe(true);
    expect(test.control.startNotifications).toHaveBeenCalledOnce();
    expect(test.status.startNotifications).toHaveBeenCalledOnce();
    expect(test.bike.startNotifications).not.toHaveBeenCalled();
    port.onControl(onControl);
    port.onStatus(onStatus);
    test.control.packet(0x80, 0, 1);
    test.status.packet(0x01);
    expect(onControl).toHaveBeenCalledOnce();
    expect(onStatus).toHaveBeenCalledOnce();

    port.close();
    test.control.packet(0x80, 0, 1);
    test.status.packet(0x01);
    expect(removeControlListener).toHaveBeenCalledWith(
      'characteristicvaluechanged',
      expect.any(Function),
    );
    expect(removeStatusListener).toHaveBeenCalledWith(
      'characteristicvaluechanged',
      expect.any(Function),
    );
    expect(test.invalidationListeners.size).toBe(0);
    expect(test.binding.release).toHaveBeenCalledOnce();
    expect(test.binding.retire).not.toHaveBeenCalled();
    expect(port.isCurrent()).toBe(false);
    expect(onControl).toHaveBeenCalledOnce();
    expect(onStatus).toHaveBeenCalledOnce();
  });

  it.each(['missing-status-notify', 'unsupported-target-power'] as const)(
    'rejects %s before enabling notifications and retires the binding',
    async (failure) => {
      const test = setup();
      if (failure === 'missing-status-notify')
        test.status.properties.notify = false;
      else test.feature.value = dataView(0, 0, 0, 0, 0, 0, 0, 0);

      await expect(openFtmsPort(test.server, test.binding)).rejects.toThrow();

      expect(test.control.startNotifications).not.toHaveBeenCalled();
      expect(test.status.startNotifications).not.toHaveBeenCalled();
      expect(test.binding.release).toHaveBeenCalledOnce();
      expect(test.binding.retire).toHaveBeenCalledOnce();
      expect(test.invalidationListeners.size).toBe(0);
    },
  );

  it('removes notification listeners and makes the port unusable when its binding is invalidated', async () => {
    const test = setup();
    const removeControlListener = vi.spyOn(test.control, 'removeEventListener');
    const removeStatusListener = vi.spyOn(test.status, 'removeEventListener');
    const port = await openFtmsPort(test.server, test.binding);
    const onControl = vi.fn();
    const onInvalidated = vi.fn();
    port.onControl(onControl);
    port.onInvalidated(onInvalidated);

    test.invalidate();

    expect(onInvalidated).toHaveBeenCalledOnce();
    expect(test.binding.release).toHaveBeenCalledOnce();
    expect(test.invalidationListeners.size).toBe(0);
    expect(removeControlListener).toHaveBeenCalledWith(
      'characteristicvaluechanged',
      expect.any(Function),
    );
    expect(removeStatusListener).toHaveBeenCalledWith(
      'characteristicvaluechanged',
      expect.any(Function),
    );
    expect(port.isCurrent()).toBe(false);
    expect(() => port.writeControl(Uint8Array.of(0))).toThrow(/changed/);
    test.control.packet(0x80, 0, 1);
    expect(onControl).not.toHaveBeenCalled();
  });
});
