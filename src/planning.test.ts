import { describe, expect, it } from 'vitest';
import {
  addDays,
  duration,
  generatePlan,
  defaultProfile,
  monday,
  parseDate,
  stateSchema,
  workoutById,
  type RideSession,
} from './domain';
import {
  appliedPlanSchema,
  applyPlan,
  buildPlan,
  demandingWorkout,
  planInputSchema,
  planSessionConflict,
  styleConflict,
  type PlanInput,
} from './planning';
import { planWeekSchema } from './planning-schema';
import {
  duplicateWorkout,
  resolveSessionWorkout,
  snapshotWorkout,
} from './personal-workouts';

const today = '2026-11-06';
const input: PlanInput = {
  startDate: '2026-11-09',
  weeks: 8,
  goal: 'endurance',
  experience: 'regular',
  weeklyHours: 6,
  recentWeeklyHours: 4,
  availability: [0, 60, 60, 60, 0, 120, 90],
  style: 'mostly-easy',
};
const ride = (date: string, workoutId = 'endurance-30'): RideSession => ({
  id: crypto.randomUUID(),
  date,
  workoutId,
  source: 'manual',
  notes: 'Keep my ride',
});
const minutes = (rides: RideSession[]) =>
  rides.reduce(
    (sum, session) => sum + duration(resolveSessionWorkout(session)),
    0,
  );

function assertInvariants(settings: PlanInput) {
  const preview = buildPlan(settings, [], today);
  expect(preview.sessions.length).toBeGreaterThan(0);
  expect(new Set(preview.sessions.map((session) => session.date)).size).toBe(
    preview.sessions.length,
  );
  const demanding = preview.sessions.filter((session) =>
    demandingWorkout(resolveSessionWorkout(session)),
  );
  for (const session of preview.sessions) {
    const week = preview.weeks.find(
      (item) => item.startDate === monday(session.date),
    )!;
    expect(
      planSessionConflict(settings, preview.sessions, session, week),
    ).toBeNull();
    expect(session.date >= settings.startDate).toBe(true);
    expect(session.date < addDays(settings.startDate, settings.weeks * 7)).toBe(
      true,
    );
    if (settings.eventDate)
      expect(session.date < settings.eventDate).toBe(true);
    const day = (parseDate(session.date).getDay() + 6) % 7;
    expect(duration(resolveSessionWorkout(session))).toBeLessThanOrEqual(
      settings.availability[day],
    );
    if (settings.experience === 'new')
      expect(demandingWorkout(resolveSessionWorkout(session))).toBe(false);
  }
  for (let index = 1; index < demanding.length; index++)
    expect(demanding[index].date >= addDays(demanding[index - 1].date, 3)).toBe(
      true,
    );
  let lastBuildMinutes = 0;
  for (const [index, week] of preview.weeks.entries()) {
    const total = minutes(
      preview.sessions.filter(
        (session) => monday(session.date) === week.startDate,
      ),
    );
    expect(total).toBeLessThanOrEqual(week.targetMinutes);
    expect(total).toBeLessThanOrEqual(settings.weeklyHours * 60);
    expect(week.demandingDays).toBeLessThanOrEqual(1);
    if (week.phase !== 'build') {
      expect(week.demandingDays).toBe(0);
      expect(total).toBeLessThanOrEqual(Math.floor(lastBuildMinutes * 0.65));
    } else {
      if (index && index % 4 !== 0)
        expect(total).toBeLessThanOrEqual(
          lastBuildMinutes + Math.max(15, Math.floor(lastBuildMinutes * 0.1)),
        );
      lastBuildMinutes = total;
    }
  }
  return preview;
}

describe('plan week schema', () => {
  const validWeek = {
    startDate: '2026-11-09',
    phase: 'build',
    targetMinutes: 600,
  };

  it('accepts a valid plan week', () => {
    expect(planWeekSchema.safeParse(validWeek).success).toBe(true);
  });

  it('rejects a non-Monday start date', () => {
    expect(
      planWeekSchema.safeParse({ ...validWeek, startDate: '2026-11-10' })
        .success,
    ).toBe(false);
  });

  it('rejects an unsupported phase', () => {
    expect(
      planWeekSchema.safeParse({ ...validWeek, phase: 'unsupported' }).success,
    ).toBe(false);
  });

  it.each([
    ['below the minimum', -1],
    ['above the maximum', 901],
  ])('rejects target minutes %s', (_boundary, targetMinutes) => {
    expect(
      planWeekSchema.safeParse({ ...validWeek, targetMinutes }).success,
    ).toBe(false);
  });
});

