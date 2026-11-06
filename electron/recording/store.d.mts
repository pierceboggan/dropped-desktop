import type * as fs from 'node:fs/promises';
import type {
  RideEvent,
  RideHeader,
  RideList,
  RideSummary,
} from '../../src/recording/types';

export type RideStore = {
  create: (header: RideHeader) => Promise<RideSummary>;
  append: (id: string, events: RideEvent[]) => Promise<RideSummary>;
  read: (id: string) => Promise<RideSummary>;
  list: () => Promise<RideList>;
  visit: (
    id: string,
    onEvent: (
      event: RideEvent,
      previous: RideSummary,
      summary: RideSummary,
    ) => void | Promise<void>,
  ) => Promise<RideSummary>;
};
export function createRideStore(
  directory: string,
  options?: { io?: typeof fs },
): RideStore;
