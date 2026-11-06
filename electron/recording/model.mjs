import { z } from 'zod';

export const MAX_BATCH = 30;
export const MAX_EVENTS = 100_000;
export const MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const time = z.number().int().min(631065600000).max(4102444800000);
const duration = z.number().int().min(0).max(MAX_DURATION_MS);
export const rideIdSchema = z.string().uuid();
const blockSchema = z
  .object({
    label: z.string().min(1).max(120),
    minutes: z.number().finite().positive().max(1440),
    intensity: z.number().finite().min(0).max(200),
  })
  .strict();
export const headerSchema = z
  .object({
    version: z.literal(1),
    id: rideIdSchema,
    startedAt: time,
    plannedSessionId: z.string().min(1).max(128).optional(),
    prescription: z
      .object({
        workout: z
          .object({
            id: z.string().min(1).max(128),
            revision: z.number().int().min(1),
            name: z.string().min(1).max(120),
            category: z.enum([
              'endurance',
              'tempo',
              'sweet-spot',
              'threshold',
              'vo2',
              'recovery',
            ]),
            description: z.string().max(4000),
            cue: z.string().max(4000),
            blocks: z
              .array(blockSchema)
              .min(1)
              .max(256)
              .refine(
                (blocks) =>
                  blocks.reduce((sum, b) => sum + b.minutes * 60_000, 0) <=
                  MAX_DURATION_MS,
                'Workout exceeds 24 hours.',
              ),
          })
          .strict(),
        ftp: z.number().int().min(50).max(600).nullable(),
        scheduled: z
          .object({
            id: z.string().min(1).max(128),
            date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            notes: z.string().max(1000),
            source: z.enum(['starter', 'manual']),
          })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict();

const reading = (max) =>
  z
    .object({
      status: z.enum(['fresh', 'stale', 'missing']),
      value: z.number().finite().min(0).max(max).nullable(),
      observedAt: time.nullable(),
    })
    .strict()
    .refine(
      (r) =>
        r.status === 'missing'
          ? r.value === null && r.observedAt === null
          : r.value !== null && r.observedAt !== null,
      'A reading must distinguish missing data from measured zero.',
    );
const clock = {
  seq: z.number().int().min(1).max(MAX_EVENTS),
  at: time,
  elapsedMs: duration,
  activeMs: duration,
  executionSequence: z.number().int().min(0).max(1_000_000).optional(),
};
export const eventSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...clock,
      type: z.literal('sample'),
      power: reading(65534),
      cadence: reading(254),
      heartRate: reading(254),
    })
    .strict(),
  ...['pause', 'resume', 'recover'].map((type) =>
    z.object({ ...clock, type: z.literal(type) }).strict(),
  ),
  z
    .object({
      ...clock,
      type: z.literal('interval-end'),
      index: z.number().int().min(0).max(255),
      outcome: z.enum(['completed', 'skipped', 'aborted']),
    })
    .strict(),
  z
    .object({
      ...clock,
      type: z.literal('finish'),
      outcome: z.enum(['completed', 'interrupted']),
    })
    .strict(),
]);
export const batchSchema = z.array(eventSchema).min(1).max(MAX_BATCH);
const emptyMetric = () => ({ mean: null, coveredMs: 0, weightedSum: 0 });

export function initialSummary(input) {
  const header = headerSchema.parse(input);
  return {
    ...header,
    status: 'recording',
    outcome: null,
    recoverable: false,
    lastSeq: 0,
    lastExecutionSequence: 2,
    lastRecordedAt: header.startedAt,
    endedAt: null,
    elapsedMs: 0,
    activeMs: 0,
    activeSeconds: 0,
    intervalIndex: 0,
    intervals: header.prescription.workout.blocks.map((_, index) => ({
      index,
      outcome: 'not-started',
      activeMs: 0,
      startedAt: index === 0 ? header.startedAt : null,
      endedAt: null,
      power: emptyMetric(),
    })),
    power: emptyMetric(),
    cadence: emptyMetric(),
    heartRate: emptyMetric(),
    sampleCount: 0,
    staleCount: 0,
    missingCount: 0,
  };
}

function metric(previous, value, ms) {
  const coveredMs = previous.coveredMs + ms;
  const weightedSum = previous.weightedSum + value * ms;
  return {
    coveredMs,
    weightedSum,
    mean: coveredMs ? weightedSum / coveredMs : null,
  };
}

