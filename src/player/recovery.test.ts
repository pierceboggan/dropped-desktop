import { describe, expect, it } from 'vitest';
import type { Workout } from '../domain';
import { PlayerController } from './controller';
import {
  captureWorkout,
  startExecution,
  targetWatts,
  updateExecution,
} from './engine';
import { restoreExecution } from './recovery';
import type {
  ExecutionEvent,
  ExecutionRecovery,
  ExecutionState,
} from './types';

const workout: Workout = {
  id: 'synthetic-recovery',
  name: 'Simulated recovery',
  category: 'endurance',
  description: 'Synthetic restart fixture.',
  cue: 'Synthetic measurements only.',
  blocks: [
    { label: 'First', minutes: 1 / 60, intensity: 50 },
    { label: 'Second', minutes: 2 / 60, intensity: 65 },
    { label: 'Third', minutes: 1 / 60, intensity: 40 },
  ],
};
const scheduledRide = {
  id: 'scheduled-recovery',
  workoutId: workout.id,
  date: '2026-12-11',
  notes: 'Keep the effort steady.',
  source: 'manual' as const,
};
const epoch = 1_800_000_000_000;
const clock = (ms: number) => ({ monotonicMs: ms, wallTimeMs: epoch + ms });
const start = () =>
  startExecution('same-ride', captureWorkout(workout, 220), clock(0)).state;
const startScheduled = () =>
  startExecution(
    'same-ride',
    captureWorkout(workout, 220, scheduledRide),
    clock(0),
  ).state;
function checkpoint(state: ExecutionState): ExecutionRecovery {
  return JSON.parse(
    JSON.stringify({
      id: state.id,
      snapshot: state.snapshot,
      startedAt: state.startedAt,
      intervalIndex: state.intervalIndex,
      intervalElapsedMs: state.intervalElapsedMs,
      activeElapsedMs: state.activeElapsedMs,
      results: state.results,
      sequence: state.sequence,
      recoverable: state.status !== 'ended',
      endReason: state.endReason,
    }),
  );
}

