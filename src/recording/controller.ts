import type { RideSession, Workout } from '../domain';
import type { PlayerController } from '../player/controller';
import type {
  ExecutionCommand,
  ExecutionEvent,
  ExecutionRecovery,
  ExecutionState,
} from '../player/types';
import {
  RideRecorder,
  readingAt,
  type EventInput,
  type RecordingStatus,
} from './recorder';
import type { RideAPI, RideHeader, RideSummary } from './types';

type DeviceReading = { value: number; at: number };
export type RecordingDevices = {
  trainer: {
    status: string;
    power?: DeviceReading;
    cadence?: DeviceReading;
    heartRate?: DeviceReading;
  };
  heartRate: { status: string; heartRate?: DeviceReading };
};
export type RecordingControllerStatus = {
  preparing: boolean;
  error: string | null;
  recording: RecordingStatus | null;
};

export function recoveryPacket(ride: RideSummary): ExecutionRecovery {
  if (ride.outcome !== null || ride.intervalIndex >= ride.intervals.length)
    throw new Error('This ride has ended and cannot resume.');
  const completed = ride.intervals.slice(0, ride.intervalIndex);
  if (
    completed.some(
      (interval) => !['completed', 'skipped'].includes(interval.outcome),
    )
  )
    throw new Error('The saved interval outcomes cannot be resumed.');
  return {
    id: ride.id,
    snapshot: {
      workout: structuredClone(ride.prescription.workout),
      ftp: ride.prescription.ftp,
      scheduled: ride.prescription.scheduled ?? null,
    },
    startedAt: ride.startedAt,
    intervalIndex: ride.intervalIndex,
    intervalElapsedMs: ride.intervals[ride.intervalIndex].activeMs,
    activeElapsedMs: ride.activeMs,
    results: completed.map((interval) => ({
      index: interval.index,
      outcome: interval.outcome === 'completed' ? 'completed' : 'skipped',
      activeElapsedMs: interval.activeMs,
    })),
    sequence: ride.lastExecutionSequence,
    recoverable: true,
    endReason: null,
  };
}

export class RecordingController {
  private recorder: RideRecorder | null = null;
  private header: RideHeader | null = null;
  private anchor = { unixMs: 0, monotonicMs: 0 };
  private elapsedBase = 0;
  private inactiveMs = 0;
  private recovering = false;
  private preparing = false;
  private error: string | null = null;
  private deferred: EventInput[] = [];
  private transitions: { event: ExecutionEvent; state: ExecutionState }[] = [];
  private previous: ExecutionState | null = null;
  private lastSampleElapsed = 0;
  private listeners = new Set<() => void>();
  private unsubscribeRecorder?: () => void;
  private unsubscribePlayer?: () => void;
  private unsubscribeEvents?: () => void;
  private snapshot: RecordingControllerStatus = {
    preparing: false,
    error: null,
    recording: null,
  };

  constructor(
    private player: PlayerController,
    private api: RideAPI,
    private devices: () => RecordingDevices,
    private clock = () => ({
      monotonicMs: performance.now(),
      unixMs: Date.now(),
    }),
  ) {}

