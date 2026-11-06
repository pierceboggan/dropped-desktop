import { z } from 'zod';
import {
  WORKOUTS,
  WORKOUT_CATEGORIES,
  intensityCategory,
  type Workout,
  type WorkoutCategory,
} from './workouts';

export const PERSONAL_WORKOUT_LIMIT = 200;
export const WORKOUT_LIMITS = {
  blocks: 256,
  blockMinutes: 180,
  totalMinutes: 360,
  intensity: 120,
} as const;
export const personalWorkoutIdSchema = z
  .string()
  .regex(
    /^personal-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
const workoutIdSchema = z
  .string()
  .max(100)
  .refine(
    (id) =>
      WORKOUTS.some((workout) => workout.id === id) ||
      personalWorkoutIdSchema.safeParse(id).success,
    'Unknown workout ID.',
  );
const blockSchema = z.object({
  label: z.string().trim().min(1).max(80),
  minutes: z.number().int().min(1).max(WORKOUT_LIMITS.blockMinutes),
  intensity: z.number().int().min(0).max(WORKOUT_LIMITS.intensity),
});
const workoutShape = {
  id: workoutIdSchema,
  name: z.string().trim().min(1, 'Enter a workout name.').max(80),
  category: z.enum([
    'endurance',
    'tempo',
    'sweet-spot',
    'threshold',
    'vo2',
    'recovery',
  ]),
  description: z.string().trim().max(2000),
  cue: z.string().trim().max(1000),
  blocks: z.array(blockSchema).min(1).max(WORKOUT_LIMITS.blocks),
  revision: z.number().int().min(1).max(1_000_000),
};
const totalMinutes = (workout: Workout) =>
  workout.blocks.reduce((sum, block) => sum + block.minutes, 0);
const boundedTotal = (workout: Workout) =>
  totalMinutes(workout) >= 5 &&
  totalMinutes(workout) <= WORKOUT_LIMITS.totalMinutes;
const totalMessage = 'Use a total duration between 5 and 360 minutes.';

export const workoutSnapshotSchema = z
  .object(workoutShape)
  .refine(boundedTotal, totalMessage);
export type WorkoutSnapshot = z.infer<typeof workoutSnapshotSchema>;
export const personalWorkoutSchema = z
  .object({
    ...workoutShape,
    id: personalWorkoutIdSchema,
    origin: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('duplicate'),
        sourceWorkoutId: workoutIdSchema,
      }),
      z.object({ kind: z.literal('zwo') }),
    ]),
  })
  .refine(boundedTotal, totalMessage);
export type PersonalWorkout = z.infer<typeof personalWorkoutSchema>;
export const personalWorkoutsSchema = z
  .array(personalWorkoutSchema)
  .max(PERSONAL_WORKOUT_LIMIT)
  .refine(
    (workouts) =>
      new Set(workouts.map((workout) => workout.id)).size === workouts.length,
    'Duplicate personal workout IDs.',
  );
export const favoriteWorkoutIdsSchema = z
  .array(workoutIdSchema)
  .max(WORKOUTS.length + PERSONAL_WORKOUT_LIMIT)
  .refine((ids) => new Set(ids).size === ids.length, 'Duplicate favorites.');

export function findWorkout(
  id: string,
  personalWorkouts: readonly PersonalWorkout[] = [],
): Workout {
  const workout =
    WORKOUTS.find((item) => item.id === id) ??
    personalWorkouts.find((item) => item.id === id);
  if (!workout) throw new Error(`Unknown workout: ${id}`);
  return workout;
}

export function snapshotWorkout(
  workout: Workout & { revision?: number },
): WorkoutSnapshot {
  return workoutSnapshotSchema.parse({
    ...workout,
    revision: workout.revision ?? 1,
  });
}

export function resolveSessionWorkout(session: {
  workoutId: string;
  workoutSnapshot?: WorkoutSnapshot;
}): Workout {
  if (session.workoutSnapshot) {
    const snapshot = workoutSnapshotSchema.parse(session.workoutSnapshot);
    if (snapshot.id !== session.workoutId)
      throw new Error('The saved prescription does not match this ride.');
    return snapshot;
  }
  // Personal rides must carry their own prescription, even before they start.
  return findWorkout(session.workoutId);
}

export function duplicateWorkout(workout: Workout): PersonalWorkout {
  return personalWorkoutSchema.parse({
    ...workout,
    id: `personal-${crypto.randomUUID()}`,
    name: `${workout.name.slice(0, 73)} (copy)`,
    revision: 1,
    origin: { kind: 'duplicate', sourceWorkoutId: workout.id },
  });
}