describe('player recovery', () => {
  it('preserves scheduled ride metadata and its workout association', () => {
    const restored = restoreExecution(
      checkpoint(startScheduled()),
      clock(60_000),
    );
    expect(restored.snapshot.workout.id).toBe(scheduledRide.workoutId);
    expect(restored.snapshot.scheduled).toEqual({
      id: scheduledRide.id,
      date: scheduledRide.date,
      notes: scheduledRide.notes,
      source: scheduledRide.source,
    });
  });

  it('rejects malformed scheduled ride metadata', () => {
    const saved = checkpoint(startScheduled());
    const malformed = {
      ...saved,
      snapshot: {
        ...saved.snapshot,
        scheduled: { ...saved.snapshot.scheduled!, date: '2026-02-30' },
      },
    };
    expect(() => restoreExecution(malformed, clock(60_000))).toThrow(
      'checkpoint is invalid',
    );
  });

  it('round-trips an unfinished ride paused, preserves identity, and excludes process downtime', () => {
    const skipped = updateExecution(start(), 'skip', clock(200)).state;
    const beforeCrash = updateExecution(skipped, 'tick', clock(700)).state;
    let sample = { monotonicMs: 20, wallTimeMs: epoch + 600_000 };
    const controller = new PlayerController(() => sample);
    const events: ExecutionEvent[] = [];
    controller.subscribeEvents((event) => events.push(event));
    const saved = checkpoint(beforeCrash);
    controller.restore(saved);
    expect(events).toEqual([]);
    expect(controller.getSnapshot()).toMatchObject({
      id: 'same-ride',
      startedAt: epoch,
      status: 'paused',
      pauseReason: 'recovery',
      intervalIndex: 1,
      intervalElapsedMs: 500,
      activeElapsedMs: 700,
      sequence: beforeCrash.sequence,
    });
    expect(targetWatts(controller.getSnapshot()!)).toBeNull();
    controller.tick();
    expect(events).toEqual([]);
    sample = { monotonicMs: 10_020, wallTimeMs: epoch + 610_000 };
    controller.dispatch('resume');
    expect(events.map((event) => event.type)).toEqual(['resumed']);
    expect(events[0].sequence).toBe(beforeCrash.sequence + 1);
    expect(events[0].activeElapsedMs).toBe(700);
    sample = { monotonicMs: 11_520, wallTimeMs: epoch + 611_500 };
    controller.tick();
    expect(controller.getSnapshot()?.results).toEqual([
      { index: 0, outcome: 'skipped', activeElapsedMs: 200 },
      { index: 1, outcome: 'completed', activeElapsedMs: 2000 },
    ]);
    expect(controller.getSnapshot()?.activeElapsedMs).toBe(2200);
  });

  it('restores a boundary checkpoint without replaying the completed interval', () => {
    const boundary = updateExecution(start(), 'tick', clock(1000)).state;
    const restored = restoreExecution(checkpoint(boundary), clock(500_000));
    expect(restored.intervalIndex).toBe(1);
    expect(restored.intervalElapsedMs).toBe(0);
    const resumed = updateExecution(restored, 'resume', clock(600_000));
    expect(resumed.transitions.map(({ event }) => event.type)).toEqual([
      'resumed',
    ]);
    const next = updateExecution(resumed.state, 'tick', clock(602_000)).state;
    expect(next.results.map((result) => result.index)).toEqual([0, 1]);
    expect(next.activeElapsedMs).toBe(3000);
  });

  it('can finalize a restored ride as cancelled without awarding downtime or completion', () => {
    const saved = checkpoint(
      updateExecution(start(), 'tick', clock(250)).state,
    );
    const restored = restoreExecution(saved, clock(60_000));
    const cancelled = updateExecution(restored, 'cancel', clock(120_000)).state;
    expect(cancelled.endReason).toBe('cancelled');
    expect(cancelled.activeElapsedMs).toBe(250);
    expect(cancelled.results).toEqual([
      { index: 0, outcome: 'aborted', activeElapsedMs: 250 },
    ]);
  });

  it.each(['finish', 'cancel', 'tick'] as const)(
    'rejects terminal %s checkpoints',
    (command) => {
      const ended = updateExecution(
        start(),
        command,
        clock(command === 'tick' ? 4000 : 500),
      ).state;
      expect(() => restoreExecution(checkpoint(ended), clock(60_000))).toThrow(
        'checkpoint is invalid',
      );
    },
  );

  it('rejects corrupted position, duration, result ordering, and sequence counters', () => {
    const state = updateExecution(start(), 'tick', clock(1500)).state;
    const valid = checkpoint(state);
    const invalid = [
      { ...valid, intervalIndex: 3 },
      { ...valid, intervalIndex: 0 },
      { ...valid, intervalElapsedMs: 2000 },
      { ...valid, activeElapsedMs: 2500 },
      { ...valid, sequence: -1 },
      { ...valid, sequence: 2 },
      {
        ...valid,
        results: [{ index: 1, outcome: 'completed', activeElapsedMs: 1000 }],
      },
      {
        ...valid,
        results: [{ index: 0, outcome: 'completed', activeElapsedMs: 800 }],
      },
      {
        ...valid,
        results: [{ index: 0, outcome: 'skipped', activeElapsedMs: 1001 }],
      },
      {
        ...valid,
        results: [{ index: 0, outcome: 'aborted', activeElapsedMs: 1000 }],
      },
      { ...valid, snapshot: { ...valid.snapshot, ftp: NaN } },
      { ...valid, unexpected: 'corrupted payload' },
    ];
    for (const value of invalid)
      expect(() => restoreExecution(value, clock(60_000))).toThrow(
        'cannot resume',
      );
  });

  it('protects restored data from later caller edits and refuses to replace active execution', () => {
    const saved = checkpoint(start());
    const controller = new PlayerController(() => clock(60_000));
    controller.restore(saved);
    Reflect.set(saved.snapshot.workout.blocks[0], 'intensity', 99);
    expect(controller.getSnapshot()?.snapshot.workout.blocks[0].intensity).toBe(
      50,
    );
    expect(() => controller.restore(saved)).toThrow('Finish or cancel');
  });
});
