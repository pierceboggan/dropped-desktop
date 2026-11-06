import { z } from 'zod';
import { STARTER_WORKOUTS, WORKOUTS, type Workout } from './workouts';
import {
  favoriteWorkoutIdsSchema,
  findWorkout,
  personalWorkoutIdSchema,
  personalWorkoutsSchema,
  resolveSessionWorkout,
  workoutSnapshotSchema,
  type PersonalWorkout,
} from './personal-workouts';
import { appliedPlanSchema } from './planning-schema';
import {
  adaptationReceiptSchema,
  effortFeedbackSchema,
  feedbackKey,
} from './adaptationData';
export {
  CATEGORY_IDS,
  WORKOUT_CATEGORIES,
  WORKOUTS,
  categoryRange,
  intensityCategory,
  type Block,
  type Workout,
  type WorkoutCategory,
} from './workouts';

export const DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;
export const GOALS = {
  consistency: {
    title: 'Find my rhythm',
    detail: 'Build a sustainable riding routine.',
  },
  endurance: {
    title: 'Go the distance',
    detail: 'Feel comfortable on longer rides.',
  },
  climbing: {
    title: 'Climb stronger',
    detail: 'Build steady power for the hills.',
  },
} as const;
export const profileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter your first name.')
    .max(40, 'Use 40 characters or fewer.'),
  goal: z.enum(['consistency', 'endurance', 'climbing']),
  experience: z.enum(['new', 'regular', 'experienced']),
  weeklyHours: z.number().min(2).max(15),
  availability: z
    .array(z.number().int().min(0).max(240))
    .length(7)
    .refine(
      (days) => days.some((minutes) => minutes >= 30),
      'Choose at least one day with 30 minutes available.',
    )
    .refine(
      (days) => days.every((minutes) => minutes === 0 || minutes >= 30),
      'Each riding day needs at least 30 minutes.',
    ),
  ftp: z.number().int().min(50).max(600).nullable(),
});
export type Profile = z.infer<typeof profileSchema>;
export const defaultProfile: Profile = {
  name: '',
  goal: 'endurance',
  experience: 'regular',
  weeklyHours: 6,
  availability: [0, 60, 60, 60, 0, 120, 90],
  ftp: null,
};
export const duration = (workout: Workout) =>
  workout.blocks.reduce((sum, block) => sum + block.minutes, 0);
export const workoutById = (
  id: string,
  personalWorkouts: readonly PersonalWorkout[] = [],
) => findWorkout(id, personalWorkouts);
export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function parseDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}
export function addDays(value: string, days: number) {
  const date = parseDate(value);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}
export function monday(value: string) {
  return addDays(value, -((parseDate(value).getDay() + 6) % 7));
}
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) =>
      !Number.isNaN(parseDate(value).getTime()) &&
      dateKey(parseDate(value)) === value,
    'Choose a valid date.',
  );
const legacySessionSchema = z.object({
  id: z.string().min(1),
  workoutId: z.string().refine((id) => WORKOUTS.some((item) => item.id === id)),
  date: dateSchema,
  notes: z.string().max(1000),
  source: z.enum(['starter', 'manual']),
});
export const scheduledSessionSchema = legacySessionSchema
  .pick({ id: true, date: true, notes: true, source: true })
  .strict();
export const sessionSchema = legacySessionSchema
  .extend({
    workoutId: z
      .string()
      .refine(
        (id) =>
          WORKOUTS.some((item) => item.id === id) ||
          personalWorkoutIdSchema.safeParse(id).success,
        'Unknown workout ID.',
      ),
    workoutSnapshot: workoutSnapshotSchema.optional(),
  })
  .strict()
  .superRefine((session, context) => {
    if (
      (personalWorkoutIdSchema.safeParse(session.workoutId).success &&
        !session.workoutSnapshot) ||
      (session.workoutSnapshot &&
        session.workoutSnapshot.id !== session.workoutId)
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['workoutSnapshot'],
        message: 'A personal ride needs its matching saved prescription.',
      });
  });