export function workoutCategory(
  workout: Pick<Workout, 'blocks'>,
): WorkoutCategory {
  return intensityCategory(
    Math.max(...workout.blocks.map((block) => block.intensity)),
  );
}

export function savePersonalWorkout(
  workouts: readonly PersonalWorkout[],
  draft: PersonalWorkout,
): PersonalWorkout[] {
  const candidate = personalWorkoutSchema.parse(draft);
  const existing = workouts.find((workout) => workout.id === candidate.id);
  if (existing && candidate.revision !== existing.revision)
    throw new Error(
      'This workout changed while you were editing. Reopen it to try again.',
    );
  if (!existing && candidate.revision !== 1)
    throw new Error(
      'This personal workout no longer exists. Duplicate it to save a new copy.',
    );
  const saved = personalWorkoutSchema.parse({
    ...candidate,
    category: workoutCategory(candidate),
    revision: existing ? existing.revision + 1 : 1,
  });
  return personalWorkoutsSchema.parse(
    existing
      ? workouts.map((workout) => (workout.id === saved.id ? saved : workout))
      : [...workouts, saved],
  );
}

export function toggleFavorite(
  ids: readonly string[],
  id: string,
  personalWorkouts: readonly PersonalWorkout[],
): string[] {
  findWorkout(id, personalWorkouts);
  return favoriteWorkoutIdsSchema.parse(
    ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id],
  );
}

export type ShorteningProposal = {
  originalMinutes: number;
  targetMinutes: number;
  workout: PersonalWorkout;
  changes: { label: string; from: number; to: number; intensity: number }[];
};

const minimumMain: Record<WorkoutCategory, number> = {
  recovery: 5,
  endurance: 10,
  tempo: 6,
  'sweet-spot': 6,
  threshold: 4,
  vo2: 1,
};

export function proposeShortening(
  input: PersonalWorkout,
  targetMinutes: number,
): ShorteningProposal {
  const workout = personalWorkoutSchema.parse(input);
  const originalMinutes = totalMinutes(workout);
  if (
    !Number.isInteger(targetMinutes) ||
    targetMinutes < 5 ||
    targetMinutes >= originalMinutes
  )
    throw new Error(
      'Choose a whole-minute duration shorter than this workout, with at least 5 minutes.',
    );

  const category = workoutCategory(workout);
  const { minIntensity, maxIntensity } = WORKOUT_CATEGORIES[category];
  const main = workout.blocks
    .map((block, index) => ({ ...block, index }))
    .filter(
      (block) =>
        block.intensity >= minIntensity && block.intensity <= maxIntensity,
    );
  // Easy recipes use first/last blocks as their explicit preparation and finish.
  const candidates =
    category === 'recovery'
      ? main.filter(
          (block) => block.index > 0 && block.index < workout.blocks.length - 1,
        )
      : main;
  if (
    !candidates.length ||
    candidates[0].index === 0 ||
    candidates.at(-1)!.index === workout.blocks.length - 1 ||
    workout.blocks[0].intensity > 50 ||
    workout.blocks.at(-1)!.intensity > 40
  )
    throw new Error(
      'Automatic shortening needs a clear easy start and cool-down. Keep this prescription or edit a copy yourself.',
    );
  const reductions = candidates.map((block) => ({
    ...block,
    minimum: Math.min(
      block.minutes,
      Math.max(minimumMain[category], Math.ceil(block.minutes * 0.75)),
    ),
    next: block.minutes,
  }));
  const minimum =
    originalMinutes -
    reductions.reduce((sum, block) => sum + block.minutes - block.minimum, 0);
  if (targetMinutes < minimum)
    throw new Error(
      `This workout can be shortened to ${minimum} minutes. A shorter target would cut protected preparation/recovery or too much main work.`,
    );
  let remaining = originalMinutes - targetMinutes;
  while (remaining > 0) {
    const block = reductions
      .filter((item) => item.next > item.minimum)
      .sort(
        (a, b) => b.next / b.minutes - a.next / a.minutes || a.index - b.index,
      )[0];
    block.next--;
    remaining--;
  }
  const blocks = workout.blocks.map((block, index) => ({
    ...block,
    minutes:
      reductions.find((item) => item.index === index)?.next ?? block.minutes,
  }));
  return {
    originalMinutes,
    targetMinutes,
    workout: personalWorkoutSchema.parse({ ...workout, blocks }),
    changes: reductions
      .filter((block) => block.next !== block.minutes)
      .map((block) => ({
        label: block.label,
        from: block.minutes,
        to: block.next,
        intensity: block.intensity,
      })),
  };
}
