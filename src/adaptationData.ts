import { z } from 'zod';
import type { RideSession } from './domain';

const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);
const identifier = z.string().min(1).max(200);
export const effortFeedbackSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ride'),
    rideId: identifier,
    rideRevision: z.number().int().nonnegative(),
    effort: z.enum(['easy', 'as-expected', 'too-hard']),
    recordedAt: timestamp,
  }),
  z.object({
    kind: z.literal('missed-session'),
    sessionId: identifier,
    recordedAt: timestamp,
  }),
]);
export type EffortFeedback = z.infer<typeof effortFeedbackSchema>;
export type RideFeedback = Extract<EffortFeedback, { kind: 'ride' }>;

export function feedbackKey(feedback: EffortFeedback): string {
  return feedback.kind === 'ride'
    ? `ride:${feedback.rideId}`
    : `session:${feedback.sessionId}`;
}

// Inject the shared session schema to avoid a domain/schema import cycle.
export function adaptationReceiptSchema(
  session: z.ZodType<RideSession, z.ZodTypeDef, unknown>,
) {
  return z
    .object({
      id: identifier,
      proposalKey: z.string().min(1).max(2048),
      planId: identifier,
      direction: z.enum(['reduce', 'increase']),
      before: session,
      after: session,
      acceptedAt: timestamp,
      undoneAt: timestamp.nullable(),
    })
    .superRefine((receipt, context) => {
      if (
        receipt.before.id !== receipt.after.id ||
        receipt.before.date !== receipt.after.date ||
        receipt.before.notes !== receipt.after.notes ||
        receipt.before.source !== receipt.after.source ||
        receipt.before.workoutId === receipt.after.workoutId
      )
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'An adaptation must change only the workout of one session.',
        });
      if (receipt.undoneAt !== null && receipt.undoneAt < receipt.acceptedAt)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Undo must follow acceptance.',
        });
    });
}

export type AdaptationReceipt = {
  id: string;
  proposalKey: string;
  planId: string;
  direction: 'reduce' | 'increase';
  before: RideSession;
  after: RideSession;
  acceptedAt: number;
  undoneAt: number | null;
};
