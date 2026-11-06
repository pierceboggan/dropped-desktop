import { describe, expect, it } from 'vitest';
import {
  addDays,
  capacityWarning,
  dateKey,
  dateSchema,
  defaultProfile,
  duration,
  generatePlan,
  monday,
  profileSchema,
  stateSchema,
  weekMinutes,
  WORKOUTS,
  workoutById,
} from './domain';

describe('rider preferences', () => {
  it('requires a name and at least one useful riding day', () => {
    expect(profileSchema.safeParse(defaultProfile).success).toBe(false);
    expect(
      profileSchema.safeParse({
        ...defaultProfile,
        name: 'Alex',
        availability: [0, 0, 0, 0, 0, 0, 0],
      }).success,
    ).toBe(false);
    expect(
      profileSchema.safeParse({ ...defaultProfile, name: 'Alex', ftp: 0 })
        .success,
    ).toBe(false);
    expect(
      profileSchema.parse({ ...defaultProfile, name: ' Alex ' }).name,
    ).toBe('Alex');
  });
});
describe('date math', () => {
  it('uses local calendar days across year and daylight-saving boundaries', () => {
    expect(monday('2026-11-04')).toBe('2026-11-02');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-07', 2)).toBe('2026-03-09');
    expect(dateKey(new Date(2026, 10, 3, 23))).toBe('2026-11-03');
    expect(dateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(dateSchema.safeParse('').success).toBe(false);
  });
});
describe('starter plan', () => {
  it('starts next Monday, contains no completed claims, and persists a valid shape', () => {
    const plan = generatePlan(
      { ...defaultProfile, name: 'Alex' },
      '2026-11-03',
    );
    expect(plan.planStart).toBe('2026-11-09');
    expect(plan.sessions).toHaveLength(20);
    expect(stateSchema.parse(plan)).toEqual(plan);
    expect(plan.sessions.every((session) => session.source === 'starter')).toBe(
      true,
    );
    expect(generatePlan(plan.profile, '2026-11-09').planStart).toBe(
      '2026-11-09',
    );
  });
  it('respects daily and weekly time for every availability pattern and supported budget', () => {
    for (let mask = 1; mask < 128; mask++) {
      for (const weeklyHours of [2, 3.5, 6, 10, 15]) {
        const availability = Array.from({ length: 7 }, (_, day) =>
          mask & (1 << day) ? [30, 45, 60, 75, 90, 120, 240][day] : 0,
        );
        const profile = {
          ...defaultProfile,
          name: 'Alex',
          weeklyHours,
          availability,
        };
        const plan = generatePlan(profile, '2026-11-03');
        expect(plan.sessions.length).toBeGreaterThan(0);
        for (const session of plan.sessions)
          expect(capacityWarning(profile, plan.sessions, session)).toBeNull();
        for (let week = 0; week < 4; week++) {
          const start = addDays(plan.planStart, week * 7);
          expect(weekMinutes(plan.sessions, start)).toBeLessThanOrEqual(
            weeklyHours * 60 * (week === 3 ? 0.75 : 1),
          );
          const demanding = plan.sessions.filter(
            (session) =>
              monday(session.date) === start &&
              workoutById(session.workoutId).category === 'tempo',
          );
          expect(demanding.length).toBeLessThanOrEqual(week === 3 ? 0 : 1);
        }
      }
    }
  });
  it('keeps new and consistency-focused riders on easy sessions', () => {
    for (const override of [
      { experience: 'new' as const },
      { goal: 'consistency' as const },
    ]) {
      const plan = generatePlan({
        ...defaultProfile,
        name: 'Alex',
        ...override,
      });
      expect(
        plan.sessions.every(
          (session) => workoutById(session.workoutId).category === 'endurance',
        ),
      ).toBe(true);
    }
  });
  it('handles a single short riding day', () => {
    const profile = {
      ...defaultProfile,
      name: 'Alex',
      availability: [0, 0, 0, 0, 0, 30, 0],
    };
    const plan = generatePlan(profile);
    expect(plan.sessions.length).toBe(3);
    expect(
      plan.sessions.every(
        (ride) => duration(workoutById(ride.workoutId)) <= 30,
      ),
    ).toBe(true);
  });
});
describe('workout scheduling', () => {
  it('rejects off days, overbooked days and over-budget weeks', () => {
    const profile = { ...defaultProfile, name: 'Alex', weeklyHours: 2 };
    const ride = {
      id: '1',
      workoutId: 'endurance-60',
      date: '2026-11-09',
      source: 'manual' as const,
      notes: '',
    };
    expect(capacityWarning(profile, [], ride)).toContain('0 minutes');
    expect(
      capacityWarning(profile, [], {
        ...ride,
        date: '2026-11-10',
        workoutId: 'endurance-90',
      }),
    ).toContain('60 minutes');
    const existing = [
      { ...ride, id: '2', date: '2026-11-11', workoutId: 'endurance-60' },
      { ...ride, id: '3', date: '2026-11-12' },
    ];
    expect(
      capacityWarning(profile, existing, { ...ride, date: '2026-11-10' }),
    ).toContain('weekly limit');
  });
  it('excludes the edited ride from capacity totals', () => {
    const profile = { ...defaultProfile, name: 'Alex' };
    const ride = {
      id: '1',
      workoutId: 'endurance-60',
      date: '2026-11-10',
      source: 'manual' as const,
      notes: '',
    };
    expect(capacityWarning(profile, [ride], ride)).toBeNull();
  });
  it('keeps interval durations consistent with workout definitions', () => {
    expect(duration(workoutById('tempo-45'))).toBe(45);
    expect(duration(workoutById('tempo-60'))).toBe(60);
    for (const workout of WORKOUTS) {
      expect(duration(workout)).toBe(Number(workout.id.split('-')[1]));
      expect(
        workout.blocks.every(
          (block) => block.minutes > 0 && block.intensity > 0,
        ),
      ).toBe(true);
    }
  });
});
