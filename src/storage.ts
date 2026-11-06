import { riderStateV2Schema, stateSchema, type RiderState } from './domain';
import type { BluetoothBridge } from './bluetooth/controller';
import type { RideAPI } from './recording/types';

declare global {
  interface Window {
    dropped?: {
      read: () => Promise<string | null>;
      write: (value: string) => Promise<void>;
      bluetooth: BluetoothBridge;
      rides: RideAPI;
    };
  }
}
const KEY = 'dropped.rider.v1';
export async function loadState(): Promise<RiderState | null> {
  const raw = window.dropped
    ? await window.dropped.read()
    : localStorage.getItem(KEY);
  if (raw === null) return null;
  const result = stateSchema.safeParse(JSON.parse(raw));
  if (!result.success)
    throw new Error(
      'Saved rider data is invalid or from an unsupported version. Your original data has been kept.',
    );
  return result.data;
}
export async function saveState(state: RiderState): Promise<void> {
  const value = JSON.stringify(riderStateV2Schema.parse(state));
  if (window.dropped) await window.dropped.write(value);
  else localStorage.setItem(KEY, value);
}
