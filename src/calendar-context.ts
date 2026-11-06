import {
  capacityWarning,
  monday,
  type RiderState,
  type RideSession,
} from './domain';
import { MIN_DEMANDING_SPACING_DAYS, planSessionConflict } from './planning';

export function sessionConflict(
  state: RiderState,
  ride: RideSession,
): string | null {
  const plans = state.trainingPlans.filter((plan) =>
    plan.sessionIds.includes(ride.id),
  );
  if (plans.length > 1)
    return 'This ride belongs to more than one training plan.';
  if (
    plans.some(
      (plan) =>
        !plan.weeks.some((week) => week.startDate === monday(ride.date)),
    )
  )
    return 'The ride falls outside this training block.';
  const applicable = state.trainingPlans.filter((plan) =>
    plan.weeks.some((week) => week.startDate === monday(ride.date)),
  );
  if (!applicable.length)
    return capacityWarning(state.profile, state.sessions, ride);
  for (const plan of applicable) {
    const week = plan.weeks.find(
      (week) => week.startDate === monday(ride.date),
    )!;
    const conflict = planSessionConflict(
      plan.input,
      state.sessions,
      ride,
      week,
    );
    if (conflict) return conflict;
  }
  return null;
}

export function scheduleConflict(
  state: RiderState,
  ride: RideSession,
): string | null {
  const candidate = {
    ...state,
    sessions: [
      ...state.sessions.filter((session) => session.id !== ride.id),
      ride,
    ],
  };
  const ownConflict = sessionConflict(candidate, ride);
  if (ownConflict) return ownConflict;
  for (const plan of candidate.trainingPlans) {
    const week = plan.weeks.find(
      (week) => week.startDate === monday(ride.date),
    );
    if (week) {
      const conflict = planSessionConflict(
        plan.input,
        candidate.sessions,
        ride,
        week,
      );
      if (conflict) return conflict;
    }
    for (const member of candidate.sessions.filter((session) =>
      plan.weeks.some((week) => week.startDate === monday(session.date)),
    )) {
      const gap = Math.abs(
        Date.parse(`${member.date}T12:00:00Z`) -
          Date.parse(`${ride.date}T12:00:00Z`),
      );
      if (
        monday(member.date) !== monday(ride.date) &&
        gap >= MIN_DEMANDING_SPACING_DAYS * 86_400_000
      )
        continue;
      const conflict = sessionConflict(candidate, member);
      if (conflict) return conflict;
    }
  }
  return null;
}

export function weekBudget(state: RiderState, startDate: string) {
  const planWeeks = state.trainingPlans.flatMap((plan) =>
    plan.weeks
      .filter((week) => week.startDate === startDate)
      .map((week) => Math.min(plan.input.weeklyHours * 60, week.targetMinutes)),
  );
  return planWeeks.length
    ? Math.min(...planWeeks)
    : state.profile.weeklyHours * 60;
}
