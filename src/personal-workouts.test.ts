import { describe, expect, it } from 'vitest';
import { WORKOUTS } from './workouts';
import {
  duplicateWorkout,
  findWorkout,
  personalWorkoutSchema,
  proposeShortening,
  resolveSessionWorkout,
  savePersonalWorkout,
  snapshotWorkout,
  toggleFavorite,
  workoutCategory,
} from './personal-workouts';

describe('personal workouts', () => {
  it.each([
    ['recovery', 0, 54],
    ['endurance', 55, 75],
    ['tempo', 76, 87],
    ['sweet-spot', 88, 94],
    ['threshold', 95, 105],
    ['vo2', 106, 120],
  ] as const)(
    'derives %s at both intensity boundaries',
    (category, minimum, maximum) => {
      expect(
        workoutCategory({
          blocks: [{ label: 'Work', minutes: 5, intensity: minimum }],
        }),
      ).toBe(category);
      expect(
        workoutCategory({
          blocks: [{ label: 'Work', minutes: 5, intensity: maximum }],
        }),
      ).toBe(category);
    },
  );

  it('saves a mixed-block workout using its hardest interval category', () => {
    const workout = duplicateWorkout(WORKOUTS[0]);
    workout.blocks = [
      { label: 'Recovery', minutes: 2, intensity: 40 },
      { label: 'Endurance', minutes: 3, intensity: 70 },
      { label: 'VO2', minutes: 2, intensity: 110 },
    ];
    workout.shorteningRoles = undefined;

    expect(savePersonalWorkout([], workout)[0].category).toBe('vo2');
  });

  it('duplicates independently and freezes a scheduled prescription across edits', () => {
    const builtIn = findWorkout('tempo-45');
    const original = JSON.stringify(builtIn);
    const duplicate = duplicateWorkout(builtIn);
    const scheduled = {
      workoutId: duplicate.id,
      workoutSnapshot: snapshotWorkout(duplicate),
    };
    duplicate.blocks[1].minutes = 10;
    const saved = savePersonalWorkout([duplicate], duplicate);
    expect(saved[0].revision).toBe(2);
    expect(saved[0].blocks[1].minutes).toBe(10);
    expect(resolveSessionWorkout(scheduled).blocks[1].minutes).toBe(8);
    expect(JSON.stringify(builtIn)).toBe(original);
    expect(() => resolveSessionWorkout({ workoutId: duplicate.id })).toThrow(
      'Unknown workout',
    );
    expect(() =>
      resolveSessionWorkout({ ...scheduled, workoutId: 'tempo-60' }),
    ).toThrow('does not match');
    expect(resolveSessionWorkout({ workoutId: 'tempo-45' })).toEqual(builtIn);
  });

  it('keeps every built-in snapshot compatible and refuses fabricated IDs', () => {
    for (const workout of WORKOUTS)
      expect(snapshotWorkout(workout)).toEqual({ ...workout, revision: 1 });
    expect(() => snapshotWorkout({ ...WORKOUTS[0], id: 'made-up' })).toThrow();
    expect(() =>
      savePersonalWorkout([], {
        ...duplicateWorkout(WORKOUTS[0]),
        id: WORKOUTS[0].id,
      }),
    ).toThrow();
  });

  it('bounds edits, derives the displayed purpose, and detects stale revisions', () => {
    const workout = duplicateWorkout(findWorkout('endurance-30'));
    for (const patch of [
      { minutes: 0 },
      { minutes: 0.5 },
      { minutes: 181 },
      { intensity: -1 },
      { intensity: 121 },
      { intensity: NaN },
      { intensity: 75.5 },
    ]) {
      expect(
        personalWorkoutSchema.safeParse({
          ...workout,
          blocks: [{ ...workout.blocks[1], ...patch }],
        }).success,
      ).toBe(false);
    }
    const saved = savePersonalWorkout([workout], {
      ...workout,
      blocks: workout.blocks.map((block, index) =>
        index === 1 ? { ...block, intensity: 82 } : block,
      ),
    });
    expect(saved[0].category).toBe('tempo');
    expect(() => savePersonalWorkout(saved, workout)).toThrow('changed');
    expect(() => savePersonalWorkout([], saved[0])).toThrow('no longer exists');
    expect(() =>
      savePersonalWorkout(
        Array.from({ length: 200 }, () => duplicateWorkout(WORKOUTS[0])),
        workout,
      ),
    ).toThrow();
  });

  it('toggles built-in and personal favorites without mutating input', () => {
    const workout = duplicateWorkout(WORKOUTS[0]);
    const initial = [WORKOUTS[0].id];
    const added = toggleFavorite(initial, workout.id, [workout]);
    expect(added).toEqual([...initial, workout.id]);
    expect(initial).toEqual([WORKOUTS[0].id]);
    expect(toggleFavorite(added, workout.id, [workout])).toEqual(initial);
    expect(() => toggleFavorite([], workout.id, [])).toThrow('Unknown workout');
  });
});