describe('training plan invariants', () => {
  it('respects varied sparse/dense availability, experience, budgets and recovery', () => {
    const schedules = [
      [30, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 45, 45],
      [60, 60, 60, 0, 0, 0, 0],
      [0, 45, 0, 60, 0, 90, 0],
      [120, 90, 60, 90, 60, 180, 240],
      [240, 240, 240, 240, 240, 240, 240],
    ];
    for (const availability of schedules)
      for (const experience of ['new', 'regular', 'experienced'] as const)
        for (const weeklyHours of [0.5, 1, 2, 5, 10, 15])
          for (const recentWeeklyHours of [0, 2, 6])
            assertInvariants({
              ...input,
              availability,
              experience,
              weeklyHours,
              recentWeeklyHours,
            });
  });

  it('uses the requested focused style with a modest dose and an easy majority', () => {
    for (const [style, category] of [
      ['mostly-easy', 'tempo'],
      ['sweet-spot', 'sweet-spot'],
      ['polarized', 'vo2'],
    ] as const) {
      const preview = assertInvariants({
        ...input,
        style,
        experience: 'experienced',
        recentWeeklyHours: 5,
      });
      for (const week of preview.weeks.filter(
        (item) => item.phase === 'build',
      )) {
        const sessions = preview.sessions.filter(
          (session) => monday(session.date) === week.startDate,
        );
        const hard = sessions.filter((session) =>
          demandingWorkout(resolveSessionWorkout(session)),
        );
        expect(hard).toHaveLength(1);
        expect(resolveSessionWorkout(hard[0]).category).toBe(category);
        expect(minutes(hard)).toBeLessThan(minutes(sessions) / 2);
      }
    }
  });

  it('starts conservatively from a break and keeps consistency easy', () => {
    const newRider = assertInvariants({
      ...input,
      experience: 'new',
      recentWeeklyHours: 0,
      weeklyHours: 15,
    });
    expect(newRider.weeks[0].addedMinutes).toBeLessThanOrEqual(60);
    expect(
      newRider.sessions.every(
        (session) => duration(resolveSessionWorkout(session)) <= 60,
      ),
    ).toBe(true);
    const consistency = assertInvariants({
      ...input,
      goal: 'consistency',
      experience: 'experienced',
    });
    expect(consistency.weeks.every((week) => week.demandingDays === 0)).toBe(
      true,
    );
  });

  it('rejects intensity styles with insufficient background or availability', () => {
    for (const style of ['sweet-spot', 'polarized'] as const) {
      for (const override of [
        { experience: 'new' as const },
        { weeklyHours: 1 },
        { recentWeeklyHours: 0 },
        { goal: 'consistency' as const },
        { availability: [0, 0, 0, 0, 0, 240, 240] },
      ])
        expect(() =>
          buildPlan({ ...input, style, ...override }, [], today),
        ).toThrow();
    }
    expect(() =>
      buildPlan(
        { ...input, style: 'polarized', experience: 'regular' },
        [],
        today,
      ),
    ).toThrow(/experienced/);
  });

  it('explains unavailable time and rejects invalid settings', () => {
    for (const availability of [
      [0, 0, 0, 0, 0, 0, 0],
      [20, 20, 20, 20, 20, 20, 20],
    ])
      expect(() => buildPlan({ ...input, availability }, [], today)).toThrow(
        /30-minute/,
      );
    expect(() => buildPlan({ ...input, weeklyHours: 0 }, [], today)).toThrow();
    expect(() =>
      buildPlan({ ...input, weeklyHours: Infinity }, [], today),
    ).toThrow();
    expect(() =>
      buildPlan({ ...input, startDate: '2026-02-30' }, [], today),
    ).toThrow();
    expect(() =>
      buildPlan({ ...input, startDate: '2026-11-10' }, [], today),
    ).toThrow(/Monday/);
    expect(() =>
      buildPlan({ ...input, startDate: '2026-11-02' }, [], today),
    ).toThrow(/today or later/);
    const preview = buildPlan(
      { ...input, availability: [30, 10, 0, 0, 0, 0, 0] },
      [],
      today,
    );
    expect(preview.warnings.join(' ')).toContain('lower ceiling');
    expect(preview.warnings.join(' ')).toContain('shorter than 30');
    expect(preview.weeks[3].addedMinutes).toBe(0);
  });
});

