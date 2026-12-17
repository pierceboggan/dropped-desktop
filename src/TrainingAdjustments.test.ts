import { describe, expect, it } from 'vitest';
import {
  defaultProfile,
  generatePlan,
  workoutById,
  type RideSession,
} from './domain';
import { snapshotWorkout } from './personal-workouts';
import type { RideList, RideSummary } from './recording/types';
import { adaptationContext, requestRideHistory } from './TrainingAdjustments';
import { reviewAdaptations } from './adaptations';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function fixture() {
  const state = generatePlan(
    { ...defaultProfile, name: 'Synthetic rider' },
    '2026-11-09',
  );
  const session: RideSession = {
    id: 'session',
    workoutId: 'endurance-75',
    date: '2026-11-09',
    notes: 'Saved session',
    source: 'manual',
  };
  state.sessions = [session];
  state.trainingPlans = [
    {
      version: 1,
      id: 'plan',
      createdAt: '2026-11-09T00:00:00.000Z',
      input: {
        startDate: '2026-11-09',
        weeks: 4,
        goal: 'endurance',
        experience: 'regular',
        weeklyHours: 6,
        recentWeeklyHours: 6,
        availability: [0, 60, 60, 60, 0, 120, 90],
        style: 'mostly-easy',
      },
      sessionIds: [session.id],
      weeks: [{ startDate: '2026-11-09', phase: 'build', targetMinutes: 360 }],
    },
  ];
  state.effortFeedback = [
    {
      kind: 'ride',
      rideId: 'ride',
      rideRevision: 5,
      effort: 'too-hard',
      recordedAt: 100,
    },
  ];
  state.adaptationReceipts = [
    {
      id: 'receipt',
      proposalKey: 'reduce:ride:ride',
      planId: 'plan',
      direction: 'reduce',
      before: session,
      after: { ...session, workoutId: 'endurance-60' },
      acceptedAt: 100,
      undoneAt: null,
    },
  ];
  return state;
}

function ride(): RideSummary {
  return {
    version: 1,
    id: 'ride',
    startedAt: 1,
    prescription: {
      workout: snapshotWorkout(workoutById('endurance-75')),
      ftp: null,
    },
    status: 'completed',
    outcome: 'completed',
    recoverable: false,
    lastSeq: 5,
    lastExecutionSequence: 4,
    lastRecordedAt: 100,
    endedAt: 100,
    elapsedMs: 99,
    activeMs: 99,
    activeSeconds: 0.099,
    intervalIndex: 0,
    intervals: [],
    power: { mean: null, coveredMs: 0, weightedSum: 0 },
    cadence: { mean: null, coveredMs: 0, weightedSum: 0 },
    heartRate: { mean: null, coveredMs: 0, weightedSum: 0 },
    sampleCount: 0,
    staleCount: 0,
    missingCount: 0,
  };
}

describe('adaptation context adapter', () => {
  it('marks history complete only when the error list is empty', () => {
    const state = fixture();
    const rides = [ride()];

    expect(
      adaptationContext(state, { rides, errors: [] }, 'plan').historyComplete,
    ).toBe(true);
    expect(
      adaptationContext(
        state,
        { rides, errors: [{ id: 'ride', message: 'Unreadable ride' }] },
        'plan',
      ).historyComplete,
    ).toBe(false);
  });

  it('selects only the plan with the requested ID', () => {
    const state = fixture();
    const selected = state.trainingPlans[0];
    const history: RideList = { rides: [], errors: [] };

    expect(adaptationContext(state, history, 'plan').plan).toBe(selected);
    expect(adaptationContext(state, history, 'unknown').plan).toBeNull();
    expect(adaptationContext(state, history, null).plan).toBeNull();
  });

  it('carries saved rider data and ride history into the context', () => {
    const state = fixture();
    const history: RideList = { rides: [ride()], errors: [] };
    const context = adaptationContext(state, history, 'plan');

    expect(context.profile).toBe(state.profile);
    expect(context.sessions).toBe(state.sessions);
    expect(context.rides).toBe(history.rides);
    expect(context.feedback).toBe(state.effortFeedback);
    expect(context.receipts).toBe(state.adaptationReceipts);
  });
});

describe('ride history requests', () => {
  it('keeps stale history from replacing the current review', async () => {
    const requests = [deferred<RideList>(), deferred<RideList>()];
    let requestIndex = 0;
    const api = { list: () => requests[requestIndex++].promise };
    const state = fixture();
    let history: RideList | null = null;
    let error = '';
    const onResult = (result: RideList) => {
      history = result;
      error = '';
    };
    const onError = (cause: unknown) => {
      error = cause instanceof Error ? cause.message : 'Read failed';
    };

    const cancelStale = requestRideHistory(api, onResult, onError);
    requestRideHistory(api, onResult, onError);
    cancelStale();

    const latest = { rides: [ride()], errors: [] };
    requests[1].resolve(latest);
    await requests[1].promise;
    await Promise.resolve();

    const currentReview = () =>
      history &&
      reviewAdaptations(
        adaptationContext(state, history, 'plan'),
        new Date('2026-11-08T12:00:00').getTime(),
      );
    expect(history).toBe(latest);
    expect(currentReview()?.notices).not.toContain(
      'Ride history needs to finish loading without errors before review.',
    );

    requests[0].resolve({
      rides: [],
      errors: [{ id: 'stale', message: 'Outdated history error' }],
    });
    await requests[0].promise;
    await Promise.resolve();

    expect(history).toBe(latest);
    expect(error).toBe('');
    expect(currentReview()?.notices).not.toContain(
      'Ride history needs to finish loading without errors before review.',
    );
  });

  it('ignores a stale rejection after the current read succeeds', async () => {
    const requests = [deferred<RideList>(), deferred<RideList>()];
    let requestIndex = 0;
    const api = { list: () => requests[requestIndex++].promise };
    const latest = { rides: [ride()], errors: [] };
    let history: RideList | null = null;
    let error = '';

    const cancelStale = requestRideHistory(
      api,
      (result) => {
        history = result;
        error = '';
      },
      (cause) => {
        error = cause instanceof Error ? cause.message : 'Read failed';
      },
    );
    requestRideHistory(
      api,
      (result) => {
        history = result;
        error = '';
      },
      (cause) => {
        error = cause instanceof Error ? cause.message : 'Read failed';
      },
    );
    cancelStale();

    requests[1].resolve(latest);
    await requests[1].promise;
    await Promise.resolve();
    requests[0].reject(new Error('Outdated read failed'));
    await requests[0].promise.catch(() => undefined);
    await Promise.resolve();

    expect(history).toBe(latest);
    expect(error).toBe('');
  });
});
