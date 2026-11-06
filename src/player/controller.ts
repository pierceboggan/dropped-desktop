import type { RideSession, Workout } from '../domain';
import { captureWorkout, startExecution, updateExecution } from './engine';
import { restoreExecution } from './recovery';
import type {
  ClockSample,
  ExecutionCommand,
  ExecutionEvent,
  ExecutionState,
  ExecutionUpdate,
} from './types';

export class PlayerController {
  private state: ExecutionState | null = null;
  private listeners = new Set<() => void>();
  private eventListeners = new Set<
    (event: ExecutionEvent, state: ExecutionState) => void
  >();

  constructor(
    private clock: () => ClockSample = () => ({
      monotonicMs: performance.now(),
      wallTimeMs: Date.now(),
    }),
    private makeId: () => string = () => crypto.randomUUID(),
  ) {}

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  subscribeEvents = (
    listener: (event: ExecutionEvent, state: ExecutionState) => void,
  ) => {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  };
  start(
    workout: Workout & { revision?: number },
    ftp: number | null,
    scheduled?: RideSession,
  ) {
    if (this.state && this.state.status !== 'ended')
      throw new Error(
        'Finish or cancel the current workout before starting another.',
      );
    this.apply(
      startExecution(
        this.makeId(),
        captureWorkout(workout, ftp, scheduled),
        this.clock(),
      ),
    );
  }
  restore(recovery: unknown) {
    if (this.state && this.state.status !== 'ended')
      throw new Error(
        'Finish or cancel the current workout before restoring another.',
      );
    this.state = restoreExecution(recovery, this.clock());
    this.listeners.forEach((listener) => listener());
  }
  dispatch = (command: ExecutionCommand) => {
    if (!this.state)
      throw new Error('Start a workout before using player controls.');
    this.apply(updateExecution(this.state, command, this.clock()));
  };
  tick = () => {
    if (this.state?.status === 'running') this.dispatch('tick');
  };
  private apply(update: ExecutionUpdate) {
    for (const { event, state } of update.transitions) {
      this.state = state;
      this.eventListeners.forEach((listener) => listener(event, state));
    }
    this.state = update.state;
    this.listeners.forEach((listener) => listener());
  }
}
