import { describe, expect, it } from 'vitest';
import {
  defaultProfile,
  duration,
  riderStateV2Schema,
  workoutById,
  type RideSession,
} from './domain';
import { snapshotWorkout } from './personal-workouts';
import type { RideSummary } from './recording/types';
import {
  acceptAdaptation,
  reviewAdaptations,
  saveEffortFeedback,
  undoAdaptation,
  type AdaptationContext,
} from './adaptations';

const now = new Date('2026-11-08T12:00:00').getTime();
const at = (date: string) => new Date(`${date}T10:00:00`).getTime();
const emptyMetric = { mean: null, coveredMs: 0, weightedSum: 0 };
function ride(
  id = 'hard',
  date = '2026-11-07',
  workoutId = 'endurance-75',
): RideSummary {
  const workout = snapshotWorkout(workoutById(workoutId));
  const activeMs = duration(workout) * 60_000;
  return {
    version: 1,
    id,
    startedAt: at(date),
    prescription: { workout, ftp: null },
    status: 'completed',
    outcome: 'completed',
    recoverable: false,
    lastSeq: 5,
    lastExecutionSequence: 4,
    lastRecordedAt: at(date) + activeMs,
    endedAt: at(date) + activeMs,
    elapsedMs: activeMs,
    activeMs,
    activeSeconds: activeMs / 1000,
    intervalIndex: workout.blocks.length,
    intervals: workout.blocks.map((block, index) => ({
      index,
      outcome: 'completed',
      activeMs: block.minutes * 60_000,
      startedAt: at(date),
      endedAt: at(date) + activeMs,
      power: emptyMetric,
    })),
    power: emptyMetric,
    heartRate: emptyMetric,
    cadence: emptyMetric,
    sampleCount: 0,
    staleCount: 0,
    missingCount: 0,
  };
}
function context(): AdaptationContext {
  const sessions: RideSession[] = [
    {
      id: 'target',
      workoutId: 'endurance-75',
      date: '2026-11-09',
      notes: 'Keep this',
      source: 'manual',
    },
    {
      id: 'unrelated',
      workoutId: 'endurance-45',
      date: '2026-11-11',
      notes: 'Protected',
      source: 'manual',
    },
  ];
  return {
    profile: {
      ...defaultProfile,
      name: 'Synthetic rider',
      availability: [240, 240, 240, 240, 240, 240, 240],
      weeklyHours: 15,
    },
    sessions,
    plan: {
      version: 1,
      id: 'plan',
      createdAt: new Date(at('2026-10-19')).toISOString(),
      input: {
        startDate: '2026-10-19',
        weeks: 4,
        goal: 'endurance',
        experience: 'regular',
        weeklyHours: 15,
        recentWeeklyHours: 6,
        availability: [240, 240, 240, 240, 240, 240, 240],
        style: 'mostly-easy',
      },
      sessionIds: ['target'],
      weeks: [{ startDate: '2026-11-09', phase: 'build', targetMinutes: 400 }],
    },
    rides: [ride()],
    historyComplete: true,
    feedback: [
      {
        kind: 'ride',
        rideId: 'hard',
        rideRevision: 5,
        effort: 'too-hard',
        recordedAt: now - 1000,
      },
    ],
    receipts: [],
  };
}
function increaseContext() {
  const value = context();
  value.sessions[0].workoutId = 'endurance-cadence-cafe';
  value.rides = [
    ride('one', '2026-10-27', 'endurance-60'),
    ride('two', '2026-11-01', 'endurance-60'),
    ride('three', '2026-11-05', 'endurance-60'),
  ];
  value.feedback = value.rides.map((entry) => ({
    kind: 'ride',
    rideId: entry.id,
    rideRevision: entry.lastSeq,
    effort: 'as-expected',
    recordedAt: entry.endedAt! + 1,
  }));
  return value;
}

