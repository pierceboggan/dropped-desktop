import type { RideStore } from './store.mjs';
export function encodeRideFit(
  store: RideStore,
  id: string,
): Promise<Uint8Array>;
