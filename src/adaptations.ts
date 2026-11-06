import {
  addDays,
  dateKey,
  duration,
  monday,
  WORKOUTS,
  type Profile,
  type RideSession,
} from './domain';
import {
  adaptationReceiptSchema,
  effortFeedbackSchema,
  feedbackKey,
  type AdaptationReceipt,
  type EffortFeedback,
  type RideFeedback,
} from './adaptationData';
import { ADAPTATION_LIMITS, boundedAlternatives } from './adaptationBounds';
import {
  resolveSessionWorkout,
  snapshotWorkout,
  workoutCategory,
} from './personal-workouts';
import {
  demandingWorkout,
  MIN_DEMANDING_SPACING_DAYS,
  planSessionConflict,
} from './planning';
import type { AppliedPlan, PlanWeek } from './planning-schema';
import type { RideSummary } from './recording/types';
import { sessionSchema } from './domain';

export type AdaptationContext = {
  profile: Profile;
  sessions: RideSession[];
  plan: AppliedPlan | null;
  rides: RideSummary[];
  historyComplete: boolean;
  feedback: EffortFeedback[];
  receipts: AdaptationReceipt[];
};
export type AdaptationProposal = {
  key: string;
  contextKey: string;
  planId: string;
  direction: 'reduce' | 'increase';
  before: RideSession;
  after: RideSession;
  reason: string;
  evidence: string[];
  limitations: string[];
};
export type AdaptationReview = {
  proposal: AdaptationProposal | null;
  notices: string[];
  unrecordedSessions: RideSession[];
};

const DAY = 86_400_000;
// Schema parsing and disk reloads can reorder object keys without changing data.
const serialize = (value: unknown) =>
  JSON.stringify(value, (_key, entry: unknown) =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)),
        )
      : entry,
  );
const same = (a: unknown, b: unknown) => serialize(a) === serialize(b);
const localDay = (timestamp: number) => dateKey(new Date(timestamp));
const finalized = (ride: RideSummary, now: number) =>
  !ride.recoverable &&
  ride.outcome !== null &&
  ride.outcome === ride.status &&
  ride.endedAt !== null &&
  ride.endedAt <= now &&
  ride.endedAt >= ride.startedAt &&
  Number.isFinite(ride.activeMs) &&
  ride.activeMs > 0;

function contextKey(context: AdaptationContext, now: number): string {
  return serialize({
    day: localDay(now),
    profile: context.profile,
    sessions: context.sessions,
    plan: context.plan,
    historyComplete: context.historyComplete,
    rides: context.rides.map((ride) => ({
      id: ride.id,
      plannedSessionId: ride.plannedSessionId,
      startedAt: ride.startedAt,
      endedAt: ride.endedAt,
      activeMs: ride.activeMs,
      lastSeq: ride.lastSeq,
      status: ride.status,
      outcome: ride.outcome,
      recoverable: ride.recoverable,
      prescription: ride.prescription,
      intervals: ride.intervals.map(({ index, outcome, activeMs }) => ({
        index,
        outcome,
        activeMs,
      })),
    })),
    feedback: context.feedback,
    receipts: context.receipts,
  });
}

function feedbackFor(
  context: AdaptationContext,
  ride: RideSummary,
  now: number,
) {
  return context.feedback.find(
    (entry): entry is RideFeedback =>
      entry.kind === 'ride' &&
      entry.rideId === ride.id &&
      entry.rideRevision === ride.lastSeq &&
      ride.endedAt !== null &&
      entry.recordedAt >= ride.endedAt &&
      entry.recordedAt <= now,
  );
}