describe('training style eligibility', () => {
  it('allows mostly-easy for new riders and consistency goals', () => {
    expect(
      styleConflict({
        ...input,
        style: 'mostly-easy',
        experience: 'new',
        goal: 'consistency',
      }),
    ).toBeNull();
  });

  it('explains restrictions for new riders and consistency goals', () => {
    const newRiderReason =
      'Choose Mostly easy while building a routine as a new or returning rider.';
    const consistencyReason =
      'Choose Mostly easy for a consistency goal, or choose a distance or climbing goal for focused intervals.';

    for (const style of ['sweet-spot', 'polarized'] as const) {
      expect(styleConflict({ ...input, style, experience: 'new' })).toBe(
        newRiderReason,
      );
      expect(
        styleConflict({
          ...input,
          style,
          experience: 'experienced',
          goal: 'consistency',
        }),
      ).toBe(consistencyReason);
    }
  });

  it('reports unmet sweet-spot prerequisites and minimum session length', () => {
    const reason =
      'Sweet-spot focus needs 3 riding days, 3 available hours and at least 2 recent hours per week. Choose Mostly easy or revise your availability.';

    for (const override of [
      { availability: [180, 180, 0, 0, 0, 0, 0] },
      { weeklyHours: 2 },
      { recentWeeklyHours: 1 },
    ])
      expect(
        styleConflict({ ...input, style: 'sweet-spot', ...override }),
      ).toBe(reason);

    expect(
      styleConflict({
        ...input,
        style: 'sweet-spot',
        availability: [40, 40, 40, 40, 40, 0, 0],
      }),
    ).toBe(
      'This style needs a day with at least 41 minutes for a complete interval workout.',
    );
    expect(
      styleConflict({
        ...input,
        style: 'sweet-spot',
        availability: [41, 40, 40, 40, 40, 0, 0],
      }),
    ).toBeNull();
  });

  it('reports unmet polarized prerequisites and accepts their minimums', () => {
    const reason =
      'Polarized needs an experienced rider with 4 riding days, 5 available hours and at least 4 recent hours per week. Choose Mostly easy or revise your availability.';

    expect(
      styleConflict({
        ...input,
        style: 'polarized',
        experience: 'regular',
      }),
    ).toBe(reason);
    for (const override of [
      { availability: [0, 0, 150, 150, 0, 0, 0] },
      { weeklyHours: 4 },
      { recentWeeklyHours: 3 },
    ])
      expect(
        styleConflict({
          ...input,
          style: 'polarized',
          experience: 'experienced',
          ...override,
        }),
      ).toBe(reason);

    const polarizedAvailability = {
      ...input,
      style: 'polarized' as const,
      experience: 'experienced' as const,
      weeklyHours: 5,
      recentWeeklyHours: 4,
    };
    expect(
      styleConflict({
        ...polarizedAvailability,
        availability: [30, 30, 30, 30, 0, 0, 0],
      }),
    ).toBe(reason);
    expect(
      styleConflict({
        ...polarizedAvailability,
        availability: [30, 90, 90, 90, 0, 0, 0],
      }),
    ).toBeNull();
    expect(
      styleConflict({
        ...polarizedAvailability,
        availability: [31, 90, 90, 89, 0, 0, 0],
      }),
    ).toBeNull();

    expect(
      styleConflict({
        ...input,
        style: 'polarized',
        experience: 'experienced',
        weeklyHours: 5,
        recentWeeklyHours: 4,
        availability: [75, 75, 75, 75, 0, 0, 0],
      }),
    ).toBeNull();
  });
});

describe('event preparation', () => {
  it('rejects past/too-soon/out-of-block events and general-goal conflicts', () => {
    for (const eventDate of ['2026-11-08', '2026-11-30', '2027-01-04'])
      expect(() => buildPlan({ ...input, eventDate }, [], today)).toThrow();
    expect(() =>
      buildPlan(
        { ...input, goal: 'consistency', eventDate: '2026-12-20' },
        [],
        today,
      ),
    ).toThrow(/goal/);
  });
  it('handles every event weekday, year rollover and daylight saving boundaries', () => {
    for (const startDate of ['2026-11-09', '2026-12-14', '2027-03-01']) {
      for (let day = 0; day < 7; day++) {
        const eventDate = addDays(startDate, 28 + day);
        const settings = { ...input, startDate, eventDate };
        const preview = assertInvariants(settings);
        expect(preview.weeks.at(-1)?.phase).toBe('taper');
        expect(
          preview.sessions
            .filter((session) => session.date >= addDays(eventDate, -7))
            .every(
              (session) => !demandingWorkout(resolveSessionWorkout(session)),
            ),
        ).toBe(true);
      }
    }
  });
});

