import { z } from 'zod';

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
export type Block = { label: string; minutes: number; intensity: number };
export type Workout = {
  id: string;
  name: string;
  category: 'endurance' | 'tempo' | 'recovery';
  description: string;
  cue: string;
  blocks: Block[];
};
export const WORKOUTS: Workout[] = [
  ...[30, 45, 60, 75, 90, 120].map((minutes): Workout => ({
    id: `endurance-${minutes}`,
    name:
      minutes >= 90
        ? 'The long way home'
        : minutes >= 60
          ? 'Open road'
          : 'Easy miles',
    category: 'endurance',
    description:
      'A steady aerobic ride with room to breathe. Keep your effort comfortable enough to hold a conversation.',
    cue: 'Choose a smooth, comfortable cadence. Ease off on hills to keep the effort steady.',
    blocks: [
      { label: 'Ease in', minutes: 5, intensity: 45 },
      { label: 'Steady endurance', minutes: minutes - 10, intensity: 65 },
      { label: 'Cool down', minutes: 5, intensity: 40 },
    ],
  })),
  {
    id: 'tempo-45',
    name: 'Rolling hills',
    category: 'tempo',
    description:
      'Three controlled tempo efforts with easy spinning between them. A focused session for a stronger, steadier pedal stroke.',
    cue: 'Stay seated where comfortable. Each effort should feel controlled, around 5 to 6 out of 10.',
    blocks: [
      { label: 'Warm up', minutes: 8, intensity: 50 },
      { label: 'Tempo 1', minutes: 8, intensity: 82 },
      { label: 'Recover', minutes: 3, intensity: 45 },
      { label: 'Tempo 2', minutes: 8, intensity: 82 },
      { label: 'Recover', minutes: 3, intensity: 45 },
      { label: 'Tempo 3', minutes: 8, intensity: 82 },
      { label: 'Cool down', minutes: 7, intensity: 40 },
    ],
  },
  {
    id: 'tempo-60',
    name: 'Over the ridge',
    category: 'tempo',
    description:
      'Longer tempo intervals for settling into a sustained effort. Leave enough in reserve to finish the last block smoothly.',
    cue: 'Aim for an even effort rather than a speed target. Reduce the intensity if your form starts to fade.',
    blocks: [
      { label: 'Warm up', minutes: 10, intensity: 50 },
      { label: 'Tempo 1', minutes: 12, intensity: 85 },
      { label: 'Recover', minutes: 4, intensity: 45 },
      { label: 'Tempo 2', minutes: 12, intensity: 85 },
      { label: 'Recover', minutes: 4, intensity: 45 },
      { label: 'Tempo 3', minutes: 12, intensity: 85 },
      { label: 'Cool down', minutes: 6, intensity: 40 },
    ],
  },
  {
    id: 'recovery-30',
    name: 'Coffee spin',
    category: 'recovery',
    description:
      'An easy spin with no pressure to push the pace. Keep the pedals light and let the ride fit around your day.',
    cue: 'Use a light gear. If you feel tired, taking the day off is always an option.',
    blocks: [
      { label: 'Ease in', minutes: 5, intensity: 35 },
      { label: 'Easy spin', minutes: 20, intensity: 45 },
      { label: 'Wind down', minutes: 5, intensity: 35 },
    ],
  },
];
export const duration = (workout: Workout) =>
  workout.blocks.reduce((sum, block) => sum + block.minutes, 0);
export const workoutById = (id: string) => {
  const workout = WORKOUTS.find((item) => item.id === id);
  if (!workout) throw new Error(`Unknown workout: ${id}`);
  return workout;
};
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
export const sessionSchema = z.object({
  id: z.string().min(1),
  workoutId: z.string().refine((id) => WORKOUTS.some((item) => item.id === id)),
  date: dateSchema,
  notes: z.string().max(1000),
  source: z.enum(['starter', 'manual']),
});
export type RideSession = z.infer<typeof sessionSchema>;
export const stateSchema = z
  .object({
    version: z.literal(1),
    profile: profileSchema,
    sessions: z.array(sessionSchema).max(1000),
    planStart: dateSchema,
  })
  .refine(
    (state) =>
      new Set(state.sessions.map((ride) => ride.id)).size ===
      state.sessions.length,
    'Duplicate session IDs.',
  );
export type RiderState = z.infer<typeof stateSchema>;
export function formatMinutes(minutes: number) {
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`
    : `${minutes}m`;
}
export function weekMinutes(sessions: RideSession[], week: string) {
  return sessions
    .filter((session) => monday(session.date) === week)
    .reduce(
      (sum, session) => sum + duration(workoutById(session.workoutId)),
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
      (sum, session) => sum + duration(workoutById(session.workoutId)),
      duration(workoutById(ride.workoutId)),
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
      const candidates = WORKOUTS.filter(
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
    version: 1,
    profile,
    sessions: sessions.sort((a, b) => a.date.localeCompare(b.date)),
    planStart: start,
  };
}
