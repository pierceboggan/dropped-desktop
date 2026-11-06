import { duration, type Workout } from './domain';
import { workoutCategory } from './personal-workouts';

export const ADAPTATION_LIMITS = {
  reductionMin: 0.1,
  reductionMax: 0.2,
  increaseMinutes: 5,
  increaseFraction: 0.1,
  weeklyIncreaseFraction: 0.05,
  historyDays: 28,
  minimumHistoryDays: 7,
  minimumCompletedRides: 3,
} as const;

const peak = (workout: Workout) =>
  Math.max(...workout.blocks.map((block) => block.intensity));
const targetMinutes = (workout: Workout) =>
  workout.blocks.reduce(
    (total, block) => total + block.minutes * block.intensity,
    0,
  );
const valid = (workout: Workout) =>
  workout.blocks.length > 0 &&
  workout.blocks.every(
    (block) =>
      Number.isFinite(block.minutes) &&
      block.minutes > 0 &&
      Number.isFinite(block.intensity) &&
      block.intensity > 0 &&
      block.intensity <= 120,
  );

export function withinAdaptationBounds(
  before: Workout,
  after: Workout,
  direction: 'reduce' | 'increase',
): boolean {
  if (
    !valid(before) ||
    !valid(after) ||
    workoutCategory(before) !== workoutCategory(after) ||
    peak(after) > peak(before)
  )
    return false;
  const minutes = duration(before);
  const change = duration(after) - minutes;
  if (direction === 'reduce')
    return (
      change <= -minutes * ADAPTATION_LIMITS.reductionMin &&
      change >= -minutes * ADAPTATION_LIMITS.reductionMax &&
      targetMinutes(after) <= targetMinutes(before)
    );

  return (
    workoutCategory(before) === 'endurance' &&
    change > 0 &&
    change <= ADAPTATION_LIMITS.increaseMinutes &&
    change <= minutes * ADAPTATION_LIMITS.increaseFraction &&
    targetMinutes(after) <=
      targetMinutes(before) * (1 + ADAPTATION_LIMITS.increaseFraction)
  );
}

export function boundedAlternatives(
  current: Workout,
  direction: 'reduce' | 'increase',
  catalogue: readonly Workout[],
): Workout[] {
  return catalogue
    .filter(
      (candidate) =>
        candidate.id !== current.id &&
        withinAdaptationBounds(current, candidate, direction),
    )
    .sort(
      (a, b) =>
        Math.abs(duration(a) - duration(current)) -
          Math.abs(duration(b) - duration(current)) || a.id.localeCompare(b.id),
    );
}
