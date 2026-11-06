import { z } from 'zod';
import {
  profileSchema,
  sessionSchema,
  WORKOUT_CATEGORIES,
  type WorkoutCategory,
} from '../domain';
import { captureWorkout } from './engine';
import type { ClockSample, ExecutionState } from './types';

const milliseconds = z.number().finite().nonnegative();
const recoverySchema = z
  .object({
    id: z.string().min(1),
    recoverable: z.literal(true),
    endReason: z.null(),
    startedAt: milliseconds,
    sequence: z
      .number()
      .int()
      .min(2)
      .max(Number.MAX_SAFE_INTEGER - 1),
    intervalIndex: z.number().int().nonnegative(),
    intervalElapsedMs: milliseconds,
    activeElapsedMs: milliseconds,
    results: z.array(
      z
        .object({
          index: z.number().int().nonnegative(),
          outcome: z.enum(['completed', 'skipped']),
          activeElapsedMs: milliseconds,
        })
        .strict(),
    ),
    snapshot: z
      .object({
        ftp: profileSchema.shape.ftp,
        scheduled: sessionSchema
          .pick({ id: true, date: true, notes: true, source: true })
          .nullable(),
        workout: z
          .object({
            id: z.string().min(1),
            name: z.string().min(1),
            description: z.string(),
            cue: z.string(),
            category: z.custom<WorkoutCategory>(
              (value) =>
                typeof value === 'string' &&
                Object.hasOwn(WORKOUT_CATEGORIES, value),
            ),
            revision: z.number().int().positive().optional(),
            blocks: z
              .array(
                z
                  .object({
                    label: z.string(),
                    minutes: z.number().finite().positive(),
                    intensity: z.number().finite().nonnegative(),
                  })
                  .strict(),
              )
              .min(1),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

export function restoreExecution(
  input: unknown,
  clock: ClockSample,
): ExecutionState {
  const parsed = recoverySchema.safeParse(input);
  if (!parsed.success)
    throw new Error(
      'This saved ride cannot resume: its unfinished checkpoint is invalid.',
    );
  if (!Number.isFinite(clock.monotonicMs) || !Number.isFinite(clock.wallTimeMs))
    throw new Error('The workout clock is unavailable.');
  const recovery = parsed.data;
  const { workout, ftp, scheduled } = recovery.snapshot;
  const current = workout.blocks[recovery.intervalIndex];
  if (
    !current ||
    recovery.results.length !== recovery.intervalIndex ||
    recovery.sequence < 2 + recovery.intervalIndex * 2 ||
    recovery.intervalElapsedMs >= current.minutes * 60_000
  )
    throw new Error(
      'This saved ride cannot resume: its interval position is inconsistent.',
    );
  let accounted = recovery.intervalElapsedMs;
  for (const [index, result] of recovery.results.entries()) {
    const durationMs = workout.blocks[index].minutes * 60_000;
    if (
      result.index !== index ||
      result.activeElapsedMs > durationMs ||
      (result.outcome === 'completed' &&
        Math.abs(result.activeElapsedMs - durationMs) > 0.001)
    )
      throw new Error(
        'This saved ride cannot resume: its interval credit is inconsistent.',
      );
    accounted += result.activeElapsedMs;
  }
  if (Math.abs(accounted - recovery.activeElapsedMs) > 0.001)
    throw new Error(
      'This saved ride cannot resume: its active time does not match the saved intervals.',
    );
  const snapshot = captureWorkout(
    workout,
    ftp,
    scheduled ? { ...scheduled, workoutId: workout.id } : undefined,
  );
  return Object.freeze({
    id: recovery.id,
    snapshot,
    startedAt: recovery.startedAt,
    sequence: recovery.sequence,
    intervalIndex: recovery.intervalIndex,
    intervalElapsedMs: recovery.intervalElapsedMs,
    activeElapsedMs: recovery.activeElapsedMs,
    results: Object.freeze(
      recovery.results.map((result) => Object.freeze({ ...result })),
    ),
    status: 'paused',
    pauseReason: 'recovery',
    endReason: null,
    endedAt: null,
    lastClock: Object.freeze({ ...clock }),
  });
}
