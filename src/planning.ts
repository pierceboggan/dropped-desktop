import { z } from 'zod';
import {
  addDays,
  dateKey,
  dateSchema,
  duration,
  formatMinutes,
  monday,
  parseDate,
  sessionSchema,
  WORKOUTS,
  type RideSession,
  type Workout,
} from './domain';
import { resolveSessionWorkout, workoutCategory } from './personal-workouts';
import {
  planInputSchema,
  type AppliedPlan,
  type PlanInput,
  type PlanWeek,
} from './planning-schema';
export {
  appliedPlanSchema,
  planInputSchema,
  planWeekSchema,
  type AppliedPlan,
  type PlanInput,
  type PlanWeek,
} from './planning-schema';

export const TRAINING_STYLES = {
  'mostly-easy': {
    title: 'Mostly easy',
    description:
      'Build a routine with comfortable endurance rides. Established riders working toward distance or hills can get one controlled tempo session.',
    recovery:
      'A pyramidal-leaning starting point. New or returning riders stay with easy riding throughout this block.',
    suitability: 'Fits low availability and every experience level.',
  },
  'sweet-spot': {
    title: 'Sweet-spot focus',
    description:
      'One sustained sub-threshold session in each build week, supported by easy riding. Useful practice for steady climbing.',
    recovery:
      'These intervals carry fatigue. Keep the surrounding days easy and reduce the effort if recovery suffers.',
    suitability:
      'For regular riders: at least 3 available days, 3 available hours and 2 recent hours per week.',
  },
  polarized: {
    title: 'Polarized',
    description:
      'One short VO2 interval session in each build week, with the remaining rides at an easy effort.',
    recovery:
      'Hard repeats need recovery space. This uses session intent; the plan never fills a fixed percentage of minutes with hard work.',
    suitability:
      'For experienced riders: at least 4 available days, 5 available hours and 4 recent hours per week.',
  },
} as const;

export type PreviewWeek = PlanWeek & {
  existingMinutes: number;
  addedMinutes: number;
  demandingDays: number;
};
export type PlanPreview = {
  input: PlanInput;
  weeks: PreviewWeek[];
  sessions: RideSession[];
  warnings: string[];
  calendarFingerprint: string;
};

export const demandingWorkout = (workout: Workout) =>
  workout.blocks.some((block) => block.intensity >= 76);
export const MIN_DEMANDING_SPACING_DAYS = 3;
const workMinutes = (workout: Workout) =>
  workout.blocks.reduce(
    (sum, block) => sum + (block.intensity >= 76 ? block.minutes : 0),
    0,
  );
const weekday = (date: string) => (parseDate(date).getDay() + 6) % 7;
const weekMinutes = (sessions: RideSession[], startDate: string) =>
  sessions
    .filter((ride) => monday(ride.date) === startDate)
    .reduce((sum, ride) => sum + duration(resolveSessionWorkout(ride)), 0);
