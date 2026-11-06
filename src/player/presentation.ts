import type { ExecutionCommand } from './types';

export type PlayerMetric = {
  status: 'fresh' | 'stale' | 'missing' | 'disconnected';
  value: number | null;
  source: string | null;
};
export type PlayerTelemetry = Record<
  'power' | 'cadence' | 'heartRate',
  PlayerMetric
>;

// Project selected-device readings into display values without owning connections.
export function playerMetric(
  connected: boolean,
  reading: { value: number; at: number; source: string } | undefined,
  now: number,
  staleAfterMs: number,
): PlayerMetric {
  if (!connected) return { status: 'disconnected', value: null, source: null };
  if (!reading || !Number.isFinite(reading.value))
    return { status: 'missing', value: null, source: null };
  const age = now - reading.at;
  if (!Number.isFinite(age) || age < 0 || age >= staleAfterMs)
    return { status: 'stale', value: null, source: reading.source };
  return { status: 'fresh', value: reading.value, source: reading.source };
}

export function formatClock(ms: number, roundUp = false) {
  const seconds = Math.max(0, (roundUp ? Math.ceil : Math.floor)(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${minutes}:${rest}`;
}

export function playerShortcut(
  event: Pick<
    KeyboardEvent,
    'key' | 'repeat' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'
  >,
  status: 'running' | 'paused' | 'ended',
  interactiveTarget: boolean,
  modalOpen: boolean,
): ExecutionCommand | 'request-finish' | 'request-cancel' | null {
  if (
    status === 'ended' ||
    event.repeat ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    interactiveTarget ||
    modalOpen
  )
    return null;
  if (event.key === ' ') return status === 'running' ? 'pause' : 'resume';
  if (event.key.toLowerCase() === 'n') return 'skip';
  if (event.key.toLowerCase() === 'f') return 'request-finish';
  if (event.key === 'Escape') return 'request-cancel';
  return null;
}
