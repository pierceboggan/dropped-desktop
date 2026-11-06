import {
  applyEvent,
  initialSummary,
  MAX_BATCH,
} from '../../electron/recording/model.mjs';
import type {
  Reading,
  RideAPI,
  RideEvent,
  RideEventClock,
  RideHeader,
  RideSummary,
} from './types';

export type RecordingStatus = {
  summary: RideSummary;
  pending: number;
  error: string | null;
  lastSavedAt: number;
};
export type EventInput = RideEvent extends infer E
  ? E extends RideEvent
    ? Omit<E, 'seq'>
    : never
  : never;

export class RideRecorder {
  private pending: RideEvent[] = [];
  private summary: RideSummary;
  private saved: RideSummary;
  private error: string | null = null;
  private flight: Promise<void> | null = null;
  private unacknowledged: RideEvent[] | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();
  private snapshot: RecordingStatus;

  private constructor(
    private api: Pick<RideAPI, 'append'>,
    summary: RideSummary,
  ) {
    this.summary = summary;
    this.saved = summary;
    this.snapshot = this.status();
    this.timer = setInterval(() => {
      // flush exposes its error through the subscribed status before rejecting.
      void this.flush().catch(() => {});
    }, 5000);
  }
  static async start(api: RideAPI, header: RideHeader) {
    const summary = await api.create(header);
    if (summary.lastSeq !== 0 || summary.outcome !== null)
      throw new Error(
        'This recording already exists. Open it in ride history.',
      );
    return new RideRecorder(api, initialSummary(header));
  }
  static restore(api: RideAPI, summary: RideSummary) {
    if (summary.outcome !== null)
      throw new Error('A finished ride cannot be resumed.');
    return new RideRecorder(api, {
      ...summary,
      status: 'paused',
      recoverable: false,
    });
  }
  private status(): RecordingStatus {
    return {
      summary: this.summary,
      pending: this.pending.length,
      error: this.error,
      lastSavedAt: this.saved.lastRecordedAt,
    };
  }
  private publish() {
    this.snapshot = this.status();
    for (const listener of this.listeners) listener();
  }
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  enqueue(input: EventInput) {
    this.enqueueMany([input]);
  }
  enqueueMany(inputs: EventInput[]) {
    if (this.error)
      throw new Error(
        `Recording is paused until saving succeeds: ${this.error}`,
      );
    if (this.pending.length + inputs.length > MAX_BATCH) {
      this.error =
        'Recording buffer is full. Pause the workout and retry saving.';
      this.publish();
      throw new Error(this.error);
    }
    let summary = this.summary;
    const events = inputs.map((input) => {
      const event = { ...input, seq: summary.lastSeq + 1 } as RideEvent;
      summary = applyEvent(summary, event);
      return event;
    });
    this.summary = summary;
    this.pending.push(...events);
    this.publish();
    if (
      this.pending.length === MAX_BATCH ||
      events.some((event) => event.type === 'finish')
    )
      void this.flush().catch(() => {});
  }
  flush(): Promise<void> {
    if (this.flight) return this.flight;
    this.flight = this.drain().finally(() => {
      this.flight = null;
    });
    return this.flight;
  }
  private async drain() {
    try {
      while (this.pending.length) {
        const batch =
          this.unacknowledged ??
          (this.unacknowledged = this.pending.slice(0, MAX_BATCH));
        const saved = await this.api.append(this.summary.id, batch);
        if (saved.lastSeq !== batch[batch.length - 1].seq)
          throw new Error(
            'Recording save acknowledgement does not match the batch.',
          );
        this.saved = saved;
        this.pending.splice(0, batch.length);
        this.unacknowledged = null;
        this.error = null;
        this.publish();
      }
      this.error = null;
      if (this.summary.outcome !== null) this.dispose();
      this.publish();
    } catch (cause) {
      this.error =
        cause instanceof Error
          ? cause.message
          : 'Unable to save this recording.';
      this.publish();
      throw cause;
    }
  }
  dispose() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}

export type ClockAnchor = { unixMs: number; monotonicMs: number };
export function readingAt(
  reading: { value: number; at: number } | null,
  connected: boolean,
  anchor: ClockAnchor,
  monotonicNow: number,
): Reading {
  if (!connected || !reading)
    return { status: 'missing', value: null, observedAt: null };
  const age = monotonicNow - reading.at;
  if (!Number.isFinite(reading.value) || age < 0 || !Number.isFinite(age))
    throw new Error('Device reading has an invalid value or clock.');
  return {
    status: age <= 5000 ? 'fresh' : 'stale',
    value: reading.value,
    observedAt: Math.round(anchor.unixMs + reading.at - anchor.monotonicMs),
  };
}
export function anchoredClock(
  anchor: ClockAnchor,
  monotonicNow: number,
  activeMs: number,
): Omit<RideEventClock, 'seq'> {
  const elapsedMs = Math.round(monotonicNow - anchor.monotonicMs);
  if (elapsedMs < 0 || !Number.isFinite(elapsedMs))
    throw new Error('Recording clock moved backwards.');
  return {
    at: Math.round(anchor.unixMs + elapsedMs),
    elapsedMs,
    activeMs: Math.round(activeMs),
  };
}
