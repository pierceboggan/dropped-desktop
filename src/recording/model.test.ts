import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  initialSummary,
  recoveredSummary,
} from '../../electron/recording/model.mjs';
import { epoch, fresh, header, missing, sample } from './fixtures.test-helper';
import { anchoredClock, readingAt } from './recorder';

describe('recorded ride projection', () => {
  it('retains the prescription and weights only measured time, including zero', () => {
    const source = header();
    let state = initialSummary(source);
    source.prescription.ftp = 300;
    source.prescription.workout.blocks[0].intensity = 100;
    state = applyEvent(state, sample(1, 1000, 0));
    state = applyEvent(state, {
      ...sample(2, 2000),
      type: 'sample',
      power: { status: 'stale', value: 200, observedAt: epoch - 5000 },
      cadence: missing,
      heartRate: fresh(130, epoch + 2000),
    });
    state = applyEvent(state, sample(3, 10_000, 200));
    expect(state.prescription.ftp).toBe(200);
    expect(state.prescription.workout.blocks[0].intensity).toBe(60);
    expect(state.activeSeconds).toBe(10);
    expect(state.power).toEqual({
      mean: 100,
      coveredMs: 2000,
      weightedSum: 200000,
    });
    expect(state.staleCount).toBe(1);
    expect(state.missingCount).toBe(3);
  });
  it('excludes pause and crash downtime while retaining wall timestamps', () => {
    let state = applyEvent(initialSummary(header()), sample());
    state = applyEvent(state, {
      seq: 2,
      at: epoch + 1000,
      elapsedMs: 1000,
      activeMs: 1000,
      type: 'pause',
    });
    state = applyEvent(state, {
      seq: 3,
      at: epoch + 11000,
      elapsedMs: 11000,
      activeMs: 1000,
      type: 'resume',
    });
    state = applyEvent(state, {
      ...sample(4, 12000),
      activeMs: 2000,
    });
    expect(recoveredSummary(state)).toMatchObject({
      status: 'interrupted',
      recoverable: true,
      outcome: null,
      activeSeconds: 2,
    });
    state = applyEvent(state, {
      seq: 5,
      at: epoch + 3600000,
      elapsedMs: 12000,
      activeMs: 2000,
      type: 'recover',
    });
    expect(state.elapsedMs).toBe(12000);
    expect(state.lastRecordedAt).toBe(epoch + 3600000);
  });
  it('keeps skipped work skipped and rejects falsely completed rides', () => {
    let state = applyEvent(initialSummary(header()), sample());
    state = applyEvent(state, {
      seq: 2,
      at: epoch + 1000,
      elapsedMs: 1000,
      activeMs: 1000,
      type: 'interval-end',
      index: 0,
      outcome: 'skipped',
    });
    state = applyEvent(state, {
      seq: 3,
      at: epoch + 61000,
      elapsedMs: 61000,
      activeMs: 61000,
      type: 'interval-end',
      index: 1,
      outcome: 'completed',
    });
    const finish = {
      seq: 4,
      at: epoch + 61000,
      elapsedMs: 61000,
      activeMs: 61000,
      type: 'finish' as const,
      outcome: 'completed' as const,
    };
    expect(() => applyEvent(state, finish)).toThrow('skipped or unfinished');
    state = applyEvent(state, { ...finish, outcome: 'interrupted' });
    expect(recoveredSummary(state)).toMatchObject({
      outcome: 'interrupted',
      recoverable: false,
      activeSeconds: 61,
    });
    expect(state.intervals.map((i) => i.outcome)).toEqual([
      'skipped',
      'completed',
    ]);
  });
  it.each([
    { ...sample(), seq: 2 },
    { ...sample(), at: epoch - 1 },
    { ...sample(), activeMs: 2000 },
    { ...sample(), elapsedMs: 2000 },
    { ...sample(), type: 'sample', power: fresh(100, epoch + 1001) },
    { ...sample(1, 10000), type: 'sample', power: fresh(100, epoch) },
  ])('rejects invalid time/sequence/reading %#', (event) => {
    expect(() =>
      applyEvent(initialSummary(header()), event as ReturnType<typeof sample>),
    ).toThrow();
  });
  it('rejects active time while paused, duplicate completion and oversized intervals', () => {
    const paused = applyEvent(initialSummary(header()), {
      seq: 1,
      at: epoch,
      elapsedMs: 0,
      activeMs: 0,
      type: 'pause',
    });
    expect(() => applyEvent(paused, sample(2))).toThrow('paused time');
    expect(() =>
      applyEvent(initialSummary(header()), sample(1, 61000)),
    ).toThrow('exceeds');
    const ended = applyEvent(initialSummary(header()), {
      seq: 1,
      at: epoch,
      elapsedMs: 0,
      activeMs: 0,
      type: 'finish',
      outcome: 'interrupted',
    });
    expect(() => applyEvent(ended, sample(2))).toThrow('has ended');
  });
});

it('translates BLE monotonic timestamps through a fixed Unix anchor', () => {
  const anchor = { unixMs: epoch, monotonicMs: 50000 };
  expect(readingAt({ value: 0, at: 51000 }, true, anchor, 56000)).toEqual({
    value: 0,
    observedAt: epoch + 1000,
    status: 'fresh',
  });
  expect(readingAt({ value: 90, at: 51000 }, true, anchor, 56001).status).toBe(
    'stale',
  );
  expect(readingAt({ value: 90, at: 51000 }, false, anchor, 56001)).toEqual(
    missing,
  );
  expect(anchoredClock(anchor, 52000, 1000)).toEqual({
    at: epoch + 2000,
    elapsedMs: 2000,
    activeMs: 1000,
  });
  expect(() => anchoredClock(anchor, 49999, 0)).toThrow('backwards');
});