function conflict(
  context: AdaptationContext,
  candidate: RideSession,
  week: PlanWeek,
  now: number,
) {
  const plan = context.plan;
  if (!plan) return 'This session no longer belongs to an applied plan.';
  if (context.profile.goal !== plan.input.goal)
    return 'Your goal changed. Review the training plan before changing this ride.';
  if (
    demandingWorkout(resolveSessionWorkout(candidate)) &&
    context.rides.some(
      (ride) =>
        ride.startedAt <= now &&
        ride.activeMs > 0 &&
        demandingWorkout(ride.prescription.workout) &&
        candidate.date >= localDay(ride.startedAt) &&
        candidate.date <
          addDays(localDay(ride.startedAt), MIN_DEMANDING_SPACING_DAYS),
    )
  )
    return 'Keep two clear calendar days after a ride prescribed as demanding.';
  return planSessionConflict(
    {
      ...plan.input,
      experience:
        context.profile.experience === 'new' ? 'new' : plan.input.experience,
      weeklyHours: Math.min(
        plan.input.weeklyHours,
        context.profile.weeklyHours,
      ),
      availability: plan.input.availability.map((minutes, day) =>
        Math.min(minutes, context.profile.availability[day]),
      ),
    },
    context.sessions,
    candidate,
    week,
  );
}

