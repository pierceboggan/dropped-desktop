import type { WorkoutSnapshot } from '../personal-workouts';
export type { WorkoutSnapshot } from '../personal-workouts';
export type RideHeader = {
  version: 1;
  id: string;
  startedAt: number;
  plannedSessionId?: string;
  prescription: {
    workout: WorkoutSnapshot;
    ftp: number | null;
    scheduled?: {
      id: string;
      date: string;
      notes: string;
      source: 'starter' | 'manual';
    };
  };
};
export type Reading = {
  status: 'fresh' | 'stale' | 'missing';
  value: number | null;
  observedAt: number | null;
};
export type RideEventClock = {
  seq: number;
  at: number;
  elapsedMs: number;
  activeMs: number;
  executionSequence?: number;
};
export type RideEvent = RideEventClock &
  (
    | {
        type: 'sample';
        power: Reading;
        cadence: Reading;
        heartRate: Reading;
      }
    | { type: 'pause' | 'resume' | 'recover' }
    | {
        type: 'interval-end';
        index: number;
        outcome: 'completed' | 'skipped' | 'aborted';
      }
    | { type: 'finish'; outcome: 'completed' | 'interrupted' }
  );
export type Metric = {
  mean: number | null;
  coveredMs: number;
  weightedSum: number;
};
export type RideInterval = {
  index: number;
  outcome: 'completed' | 'skipped' | 'aborted' | 'partial' | 'not-started';
  activeMs: number;
  startedAt: number | null;
  endedAt: number | null;
  power: Metric;
};
export type RideSummary = RideHeader & {
  status: 'recording' | 'paused' | 'completed' | 'interrupted';
  outcome: 'completed' | 'interrupted' | null;
  recoverable: boolean;
  lastSeq: number;
  lastExecutionSequence: number;
  lastRecordedAt: number;
  endedAt: number | null;
  elapsedMs: number;
  activeMs: number;
  activeSeconds: number;
  intervalIndex: number;
  intervals: RideInterval[];
  power: Metric;
  cadence: Metric;
  heartRate: Metric;
  sampleCount: number;
  staleCount: number;
  missingCount: number;
  recoveryWarning?: string;
};
export type RideList = {
  rides: RideSummary[];
  errors: { id: string; message: string }[];
};
export type RideAPI = {
  create: (header: RideHeader) => Promise<RideSummary>;
  append: (id: string, events: RideEvent[]) => Promise<RideSummary>;
  list: () => Promise<RideList>;
  read: (id: string) => Promise<RideSummary>;
  exportFit: (id: string) => Promise<{ cancelled: boolean }>;
  stravaEnabled: () => Promise<boolean>;
  uploadStrava: (id: string) => Promise<{ id: number; status: string }>;
};
