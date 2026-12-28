import { describe, expect, it } from 'vitest';
import {
  addDays,
  capacityWarning,
  CATEGORY_IDS,
  categoryRange,
  dateKey,
  dateSchema,
  defaultProfile,
  duration,
  generatePlan,
  intensityCategory,
  monday,
  parseDate,
  profileSchema,
  stateSchema,
  weekMinutes,
  WORKOUTS,
  WORKOUT_CATEGORIES,
  workoutById,
} from './domain';

const legacyIds = [
  'endurance-30',
  'endurance-45',
  'endurance-60',
  'endurance-75',
  'endurance-90',
  'endurance-120',
  'tempo-45',
  'tempo-60',
  'recovery-30',
];

describe('workout catalogue', () => {
  const expectedMinutes: Record<string, number> = {
    'endurance-30': 30,
    'endurance-45': 45,
    'endurance-60': 60,
    'endurance-75': 75,
    'endurance-90': 90,
    'endurance-120': 120,
    'endurance-back-lane-bingo': 35,
    'endurance-blue-sky-shuffle': 40,
    'endurance-postcard-loop': 50,
    'endurance-cadence-cafe': 55,
    'endurance-river-ribbon': 65,
    'endurance-scenic-route-tax': 80,
    'endurance-rolling-postcards': 100,
    'endurance-weekend-wanderer': 150,
    'tempo-45': 45,
    'tempo-60': 60,
    'tempo-false-flat-club': 30,
    'tempo-tailwind-toll': 40,
    'tempo-diesel-daisy': 48,
    'tempo-gravel-grin': 50,
    'tempo-freight-train': 64,
    'tempo-stairway-to-snacks': 54,
    'tempo-headwind-hotel': 72,
    'tempo-cruise-control-club': 64,
    'sweet-spot-honey-badger': 41,
    'sweet-spot-jam-session': 47,
    'sweet-spot-golden-ticket': 44,
    'sweet-spot-sticky-wicket': 53,
    'sweet-spot-maple-miles': 55,
    'sweet-spot-waffle-works': 61,
    'sweet-spot-amber-orbit': 64,
    'sweet-spot-long-pour': 65,
    'sweet-spot-syrup-staircase': 61,
    'sweet-spot-beehive-boulevard': 70,
    'sweet-spot-honeycomb-highway': 75,
    'sweet-spot-velvet-engine': 60,
    'threshold-doorbell-dare': 45,
    'threshold-redline-postcard': 46,
    'threshold-bridge-troll': 45,
    'threshold-metronome-mischief': 53,
    'threshold-steady-eddy': 52,
    'threshold-tunnel-vision': 49,
    'threshold-clockwork-climber': 60,
    'threshold-long-game': 56,
    'threshold-seesaw-society': 46,
    'threshold-summit-switchboard': 57,
    'vo2-matchbox': 31,
    'vo2-firefly-parade': 35,
    'vo2-rocket-socks': 34,
    'vo2-popcorn-patrol': 38,
    'vo2-oxygen-arcade': 41,
    'vo2-cloud-chaser': 47,
    'vo2-kite-factory': 48,
    'vo2-high-wire': 45,
    'vo2-bottle-rocket-ladder': 39,
    'vo2-spark-plug-social': 42,
    'recovery-30': 30,
    'recovery-tea-break': 20,
    'recovery-cloud-nine': 35,
    'recovery-sunday-slippers': 45,
  };

  it('provides at least 60 uniquely named, stable recipes with exact durations', () => {
    expect(WORKOUTS.length).toBeGreaterThanOrEqual(60);
    expect(new Set(WORKOUTS.map((workout) => workout.id)).size).toBe(
      WORKOUTS.length,
    );
    expect(
      new Set(WORKOUTS.map((workout) => workout.name.toLowerCase())).size,
    ).toBe(WORKOUTS.length);
    expect(WORKOUTS.map((workout) => workout.id).sort()).toEqual(
      Object.keys(expectedMinutes).sort(),
    );
    const recipes = WORKOUTS.map((workout) =>
      JSON.stringify(
        workout.blocks.map(({ minutes, intensity }) => [minutes, intensity]),
      ),
    );
    expect(new Set(recipes).size).toBe(WORKOUTS.length);
    for (const workout of WORKOUTS) {
      expect(duration(workout), workout.id).toBe(expectedMinutes[workout.id]);
      for (const block of workout.blocks) {
        expect(Number.isFinite(block.minutes), workout.id).toBe(true);
        expect(block.minutes, workout.id).toBeGreaterThan(0);
        expect(Number.isFinite(block.intensity), workout.id).toBe(true);
        expect(block.intensity, workout.id).toBeGreaterThan(0);
        expect(block.intensity, workout.id).toBeLessThanOrEqual(120);
      }
    }
  });

  it('categorizes the main work and supports useful duration ranges within each zone', () => {
    for (const category of CATEGORY_IDS) {
      const workouts = WORKOUTS.filter(
        (workout) => workout.category === category,
      );
      expect(workouts.length).toBeGreaterThanOrEqual(
        category === 'recovery' ? 4 : 10,
      );
      expect(new Set(workouts.map(duration)).size).toBeGreaterThanOrEqual(
        category === 'recovery' ? 4 : 5,
      );
      for (const workout of workouts) {
        const main = workout.blocks.filter(
          (block) => intensityCategory(block.intensity) === category,
        );
        expect(main.length, workout.id).toBeGreaterThan(0);
        expect(workout.blocks[0].intensity, workout.id).toBeLessThanOrEqual(50);
        expect(
          workout.blocks.at(-1)!.intensity,
          workout.id,
        ).toBeLessThanOrEqual(40);
        expect(
          Math.max(...workout.blocks.map((block) => block.intensity)),
          workout.id,
        ).toBeLessThanOrEqual(WORKOUT_CATEGORIES[category].maxIntensity);
        if (['sweet-spot', 'threshold', 'vo2'].includes(category)) {
          expect(
            workout.blocks.slice(0, 3).map((block) => block.intensity),
          ).toEqual([45, 60, 75]);
          expect(
            workout.blocks
              .slice(0, 3)
              .reduce((sum, block) => sum + block.minutes, 0),
          ).toBe(12);
          expect(workout.blocks.at(-1)!.minutes).toBeGreaterThanOrEqual(8);
        }
        if (category === 'vo2') {
          expect(
            main.every((block) => block.minutes <= 5 && block.intensity > 105),
          ).toBe(true);
          expect(
            workout.blocks.some((block) => block.label.includes('Recover')),
          ).toBe(true);
        }
      }
    }
    // Warm-ups and recoveries lower the average; the work still defines the zone.
    const matchbox = workoutById('vo2-matchbox');
    expect(
      matchbox.blocks.reduce(
        (sum, block) => sum + block.minutes * block.intensity,
        0,
      ) / duration(matchbox),
    ).toBeLessThan(75);
    expect(matchbox.category).toBe('vo2');
  });

  it('classifies the inclusive lower and upper bounds of every category', () => {
    for (const category of CATEGORY_IDS) {
      const { minIntensity, maxIntensity } = WORKOUT_CATEGORIES[category];
      expect(intensityCategory(minIntensity)).toBe(category);
      expect(intensityCategory(maxIntensity)).toBe(category);
    }
  });

  it('formats the configured intensity range for every category', () => {
    const expectedRanges = {
      endurance: '55-75% FTP',
      tempo: '76-87% FTP',
      'sweet-spot': '88-94% FTP',
      threshold: '95-105% FTP',
      vo2: '106-120% FTP',
      recovery: 'Below 55% FTP',
    };

    for (const category of CATEGORY_IDS) {
      const { minIntensity, maxIntensity } = WORKOUT_CATEGORIES[category];
      expect(categoryRange(category)).toBe(expectedRanges[category]);
      expect(categoryRange(category)).toBe(
        category === 'recovery'
          ? `Below ${maxIntensity + 1}% FTP`
          : `${minIntensity}-${maxIntensity}% FTP`,
      );
    }
  });

  it('rejects intensities outside the supported range', () => {
    expect(() => intensityCategory(-1)).toThrow(RangeError);
    expect(() => intensityCategory(121)).toThrow(RangeError);
  });

  it('retains the original nine prescriptions and accepts their version-1 calendars', () => {
    for (const minutes of [30, 45, 60, 75, 90, 120]) {
      expect(workoutById(`endurance-${minutes}`).blocks).toEqual([
        { label: 'Ease in', minutes: 5, intensity: 45 },
        { label: 'Steady endurance', minutes: minutes - 10, intensity: 65 },
        { label: 'Cool down', minutes: 5, intensity: 40 },
      ]);
    }
    for (const [id, blocks] of Object.entries({
      'tempo-45': [
        [8, 50],
        [8, 82],
        [3, 45],
        [8, 82],
        [3, 45],
        [8, 82],
        [7, 40],
      ],
      'tempo-60': [
        [10, 50],
        [12, 85],
        [4, 45],
        [12, 85],
        [4, 45],
        [12, 85],
        [6, 40],
      ],
      'recovery-30': [
        [5, 35],
        [20, 45],
        [5, 35],
      ],
    })) {
      expect(
        workoutById(id).blocks.map(({ minutes, intensity }) => [
          minutes,
          intensity,
        ]),
      ).toEqual(blocks);
    }
    const saved = {
      version: 1,
      profile: { ...defaultProfile, name: 'Alex' },
      planStart: '2026-11-09',
      sessions: legacyIds.map((workoutId, i) => ({
        id: `saved-${i}`,
        workoutId,
        date: addDays('2026-11-09', i),
        notes: 'Existing ride',
        source: 'manual',
      })),
    };
    expect(stateSchema.parse(saved)).toEqual({
      ...saved,
      version: 2,
      personalWorkouts: [],
      favoriteWorkoutIds: [],
      trainingPlans: [],
      effortFeedback: [],
      adaptationReceipts: [],
    });
  });
});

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
describe('persisted rider state', () => {
  it('accepts known built-in favorites and rejects unknown favorite IDs', () => {
    const state = generatePlan(
      { ...defaultProfile, name: 'Alex' },
      '2026-11-03',
    );
    expect(
      stateSchema.safeParse({
        ...state,
        favoriteWorkoutIds: ['endurance-30'],
      }).success,
    ).toBe(true);
    expect(
      stateSchema.safeParse({
        ...state,
        favoriteWorkoutIds: ['unknown-workout'],
      }).success,
    ).toBe(false);
  });
});
describe('date math', () => {
  it('parses leap days and daylight-saving boundary dates at local noon', () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      for (const value of [
        '2024-02-29',
        '2026-03-07',
        '2026-03-08',
        '2026-03-09',
        '2026-10-31',
        '2026-11-01',
        '2026-11-02',
      ]) {
        const date = parseDate(value);
        expect([
          date.getFullYear(),
          date.getMonth() + 1,
          date.getDate(),
          date.getHours(),
        ]).toEqual([...value.split('-').map(Number), 12]);
      }
      expect(parseDate('2026-03-07').getTimezoneOffset()).not.toBe(
        parseDate('2026-03-09').getTimezoneOffset(),
      );
      expect(parseDate('2026-10-31').getTimezoneOffset()).not.toBe(
        parseDate('2026-11-02').getTimezoneOffset(),
      );
    } finally {
      if (previousTimezone === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTimezone;
      }
    }
  });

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
        for (const session of plan.sessions) {
          expect(capacityWarning(profile, plan.sessions, session)).toBeNull();
          expect(legacyIds.slice(0, -1)).toContain(session.workoutId);
        }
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
});
