import type { Block, RideSession, Workout } from '../domain';

export type ExecutionSnapshot = Readonly<{
  workout: Readonly<Omit<Workout, 'blocks'>> & {
    readonly blocks: readonly Readonly<Block>[];
    readonly revision?: number;
  };
  ftp: number | null;
  scheduled: Readonly<
    Pick<RideSession, 'id' | 'date' | 'notes' | 'source'>
  > | null;
}>;

export type ClockSample = Readonly<{ monotonicMs: number; wallTimeMs: number }>;
export type IntervalResult = Readonly<{
  index: number;
  outcome: 'completed' | 'skipped' | 'aborted';
  activeElapsedMs: number;
}>;
export type EndReason = 'completed' | 'finished' | 'cancelled';
export type PauseReason = 'user' | 'clock-gap' | 'recovery';
export type ExecutionState = Readonly<{
  id: string;
  snapshot: ExecutionSnapshot;
  status: 'running' | 'paused' | 'ended';
  intervalIndex: number;
  intervalElapsedMs: number;
  activeElapsedMs: number;
  results: readonly IntervalResult[];
  endReason: EndReason | null;
  pauseReason: PauseReason | null;
  startedAt: number;
  endedAt: number | null;
  lastClock: ClockSample;
  sequence: number;
}>;

export type ExecutionRecovery = Pick<
  ExecutionState,
  | 'id'
  | 'snapshot'
  | 'startedAt'
  | 'intervalIndex'
  | 'intervalElapsedMs'
  | 'activeElapsedMs'
  | 'results'
  | 'sequence'
> & {
  recoverable: true;
  endReason: null;
};

export type ExecutionEventDetails =
  | { type: 'started'; snapshot: ExecutionSnapshot }
  | { type: 'interval-started' }
  | { type: 'paused'; reason: PauseReason }
  | { type: 'resumed' }
  | { type: 'interval-ended'; result: IntervalResult }
  | { type: 'ended'; reason: EndReason };

export type ExecutionEvent = Readonly<
  ExecutionEventDetails & {
    executionId: string;
    sequence: number;
    wallTimeMs: number;
    activeElapsedMs: number;
    intervalIndex: number;
  }
>;
export type ExecutionCommand =
  'tick' | 'pause' | 'resume' | 'skip' | 'finish' | 'cancel';
export type ExecutionTransition = Readonly<{
  event: ExecutionEvent;
  state: ExecutionState;
}>;
export type ExecutionUpdate = Readonly<{
  state: ExecutionState;
  transitions: readonly ExecutionTransition[];
}>;