describe('local adaptation evidence', () => {
  it('uses explicit effort and recorded completion without sensor inference', () => {
    const value = context();
    const before = JSON.stringify(value);
    const review = reviewAdaptations(value, now);
    expect(review.proposal?.direction).toBe('reduce');
    expect(review.proposal?.after.workoutId).toBe('endurance-60');
    expect(review.proposal?.after.date).toBe(value.sessions[0].date);
    expect(review.proposal?.limitations.join(' ')).toContain(
      'Missing sensor data stays unknown',
    );
    expect(JSON.stringify(value)).toBe(before);
  });

  it('requires current effort feedback and finalized recordings', () => {
    const variants: Partial<RideSummary>[] = [
      { outcome: null, recoverable: true, status: 'interrupted' },
      { status: 'paused', outcome: null, endedAt: null },
      { endedAt: null },
      { lastSeq: 6 },
      { activeMs: 0 },
      { activeMs: NaN },
    ];
    for (const patch of variants) {
      const value = context();
      Object.assign(value.rides[0], patch);
      expect(reviewAdaptations(value, now).proposal).toBeNull();
    }
    const value = context();
    value.feedback = [];
    expect(reviewAdaptations(value, now).proposal).toBeNull();
    value.historyComplete = false;
    expect(reviewAdaptations(value, now).notices.join(' ')).toContain(
      'loading',
    );
  });

  it('allows a reported hard interrupted ride to support reduction only', () => {
    const value = context();
    Object.assign(value.rides[0], {
      status: 'interrupted',
      outcome: 'interrupted',
      activeMs: 20 * 60_000,
    });
    expect(reviewAdaptations(value, now).proposal?.direction).toBe('reduce');
    value.feedback = [
      {
        kind: 'ride',
        rideId: 'hard',
        rideRevision: 5,
        effort: 'as-expected',
        recordedAt: now - 1000,
      },
    ];
    expect(reviewAdaptations(value, now).proposal).toBeNull();
  });

  it('requires repeated completion on separate days spanning seven days', () => {
    const value = increaseContext();
    expect(reviewAdaptations(value, now).proposal?.direction).toBe('increase');
    expect(reviewAdaptations(value, now).proposal?.after.workoutId).toBe(
      'endurance-60',
    );
    for (const dates of [
      ['2026-11-01', '2026-11-07'],
      ['2026-11-03', '2026-11-05', '2026-11-07'],
      ['2026-10-27', '2026-10-27', '2026-11-05'],
    ]) {
      const sparse = increaseContext();
      sparse.rides = dates.map((date, index) =>
        ride(String(index), date, 'endurance-60'),
      );
      sparse.feedback = sparse.rides.map((entry) => ({
        kind: 'ride',
        rideId: entry.id,
        rideRevision: 5,
        effort: 'easy',
        recordedAt: entry.endedAt! + 1,
      }));
      expect(reviewAdaptations(sparse, now).proposal).toBeNull();
    }
  });

  it('blocks increases for skipped intervals, incomplete duration and missing feedback', () => {
    for (const variant of [
      'skip',
      'duration',
      'feedback',
      'new',
      'future',
    ] as const) {
      const value = increaseContext();
      if (variant === 'skip') value.rides[0].intervals[0].outcome = 'skipped';
      if (variant === 'duration') value.rides[0].activeMs = 10 * 60_000;
      if (variant === 'feedback') value.feedback.pop();
      if (variant === 'new') value.profile.experience = 'new';
      if (variant === 'future') value.feedback[0].recordedAt = now + 100;
      expect(reviewAdaptations(value, now).proposal).toBeNull();
    }
  });

  it('keeps unknown and explicitly missed work out of catch-up stacking', () => {
    const value = increaseContext();
    const past = { ...value.sessions[0], id: 'past', date: '2026-11-06' };
    value.sessions.push(past);
    value.plan!.sessionIds.push(past.id);
    const snapshot = JSON.stringify(value.sessions);
    const unknown = reviewAdaptations(value, now);
    expect(unknown.proposal).toBeNull();
    expect(unknown.unrecordedSessions.map((session) => session.id)).toEqual([
      'past',
    ]);
    value.feedback = saveEffortFeedback(
      value,
      {
        kind: 'missed-session',
        sessionId: 'past',
        recordedAt: now,
      },
      now,
    );
    const missed = reviewAdaptations(value, now);
    expect(missed.proposal).toBeNull();
    expect(missed.unrecordedSessions).toEqual([]);
    expect(missed.notices.join(' ')).toContain('without adding catch-up');
    expect(JSON.stringify(value.sessions)).toBe(snapshot);
  });
});

