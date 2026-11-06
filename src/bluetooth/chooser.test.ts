import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChooserUpdate } from './controller';
const require = createRequire(import.meta.url);
const { createBluetoothChooser } = require('../../electron/bluetooth.cjs') as {
  createBluetoothChooser: (
    send: (update: ChooserUpdate) => void,
    timeout?: number,
  ) => {
    begin(): string;
    update(
      event: { preventDefault(): void },
      devices: unknown[],
      callback: (id: string) => void,
      trusted: boolean,
    ): void;
    choose(id: unknown, device: unknown): boolean;
    end(id: unknown): boolean;
    cancel(): void;
  };
};
afterEach(() => vi.useRealTimers());
describe('bounded explicit Electron chooser', () => {
  it('never auto-selects, rejects arbitrary/stale choices and settles the latest callback once', () => {
    const send = vi.fn();
    const chooser = createBluetoothChooser(send);
    const first = vi.fn();
    const latest = vi.fn();
    const event = { preventDefault: vi.fn() };
    chooser.update(event, [{ deviceId: 'unasked' }], first, true);
    expect(first).toHaveBeenLastCalledWith('');
    const id = chooser.begin();
    expect(() => chooser.begin()).toThrow();
    chooser.update(
      event,
      [{ deviceId: 'a', deviceName: 'Trainer' }],
      first,
      true,
    );
    expect(first).toHaveBeenCalledTimes(1);
    chooser.update(
      event,
      [{ deviceId: 'b', deviceName: 'Strap' }],
      latest,
      true,
    );
    expect(() => chooser.choose(id, 'a')).toThrow();
    expect(() => chooser.choose(id, 'unknown')).toThrow();
    expect(() => chooser.choose('stale', 'b')).toThrow();
    expect(() => chooser.choose(id, {})).toThrow();
    chooser.choose(id, 'b');
    expect(latest).toHaveBeenCalledExactlyOnceWith('b');
    expect(chooser.end(id)).toBe(false);
    expect(send.mock.lastCall?.[0].closed).toBe(true);
    const second = chooser.begin();
    expect(() => chooser.choose(id, null)).toThrow();
    chooser.choose(second, null);
    expect(event.preventDefault).toHaveBeenCalledTimes(3);
  });
  it('bounds device data and cancels on timeout/close without retaining callbacks', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const chooser = createBluetoothChooser(send, 100);
    const callback = vi.fn();
    chooser.begin();
    chooser.update(
      { preventDefault() {} },
      Array.from({ length: 100 }, (_, id) => ({
        deviceId: String(id),
        deviceName: '\n' + 'x'.repeat(500),
      })),
      callback,
      true,
    );
    expect(send.mock.lastCall?.[0].devices).toHaveLength(60);
    expect(send.mock.lastCall?.[0].devices[0].name).toHaveLength(100);
    vi.advanceTimersByTime(100);
    expect(callback).toHaveBeenCalledExactlyOnceWith('');
    chooser.cancel();
    expect(callback).toHaveBeenCalledTimes(1);
    chooser.begin();
    chooser.update({ preventDefault() {} }, [], callback, false);
    expect(callback).toHaveBeenLastCalledWith('');
    chooser.cancel();
  });
});
