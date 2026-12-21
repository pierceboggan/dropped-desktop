import { describe, expect, it } from 'vitest';
import { sessionSchema, type RideSession } from './domain';
import {
  adaptationReceiptSchema,
  effortFeedbackSchema,
  feedbackKey,
  type AdaptationReceipt,
} from './adaptationData';

const session: RideSession = {
  id: 'planned',
  workoutId: 'endurance-75',
  date: '2026-11-09',
  notes: 'Keep my notes',
  source: 'starter',
};
const receipt: AdaptationReceipt = {
  id: 'accepted',
  proposalKey: 'reduce:ride:planned',
  planId: 'plan',
  direction: 'reduce',
  before: session,
  after: { ...session, workoutId: 'endurance-60' },
  acceptedAt: 100,
  undoneAt: null,
};
const schema = adaptationReceiptSchema(sessionSchema);

describe('persisted adaptation consent', () => {
  it('requires explicit effort and a recording revision', () => {
    const feedback = {
      kind: 'ride',
      rideId: 'ride',
      rideRevision: 3,
      effort: 'too-hard',
      recordedAt: 100,
    };
    expect(effortFeedbackSchema.parse(feedback)).toEqual(feedback);
    expect(
      effortFeedbackSchema.safeParse({ ...feedback, effort: null }).success,
    ).toBe(false);
    expect(
      effortFeedbackSchema.safeParse({ ...feedback, rideRevision: undefined })
        .success,
    ).toBe(false);
  });

  it('rejects invalid effort-feedback timestamps', () => {
    const feedback = {
      kind: 'ride',
      rideId: 'ride',
      rideRevision: 3,
      effort: 'too-hard',
    };

    for (const recordedAt of [-1, 1.5, 8_640_000_000_000_001, Number.NaN]) {
      expect(
        effortFeedbackSchema.safeParse({ ...feedback, recordedAt }).success,
      ).toBe(false);
    }

    expect(
      effortFeedbackSchema.safeParse({ ...feedback, recordedAt: 0 }).success,
    ).toBe(true);
    expect(
      effortFeedbackSchema.safeParse({
        ...feedback,
        recordedAt: 8_640_000_000_000_000,
      }).success,
    ).toBe(true);
  });

  it('keeps explicit missed-session reports separate from ride effort', () => {
    const feedback = effortFeedbackSchema.parse({
      kind: 'missed-session',
      sessionId: 'ride',
      recordedAt: 100,
    });
    expect(feedbackKey(feedback)).toBe('session:ride');
    expect(
      feedbackKey({
        kind: 'ride',
        rideId: 'ride',
        rideRevision: 1,
        effort: 'easy',
        recordedAt: 100,
      }),
    ).toBe('ride:ride');
  });

  it('preserves a before/after record and rejects edits beyond the workout', () => {
    expect(schema.parse(receipt)).toEqual(receipt);
    for (const patch of [
      { id: 'another' },
      { date: '2026-11-10' },
      { notes: '' },
      { source: 'manual' },
      { workoutId: session.workoutId },
    ]) {
      expect(
        schema.safeParse({ ...receipt, after: { ...receipt.after, ...patch } })
          .success,
      ).toBe(false);
    }
  });

  it('rejects an undo preceding consent', () => {
    expect(schema.safeParse({ ...receipt, undoneAt: 99 }).success).toBe(false);
    expect(schema.safeParse({ ...receipt, undoneAt: 100 }).success).toBe(true);
  });
});