describe('capacity and recovery guards', () => {
  it('respects current and planned availability, week ceilings, and recovery intent', () => {
    for (const variant of [
      'profile-day',
      'plan-day',
      'profile-week',
      'plan-week',
      'recovery',
      'taper',
      'goal',
    ] as const) {
      const value = increaseContext();
      if (variant === 'profile-day') value.profile.availability[0] = 55;
      if (variant === 'plan-day') value.plan!.input.availability[0] = 55;
      if (variant === 'profile-week') value.profile.weeklyHours = 100 / 60;
      if (variant === 'plan-week') value.plan!.weeks[0].targetMinutes = 100;
      if (variant === 'recovery' || variant === 'taper')
        value.plan!.weeks[0].phase = variant;
      if (variant === 'goal') value.profile.goal = 'climbing';
      expect(reviewAdaptations(value, now).proposal).toBeNull();
    }
  });

  it('enforces the exact 5% weekly increment boundary', () => {
    const value = increaseContext();
    // 55 + 45 = 100 minutes; a five-minute increase is exactly 5%.
    expect(reviewAdaptations(value, now).proposal).not.toBeNull();
    value.sessions[1].workoutId = 'endurance-blue-sky-shuffle';
    expect(reviewAdaptations(value, now).proposal).toBeNull();
  });

  it('protects user-added sessions and rides that already started', () => {
    const value = context();
    value.plan!.sessionIds = [];
    expect(reviewAdaptations(value, now).proposal).toBeNull();
    value.plan!.sessionIds = ['target'];
    value.rides.push({
      ...ride('in-progress'),
      plannedSessionId: 'target',
      status: 'recording',
      outcome: null,
      endedAt: null,
    });
    expect(reviewAdaptations(value, now).proposal).toBeNull();
  });

  it('delegates demanding recovery spacing to the planner', () => {
    const value = context();
    value.sessions[0].workoutId = 'tempo-60';
    value.rides[0].prescription.workout = snapshotWorkout(
      workoutById('tempo-60'),
    );
    // A catalogue reduction exists, but another hard ride violates spacing.
    value.sessions[1].workoutId = 'tempo-45';
    value.sessions[1].date = '2026-11-10';
    expect(reviewAdaptations(value, now).proposal).toBeNull();
  });

  it('counts actual hard rides outside the plan when preserving recovery space', () => {
    const value = context();
    value.sessions[0].workoutId = 'tempo-60';
    value.rides[0] = ride('hard', '2026-11-07', 'tempo-60');
    expect(reviewAdaptations(value, now).proposal).toBeNull();
    value.sessions[0].date = '2026-11-10';
    expect(reviewAdaptations(value, now).proposal?.direction).toBe('reduce');
  });
});

