import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErgController, FRESHNESS_MS, type ErgInput } from './controller';
import { COMMAND_TIMEOUT_MS } from './ftms';
import { SimulatedTrainer } from './test-fixtures';

const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
let now: number;
let port: SimulatedTrainer;
let controller: ErgController;
function input(change: Partial<ErgInput> = {}): ErgInput {
  return {
    lifecycle: 'running',
    rideId: 'ride-1',
    skipSequence: 0,
    targetWatts: 150,
    at: now,
    cadence: { value: 80, at: now },
    power: { value: 100, at: now },
    ...change,
  };
}
async function arm() {
  controller.update(input());
  controller.arm(200, true);
  await settle();
}
beforeEach(() => {
  vi.useFakeTimers();
  now = 100;
  port = new SimulatedTrainer();
  controller = new ErgController(port, () => now);
});
afterEach(async () => {
  controller.dispose();
  await settle();
  vi.useRealTimers();
});

describe('ERG lifecycle', () => {
  it('writes nothing until explicit consent with fresh cadence/power and a running target', async () => {
    controller.update(input());
    controller.arm(200, false);
    await settle();
    expect(port.writes).toEqual([]);
    for (const change of [
      { lifecycle: 'paused' as const },
      { targetWatts: null },
      { cadence: null },
      { power: null },
      { targetWatts: 201 },
    ]) {
      controller.update(input(change));
      controller.arm(200, true);
      await settle();
      expect(port.writes).toEqual([]);
    }
    await arm();
    expect(port.writes).toEqual([[0], [5, 50, 0], [7]]);
    expect(controller.getSnapshot()).toMatchObject({
      armed: true,
      phase: 'active',
      acknowledgedWatts: 50,
    });
  });

  it('ramps increases at most 25 watts each second and applies decreases immediately', async () => {
    await arm();
    now += 1000;
    controller.update(input());
    await settle();
    expect(port.writes.at(-1)).toEqual([5, 75, 0]);
    now += 900;
    controller.update(input({ targetWatts: 200 }));
    await settle();
    expect(port.writes.at(-1)).toEqual([5, 75, 0]);
    controller.update(input({ targetWatts: 30 }));
    await settle();
    expect(port.writes.at(-1)).toEqual([5, 30, 0]);
  });

  it.each([
    { lifecycle: 'paused' as const },
    { lifecycle: 'stopped' as const },
    { lifecycle: 'completed' as const },
    { skipSequence: 1 },
    { rideId: 'other' },
    { cadence: { value: 0, at: 100 } },
    { cadence: { value: 49, at: 100 } },
    { cadence: null },
    { targetWatts: NaN },
    { targetWatts: 250 },
  ])(
    'disarms and resets on lifecycle/safety input %j without auto-rearming',
    async (change) => {
      await arm();
      controller.update(input(change));
      expect(controller.getSnapshot().armed).toBe(false);
      await settle();
      expect(port.writes.at(-1)).toEqual([1]);
      expect(controller.getSnapshot().release).toBe('acknowledged');
      const count = port.writes.length;
      controller.update(input());
      now += 1000;
      controller.update(input());
      await settle();
      expect(port.writes).toHaveLength(count);
    },
  );

  it('watchdog releases on stale data even if the player sends nothing', async () => {
    await arm();
    now += FRESHNESS_MS;
    await vi.advanceTimersByTimeAsync(250);
    expect(controller.getSnapshot()).toMatchObject({
      armed: false,
      release: 'acknowledged',
    });
    expect(port.writes.at(-1)).toEqual([1]);
  });

  it('manual override cancels pending startup targets and resets after request acknowledgement', async () => {
    port.autoRespond = false;
    controller.update(input());
    controller.arm(200, true);
    await settle();
    controller.disengage();
    expect(controller.getSnapshot()).toMatchObject({
      armed: false,
      release: 'pending',
    });
    controller.update(input({ targetWatts: 200 }));
    port.respond(0);
    await settle();
    expect(port.writes).toEqual([[0], [1]]);
    port.respond(1);
    await settle();
    expect(controller.getSnapshot().release).toBe('acknowledged');
  });

  it('override while a target is pending never overlaps writes or restarts the trainer', async () => {
    await arm();
    port.autoRespond = false;
    now += 1000;
    controller.update(input());
    await settle();
    controller.disengage();
    const before = port.writes.length;
    await settle();
    expect(port.writes).toHaveLength(before);
    port.respond(5);
    await settle();
    expect(port.writes.at(-1)).toEqual([1]);
    port.respond(1);
    await settle();
    expect(controller.getSnapshot()).toMatchObject({
      armed: false,
      release: 'acknowledged',
    });
  });

  it('submits a target synchronously and never sends another target after override returns', async () => {
    await arm();
    now += 1000;
    controller.update(input());
    const submitted = port.writes.filter((bytes) => bytes[0] === 5);
    expect(submitted).toEqual([
      [5, 50, 0],
      [5, 75, 0],
    ]);
    controller.disengage();
    await settle();
    expect(port.writes.filter((bytes) => bytes[0] === 5)).toEqual(submitted);
    expect(port.writes.at(-1)).toEqual([1]);
  });

  it('keeps disconnect uncertainty when reset acknowledgement and disconnect race', async () => {
    await arm();
    port.autoRespond = false;
    controller.disengage();
    await settle();
    port.respond(1);
    port.disconnect();
    await settle();
    expect(controller.getSnapshot()).toMatchObject({
      armed: false,
      phase: 'fault',
      release: 'unconfirmed',
    });
  });

  it('reports an unconfirmed reset on timeout and rejects rearming on the same connection', async () => {
    await arm();
    port.autoRespond = false;
    controller.disengage();
    await settle();
    await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS);
    expect(controller.getSnapshot()).toMatchObject({
      armed: false,
      phase: 'fault',
      release: 'unconfirmed',
    });
    const before = port.writes.length;
    port.respond(1);
    controller.update(input());
    controller.arm(200, true);
    await settle();
    expect(port.writes).toHaveLength(before);
  });

  it('never retries or issues reset after a target timeout with an uncertain in-flight procedure', async () => {
    await arm();
    port.autoRespond = false;
    now += 1000;
    controller.update(input());
    await settle();
    const before = port.writes.length;
    await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS);
    expect(controller.getSnapshot()).toMatchObject({
      armed: false,
      phase: 'fault',
      release: 'unconfirmed',
    });
    expect(port.writes).toHaveLength(before);
  });

  it('keeps failed release explicit when the trainer returns a failed result', async () => {
    await arm();
    port.result = 4;
    controller.disengage();
    await settle();
    expect(controller.getSnapshot()).toMatchObject({
      phase: 'fault',
      release: 'unconfirmed',
    });
    expect(controller.getSnapshot().message).toContain('Reset is unconfirmed');
  });

  it('does not seize control again when another client takes over', async () => {
    await arm();
    port.notify(0xff);
    const before = port.writes.length;
    controller.update(input());
    controller.arm(200, true);
    await settle();
    expect(controller.getSnapshot().armed).toBe(false);
    expect(port.writes).toHaveLength(before);
  });

  it('cancels the queued reset if control is lost while override waits for a target', async () => {
    await arm();
    port.autoRespond = false;
    now += 1000;
    controller.update(input());
    await settle();
    controller.disengage();
    port.notify(0xff);
    port.respond(5);
    await settle();
    expect(port.writes.at(-1)).toEqual([5, 75, 0]);
    expect(controller.getSnapshot()).toMatchObject({
      armed: false,
      phase: 'fault',
      release: 'unconfirmed',
    });
  });

  it('uses the latest target after a pending target without queuing skipped values', async () => {
    await arm();
    port.autoRespond = false;
    now += 1000;
    controller.update(input());
    await settle();
    controller.update(input({ targetWatts: 180 }));
    controller.update(input({ targetWatts: 40 }));
    port.respond(5);
    await settle();
    port.autoRespond = true;
    await vi.advanceTimersByTimeAsync(250);
    expect(port.writes.filter((bytes) => bytes[0] === 5)).toEqual([
      [5, 50, 0],
      [5, 75, 0],
      [5, 40, 0],
    ]);
  });

  it('revalidates heartbeat and telemetry after a slow request-control response', async () => {
    port.autoRespond = false;
    controller.update(input());
    controller.arm(200, true);
    await settle();
    now += FRESHNESS_MS;
    port.respond(0);
    await settle();
    expect(port.writes).toEqual([[0], [1]]);
    port.respond(1);
    await settle();
    expect(controller.getSnapshot().armed).toBe(false);
  });

  it('keeps new controllers off and gives each connection a new consent boundary', async () => {
    await arm();
    port.disconnect();
    controller.dispose();
    await settle();
    port = new SimulatedTrainer();
    controller = new ErgController(port, () => now);
    controller.update(input());
    await settle();
    expect(controller.getSnapshot()).toMatchObject({
      armed: false,
      phase: 'off',
    });
    expect(port.writes).toEqual([]);
  });

  it('disconnect during startup invalidates delayed results and reconnect remains off', async () => {
    port.autoRespond = false;
    controller.update(input());
    controller.arm(200, true);
    await settle();
    port.disconnect();
    port.current = true;
    port.respond(0);
    controller.update(input());
    await settle();
    expect(controller.getSnapshot()).toMatchObject({
      armed: false,
      phase: 'fault',
    });
    expect(port.writes).toEqual([[0]]);
  });

  it('releases during disposal and closes listeners only after reset settles', async () => {
    await arm();
    port.autoRespond = false;
    controller.dispose();
    expect(controller.getSnapshot().armed).toBe(false);
    await settle();
    expect(port.writes.at(-1)).toEqual([1]);
    expect(port.control.size).toBe(1);
    port.respond(1);
    await settle();
    expect(port.control.size).toBe(0);
  });
});
