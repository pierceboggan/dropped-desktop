import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceSnapshot } from '../bluetooth/controller';
import { WORKOUTS } from '../domain';
import { PlayerController } from '../player/controller';
import { PlayerTrainerBinding } from './player-binding';
import { SimulatedTrainer } from './test-fixtures';

class Devices {
  port = new SimulatedTrainer();
  retired = false;
  listeners = new Set<() => void>();
  snapshot: DeviceSnapshot = {
    trainer: {
      status: 'connected',
      name: 'Test trainer',
      message: '',
      services: [],
    },
    heartRate: { status: 'disconnected', message: '', services: [] },
    now: 100,
    selecting: false,
  };
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  openTrainerControl = vi.fn(async () => {
    if (this.retired)
      throw new Error('Reconnect the trainer before preparing ERG again.');
    return this.port;
  });
  requireTrainerReconnect() {
    if (this.snapshot.trainer.status !== 'connected') return;
    this.retired = true;
    this.port.retire();
  }
  emit() {
    this.listeners.forEach((listener) => listener());
  }
  readings(now: number) {
    this.snapshot = {
      ...this.snapshot,
      now,
      trainer: {
        ...this.snapshot.trainer,
        cadence: { value: 80, at: now, source: 'Test', priority: 1 },
        power: { value: 100, at: now, source: 'Test', priority: 1 },
      },
    };
    this.emit();
  }
  disconnect() {
    this.port.disconnect();
    this.snapshot = {
      ...this.snapshot,
      trainer: { ...this.snapshot.trainer, status: 'disconnected' },
    };
    this.emit();
  }
  reconnect() {
    this.retired = false;
    this.port = new SimulatedTrainer();
    this.snapshot = {
      ...this.snapshot,
      trainer: { ...this.snapshot.trainer, status: 'connected' },
    };
    this.emit();
  }
}
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
let now: number;
let devices: Devices;
let player: PlayerController;
let binding: PlayerTrainerBinding;
beforeEach(() => {
  now = 100;
  vi.useFakeTimers();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  devices = new Devices();
  player = new PlayerController(
    () => ({ monotonicMs: now, wallTimeMs: 1800000000000 + now }),
    () => 'test-ride',
  );
  binding = new PlayerTrainerBinding(player, devices);
  binding.start();
  devices.readings(now);
  player.start(WORKOUTS[0], 200);
});
afterEach(async () => {
  binding.stop();
  await settle();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function enable() {
  await binding.prepare();
  binding.getSnapshot().controller!.arm(200, true);
  await settle();
}

describe('player ERG binding', () => {
  it('does not replace an armed session or send new commands when prepare is requested', async () => {
    await enable();
    const erg = binding.getSnapshot().controller;
    const writes = devices.port.writes.slice();
    await binding.prepare();
    expect(binding.getSnapshot().controller).toBe(erg);
    expect(binding.getSnapshot().message).toContain('Disengage ERG');
    expect(devices.openTrainerControl).toHaveBeenCalledOnce();
    expect(devices.port.writes).toEqual(writes);
  });

  it('coalesces repeated prepare requests while acquisition is pending', async () => {
    let finish!: (port: SimulatedTrainer) => void;
    devices.openTrainerControl.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const first = binding.prepare();
    await binding.prepare();
    expect(devices.openTrainerControl).toHaveBeenCalledOnce();
    expect(binding.getSnapshot().preparing).toBe(true);
    finish(devices.port);
    await first;
    expect(binding.getSnapshot().controller).not.toBeNull();
    expect(devices.port.writes).toEqual([]);
  });

  it('prepares only on request, and keeps target writes behind separate consent', async () => {
    expect(devices.openTrainerControl).not.toHaveBeenCalled();
    await binding.prepare();
    expect(devices.port.writes).toEqual([]);
    binding.getSnapshot().controller!.arm(200, false);
    await settle();
    expect(devices.port.writes).toEqual([]);
    binding.getSnapshot().controller!.arm(200, true);
    await settle();
    expect(devices.port.writes.slice(0, 3)).toEqual([[0], [5, 50, 0], [7]]);
  });

  it.each(['pause', 'skip', 'finish', 'cancel'] as const)(
    'disarms synchronously on real player %s events',
    async (command) => {
      await enable();
      const erg = binding.getSnapshot().controller!;
      expect(erg.getSnapshot().armed).toBe(true);
      player.dispatch(command);
      expect(erg.getSnapshot().armed).toBe(false);
      await settle();
      expect(erg.getSnapshot().release).toBe('acknowledged');
      const written = devices.port.writes.length;
      if (command === 'pause') player.dispatch('resume');
      devices.readings(now);
      await settle();
      expect(devices.port.writes).toHaveLength(written);
    },
  );

  it('disarms on a player clock gap and cannot refresh its heartbeat from device updates', async () => {
    await enable();
    now += 3000;
    devices.readings(now);
    expect(binding.getSnapshot().controller!.getSnapshot().armed).toBe(false);
    await settle();
    now += 6000;
    player.tick();
    expect(player.getSnapshot()?.pauseReason).toBe('clock-gap');
    expect(binding.getSnapshot().controller!.getSnapshot().armed).toBe(false);
  });

  it('disarms before navigation and cancels a late preparation without control writes', async () => {
    let finish!: (port: SimulatedTrainer) => void;
    devices.openTrainerControl.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const preparing = binding.prepare();
    binding.disengage('Navigating away.');
    finish(devices.port);
    await preparing;
    expect(binding.getSnapshot()).toMatchObject({
      controller: null,
      preparing: false,
    });
    expect(devices.port.writes).toEqual([]);
    expect(devices.port.control.size).toBe(0);
    await enable();
    binding.disengage('Navigating away.');
    expect(binding.getSnapshot().controller!.getSnapshot().armed).toBe(false);
    await settle();
    expect(devices.port.writes.at(-1)).toEqual([1]);
  });

  it('displays acquisition errors and closes ports returned after unmount', async () => {
    devices.openTrainerControl.mockRejectedValueOnce(
      new Error('FTMS unsupported'),
    );
    await binding.prepare();
    expect(binding.getSnapshot().message).toBe('FTMS unsupported');
    let finish!: (port: SimulatedTrainer) => void;
    devices.openTrainerControl.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = binding.prepare();
    binding.stop();
    finish(devices.port);
    await pending;
    expect(devices.port.writes).toEqual([]);
    expect(binding.getSnapshot().controller).toBeNull();
  });

  it('actual durable restore requires reconnect, explicit Resume and separate ERG consent', async () => {
    const state = player.getSnapshot()!;
    const checkpoint = {
      id: state.id,
      snapshot: state.snapshot,
      recoverable: true,
      endReason: null,
      startedAt: state.startedAt,
      sequence: state.sequence,
      intervalIndex: state.intervalIndex,
      intervalElapsedMs: state.intervalElapsedMs,
      activeElapsedMs: state.activeElapsedMs,
      results: state.results,
    };
    await enable();
    player.dispatch('cancel');
    await settle();
    player.restore(checkpoint);
    expect(player.getSnapshot()).toMatchObject({
      status: 'paused',
      pauseReason: 'recovery',
    });
    expect(binding.getSnapshot().controller).toBeNull();
    await binding.prepare();
    expect(binding.getSnapshot().message).toContain('Disconnect and reconnect');
    devices.disconnect();
    devices.reconnect();
    devices.readings(now);
    await binding.prepare();
    const erg = binding.getSnapshot().controller!;
    erg.arm(200, true);
    expect(erg.getSnapshot().armed).toBe(false);
    expect(devices.port.writes).toEqual([]);
    player.dispatch('resume');
    expect(devices.port.writes).toEqual([]);
    erg.arm(200, true);
    await settle();
    expect(erg.getSnapshot().armed).toBe(true);
  });

  it('reconnect alone leaves the old session invalidated until explicit preparation', async () => {
    await enable();
    const old = binding.getSnapshot().controller!;
    devices.disconnect();
    devices.reconnect();
    devices.readings(now);
    expect(old.getSnapshot().armed).toBe(false);
    expect(devices.openTrainerControl).toHaveBeenCalledOnce();
    expect(devices.port.writes).toEqual([]);
    await binding.prepare();
    expect(binding.getSnapshot().controller!.getSnapshot().armed).toBe(false);
    expect(devices.port.writes).toEqual([]);
  });

  it.each(['tick', 'pause'] as const)(
    'uses the settled target when %s crosses an interval boundary',
    async (command) => {
      player.dispatch('cancel');
      player.start(
        {
          ...WORKOUTS[0],
          blocks: [
            { label: 'High', minutes: 1, intensity: 100 },
            { label: 'Low', minutes: 1, intensity: 20 },
          ],
        },
        200,
      );
      for (let second = 0; second < 58; second++) {
        now += 1000;
        player.tick();
      }
      devices.readings(now);
      await enable();
      now += 1000;
      devices.readings(now);
      player.tick();
      await settle();
      expect(devices.port.writes.at(-1)).toEqual([5, 75, 0]);
      devices.port.autoRespond = false;
      now += 1000;
      // Deliver the transition before another device snapshot to isolate the boundary.
      player.dispatch(command);
      await settle();
      expect(devices.port.writes.at(-1)).toEqual(
        command === 'pause' ? [1] : [5, 40, 0],
      );
      expect(devices.port.writes).not.toContainEqual([5, 100, 0]);
      devices.port.respond(command === 'pause' ? 1 : 5);
      devices.port.autoRespond = true;
      await settle();
    },
  );

  it('retains the required reconnect when the restored ride resumes before binding remount', async () => {
    const state = player.getSnapshot()!;
    player.dispatch('cancel');
    player.restore({
      id: state.id,
      snapshot: state.snapshot,
      recoverable: true,
      endReason: null,
      startedAt: state.startedAt,
      sequence: state.sequence,
      intervalIndex: state.intervalIndex,
      intervalElapsedMs: state.intervalElapsedMs,
      activeElapsedMs: state.activeElapsedMs,
      results: state.results,
    });
    player.dispatch('resume');
    binding.stop();
    binding = new PlayerTrainerBinding(player, devices);
    binding.start();
    await binding.prepare();
    expect(binding.getSnapshot().controller).toBeNull();
    expect(binding.getSnapshot().message).toContain('Reconnect');
    expect(devices.port.writes).toEqual([]);
    devices.disconnect();
    devices.reconnect();
    devices.readings(now);
    await binding.prepare();
    expect(binding.getSnapshot().controller!.getSnapshot().armed).toBe(false);
  });
});