describe('explicit acceptance, freshness and undo', () => {
  it('rejects stale plan, feedback, prescription, receipt, and daily context', () => {
    for (const variant of [
      'availability',
      'phase',
      'notes',
      'revision',
      'feedback',
      'goal',
      'day',
    ] as const) {
      const value = context();
      const proposal = reviewAdaptations(value, now).proposal!;
      if (variant === 'availability') value.profile.availability[0]--;
      if (variant === 'phase') value.plan!.weeks[0].phase = 'recovery';
      if (variant === 'notes') value.sessions[0].notes = 'New notes';
      if (variant === 'revision') value.rides[0].lastSeq++;
      if (variant === 'feedback') value.feedback[0].recordedAt++;
      if (variant === 'goal') value.profile.goal = 'climbing';
      expect(() =>
        acceptAdaptation(
          value,
          proposal,
          variant === 'day' ? now + 86_400_000 : now,
        ),
      ).toThrow('changed');
    }
  });

  it('applies once, preserves unrelated data and restores the original with undo', () => {
    const value = context();
    const proposal = reviewAdaptations(value, now).proposal!;
    const changed = acceptAdaptation(value, proposal, now);
    expect(value.receipts).toEqual([]);
    expect(changed.sessions[1]).toEqual(value.sessions[1]);
    expect(changed.receipts).toHaveLength(1);
    const accepted = { ...value, ...changed };
    expect(() => acceptAdaptation(accepted, proposal, now)).toThrow('already');
    const undone = undoAdaptation(accepted, changed.receipts[0].id, now + 1);
    expect(undone.sessions).toEqual(value.sessions);
    expect(undone.receipts[0].undoneAt).toBe(now + 1);
    expect(() =>
      undoAdaptation({ ...value, ...undone }, changed.receipts[0].id, now + 2),
    ).toThrow('already');
    expect(
      reviewAdaptations({ ...value, ...undone }, now + 2).proposal,
    ).toBeNull();
  });

  it('does not overwrite manual changes or violate reduced capacity during undo', () => {
    const value = context();
    const changed = acceptAdaptation(
      value,
      reviewAdaptations(value, now).proposal!,
      now,
    );
    const edited = { ...value, ...structuredClone(changed) };
    edited.sessions[0].notes = 'New manual notes';
    expect(() => undoAdaptation(edited, changed.receipts[0].id, now)).toThrow(
      'newer work',
    );
    const reducedCapacity = {
      ...value,
      ...changed,
      profile: {
        ...value.profile,
        availability: [60, 240, 240, 240, 240, 240, 240],
      },
    };
    expect(() =>
      undoAdaptation(reducedCapacity, changed.receipts[0].id, now),
    ).toThrow('Undo is blocked');
    const newGoal = {
      ...value,
      ...changed,
      profile: { ...value.profile, goal: 'consistency' as const },
    };
    expect(() => undoAdaptation(newGoal, changed.receipts[0].id, now)).toThrow(
      'Your goal changed',
    );
  });

  it('accepts and undoes unchanged data across canonical schema reloads', () => {
    const value = context();
    const personalId = 'personal-00000000-0000-4000-8000-000000000001';
    value.sessions[0] = {
      ...value.sessions[0],
      workoutId: personalId,
      workoutSnapshot: {
        ...snapshotWorkout(workoutById('endurance-75')),
        id: personalId,
        name: 'Synthetic personal ride',
        revision: 3,
      },
    };
    // Deliberately use a different key order from the persisted session schema.
    value.sessions[0] = {
      workoutSnapshot: value.sessions[0].workoutSnapshot,
      ...value.sessions[0],
    };
    const proposal = reviewAdaptations(value, now).proposal!;
    const reload = (current: AdaptationContext): AdaptationContext => {
      const state = riderStateV2Schema.parse(
        JSON.parse(
          JSON.stringify({
            version: 2,
            profile: current.profile,
            sessions: current.sessions,
            planStart: current.plan!.input.startDate,
            trainingPlans: [current.plan],
            personalWorkouts: [],
            favoriteWorkoutIds: [],
            effortFeedback: current.feedback,
            adaptationReceipts: current.receipts,
          }),
        ),
      );
      return {
        ...current,
        sessions: state.sessions,
        profile: state.profile,
        plan: state.trainingPlans[0],
        feedback: state.effortFeedback,
        receipts: state.adaptationReceipts,
      };
    };
    const changed = acceptAdaptation(reload(value), proposal, now);
    const restored = undoAdaptation(
      reload({ ...value, ...changed }),
      changed.receipts[0].id,
      now + 1,
    );
    expect(restored.sessions).toEqual(value.sessions);
    expect(restored.receipts[0].undoneAt).toBe(now + 1);
  });

  it('blocks repeated weekly increases, including after undo', () => {
    const value = increaseContext();
    const changed = acceptAdaptation(
      value,
      reviewAdaptations(value, now).proposal!,
      now,
    );
    changed.sessions[0] = value.sessions[0];
    changed.receipts[0].undoneAt = now + 1;
    value.rides.push(ride('four', '2026-11-07', 'endurance-60'));
    value.feedback.push({
      kind: 'ride',
      rideId: 'four',
      rideRevision: 5,
      effort: 'easy',
      recordedAt: now - 1,
    });
    expect(
      reviewAdaptations({ ...value, ...changed }, now + 2).proposal,
    ).toBeNull();
  });

  it('does not compound a reduction when the same feedback is saved again', () => {
    const value = context();
    const proposal = reviewAdaptations(value, now).proposal!;
    const changed = acceptAdaptation(value, proposal, now);
    // Keep an eligible prescription so the receipt, rather than catalogue
    // availability, determines whether the evidence can be reused.
    changed.sessions[0] = value.sessions[0];
    value.feedback[0].recordedAt = now + 1;
    value.plan!.id = 'another-plan';
    expect(
      reviewAdaptations({ ...value, ...changed }, now + 2).proposal,
    ).toBeNull();
  });

  it('uses the prescription intensity when an endurance label hides hard work', () => {
    const value = increaseContext();
    value.rides[0].prescription.workout.blocks[1].intensity = 100;
    expect(reviewAdaptations(value, now).proposal).toBeNull();
  });

  it('retains the conservative missed-work guard after a calendar entry is removed', () => {
    const value = increaseContext();
    value.feedback.push({
      kind: 'missed-session',
      sessionId: 'removed-session',
      recordedAt: now - 1,
    });
    expect(reviewAdaptations(value, now).proposal).toBeNull();
  });
  it('refuses forged replacement payloads and stale effort writes', () => {
    const value = context();
    const proposal = reviewAdaptations(value, now).proposal!;
    proposal.after = { ...proposal.after, workoutId: 'vo2-matchbox' };
    expect(() => acceptAdaptation(value, proposal, now)).toThrow('no longer');
    expect(() =>
      saveEffortFeedback(
        value,
        {
          kind: 'ride',
          rideId: 'hard',
          rideRevision: 4,
          effort: 'easy',
          recordedAt: now,
        },
        now,
      ),
    ).toThrow('changed');
    expect(() =>
      saveEffortFeedback(
        value,
        {
          kind: 'missed-session',
          sessionId: 'target',
          recordedAt: now,
        },
        now,
      ),
    ).toThrow('past sessions');
  });
});
