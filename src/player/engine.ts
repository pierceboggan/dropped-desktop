import type { RideSession, Workout } from '../domain';
import type {
  ClockSample,
  EndReason,
  ExecutionCommand,
  ExecutionEventDetails,
  ExecutionSnapshot,
  ExecutionState,
  ExecutionTransition,
  ExecutionUpdate,
  IntervalResult,
} from './types';

export const MAX_CLOCK_GAP_MS = 5000;
export const MAX_CLOCK_DIVERGENCE_MS = 2000;

export function captureWorkout(
  workout: Workout & { revision?: number },
  ftp: number | null,
  scheduled?: RideSession,
): ExecutionSnapshot {
  if (
    !workout.id ||
    !workout.name ||
    workout.blocks.length === 0 ||
    workout.blocks.some(
      (block) =>
        !Number.isFinite(block.minutes) ||
        block.minutes <= 0 ||
        !Number.isFinite(block.intensity) ||
        block.intensity < 0,
    ) ||
    !Number.isSafeInteger(
      Math.round(
        workout.blocks.reduce((sum, block) => sum + block.minutes * 60_000, 0),
      ),
    )
  )
    throw new Error('This workout needs valid intervals before it can start.');
  if (ftp !== null && (!Number.isFinite(ftp) || ftp < 50 || ftp > 600))
    throw new Error('FTP must be between 50 and 600 W, or left blank.');
  if (scheduled && scheduled.workoutId !== workout.id)
    throw new Error(
      'The scheduled ride and workout prescription do not match.',
    );
  return Object.freeze({
    workout: Object.freeze({
      id: workout.id,
      name: workout.name,
      category: workout.category,
      description: workout.description,
      cue: workout.cue,
      ...(workout.revision === undefined ? {} : { revision: workout.revision }),
      blocks: Object.freeze(
        workout.blocks.map((block) => Object.freeze({ ...block })),
      ),
    }),
    ftp,
    scheduled: scheduled
      ? Object.freeze({
          id: scheduled.id,
          date: scheduled.date,
          notes: scheduled.notes,
          source: scheduled.source,
        })
      : null,
  });
}

function checkClock(clock: ClockSample) {
  if (!Number.isFinite(clock.monotonicMs) || !Number.isFinite(clock.wallTimeMs))
    throw new Error('The workout clock is unavailable.');
}

function freezeState(state: ExecutionState): ExecutionState {
  return Object.freeze({
    ...state,
    lastClock: Object.freeze({ ...state.lastClock }),
    results: Object.freeze([...state.results]),
  });
}

function emit(
  state: ExecutionState,
  transitions: ExecutionTransition[],
  details: ExecutionEventDetails,
  wallTimeMs: number,
): ExecutionState {
  const next = freezeState({ ...state, sequence: state.sequence + 1 });
  transitions.push({
    state: next,
    event: Object.freeze({
      ...details,
      executionId: next.id,
      sequence: next.sequence,
      wallTimeMs,
      activeElapsedMs: next.activeElapsedMs,
      intervalIndex: next.intervalIndex,
    }),
  });
  return next;
}

export function startExecution(
  id: string,
  snapshot: ExecutionSnapshot,
  clock: ClockSample,
): ExecutionUpdate {
  checkClock(clock);
  if (!id) throw new Error('A workout execution needs an ID.');
  const transitions: ExecutionTransition[] = [];
  let state: ExecutionState = freezeState({
    id,
    snapshot,
    status: 'running',
    intervalIndex: 0,
    intervalElapsedMs: 0,
    activeElapsedMs: 0,
    results: [],
    endReason: null,
    pauseReason: null,
    startedAt: clock.wallTimeMs,
    endedAt: null,
    lastClock: clock,
    sequence: 0,
  });
  state = emit(
    state,
    transitions,
    { type: 'started', snapshot },
    clock.wallTimeMs,
  );
  state = emit(
    state,
    transitions,
    { type: 'interval-started' },
    clock.wallTimeMs,
  );
  return { state, transitions };
}

export function intervalDurationMs(state: ExecutionState) {
  return state.snapshot.workout.blocks[state.intervalIndex].minutes * 60_000;
}

