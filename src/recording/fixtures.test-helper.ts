import type { Reading, RideEvent, RideHeader } from './types';

export const epoch = Date.UTC(2026, 10, 5, 12);
export function header(): RideHeader {
  return {
    version: 1,
    id: '98bd83ba-c63a-4cec-9f4d-810a22444d95',
    startedAt: epoch,
    plannedSessionId: 'synthetic-plan-session',
    prescription: {
      ftp: 200,
      workout: {
        id: 'synthetic-workout',
        revision: 1,
        name: 'Synthetic interval ride',
        category: 'endurance',
        description: 'Synthetic data used only for automated tests.',
        cue: 'Synthetic cue.',
        blocks: [
          { label: 'First', minutes: 1, intensity: 60 },
          { label: 'Second', minutes: 1, intensity: 70 },
        ],
      },
    },
  };
}
export const missing: Reading = {
  status: 'missing',
  value: null,
  observedAt: null,
};
export const fresh = (value: number, at: number): Reading => ({
  status: 'fresh',
  value,
  observedAt: at,
});
export function sample(
  seq = 1,
  ms = 1000,
  power = 150,
): Extract<RideEvent, { type: 'sample' }> {
  return {
    seq,
    at: epoch + ms,
    elapsedMs: ms,
    activeMs: ms,
    type: 'sample',
    power: fresh(power, epoch + ms),
    cadence: fresh(80, epoch + ms),
    heartRate: missing,
  };
}