export function applyEvent(previous, input) {
  const event = eventSchema.parse(input);
  const fail = (message) => {
    throw new Error(`Invalid ride event ${event.seq}: ${message}`);
  };
  if (previous.outcome !== null) fail('ride has ended.');
  if (event.seq !== previous.lastSeq + 1) fail('sequence is not contiguous.');
  if (event.at < previous.lastRecordedAt) fail('timestamp moved backwards.');
  if (
    event.executionSequence !== undefined &&
    event.executionSequence < previous.lastExecutionSequence
  )
    fail('execution sequence moved backwards.');
  const elapsedDelta = event.elapsedMs - previous.elapsedMs;
  const activeDelta = event.activeMs - previous.activeMs;
  if (
    elapsedDelta < 0 ||
    activeDelta < 0 ||
    activeDelta > elapsedDelta ||
    elapsedDelta > event.at - previous.lastRecordedAt
  )
    fail('invalid elapsed or active time.');
  if (
    (previous.status === 'paused' || event.type === 'recover') &&
    activeDelta !== 0
  )
    fail('paused time cannot count as riding.');
  if (event.type === 'recover' && elapsedDelta !== 0)
    fail('recovery cannot count process downtime.');
  if (event.type === 'resume' && previous.status !== 'paused')
    fail('only a paused ride can resume.');
  if (event.type === 'pause' && previous.status !== 'recording')
    fail('only a recording ride can pause.');
  if (event.type === 'sample' && previous.status !== 'recording')
    fail('samples require a running ride.');

  const next = structuredClone(previous);
  Object.assign(next, {
    lastSeq: event.seq,
    lastExecutionSequence:
      event.executionSequence ?? previous.lastExecutionSequence,
    lastRecordedAt: event.at,
    elapsedMs: event.elapsedMs,
    activeMs: event.activeMs,
    activeSeconds: event.activeMs / 1000,
    recoverable: false,
  });
  const interval = next.intervals[next.intervalIndex];
  if (activeDelta > 0) {
    if (!interval) fail('all intervals have ended.');
    interval.activeMs += activeDelta;
    interval.outcome = 'partial';
    const planned =
      next.prescription.workout.blocks[next.intervalIndex].minutes * 60_000;
    if (interval.activeMs > Math.round(planned))
      fail('active duration exceeds the interval prescription.');
  }
  if (event.type === 'sample') {
    next.sampleCount++;
    const weight = Math.min(activeDelta, 1000);
    for (const key of ['power', 'cadence', 'heartRate']) {
      const r = event[key];
      if (r.observedAt !== null && r.observedAt > event.at)
        fail('reading was observed in the future.');
      if (r.status === 'fresh') {
        if (event.at - r.observedAt > 5000)
          fail('fresh reading exceeds the freshness window.');
        next[key] = metric(next[key], r.value, weight);
        if (key === 'power' && interval)
          interval.power = metric(interval.power, r.value, weight);
      } else if (r.status === 'stale') next.staleCount++;
      else next.missingCount++;
    }
  } else if (event.type === 'pause') next.status = 'paused';
  else if (event.type === 'resume' || event.type === 'recover')
    next.status = 'recording';
  else if (event.type === 'interval-end') {
    if (!interval || event.index !== next.intervalIndex)
      fail('intervals must end in prescription order.');
    const planned =
      next.prescription.workout.blocks[event.index].minutes * 60_000;
    if (
      event.outcome === 'completed' &&
      interval.activeMs !== Math.round(planned)
    )
      fail('completed interval must have its full prescribed duration.');
    interval.outcome = event.outcome;
    interval.endedAt = event.at;
    next.intervalIndex++;
    if (next.intervals[next.intervalIndex])
      next.intervals[next.intervalIndex].startedAt = event.at;
  } else if (event.type === 'finish') {
    if (
      event.outcome === 'completed' &&
      next.intervals.some((item) => item.outcome !== 'completed')
    )
      fail('skipped or unfinished intervals cannot complete a ride.');
    next.status = event.outcome;
    next.outcome = event.outcome;
    next.endedAt = event.at;
  }
  return next;
}

export function recoveredSummary(summary) {
  return summary.outcome === null
    ? { ...summary, status: 'interrupted', recoverable: true }
    : summary;
}