  connect() {
    if (this.unsubscribePlayer) return;
    this.unsubscribeEvents = this.player.subscribeEvents((event, state) => {
      this.transitions.push({ event, state });
    });
    this.unsubscribePlayer = this.player.subscribe(() => this.checkpoint());
  }
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private publish() {
    this.snapshot = {
      preparing: this.preparing,
      error: this.error,
      recording: this.recorder?.getSnapshot() ?? null,
    };
    for (const listener of this.listeners) listener();
  }
  private attach(recorder: RideRecorder) {
    this.unsubscribeRecorder?.();
    this.recorder?.dispose();
    this.recorder = recorder;
    this.unsubscribeRecorder = recorder.subscribe(() => {
      const error = recorder.getSnapshot().error;
      if (error) {
        this.error = error;
        queueMicrotask(() => {
          if (this.error && this.player.getSnapshot()?.status === 'running')
            this.player.dispatch('pause');
        });
      }
      this.publish();
    });
    this.publish();
  }
  private fail(message: string) {
    this.error = message;
    this.publish();
    if (this.player.getSnapshot()?.status === 'running')
      this.player.dispatch('pause');
  }
  async start(
    workout: Workout & { revision?: number },
    ftp: number | null,
    scheduled?: RideSession,
  ) {
    if (this.preparing || this.error || this.recorder?.getSnapshot().pending)
      throw new Error(
        'Save the current recording before starting another workout.',
      );
    if (
      this.player.getSnapshot() &&
      this.player.getSnapshot()?.status !== 'ended'
    )
      throw new Error('Finish the current workout before starting another.');
    this.connect();
    this.preparing = true;
    this.publish();
    try {
      this.player.start(workout, ftp, scheduled);
      const state = this.player.getSnapshot();
      if (!state) throw new Error('The player did not start.');
      this.anchor = {
        unixMs: state.startedAt,
        monotonicMs: state.lastClock.monotonicMs,
      };
      this.elapsedBase = 0;
      this.inactiveMs = 0;
      this.lastSampleElapsed = 0;
      this.recovering = false;
      this.header = {
        version: 1,
        id: state.id,
        startedAt: state.startedAt,
        ...(scheduled ? { plannedSessionId: scheduled.id } : {}),
        prescription: {
          workout: {
            ...state.snapshot.workout,
            revision: state.snapshot.workout.revision ?? 1,
            blocks: state.snapshot.workout.blocks.map((block) => ({
              ...block,
            })),
          },
          ftp,
          ...(state.snapshot.scheduled
            ? { scheduled: { ...state.snapshot.scheduled } }
            : {}),
        },
      };
      this.player.dispatch('pause');
      await this.initialize();
      this.preparing = false;
      this.player.dispatch('resume');
    } catch (cause) {
      this.fail(
        cause instanceof Error ? cause.message : 'Unable to start recording.',
      );
      throw cause;
    } finally {
      this.preparing = false;
      this.publish();
    }
  }
  private async initialize() {
    if (!this.header) throw new Error('No ride is waiting to start.');
    this.attach(await RideRecorder.start(this.api, this.header));
    this.recorder!.enqueueMany(this.deferred);
    this.deferred = [];
    await this.recorder!.flush();
  }
  restore(ride: RideSummary) {
    if (this.preparing || this.recorder?.getSnapshot().pending)
      throw new Error(
        'Save the current recording before restoring another ride.',
      );
    const packet = recoveryPacket(ride);
    this.connect();
    this.player.restore(packet);
    this.attach(RideRecorder.restore(this.api, ride));
    const clock = this.clock();
    this.anchor = {
      unixMs: Math.max(clock.unixMs, ride.lastRecordedAt),
      monotonicMs: clock.monotonicMs,
    };
    this.elapsedBase = ride.elapsedMs;
    this.inactiveMs = ride.elapsedMs - ride.activeMs;
    this.lastSampleElapsed = ride.elapsedMs;
    this.recovering = true;
    this.error = null;
    this.deferred = [];
    this.previous = this.player.getSnapshot();
    this.publish();
  }
  command = (command: ExecutionCommand) => {
    if (this.preparing || this.error)
      throw new Error(
        'Recording needs to finish saving before the workout can continue.',
      );
    this.player.dispatch(command);
  };
  async retry() {
    if (!this.recorder) await this.initialize();
    else {
      await this.recorder.flush();
      this.recorder.enqueueMany(this.deferred);
      this.deferred = [];
      await this.recorder.flush();
    }
    this.error = null;
    this.publish();
  }
  flush = async () => {
    await this.recorder?.flush();
  };
  private eventClock(rawElapsedMs: number, rawActiveMs: number) {
    const activeMs = Math.round(rawActiveMs);
    // Round disjoint durations so rounding a pause cannot make active time
    // advance faster than elapsed time. Keep fractional boundary noise monotonic.
    this.inactiveMs = Math.max(
      this.inactiveMs,
      Math.round(rawElapsedMs - rawActiveMs),
    );
    const elapsedMs = activeMs + this.inactiveMs;
    return {
      at: Math.round(this.anchor.unixMs + elapsedMs - this.elapsedBase),
      elapsedMs,
      activeMs,
    };
  }
  private checkpoint() {
    const state = this.player.getSnapshot();
    if (!state) return;
    const transitions = this.transitions.splice(0);
    if (!this.header && !this.recorder) {
      this.previous = state;
      return;
    }
    const inputs: EventInput[] = [];
    for (const { event } of transitions) {
      if (event.type === 'started' || event.type === 'interval-started')
        continue;
      if (this.recovering) {
        const now = this.clock();
        this.anchor = {
          unixMs: Math.max(
            now.unixMs,
            this.recorder!.getSnapshot().summary.lastRecordedAt,
          ),
          monotonicMs:
            event.type === 'resumed'
              ? state.lastClock.monotonicMs
              : now.monotonicMs,
        };
        this.recovering = false;
        inputs.push({
          type: 'recover',
          at: this.anchor.unixMs,
          elapsedMs: this.elapsedBase,
          activeMs: Math.round(event.activeElapsedMs),
          executionSequence: state.sequence,
        });
        if (state.status === 'paused')
          inputs.push({
            type: 'pause',
            at: this.anchor.unixMs,
            elapsedMs: this.elapsedBase,
            activeMs: Math.round(event.activeElapsedMs),
            executionSequence: state.sequence,
          });
        if (event.type === 'resumed') continue;
      }
      const now = this.clock();
      const point =
        event.type === 'paused' && event.reason === 'clock-gap' && this.previous
          ? this.previous.lastClock
          : this.previous?.status === 'paused' && event.type !== 'resumed'
            ? { monotonicMs: now.monotonicMs, wallTimeMs: now.unixMs }
            : state.lastClock;
      const backdate =
        event.type === 'interval-ended' || event.type === 'ended'
          ? Math.max(0, point.wallTimeMs - event.wallTimeMs)
          : 0;
      const rawElapsedMs =
        this.elapsedBase +
        Math.max(0, point.monotonicMs - this.anchor.monotonicMs - backdate);
      const common = {
        ...this.eventClock(rawElapsedMs, event.activeElapsedMs),
        executionSequence: state.sequence,
      };
      if (event.type === 'paused') inputs.push({ ...common, type: 'pause' });
      else if (event.type === 'resumed')
        inputs.push({ ...common, type: 'resume' });
      else if (event.type === 'interval-ended')
        inputs.push({
          ...common,
          type: 'interval-end',
          index: event.result.index,
          outcome: event.result.outcome,
        });
      else if (event.type === 'ended')
        inputs.push({
          ...common,
          type: 'finish',
          outcome: event.reason === 'completed' ? 'completed' : 'interrupted',
        });
    }
    const rawElapsedMs =
      this.elapsedBase +
      Math.max(0, state.lastClock.monotonicMs - this.anchor.monotonicMs);
    if (
      !this.preparing &&
      !this.error &&
      state.status === 'running' &&
      rawElapsedMs - this.lastSampleElapsed >= 1000
    ) {
      const devices = this.devices();
      const clock = this.eventClock(rawElapsedMs, state.activeElapsedMs);
      const sampleAnchor = {
        unixMs: clock.at,
        monotonicMs: state.lastClock.monotonicMs,
      };
      inputs.push({
        type: 'sample',
        ...clock,
        executionSequence: state.sequence,
        power: readingAt(
          devices.trainer.power ?? null,
          devices.trainer.status === 'connected',
          sampleAnchor,
          state.lastClock.monotonicMs,
        ),
        cadence: readingAt(
          devices.trainer.cadence ?? null,
          devices.trainer.status === 'connected',
          sampleAnchor,
          state.lastClock.monotonicMs,
        ),
        heartRate: readingAt(
          devices.heartRate.heartRate ?? null,
          devices.heartRate.status === 'connected',
          sampleAnchor,
          state.lastClock.monotonicMs,
        ),
      });
      this.lastSampleElapsed = rawElapsedMs;
    }
    this.previous = state;
    if (!inputs.length) return;
    if (this.preparing || this.error || !this.recorder) {
      if (this.deferred.length + inputs.length > 30)
        throw new Error(
          'Recording recovery buffer is full. Restart from the last durable save.',
        );
      this.deferred.push(...inputs);
      return;
    }
    try {
      this.recorder.enqueueMany(inputs);
    } catch (cause) {
      this.deferred.push(...inputs);
      this.fail(
        cause instanceof Error
          ? cause.message
          : 'Unable to record workout progress.',
      );
    }
  }
  dispose() {
    this.unsubscribePlayer?.();
    this.unsubscribeEvents?.();
    this.unsubscribeRecorder?.();
    this.recorder?.dispose();
    this.unsubscribePlayer = undefined;
  }
}