describe('conservative shortening proposals', () => {
  it('retains the full preparation, recoveries, intensity and repeat count', () => {
    const workout = duplicateWorkout(findWorkout('tempo-45'));
    const before = JSON.stringify(workout);
    const proposal = proposeShortening(workout, 40);
    expect(JSON.stringify(workout)).toBe(before);
    expect(
      proposal.workout.blocks.reduce((sum, block) => sum + block.minutes, 0),
    ).toBe(40);
    expect(
      proposal.changes.reduce((sum, block) => sum + block.from - block.to, 0),
    ).toBe(5);
    expect(proposal.workout.blocks.length).toBe(workout.blocks.length);
    proposal.workout.blocks.forEach((block, index) => {
      expect(block.intensity).toBe(workout.blocks[index].intensity);
      if (index % 2 === 0) expect(block).toEqual(workout.blocks[index]);
      else expect(block.minutes).toBeGreaterThanOrEqual(6);
    });
  });

  it('refuses impossible, ambiguous or non-shortening targets', () => {
    const workout = duplicateWorkout(findWorkout('tempo-45'));
    expect(() => proposeShortening(workout, 38)).toThrow('39 minutes');
    for (const target of [0, 40.5, 45, 50, NaN])
      expect(() => proposeShortening(workout, target)).toThrow();
    expect(() =>
      proposeShortening(
        {
          ...workout,
          blocks: [{ label: 'Work', minutes: 40, intensity: 82 }],
          shorteningRoles: ['work'],
        },
        35,
      ),
    ).toThrow('clear easy start');
  });

  it('protects the first and last blocks of easy rides', () => {
    for (const id of ['endurance-60', 'recovery-30']) {
      const workout = duplicateWorkout(findWorkout(id));
      const target = id === 'endurance-60' ? 50 : 25;
      const result = proposeShortening(workout, target).workout;
      expect(result.blocks[0]).toEqual(workout.blocks[0]);
      expect(result.blocks.at(-1)).toEqual(workout.blocks.at(-1));
    }
  });

  it('refuses to shorten only the overs in an over-under pattern', () => {
    const workout = duplicateWorkout(findWorkout('threshold-seesaw-society'));
    workout.blocks = [
      { label: 'Warm up', minutes: 12, intensity: 45 },
      { label: 'Over', minutes: 6, intensity: 104 },
      { label: 'Under', minutes: 6, intensity: 90 },
      { label: 'Over', minutes: 6, intensity: 104 },
      { label: 'Cool down', minutes: 8, intensity: 40 },
    ];
    workout.shorteningRoles = [
      'preparation',
      'work',
      'work',
      'work',
      'cooldown',
    ];
    expect(() => proposeShortening(workout, 36)).toThrow(
      'mixes training zones',
    );
  });

  it('checks lower-zone work on both boundaries of a single hard interval', () => {
    const workout = duplicateWorkout(findWorkout('tempo-45'));
    workout.blocks = [
      { label: 'Warm up', minutes: 5, intensity: 45 },
      { label: 'Under', minutes: 6, intensity: 90 },
      { label: 'Over', minutes: 6, intensity: 104 },
      { label: 'Under', minutes: 6, intensity: 90 },
      { label: 'Cool down', minutes: 5, intensity: 40 },
    ];
    workout.shorteningRoles = [
      'preparation',
      'work',
      'work',
      'work',
      'cooldown',
    ];
    expect(() => proposeShortening(workout, 27)).toThrow(
      'mixes training zones',
    );
  });

  it('keeps roles through renaming and further duplication, refuses missing roles', () => {
    const workout = duplicateWorkout(findWorkout('tempo-45'));
    workout.blocks.forEach((block) => {
      block.label = 'My label';
    });
    const copy = duplicateWorkout(workout);
    const result = proposeShortening(copy, 40);
    expect(result.workout.blocks[2].minutes).toBe(3);
    expect(() =>
      proposeShortening({ ...copy, shorteningRoles: undefined }, 40),
    ).toThrow('known interval roles');
  });
});
