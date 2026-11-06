import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COMMAND_TIMEOUT_MS,
  FtmsChannel,
  powerCommand,
  readPowerRange,
  targetWatts,
} from './ftms';
import { features, packet, range, SimulatedTrainer } from './test-fixtures';

afterEach(() => vi.useRealTimers());

describe('FTMS protocol', () => {
  it('requires target power support and validates signed ranges and increments', () => {
    expect(readPowerRange(features(), range())).toEqual({
      min: 0,
      max: 2000,
      step: 1,
    });
    for (const data of [
      packet(0, 0),
      packet(0xff, 0xff, 0xd0, 7, 1, 0),
      packet(0, 0, 0xd0, 7, 0, 0),
      packet(50, 0, 40, 0, 1, 0),
    ])
      expect(() => readPowerRange(features(), data)).toThrow();
    expect(() =>
      readPowerRange(packet(0, 0, 0, 0, 0, 0, 0, 0), range()),
    ).toThrow(/advertise/);
  });

  it('bounds before quantizing down and encodes little-endian signed target power', () => {
    const limits = { min: 10, max: 500, step: 5 };
    expect(targetWatts(234, 300, limits)).toBe(230);
    expect(powerCommand(300)).toEqual(Uint8Array.of(5, 0x2c, 1));
    for (const watts of [NaN, Infinity, -1, 0, 9, 301, 100000])
      expect(() => targetWatts(watts, 300, limits)).toThrow();
    for (const ceiling of [NaN, 0, 49, 601, 200.5])
      expect(() => targetWatts(100, ceiling, limits)).toThrow();
    for (const watts of [0, -1, 200.5, 601, NaN])
      expect(() => powerCommand(watts)).toThrow();
  });

  it('requires both write completion and matching successful indication', async () => {
    const port = new SimulatedTrainer();
    let finishWrite!: () => void;
    port.writeControl = () =>
      new Promise<void>((resolve) => {
        finishWrite = resolve;
      });
    const channel = new FtmsChannel(port);
    const complete = vi.fn();
    const command = channel.execute(Uint8Array.of(0)).then(complete);
    await Promise.resolve();
    port.respond(0);
    await Promise.resolve();
    expect(complete).not.toHaveBeenCalled();
    finishWrite();
    await command;
    expect(complete).toHaveBeenCalledOnce();
    channel.close();
  });

  it.each([2, 3, 4, 5])(
    'surfaces result %s without retrying',
    async (result) => {
      const port = new SimulatedTrainer();
      port.result = result;
      const channel = new FtmsChannel(port);
      await expect(channel.execute(Uint8Array.of(0))).rejects.toThrow();
      expect(port.writes).toEqual([[0]]);
      channel.close();
    },
  );

  it('rejects concurrent procedures and retires a timed-out channel despite a late response', async () => {
    vi.useFakeTimers();
    const port = new SimulatedTrainer();
    port.autoRespond = false;
    const channel = new FtmsChannel(port);
    const first = expect(channel.execute(Uint8Array.of(0))).rejects.toThrow(
      /timed out/,
    );
    await expect(channel.execute(Uint8Array.of(7))).rejects.toThrow(
      /already in progress/,
    );
    await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS);
    await first;
    port.respond(0);
    await expect(channel.execute(Uint8Array.of(0))).rejects.toThrow(
      /timed out/,
    );
    expect(port.writes).toEqual([[0]]);
    channel.close();
  });

  it.each([
    [0x80, 5, 1],
    [0x80, 0],
    [0x80, 0, 6],
    [0x81, 0, 1],
  ])(
    'retires the channel after a malformed or mismatched response %j',
    async (...bytes) => {
      const port = new SimulatedTrainer();
      port.autoRespond = false;
      const channel = new FtmsChannel(port);
      const pending = expect(channel.execute(Uint8Array.of(0))).rejects.toThrow(
        /Invalid trainer response/,
      );
      await Promise.resolve();
      port.control.forEach((listener) => listener(packet(...bytes)));
      await pending;
      expect(channel.usable).toBe(false);
      channel.close();
    },
  );
});
