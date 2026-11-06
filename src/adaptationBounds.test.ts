import { describe, expect, it } from 'vitest';
import { WORKOUTS, workoutById, type Workout } from './domain';
import {
  boundedAlternatives,
  withinAdaptationBounds,
} from './adaptationBounds';

function steady(minutes: number, intensity = 65): Workout {
  return {
    ...workoutById('endurance-60'),
    blocks: [{ label: 'Steady', minutes, intensity }],
  };
}

describe('conservative workout bounds', () => {
  it('accepts reductions at 10% and 20%, rejects smaller and larger changes', () => {
    const before = steady(50);
    expect(withinAdaptationBounds(before, steady(45), 'reduce')).toBe(true);
    expect(withinAdaptationBounds(before, steady(40), 'reduce')).toBe(true);
    expect(withinAdaptationBounds(before, steady(46), 'reduce')).toBe(false);
    expect(withinAdaptationBounds(before, steady(39), 'reduce')).toBe(false);
  });

  it('caps endurance increases at five minutes and ten percent', () => {
    expect(withinAdaptationBounds(steady(50), steady(55), 'increase')).toBe(
      true,
    );
    expect(withinAdaptationBounds(steady(30), steady(34), 'increase')).toBe(
      false,
    );
    expect(withinAdaptationBounds(steady(90), steady(96), 'increase')).toBe(
      false,
    );
    expect(withinAdaptationBounds(steady(50), steady(50), 'increase')).toBe(
      false,
    );
  });

  it('preserves category and caps peak targets and weighted target minutes', () => {
    const before = steady(50);
    expect(withinAdaptationBounds(before, steady(45, 70), 'reduce')).toBe(
      false,
    );
    expect(
      withinAdaptationBounds(
        before,
        { ...steady(45), category: 'tempo' },
        'reduce',
      ),
    ).toBe(false);
    const variable = {
      ...steady(50),
      blocks: [
        { label: 'Easy', minutes: 45, intensity: 30 },
        { label: 'Steady', minutes: 5, intensity: 65 },
      ],
    };
    expect(withinAdaptationBounds(variable, steady(45), 'reduce')).toBe(false);
    expect(withinAdaptationBounds(variable, steady(55), 'increase')).toBe(
      false,
    );
  });

  it('never increases demanding or recovery workouts', () => {
    for (const category of ['recovery', 'tempo', 'threshold', 'vo2'] as const) {
      expect(
        withinAdaptationBounds(
          { ...steady(50), category },
          { ...steady(55), category },
          'increase',
        ),
      ).toBe(false);
    }
  });

  it('rejects invalid input rather than producing a plausible replacement', () => {
    for (const minutes of [0, -1, NaN, Infinity]) {
      expect(
        withinAdaptationBounds(steady(minutes), steady(45), 'reduce'),
      ).toBe(false);
      expect(
        withinAdaptationBounds(steady(50), steady(minutes), 'increase'),
      ).toBe(false);
    }
    expect(
      withinAdaptationBounds(
        { ...steady(50), blocks: [] },
        steady(45),
        'reduce',
      ),
    ).toBe(false);
  });

  it('chooses the smallest bounded catalogue change without changing recipes', () => {
    const snapshot = JSON.stringify(WORKOUTS);
    const shorter = boundedAlternatives(
      workoutById('endurance-75'),
      'reduce',
      WORKOUTS,
    );
    expect(shorter[0].id).toBe('endurance-60');
    const longer = boundedAlternatives(
      workoutById('endurance-cadence-cafe'),
      'increase',
      WORKOUTS,
    );
    expect(longer[0].id).toBe('endurance-60');
    expect(
      boundedAlternatives(workoutById('endurance-60'), 'reduce', WORKOUTS),
    ).toEqual([]);
    expect(JSON.stringify(WORKOUTS)).toBe(snapshot);
  });
});