const dayDistance = (a: string, b: string) =>
  Math.abs(
    (Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000,
  );
const dayLimit = (input: PlanInput, week: PlanWeek) =>
  input.experience === 'new'
    ? Math.min(
        60,
        45 + Math.floor(dayDistance(input.startDate, week.startDate) / 7) * 5,
      )
    : input.experience === 'regular'
      ? 120
      : 150;
const availableMinutes = (input: PlanInput) =>
  Math.min(
    Math.floor(input.weeklyHours * 60),
    input.availability.reduce(
      (sum, minutes) => sum + (minutes >= 30 ? minutes : 0),
      0,
    ),
  );

export function styleConflict(input: PlanInput): string | null {
  if (input.style === 'mostly-easy') return null;
  if (input.experience === 'new')
    return 'Choose Mostly easy while building a routine as a new or returning rider.';
  if (input.goal === 'consistency')
    return 'Choose Mostly easy for a consistency goal, or choose a distance or climbing goal for focused intervals.';
  const days = input.availability.filter((minutes) => minutes >= 30).length;
  if (
    input.style === 'sweet-spot' &&
    (days < 3 || availableMinutes(input) < 180 || input.recentWeeklyHours < 2)
  )
    return 'Sweet-spot focus needs 3 riding days, 3 available hours and at least 2 recent hours per week. Choose Mostly easy or revise your availability.';
  if (
    input.style === 'polarized' &&
    (input.experience !== 'experienced' ||
      days < 4 ||
      availableMinutes(input) < 300 ||
      input.recentWeeklyHours < 4)
  )
    return 'Polarized needs an experienced rider with 4 riding days, 5 available hours and at least 4 recent hours per week. Choose Mostly easy or revise your availability.';
  const minimum = input.style === 'sweet-spot' ? 41 : 31;
  if (
    !input.availability.some((minutes) => minutes >= minimum) ||
    (input.style === 'polarized' &&
      input.availability.some((minutes) => minutes >= 30 && minutes < minimum))
  )
    return `This style needs a day with at least ${minimum} minutes for a complete interval workout.`;
  return null;
}

/** Validate a single dated candidate, including the rides on either side of the block. */
export function planSessionConflict(
  input: PlanInput,
  sessions: RideSession[],
  candidate: RideSession,
  week: PlanWeek,
): string | null {
  const suitability = styleConflict(input);
  if (suitability) return suitability;
  if (
    monday(candidate.date) !== week.startDate ||
    candidate.date < input.startDate ||
    candidate.date >= addDays(input.startDate, input.weeks * 7) ||
    (input.eventDate && candidate.date >= input.eventDate)
  )
    return 'The ride falls outside this training block.';
  const others = sessions.filter((ride) => ride.id !== candidate.id);
  const workout = resolveSessionWorkout(candidate);
  const minutes = duration(workout);
  const dailyMinutes = others
    .filter((ride) => ride.date === candidate.date)
    .reduce(
      (sum, ride) => sum + duration(resolveSessionWorkout(ride)),
      minutes,
    );
  if (dailyMinutes > input.availability[weekday(candidate.date)])
    return `${candidate.date} exceeds its available riding time.`;
  if (
    weekMinutes([...others, candidate], week.startDate) >
    Math.min(Math.floor(input.weeklyHours * 60), week.targetMinutes)
  )
    return `The week of ${week.startDate} exceeds its ${formatMinutes(week.targetMinutes)} plan limit.`;
  if (minutes > dayLimit(input, week))
    return `${candidate.date} exceeds this block's gradual long-ride limit of ${formatMinutes(dayLimit(input, week))}.`;
  if (!demandingWorkout(workout)) return null;
  if (
    input.experience === 'new' ||
    input.goal === 'consistency' ||
    input.recentWeeklyHours < 2 ||
    availableMinutes(input) < 150 ||
    input.availability.filter((value) => value >= 30).length < 3
  )
    return 'This block supports easy riding only with the selected background, goal and availability.';
  if (week.phase !== 'build')
    return 'Recovery and taper weeks keep every planned ride easy.';
  const intendedCategory =
    input.style === 'mostly-easy'
      ? 'tempo'
      : input.style === 'sweet-spot'
        ? 'sweet-spot'
        : 'vo2';
  if (workoutCategory(workout) !== intendedCategory)
    return 'This workout changes the selected training style.';
  const demanding = others.filter((ride) =>
    demandingWorkout(resolveSessionWorkout(ride)),
  );
  if (
    demanding.some(
      (ride) =>
        dayDistance(ride.date, candidate.date) < MIN_DEMANDING_SPACING_DAYS,
    )
  )
    return 'Keep two clear calendar days between demanding rides.';
  if (demanding.some((ride) => monday(ride.date) === week.startDate))
    return 'This block allows one demanding day per week.';
  return null;
}

function validateCalendar(sessions: RideSession[]) {
  const parsed = z.array(sessionSchema).max(1000).parse(sessions);
  if (new Set(parsed.map((ride) => ride.id)).size !== parsed.length)
    throw new Error('The calendar contains duplicate ride IDs.');
}
export const calendarFingerprint = (sessions: RideSession[]) =>
  JSON.stringify([...sessions].sort((a, b) => a.id.localeCompare(b.id)));
const recipe = (sessions: RideSession[]) =>
  sessions.map(({ id: _id, ...ride }) => ride);

export function buildPlan(
  rawInput: PlanInput,
  existingSessions: RideSession[],
  today = dateKey(new Date()),
): PlanPreview {
  const input = planInputSchema.parse(rawInput);
  dateSchema.parse(today);
  validateCalendar(existingSessions);
  if (input.startDate < today)
    throw new Error('Choose a start date today or later.');
  if (availableMinutes(input) < 30)
    throw new Error(
      'Make room for at least one 30-minute riding day and 30 minutes per week.',
    );
  const styleError = styleConflict(input);
  if (styleError) throw new Error(styleError);
  if (input.eventDate) {
    if (input.goal === 'consistency')
      throw new Error(
        'Choose a distance or climbing goal for an event, or remove the event date.',
      );
    if (input.eventDate < addDays(input.startDate, 27))
      throw new Error(
        'Allow at least four calendar weeks before the event. Move the start date earlier or remove the event date.',
      );
    if (input.eventDate >= addDays(input.startDate, input.weeks * 7))
      throw new Error(
        'The event falls beyond this block. Choose a longer block or a later start date.',
      );
  }
  const warnings: string[] = [];
  const cap = availableMinutes(input);
  if (cap < input.weeklyHours * 60)
    warnings.push(
      `Your riding days provide ${formatMinutes(cap)} per week. The preview uses that lower ceiling.`,
    );
  if (input.availability.some((minutes) => minutes > 0 && minutes < 30))
    warnings.push('Days shorter than 30 minutes are left free in build weeks.');
  if (input.weeklyHours * 60 > Math.max(60, input.recentWeeklyHours * 60))
    warnings.push(
      'The block starts from recent riding volume and leaves some available time unused while building gradually.',
    );
  if (input.experience === 'new')
    warnings.push(
      'New or returning riders get easy rides, an initial ceiling of 2 hours and shorter individual sessions.',
    );
  if (input.eventDate)
    warnings.push(
      'The final days are lighter and the event day stays free. Event duration, terrain and readiness still need your judgment.',
    );
  const endDate = input.eventDate
    ? addDays(input.eventDate, -1)
    : addDays(input.startDate, input.weeks * 7 - 1);
  const sessions: RideSession[] = [];
  const weeks: PreviewWeek[] = [];
  let lastBuildMinutes = Math.min(
    cap,
    Math.max(60, Math.floor(input.recentWeeklyHours * 60)),
    input.experience === 'new' ? 120 : 900,
  );
  let previousWorkMinutes = 0;
  const demandingSkipped: string[] = [];
  for (let index = 0; index < input.weeks; index++) {
    const startDate = addDays(input.startDate, index * 7);
    if (startDate > endDate) break;
    const phase: PlanWeek['phase'] =
      input.eventDate && addDays(startDate, 6) >= addDays(input.eventDate, -7)
        ? 'taper'
        : index % 4 === 3
          ? 'recovery'
          : 'build';
    const targetMinutes = Math.min(
      cap,
      phase !== 'build'
        ? Math.floor(lastBuildMinutes * 0.65)
        : index === 0 || index % 4 === 0
          ? lastBuildMinutes
          : lastBuildMinutes + Math.max(15, Math.floor(lastBuildMinutes * 0.1)),
    );
    const week: PreviewWeek = {
      startDate,
      phase,
      targetMinutes,
      existingMinutes: weekMinutes(existingSessions, startDate),
      addedMinutes: 0,
      demandingDays: 0,
    };
    const existing = existingSessions.filter(
      (ride) => monday(ride.date) === startDate,
    );
    if (week.existingMinutes > targetMinutes)
      throw new Error(
        `Existing rides in the week of ${startDate} exceed this block's ${formatMinutes(targetMinutes)} limit. Keep them and choose a different start, or edit the calendar before previewing again.`,
      );
    for (const ride of existing) {
      if (ride.date > endDate)
        throw new Error(
          `An existing ride on ${ride.date} overlaps the event day or the end of event preparation. Choose another block or edit that ride first.`,
        );
      const conflict = planSessionConflict(input, existingSessions, ride, week);
      if (conflict)
        throw new Error(
          `Existing ride on ${ride.date}: ${conflict} Your calendar has been kept.`,
        );
    }
    let remaining = targetMinutes - week.existingMinutes;
    const slots = input.availability
      .map((minutes, day) => ({ minutes, date: addDays(startDate, day) }))
      .filter(
        ({ minutes, date }) =>
          minutes >= 30 &&
          date <= endDate &&
          !existing.some((ride) => ride.date === date),
      );
    const category =
      input.style === 'mostly-easy'
        ? 'tempo'
        : input.style === 'sweet-spot'
          ? 'sweet-spot'
          : 'vo2';
    const wantsDemanding =
      phase === 'build' &&
      input.experience !== 'new' &&
      input.goal !== 'consistency' &&
      input.recentWeeklyHours >= 2 &&
      cap >= 150 &&
      input.availability.filter((minutes) => minutes >= 30).length >= 3;
    if (
      wantsDemanding &&
      !existing.some((ride) => demandingWorkout(resolveSessionWorkout(ride)))
    ) {
      const candidates = WORKOUTS.filter(
        (workout) => workout.category === category,
      ).sort(
        (a, b) => workMinutes(a) - workMinutes(b) || duration(a) - duration(b),
      );
      const initialWork = workMinutes(candidates[0]);
      const workLimit = previousWorkMinutes
        ? previousWorkMinutes +
          Math.max(2, Math.floor(previousWorkMinutes * 0.1))
        : initialWork;
      let added = false;
      for (const slot of [...slots].sort(
        (a, b) => a.minutes - b.minutes || a.date.localeCompare(b.date),
      )) {
        const workout = candidates
          .filter(
            (item) =>
              duration(item) <= Math.min(slot.minutes, remaining - 60) &&
              workMinutes(item) <= workLimit,
          )
          .at(-1);
        if (!workout) continue;
        const candidate: RideSession = {
          id: crypto.randomUUID(),
          date: slot.date,
          workoutId: workout.id,
          notes: '',
          source: 'manual',
        };
        if (
          planSessionConflict(
            input,
            [...existingSessions, ...sessions],
            candidate,
            week,
          )
        )
          continue;
        sessions.push(candidate);
        remaining -= duration(workout);
        previousWorkMinutes = workMinutes(workout);
        slots.splice(
          slots.findIndex((item) => item.date === slot.date),
          1,
        );
        added = true;
        break;
      }
      if (!added) demandingSkipped.push(startDate);
    }
    const easyCategory = phase === 'build' ? 'endurance' : 'recovery';
    const minimum = phase === 'build' ? 30 : 20;
    const ordered = [...slots].sort((a, b) =>
      input.goal === 'endurance'
        ? b.minutes - a.minutes || a.date.localeCompare(b.date)
        : a.date.localeCompare(b.date),
    );
    for (let slotIndex = 0; slotIndex < ordered.length; slotIndex++) {
      const slot = ordered[slotIndex];
      const usefulDays = Math.min(
        ordered.length - slotIndex,
        Math.floor(remaining / minimum),
      );
      if (!usefulDays) break;
      const allocation = Math.min(
        slot.minutes,
        dayLimit(input, week),
        input.goal === 'endurance'
          ? remaining - (usefulDays - 1) * minimum
          : Math.floor(remaining / usefulDays),
      );
      const workout = WORKOUTS.filter(
        (item) =>
          item.category === easyCategory && duration(item) <= allocation,
      ).sort(
        (a, b) => duration(b) - duration(a) || a.id.localeCompare(b.id),
      )[0];
      if (!workout) continue;
      const candidate: RideSession = {
        id: crypto.randomUUID(),
        date: slot.date,
        workoutId: workout.id,
        notes: '',
        source: 'manual',
      };
      const conflict = planSessionConflict(
        input,
        [...existingSessions, ...sessions],
        candidate,
        week,
      );
      if (conflict) throw new Error(conflict);
      sessions.push(candidate);
      remaining -= duration(workout);
    }
    week.addedMinutes = weekMinutes(sessions, startDate);
    week.demandingDays = new Set(
      [
        ...existing,
        ...sessions.filter((ride) => monday(ride.date) === startDate),
      ]
        .filter((ride) => demandingWorkout(resolveSessionWorkout(ride)))
        .map((ride) => ride.date),
    ).size;
    if (phase === 'build')
      lastBuildMinutes = week.existingMinutes + week.addedMinutes;
    weeks.push(week);
  }
  if (!sessions.length)
    throw new Error(
      'This block has no room for additional rides. Your calendar has been kept. Choose another start or adjust available time.',
    );
  if (sessions.length + existingSessions.length > 1000)
    throw new Error(
      'This block would exceed the calendar limit of 1,000 rides.',
    );
  if (demandingSkipped.length)
    warnings.push(
      `Easy riding replaces the focused session in ${demandingSkipped.length} build week(s) because the remaining time or recovery spacing cannot support it.`,
    );
  if (
    existingSessions.some(
      (ride) => ride.date >= input.startDate && ride.date <= endDate,
    )
  )
    warnings.push(
      'Existing rides count toward every limit. Their workouts, dates and notes stay unchanged; occupied days receive no additional rides.',
    );
  warnings.push(
    'These are conservative scheduling rules. Adjust for how you feel; the plan does not assess health or provide validated individual adaptation.',
  );
  return {
    input,
    weeks,
    sessions: sessions.sort((a, b) => a.date.localeCompare(b.date)),
    warnings,
    calendarFingerprint: calendarFingerprint(existingSessions),
  };
}

export function applyPlan(
  preview: PlanPreview,
  currentSessions: RideSession[],
  today = dateKey(new Date()),
): { sessions: RideSession[]; plan: AppliedPlan } {
  if (preview.calendarFingerprint !== calendarFingerprint(currentSessions))
    throw new Error(
      'Your calendar changed after this preview. Preview the plan again before applying.',
    );
  const checked = buildPlan(preview.input, currentSessions, today);
  if (
    JSON.stringify(recipe(checked.sessions)) !==
      JSON.stringify(recipe(preview.sessions)) ||
    JSON.stringify(checked.weeks) !== JSON.stringify(preview.weeks) ||
    JSON.stringify(checked.warnings) !== JSON.stringify(preview.warnings)
  )
    throw new Error(
      'This preview changed. Preview the plan again before applying.',
    );
  return {
    sessions: [...currentSessions, ...checked.sessions],
    plan: {
      version: 1,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      input: checked.input,
      sessionIds: checked.sessions.map((ride) => ride.id),
      weeks: checked.weeks.map(({ startDate, phase, targetMinutes }) => ({
        startDate,
        phase,
        targetMinutes,
      })),
    },
  };
}