export function reviewAdaptations(
  context: AdaptationContext,
  now = Date.now(),
): AdaptationReview {
  if (!Number.isFinite(now) || Number.isNaN(new Date(now).getTime()))
    throw new Error('The review time is invalid.');
  const today = localDay(now);
  const cutoff = addDays(today, -ADAPTATION_LIMITS.historyDays);
  const unrecordedSessions = context.sessions.filter(
    (session) =>
      session.date >= cutoff &&
      session.date < today &&
      context.plan?.sessionIds.includes(session.id) &&
      !context.rides.some((ride) => ride.plannedSessionId === session.id) &&
      !context.feedback.some(
        (entry) =>
          entry.kind === 'missed-session' && entry.sessionId === session.id,
      ),
  );
  const result: AdaptationReview = {
    proposal: null,
    notices: [],
    unrecordedSessions: context.historyComplete ? unrecordedSessions : [],
  };
  const hold = (message: string) => {
    result.notices.push(message);
    return result;
  };
  if (!context.historyComplete)
    return hold(
      'Ride history needs to finish loading without errors before review.',
    );
  const plan = context.plan;
  if (!plan)
    return hold(
      'Apply a training plan to enable changes to its scheduled rides.',
    );
  if (plan.input.goal !== context.profile.goal)
    return hold(
      'Your goal has changed. Review your training plan before adapting it.',
    );
  if (unrecordedSessions.length)
    result.notices.push(
      'Some past sessions have no recording. Their completion is unknown; extra training stays blocked.',
    );
  const missed = context.feedback.filter(
    (entry) =>
      entry.kind === 'missed-session' &&
      entry.recordedAt <= now &&
      entry.recordedAt >= now - ADAPTATION_LIMITS.historyDays * DAY,
  );
  if (missed.length)
    result.notices.push(
      'You reported missed work. Keep it in the past and continue the plan without adding catch-up sessions.',
    );
  const recent = context.rides.filter(
    (ride) => ride.startedAt <= now && localDay(ride.startedAt) >= cutoff,
  );
  const hard = recent
    .filter(
      (ride) =>
        finalized(ride, now) &&
        ride.endedAt! >= now - 7 * DAY &&
        feedbackFor(context, ride, now)?.effort === 'too-hard',
    )
    .sort((a, b) => b.endedAt! - a.endedAt!)[0];
  const direction = hard ? 'reduce' : 'increase';
  const manageable = recent.filter((ride) => {
    const feedback = feedbackFor(context, ride, now);
    return (
      finalized(ride, now) &&
      ride.status === 'completed' &&
      workoutCategory(ride.prescription.workout) === 'endurance' &&
      ride.activeMs >= duration(ride.prescription.workout) * 60_000 * 0.9 &&
      ride.intervals.length === ride.prescription.workout.blocks.length &&
      ride.intervals.every((interval) => interval.outcome === 'completed') &&
      feedback &&
      feedback.effort !== 'too-hard'
    );
  });
  if (!hard) {
    const days = manageable.map((ride) => localDay(ride.startedAt)).sort();
    if (
      context.profile.experience === 'new' ||
      plan.input.experience === 'new' ||
      missed.length ||
      unrecordedSessions.length ||
      recent.some(
        (ride) =>
          !finalized(ride, now) ||
          ride.status !== 'completed' ||
          !feedbackFor(context, ride, now) ||
          feedbackFor(context, ride, now)?.effort === 'too-hard',
      ) ||
      new Set(days).size < ADAPTATION_LIMITS.minimumCompletedRides ||
      days.at(-1)! <
        addDays(days[0] ?? today, ADAPTATION_LIMITS.minimumHistoryDays)
    )
      return hold(
        'Keep the current dose. An increase needs at least three completed endurance rides on separate days spanning seven days, with current effort feedback and no unresolved or missed work in the last 28 days.',
      );
  }
  const targets = context.sessions
    .filter(
      (session) =>
        plan.sessionIds.includes(session.id) &&
        session.date > today &&
        session.date <= addDays(today, 7) &&
        !context.rides.some((ride) => ride.plannedSessionId === session.id),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const before of targets) {
    const week = plan.weeks.find(
      (item) => item.startDate === monday(before.date),
    );
    if (!week) continue;
    const original = resolveSessionWorkout(before);
    if (
      workoutCategory(original) !==
      (hard ? workoutCategory(hard.prescription.workout) : 'endurance')
    )
      continue;
    if (
      direction === 'increase' &&
      (week.phase !== 'build' ||
        context.receipts.some(
          (receipt) =>
            receipt.direction === 'increase' &&
            monday(receipt.after.date) === week.startDate,
        ))
    )
      continue;
    // One accepted reduction per evidence item also prevents repeated downsizing.
    const evidence = hard
      ? [hard]
      : [...manageable].sort((a, b) => b.startedAt - a.startedAt).slice(0, 3);
    const evidenceIds = evidence.map((ride) => [ride.id, ride.lastSeq]);
    for (const alternative of boundedAlternatives(
      original,
      direction,
      WORKOUTS,
    )) {
      const after = {
        ...before,
        workoutId: alternative.id,
        workoutSnapshot: snapshotWorkout(alternative),
      };
      const weeklyMinutes = context.sessions
        .filter((session) => monday(session.date) === week.startDate)
        .reduce(
          (sum, session) => sum + duration(resolveSessionWorkout(session)),
          0,
        );
      if (
        direction === 'increase' &&
        duration(alternative) - duration(original) >
          Math.floor(weeklyMinutes * ADAPTATION_LIMITS.weeklyIncreaseFraction)
      )
        continue;
      if (conflict(context, after, week, now)) continue;
      const key = JSON.stringify([1, direction, evidenceIds]);
      if (context.receipts.some((receipt) => receipt.proposalKey === key))
        return hold(
          'This evidence has already been reviewed. Keep the current plan until new ride feedback is available.',
        );
      result.proposal = {
        key,
        contextKey: contextKey(context, now),
        planId: plan.id,
        direction,
        before,
        after,
        reason: hard
          ? 'You reported that a recent comparable ride was too hard. A shorter next ride keeps its purpose and date.'
          : 'Repeated completed endurance rides felt manageable. You can consider a small increase within the existing plan.',
        evidence: hard
          ? [
              `Ride on ${localDay(hard.startedAt)}: ${Math.floor(hard.activeMs / 60_000)} active minutes; reported too hard.`,
            ]
          : [
              `${manageable.length} completed endurance rides with effort feedback across at least seven days.`,
            ],
        limitations: [
          'These thresholds are conservative product rules; individual response varies.',
          'Completion and effort do not establish fitness gains or readiness. Missing sensor data stays unknown.',
          direction === 'reduce'
            ? 'Duration falls by 10-20%; peak target intensity and the training category stay within the original prescription.'
            : 'This adds at most five minutes, 10% of session duration and 5% of weekly time. One increase is allowed per week, including changes later undone.',
        ],
      };
      return result;
    }
  }
  return hold(
    'The current schedule has no suitable bounded change. Keep the plan unchanged and review how the next ride feels.',
  );
}