export type RideSession = z.infer<typeof sessionSchema>;
const stateFields = {
  profile: profileSchema,
  sessions: z.array(sessionSchema).max(1000),
  planStart: dateSchema,
};
export const riderStateV2Schema = z
  .object({
    version: z.literal(2),
    ...stateFields,
    personalWorkouts: personalWorkoutsSchema,
    favoriteWorkoutIds: favoriteWorkoutIdsSchema,
    trainingPlans: z.array(appliedPlanSchema).max(100),
    effortFeedback: z.array(effortFeedbackSchema).max(6000),
    adaptationReceipts: z
      .array(adaptationReceiptSchema(sessionSchema))
      .max(5000),
  })
  .strict()
  .superRefine((state, context) => {
    for (const [field, ids] of [
      ['sessions', state.sessions.map((ride) => ride.id)],
      ['trainingPlans', state.trainingPlans.map((plan) => plan.id)],
      ['effortFeedback', state.effortFeedback.map(feedbackKey)],
      [
        'adaptationReceipts',
        state.adaptationReceipts.map((receipt) => receipt.id),
      ],
      [
        'adaptationReceipts',
        state.adaptationReceipts.map((receipt) => receipt.proposalKey),
      ],
    ] as const) {
      if (new Set(ids).size !== ids.length)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `Duplicate ${field} identifiers.`,
        });
    }
    const knownIds = new Set([
      ...WORKOUTS.map((workout) => workout.id),
      ...state.personalWorkouts.map((workout) => workout.id),
    ]);
    if (state.favoriteWorkoutIds.some((id) => !knownIds.has(id)))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['favoriteWorkoutIds'],
        message: 'Favorites must refer to an existing workout.',
      });
  });
export const stateSchema = z.union([
  riderStateV2Schema,
  z
    .object({
      version: z.literal(1),
      profile: profileSchema,
      sessions: z.array(sessionSchema).max(1000),
      planStart: dateSchema,
    })
    .strict()
    .transform((legacy) => ({
      ...legacy,
      version: 2 as const,
      personalWorkouts: [],
      favoriteWorkoutIds: [],
      trainingPlans: [],
      effortFeedback: [],
      adaptationReceipts: [],
    }))
    .pipe(riderStateV2Schema),
]);
export type RiderState = z.infer<typeof riderStateV2Schema>;
export function formatMinutes(minutes: number) {
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`
    : `${minutes}m`;
}
export function weekMinutes(sessions: RideSession[], week: string) {
  return sessions
    .filter((session) => monday(session.date) === week)
    .reduce(
      (sum, session) => sum + duration(resolveSessionWorkout(session)),
      0,
    );
}
export function capacityWarning(
  profile: Profile,
  sessions: RideSession[],
  ride: RideSession,
): string | null {
  const other = sessions.filter((session) => session.id !== ride.id);
  const daily = other
    .filter((session) => session.date === ride.date)
    .reduce(
      (sum, session) => sum + duration(resolveSessionWorkout(session)),
      duration(resolveSessionWorkout(ride)),
    );
  const day = (parseDate(ride.date).getDay() + 6) % 7;
  if (daily > profile.availability[day])
    return `This day has ${profile.availability[day]} minutes available. Choose a shorter ride or another day.`;
  if (
    weekMinutes([...other, ride], monday(ride.date)) >
    profile.weeklyHours * 60
  )
    return `This would exceed your ${profile.weeklyHours}-hour weekly limit. Choose another week or update your profile.`;
  return null;
}
export function generatePlan(
  profile: Profile,
  today = dateKey(new Date()),
): RiderState {
  const start = monday(today) === today ? today : addDays(monday(today), 7);
  const sessions: RideSession[] = [];
  const slots = profile.availability
    .map((cap, day) => ({ cap, day }))
    .filter(({ cap }) => cap >= 30);
  for (let week = 0; week < 4; week++) {
    let budget = Math.floor(
      Math.min(
        profile.weeklyHours * 60,
        slots.reduce((sum, slot) => sum + slot.cap, 0),
      ) * (week === 3 ? 0.75 : 1),
    );
    const ordered = [...slots].sort((a, b) => a.cap - b.cap);
    let demandingAdded = false;
    for (let i = 0; i < ordered.length; i++) {
      const slot = ordered[i];
      const remainingDays = ordered.length - i - 1;
      const allocation = Math.min(
        slot.cap,
        Math.max(0, budget - remainingDays * 30),
      );
      const focused =
        profile.experience !== 'new' &&
        profile.goal !== 'consistency' &&
        slots.length >= 3 &&
        week !== 3 &&
        !demandingAdded &&
        allocation >= 45;
      const candidates = STARTER_WORKOUTS.filter(
        (workout) =>
          workout.category === (focused ? 'tempo' : 'endurance') &&
          duration(workout) <= allocation,
      );
      const workout = candidates.sort((a, b) => duration(b) - duration(a))[0];
      if (!workout) continue;
      if (focused) demandingAdded = true;
      budget -= duration(workout);
      sessions.push({
        id: crypto.randomUUID(),
        workoutId: workout.id,
        date: addDays(start, week * 7 + slot.day),
        notes: '',
        source: 'starter',
      });
    }
  }
  return {
    version: 2,
    profile,
    sessions: sessions.sort((a, b) => a.date.localeCompare(b.date)),
    planStart: start,
    personalWorkouts: [],
    favoriteWorkoutIds: [],
    trainingPlans: [],
    effortFeedback: [],
    adaptationReceipts: [],
  };
}