export function prescribedTargetWatts(state: ExecutionState) {
  return state.snapshot.ftp === null
    ? null
    : Math.round(
        (state.snapshot.workout.blocks[state.intervalIndex].intensity *
          state.snapshot.ftp) /
          100,
      );
}

export function targetWatts(state: ExecutionState) {
  return state.status === 'running' ? prescribedTargetWatts(state) : null;
}

export function remainingMs(state: ExecutionState) {
  if (state.status === 'ended') return 0;
  return (
    intervalDurationMs(state) -
    state.intervalElapsedMs +
    state.snapshot.workout.blocks
      .slice(state.intervalIndex + 1)
      .reduce((sum, block) => sum + block.minutes * 60_000, 0)
  );
}

export function updateExecution(
  initial: ExecutionState,
  command: ExecutionCommand,
  clock: ClockSample,
): ExecutionUpdate {
  checkClock(clock);
  if (initial.status === 'ended') return { state: initial, transitions: [] };
  const transitions: ExecutionTransition[] = [];
  let state = initial;
  const publish = (details: ExecutionEventDetails, at = clock.wallTimeMs) => {
    state = emit(state, transitions, details, at);
  };
  const end = (reason: EndReason, at = clock.wallTimeMs) => {
    state = {
      ...state,
      status: 'ended',
      endReason: reason,
      pauseReason: null,
      endedAt: at,
    };
    publish({ type: 'ended', reason }, at);
  };
  const completeInterval = (
    outcome: IntervalResult['outcome'],
    at = clock.wallTimeMs,
  ) => {
    const result = Object.freeze({
      index: state.intervalIndex,
      outcome,
      activeElapsedMs: state.intervalElapsedMs,
    });
    state = { ...state, results: [...state.results, result] };
    publish({ type: 'interval-ended', result }, at);
  };
  const nextInterval = (at = clock.wallTimeMs) => {
    if (state.intervalIndex === state.snapshot.workout.blocks.length - 1) {
      end(
        state.results.every((result) => result.outcome === 'completed')
          ? 'completed'
          : 'finished',
        at,
      );
    } else {
      state = {
        ...state,
        intervalIndex: state.intervalIndex + 1,
        intervalElapsedMs: 0,
      };
      publish({ type: 'interval-started' }, at);
    }
  };

  if (state.status === 'running') {
    const delta = clock.monotonicMs - state.lastClock.monotonicMs;
    const wallDelta = clock.wallTimeMs - state.lastClock.wallTimeMs;
    state = { ...state, lastClock: clock };
    if (
      delta < 0 ||
      delta > MAX_CLOCK_GAP_MS ||
      Math.abs(wallDelta - delta) > MAX_CLOCK_DIVERGENCE_MS
    ) {
      state = { ...state, status: 'paused', pauseReason: 'clock-gap' };
      publish({ type: 'paused', reason: 'clock-gap' });
    } else {
      let unconsumed = delta;
      while (unconsumed > 0 && state.status === 'running') {
        const consumed = Math.min(
          unconsumed,
          intervalDurationMs(state) - state.intervalElapsedMs,
        );
        state = {
          ...state,
          intervalElapsedMs: state.intervalElapsedMs + consumed,
          activeElapsedMs: state.activeElapsedMs + consumed,
        };
        unconsumed -= consumed;
        if (state.intervalElapsedMs >= intervalDurationMs(state)) {
          const at = clock.wallTimeMs - unconsumed;
          completeInterval('completed', at);
          nextInterval(at);
        }
      }
    }
  }
  if (state.status !== 'ended') {
    if (command === 'pause' && state.status === 'running') {
      state = { ...state, status: 'paused', pauseReason: 'user' };
      publish({ type: 'paused', reason: 'user' });
    } else if (command === 'resume' && initial.status === 'paused') {
      state = {
        ...state,
        status: 'running',
        pauseReason: null,
        lastClock: clock,
      };
      publish({ type: 'resumed' });
    } else if (command === 'skip') {
      completeInterval('skipped');
      nextInterval();
    } else if (command === 'finish' || command === 'cancel') {
      completeInterval('aborted');
      end(command === 'cancel' ? 'cancelled' : 'finished');
    }
  }
  return { state: freezeState(state), transitions };
}