export function acceptAdaptation(
  context: AdaptationContext,
  proposal: AdaptationProposal,
  now = Date.now(),
): { sessions: RideSession[]; receipts: AdaptationReceipt[] } {
  if (context.receipts.some((receipt) => receipt.proposalKey === proposal.key))
    throw new Error('This suggestion has already been accepted.');
  if (contextKey(context, now) !== proposal.contextKey)
    throw new Error(
      'Your plan or ride evidence changed. Review a fresh suggestion.',
    );
  const fresh = reviewAdaptations(context, now).proposal;
  if (
    !fresh ||
    fresh.key !== proposal.key ||
    !same(fresh.after, proposal.after)
  )
    throw new Error(
      'This suggestion is no longer available. Review your plan again.',
    );
  const receipt = adaptationReceiptSchema(sessionSchema).parse({
    id: crypto.randomUUID(),
    proposalKey: fresh.key,
    planId: fresh.planId,
    direction: fresh.direction,
    before: fresh.before,
    after: fresh.after,
    acceptedAt: now,
    undoneAt: null,
  });
  return {
    sessions: context.sessions.map((session) =>
      session.id === fresh.before.id ? fresh.after : session,
    ),
    receipts: [...context.receipts, receipt],
  };
}

export function undoAdaptation(
  context: AdaptationContext,
  receiptId: string,
  now = Date.now(),
): { sessions: RideSession[]; receipts: AdaptationReceipt[] } {
  const receipt = context.receipts.find((item) => item.id === receiptId);
  if (!receipt || receipt.undoneAt !== null)
    throw new Error(
      'This adjustment is unavailable or has already been undone.',
    );
  const target = context.sessions.find(
    (session) => session.id === receipt.after.id,
  );
  const week = context.plan?.weeks.find(
    (item) => item.startDate === monday(receipt.before.date),
  );
  if (
    !context.historyComplete ||
    context.plan?.id !== receipt.planId ||
    !context.plan.sessionIds.includes(receipt.after.id) ||
    !week ||
    !same(target, receipt.after) ||
    receipt.after.date < localDay(now) ||
    now < receipt.acceptedAt ||
    context.rides.some((ride) => ride.plannedSessionId === receipt.after.id)
  )
    throw new Error(
      'This ride or its plan changed. Undo would overwrite newer work.',
    );
  const warning = conflict(context, receipt.before, week, now);
  if (warning) throw new Error(`Undo is blocked: ${warning}`);
  return {
    sessions: context.sessions.map((session) =>
      session.id === receipt.before.id ? receipt.before : session,
    ),
    receipts: context.receipts.map((item) =>
      item.id === receiptId ? { ...item, undoneAt: now } : item,
    ),
  };
}

export function saveEffortFeedback(
  context: AdaptationContext,
  input: EffortFeedback,
  now = Date.now(),
): EffortFeedback[] {
  const feedback = effortFeedbackSchema.parse(input);
  if (!context.historyComplete || feedback.recordedAt > now)
    throw new Error('Refresh ride history before saving feedback.');
  if (feedback.kind === 'ride') {
    const ride = context.rides.find((item) => item.id === feedback.rideId);
    if (
      !ride ||
      !finalized(ride, now) ||
      ride.lastSeq !== feedback.rideRevision ||
      feedback.recordedAt < ride.endedAt!
    )
      throw new Error(
        'This recording changed or has not finished. Reopen its feedback.',
      );
  } else {
    const session = context.sessions.find(
      (item) => item.id === feedback.sessionId,
    );
    if (
      !session ||
      session.date >= localDay(now) ||
      context.rides.some((ride) => ride.plannedSessionId === session.id)
    )
      throw new Error(
        'Only past sessions without a recording can be reported missed.',
      );
  }
  return [
    ...context.feedback.filter(
      (entry) => feedbackKey(entry) !== feedbackKey(feedback),
    ),
    feedback,
  ];
}