describe('safe append and protected calendars', () => {
  it('preserves every existing ride, occupied date and legacy starter meaning', () => {
    const existing = [
      ride('2026-11-10'),
      { ...ride('2026-10-01', 'tempo-45'), source: 'starter' as const },
      ride('2027-02-01', 'endurance-120'),
    ];
    const before = JSON.stringify(existing);
    const preview = buildPlan(input, existing, today);
    expect(
      preview.sessions.some((session) => session.date === '2026-11-10'),
    ).toBe(false);
    const applied = applyPlan(preview, existing, today);
    expect(JSON.stringify(existing)).toBe(before);
    expect(applied.sessions.slice(0, existing.length)).toEqual(existing);
    expect(appliedPlanSchema.parse(applied.plan)).toEqual(applied.plan);
    expect(applied.plan.sessionIds).toEqual(
      applied.sessions.slice(existing.length).map((session) => session.id),
    );
    expect(applied.plan.weeks[3].phase).toBe('recovery');
    expect(
      stateSchema.parse({
        version: 1,
        profile: { ...defaultProfile, name: 'Alex' },
        sessions: applied.sessions,
        planStart: input.startDate,
      }).sessions,
    ).toEqual(applied.sessions);
    const starter = generatePlan({ ...defaultProfile, name: 'Alex' }, today);
    expect(
      starter.sessions.every(
        (session) =>
          session.source === 'starter' &&
          ['endurance', 'tempo'].includes(
            workoutById(session.workoutId).category,
          ),
      ),
    ).toBe(true);
  });

  it('counts saved snapshot durations instead of the current library recipe', () => {
    const session = {
      ...ride('2026-11-10'),
      workoutSnapshot: snapshotWorkout({
        ...workoutById('endurance-30'),
        blocks: [{ label: 'Saved easy ride', minutes: 60, intensity: 60 }],
      }),
    };
    const preview = buildPlan(input, [session], today);
    expect(preview.weeks[0].existingMinutes).toBe(60);
    expect(applyPlan(preview, [session], today).sessions[0]).toEqual(session);
    expect(() =>
      buildPlan(
        { ...input, availability: [0, 45, 60, 60, 0, 120, 90] },
        [session],
        today,
      ),
    ).toThrow(/available riding time/);
  });

  it('preserves personal prescriptions and plan metadata through canonical v2 parsing', () => {
    const personal = duplicateWorkout(workoutById('endurance-60'));
    const existing: RideSession = {
      ...ride('2026-11-10', personal.id),
      workoutSnapshot: snapshotWorkout(personal),
    };
    const state = stateSchema.parse({
      version: 1,
      profile: { ...defaultProfile, name: 'Alex' },
      sessions: [existing],
      planStart: input.startDate,
    });
    // The original personal-library entry may be deleted after scheduling.
    expect(state.personalWorkouts).toEqual([]);
    const preview = buildPlan(input, state.sessions, today);
    expect(preview.weeks[0].existingMinutes).toBe(60);
    expect(
      preview.sessions.some((session) => session.date === existing.date),
    ).toBe(false);
    const applied = applyPlan(preview, state.sessions, today);
    const restored = stateSchema.parse(
      JSON.parse(
        JSON.stringify({
          ...state,
          sessions: applied.sessions,
          trainingPlans: [applied.plan],
        }),
      ),
    );
    expect(restored.sessions[0]).toEqual(existing);
    expect(restored.trainingPlans).toEqual([applied.plan]);
    expect(restored.trainingPlans[0].sessionIds).not.toContain(existing.id);
    expect(() =>
      buildPlan(input, [{ ...existing, workoutSnapshot: undefined }], today),
    ).toThrow();
    expect(() =>
      buildPlan(
        input,
        [
          {
            ...existing,
            workoutSnapshot: snapshotWorkout(workoutById('endurance-60')),
          },
        ],
        today,
      ),
    ).toThrow();
    expect(() =>
      applyPlan(
        preview,
        [
          {
            ...state.sessions[0],
            workoutSnapshot: snapshotWorkout({
              ...personal,
              revision: 2,
              name: 'Changed prescription',
            }),
          },
        ],
        today,
      ),
    ).toThrow(/calendar changed/);
  });

  it('uses personal interval intensities for demanding-day spacing and recovery', () => {
    const personal = duplicateWorkout(workoutById('tempo-45'));
    const existing: RideSession = {
      ...ride('2026-11-08', personal.id),
      workoutSnapshot: snapshotWorkout({ ...personal, category: 'endurance' }),
    };
    const settings: PlanInput = {
      ...input,
      availability: [60, 60, 60, 60, 60, 60, 60],
    };
    const preview = buildPlan(settings, [existing], today);
    expect(
      preview.sessions
        .filter((session) => demandingWorkout(resolveSessionWorkout(session)))
        .every((session) => session.date >= '2026-11-11'),
    ).toBe(true);
    expect(() =>
      buildPlan(settings, [{ ...existing, date: '2026-12-01' }], today),
    ).toThrow(/Recovery/);
  });

  it('rejects collisions with weekly/daily capacity and protected recovery', () => {
    expect(() =>
      buildPlan(input, [ride('2026-11-10', 'endurance-90')], today),
    ).toThrow(/available riding time/);
    expect(() =>
      buildPlan(
        { ...input, recentWeeklyHours: 1 },
        [ride('2026-11-14', 'endurance-90')],
        today,
      ),
    ).toThrow(/exceed/);
    expect(() =>
      buildPlan(input, [ride('2026-12-01', 'tempo-45')], today),
    ).toThrow(/Recovery/);
    expect(() => buildPlan(input, [ride('2026-11-09')], today)).toThrow(
      /available riding time/,
    );
  });

  it('respects demanding rides across both plan boundaries', () => {
    const settings = {
      ...input,
      availability: [60, 60, 60, 60, 60, 60, 60],
      weeks: 4 as const,
    };
    const prior = ride('2026-11-08', 'tempo-45');
    const preview = buildPlan(settings, [prior], today);
    expect(
      preview.sessions
        .filter((session) => demandingWorkout(resolveSessionWorkout(session)))
        .every((session) => session.date >= '2026-11-11'),
    ).toBe(true);
    const week = preview.weeks[0];
    expect(
      planSessionConflict(
        settings,
        [prior],
        ride('2026-11-09', 'tempo-45'),
        week,
      ),
    ).toMatch(/two clear/);
    const future = ride('2026-11-17', 'tempo-45');
    expect(
      planSessionConflict(
        settings,
        [future],
        ride('2026-11-15', 'tempo-45'),
        week,
      ),
    ).toMatch(/two clear/);
  });

  it('rejects stale/repeated application and altered previews', () => {
    const existing = [ride('2026-11-10')];
    const preview = buildPlan(input, existing, today);
    expect(() =>
      applyPlan(preview, [{ ...existing[0], notes: 'Changed' }], today),
    ).toThrow(/calendar changed/);
    expect(() =>
      applyPlan(preview, [...existing, ride('2027-02-01')], today),
    ).toThrow(/calendar changed/);
    const applied = applyPlan(preview, existing, today);
    expect(() => applyPlan(preview, applied.sessions, today)).toThrow(
      /calendar changed/,
    );
    expect(() =>
      applyPlan(
        { ...preview, sessions: preview.sessions.slice(1) },
        existing,
        today,
      ),
    ).toThrow(/preview changed/);
    expect(() =>
      applyPlan(
        {
          ...preview,
          weeks: preview.weeks.map((week) => ({ ...week, targetMinutes: 900 })),
        },
        existing,
        today,
      ),
    ).toThrow(/preview changed/);
    expect(() => applyPlan(preview, existing, '2026-11-10')).toThrow(
      /today or later/,
    );
  });

  it('rejects duplicate IDs, missing prescriptions and calendar overflow', () => {
    const session = ride('2026-11-10');
    expect(() => buildPlan(input, [session, session], today)).toThrow(
      /Duplicate|duplicate/,
    );
    expect(() =>
      buildPlan(input, [{ ...session, workoutId: 'missing' }], today),
    ).toThrow();
    const full = Array.from({ length: 1000 }, (_, index) =>
      ride(addDays('2020-01-01', index)),
    );
    expect(() => buildPlan(input, full, today)).toThrow(/1,000/);
    expect(
      planInputSchema.safeParse({ ...input, availability: [60] }).success,
    ).toBe(false);
  });

  it('rejects a snapshot-only change to a reviewed prescription', () => {
    const preview = buildPlan(input, [], today);
    const original = preview.sessions[0];
    const altered = {
      ...preview,
      sessions: [
        {
          ...original,
          workoutSnapshot: snapshotWorkout({
            ...workoutById(original.workoutId),
            blocks: [
              { label: 'Short easy preview', minutes: 5, intensity: 45 },
            ],
          }),
        },
        ...preview.sessions.slice(1),
      ],
    };
    expect(() => applyPlan(altered, [], today)).toThrow(/preview changed/);
  });
});
