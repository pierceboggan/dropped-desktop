import { describe, expect, it } from 'vitest';
import { defaultProfile, generatePlan, type Workout } from '../domain';
import {
  captureWorkout,
  MAX_CLOCK_GAP_MS,
  prescribedTargetWatts,
  remainingMs,
  startExecution,
  targetWatts,
  updateExecution,
} from './engine';
import { PlayerController } from './controller';
import type { ExecutionEvent } from './types';

const workout: Workout = {
  id: 'synthetic',
  name: 'Simulated intervals',
  category: 'endurance',
  description: 'Synthetic fixture only.',
  cue: 'Simulated workout.',
  blocks: [
    { label: 'First', minutes: 2 / 60, intensity: 50 },
    { label: 'Second', minutes: 1 / 60, intensity: 75 },
    { label: 'Third', minutes: 2 / 60, intensity: 40 },
  ],
};
const epoch = 1_800_000_000_000;
const clock = (ms: number) => ({ monotonicMs: ms, wallTimeMs: epoch + ms });
const start = (ftp: number | null = 200) =>
  startExecution('ride-test', captureWorkout(workout, ftp), clock(0)).state;

describe('workout execution', () => {
  it('uses elapsed clock time across multiple exact boundaries and caps at the end', () => {
    const first = updateExecution(start(), 'tick', clock(3500));
    expect(first.state.activeElapsedMs).toBe(3500);
    expect(first.state.intervalIndex).toBe(2);
    expect(first.state.intervalElapsedMs).toBe(500);
    expect(first.state.results).toEqual([
      { index: 0, outcome: 'completed', activeElapsedMs: 2000 },
      { index: 1, outcome: 'completed', activeElapsedMs: 1000 },
    ]);
    expect(
      first.transitions.map(({ event }) => [event.type, event.wallTimeMs]),
    ).toEqual([
      ['interval-ended', epoch + 2000],
      ['interval-started', epoch + 2000],
      ['interval-ended', epoch + 3000],
      ['interval-started', epoch + 3000],
    ]);
    const ended = updateExecution(first.state, 'tick', clock(6000));
    expect(ended.state.status).toBe('ended');
    expect(ended.state.endReason).toBe('completed');
    expect(ended.state.endedAt).toBe(epoch + 5000);
    expect(ended.state.activeElapsedMs).toBe(5000);
    expect(remainingMs(ended.state)).toBe(0);
    expect(
      updateExecution(ended.state, 'cancel', clock(7000)).transitions,
    ).toEqual([]);
  });

  it('changes intervals exactly at the boundary, independently of tick frequency', () => {
    let frequent = start();
    for (let ms = 100; ms <= 2000; ms += 100)
      frequent = updateExecution(frequent, 'tick', clock(ms)).state;
    const delayed = updateExecution(start(), 'tick', clock(2000)).state;
    expect(frequent).toEqual(delayed);
    expect(delayed.intervalIndex).toBe(1);
    expect(delayed.intervalElapsedMs).toBe(0);
    expect(targetWatts(delayed)).toBe(150);
  });

  it('excludes paused time and requires explicit resume with a new clock anchor', () => {
    const paused = updateExecution(start(), 'pause', clock(700)).state;
    expect(paused.activeElapsedMs).toBe(700);
    expect(targetWatts(paused)).toBeNull();
    expect(prescribedTargetWatts(paused)).toBe(100);
    const stillPaused = updateExecution(paused, 'tick', clock(90_000)).state;
    expect(stillPaused.activeElapsedMs).toBe(700);
    const resumed = updateExecution(
      stillPaused,
      'resume',
      clock(100_000),
    ).state;
    const next = updateExecution(resumed, 'tick', clock(100_500)).state;
    expect(next.activeElapsedMs).toBe(1200);
    expect(next.intervalElapsedMs).toBe(1200);
    expect(next.status).toBe('running');
  });

  it('credits only ridden time when skipping, including paused and final skips', () => {
    const first = updateExecution(start(), 'skip', clock(400));
    expect(first.state.results[0]).toEqual({
      index: 0,
      outcome: 'skipped',
      activeElapsedMs: 400,
    });
    expect(first.state.activeElapsedMs).toBe(400);
    expect(remainingMs(first.state)).toBe(3000);
    const paused = updateExecution(first.state, 'pause', clock(500)).state;
    const second = updateExecution(paused, 'skip', clock(2000)).state;
    expect(second.status).toBe('paused');
    expect(second.intervalIndex).toBe(2);
    expect(second.activeElapsedMs).toBe(500);
    const last = updateExecution(second, 'skip', clock(2500)).state;
    expect(last.endReason).toBe('finished');
    expect(last.results.map((result) => result.outcome)).toEqual([
      'skipped',
      'skipped',
      'skipped',
    ]);
  });

  it('keeps skipped executions partial even when remaining intervals finish naturally', () => {
    const skipped = updateExecution(start(), 'skip', clock(0)).state;
    const ended = updateExecution(skipped, 'tick', clock(3000)).state;
    expect(ended.endReason).toBe('finished');
    expect(ended.activeElapsedMs).toBe(3000);
    expect(ended.results.map((result) => result.outcome)).toEqual([
      'skipped',
      'completed',
      'completed',
    ]);
  });

  it.each(['finish', 'cancel'] as const)(
    'records %s as aborted without crediting future work',
    (command) => {
      const ended = updateExecution(start(), command, clock(750)).state;
      expect(ended.endReason).toBe(
        command === 'cancel' ? 'cancelled' : 'finished',
      );
      expect(ended.results).toEqual([
        { index: 0, outcome: 'aborted', activeElapsedMs: 750 },
      ]);
      expect(ended.activeElapsedMs).toBe(750);
      expect(targetWatts(ended)).toBeNull();
    },
  );

  it.each([
    {
      monotonicMs: MAX_CLOCK_GAP_MS + 1,
      wallTimeMs: epoch + MAX_CLOCK_GAP_MS + 1,
    },
    { monotonicMs: 250, wallTimeMs: epoch + 60_000 },
    { monotonicMs: 250, wallTimeMs: epoch - 60_000 },
    { monotonicMs: -1, wallTimeMs: epoch + 250 },
  ])('auto-pauses on sleep, event-loop gaps, or clock jumps: %j', (sample) => {
    const result = updateExecution(start(), 'tick', sample);
    expect(result.state.status).toBe('paused');
    expect(result.state.pauseReason).toBe('clock-gap');
    expect(result.state.activeElapsedMs).toBe(0);
    expect(result.state.results).toEqual([]);
    expect(result.transitions[0].event.type).toBe('paused');
    expect(targetWatts(result.state)).toBeNull();
  });

  it('ignores a small wall-clock correction for active elapsed time', () => {
    const next = updateExecution(start(), 'tick', {
      monotonicMs: 1500,
      wallTimeMs: epoch + 500,
    }).state;
    expect(next.status).toBe('running');
    expect(next.activeElapsedMs).toBe(1500);
  });

  it('continues timely background observations while page subscribers are absent', () => {
    let sample = clock(0);
    const controller = new PlayerController(
      () => sample,
      () => 'runtime-test',
    );
    let notifications = 0;
    const unsubscribe = controller.subscribe(() => notifications++);
    controller.start(workout, null);
    unsubscribe();
    sample = clock(1000);
    controller.tick();
    sample = clock(2000);
    controller.tick();
    expect(notifications).toBe(1);
    expect(controller.getSnapshot()?.activeElapsedMs).toBe(2000);
    expect(controller.getSnapshot()?.intervalIndex).toBe(1);
    expect(targetWatts(controller.getSnapshot()!)).toBeNull();
  });

  it('delivers ordered lifecycle events synchronously with each intermediate state', () => {
    let sample = clock(0);
    const controller = new PlayerController(
      () => sample,
      () => 'runtime-test',
    );
    const events: ExecutionEvent[] = [];
    controller.subscribeEvents((event, state) => {
      expect(controller.getSnapshot()).toBe(state);
      expect(state.intervalIndex).toBe(event.intervalIndex);
      expect(state.activeElapsedMs).toBe(event.activeElapsedMs);
      events.push(event);
    });
    controller.start(workout, 200);
    expect(() => controller.start(workout, 200)).toThrow('Finish or cancel');
    sample = clock(500);
    controller.dispatch('pause');
    sample = clock(1000);
    controller.dispatch('resume');
    sample = clock(1100);
    controller.dispatch('skip');
    controller.dispatch('cancel');
    expect(events.map((event) => event.type)).toEqual([
      'started',
      'interval-started',
      'paused',
      'resumed',
      'interval-ended',
      'interval-started',
      'interval-ended',
      'ended',
    ]);
    expect(events.map((event) => event.sequence)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });

  it('freezes scheduled prescription, metadata, revision, and FTP against later edits', () => {
    const prescription = { ...structuredClone(workout), revision: 3 };
    const scheduled = {
      ...generatePlan(defaultProfile).sessions[0],
      workoutId: workout.id,
      notes: 'Original note',
    };
    const snapshot = captureWorkout(prescription, 210, scheduled);
    prescription.blocks[0].intensity = 99;
    prescription.name = 'Edited';
    prescription.revision = 4;
    scheduled.notes = 'Edited note';
    expect(snapshot.workout.name).toBe('Simulated intervals');
    expect(snapshot.workout.blocks[0].intensity).toBe(50);
    expect(snapshot.workout.revision).toBe(3);
    expect(snapshot.scheduled?.notes).toBe('Original note');
    expect(snapshot.ftp).toBe(210);
    expect(() =>
      Reflect.set(snapshot.workout.blocks[0], 'intensity', 80),
    ).not.toThrow();
    expect(snapshot.workout.blocks[0].intensity).toBe(50);
  });

  it('rejects invalid durations, intensities, FTP, and unavailable clocks explicitly', () => {
    expect(() => captureWorkout({ ...workout, blocks: [] }, null)).toThrow(
      'valid intervals',
    );
    for (const minutes of [0, -1, Infinity, NaN])
      expect(() =>
        captureWorkout(
          { ...workout, blocks: [{ ...workout.blocks[0], minutes }] },
          null,
        ),
      ).toThrow();
    expect(() => captureWorkout(workout, 0)).toThrow('FTP');
    expect(() =>
      updateExecution(start(), 'tick', { monotonicMs: NaN, wallTimeMs: epoch }),
    ).toThrow('clock');
  });
});
