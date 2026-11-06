import type { ZodType } from 'zod';
import type {
  RideEvent,
  RideHeader,
  RideSummary,
} from '../../src/recording/types';

export const MAX_BATCH: number;
export const MAX_EVENTS: number;
export const MAX_DURATION_MS: number;
export const rideIdSchema: ZodType<string>;
export const headerSchema: ZodType<RideHeader>;
export const eventSchema: ZodType<RideEvent>;
export const batchSchema: ZodType<RideEvent[]>;
export function initialSummary(header: RideHeader): RideSummary;
export function applyEvent(summary: RideSummary, event: RideEvent): RideSummary;
export function recoveredSummary(summary: RideSummary): RideSummary;
