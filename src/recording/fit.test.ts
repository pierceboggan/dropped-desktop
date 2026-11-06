import { afterEach, beforeEach, expect, it } from 'vitest';
import FitParser from 'fit-file-parser';
import { readFitMessages } from 'fit-file-parser/raw';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRideStore } from '../../electron/recording/store.mjs';
import { encodeRideFit } from '../../electron/recording/fit.mjs';
import { epoch, header, missing, sample } from './fixtures.test-helper';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'dropped-fit-test-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});
it('exports real FIT records, timers, actual interval laps and a cycling summary', async () => {
  const store = createRideStore(directory);
  await store.create(header());
  await store.append(header().id, [
    sample(1, 1000, 0),
    { ...sample(2, 2000), type: 'sample', power: missing, heartRate: missing },
    {
      seq: 3,
      at: epoch + 2000,
      elapsedMs: 2000,
      activeMs: 2000,
      type: 'pause',
    },
    {
      seq: 4,
      at: epoch + 7000,
      elapsedMs: 7000,
      activeMs: 2000,
      type: 'resume',
    },
    { ...sample(5, 8000, 200), activeMs: 3000 },
    {
      seq: 6,
      at: epoch + 8000,
      elapsedMs: 8000,
      activeMs: 3000,
      type: 'interval-end',
      index: 0,
      outcome: 'skipped',
    },
    {
      seq: 7,
      at: epoch + 68000,
      elapsedMs: 68000,
      activeMs: 63000,
      type: 'interval-end',
      index: 1,
      outcome: 'completed',
    },
    {
      seq: 8,
      at: epoch + 68000,
      elapsedMs: 68000,
      activeMs: 63000,
      type: 'finish',
      outcome: 'interrupted',
    },
  ]);
  const bytes = await encodeRideFit(store, header().id);
  expect(bytes[1]).toBe(0x20);
  expect(() => readFitMessages(bytes)).not.toThrow();
  const decoded = await new FitParser({
    force: false,
    strict: true,
  }).parseAsync(Buffer.from(bytes));
  expect(decoded.file_ids?.[0].type).toBe('activity');
  expect(decoded.records).toHaveLength(3);
  expect(decoded.records?.[0].power).toBe(0);
  expect(decoded.records?.[1].power).toBeUndefined();
  expect(decoded.records?.[0].heart_rate).toBeUndefined();
  expect(decoded.records?.[2].power).toBe(200);
  expect(decoded.laps?.map((lap) => lap.total_timer_time)).toEqual([3, 60]);
  expect(decoded.sessions?.[0]).toMatchObject({
    sport: 'cycling',
    sub_sport: 'indoor_cycling',
    total_elapsed_time: 68,
    total_timer_time: 63,
    num_laps: 2,
    avg_power: 100,
  });
  expect(decoded.events?.map((event) => event.event_type)).toEqual([
    'start',
    'stop',
    'start',
    'stop_all',
  ]);
  expect(decoded.activity?.num_sessions).toBe(1);
  const corrupt = Uint8Array.from(bytes);
  corrupt[corrupt.length - 1] ^= 1;
  await expect(
    new FitParser({ force: false, strict: true }).parseAsync(
      Buffer.from(corrupt),
    ),
  ).rejects.toBeDefined();
});
it('exports retained recovery data without inventing measured zero or riding during downtime', async () => {
  const first = createRideStore(directory);
  await first.create(header());
  await first.append(header().id, [sample()]);
  const second = createRideStore(directory);
  await second.append(header().id, [
    {
      seq: 2,
      at: epoch + 3600000,
      elapsedMs: 1000,
      activeMs: 1000,
      type: 'recover',
    },
    { ...sample(3, 3601000), elapsedMs: 2000, activeMs: 2000 },
  ]);
  const decoded = await new FitParser({
    force: false,
    strict: true,
  }).parseAsync(Buffer.from(await encodeRideFit(second, header().id)));
  expect(decoded.sessions?.[0].total_timer_time).toBe(2);
  expect(decoded.sessions?.[0].total_elapsed_time).toBe(3601);
  expect(decoded.events?.map((event) => event.event_type)).toEqual([
    'start',
    'stop',
    'start',
    'stop_all',
  ]);
});
it('exports an empty interrupted ride with mandatory messages and no measurements', async () => {
  const store = createRideStore(directory);
  await store.create(header());
  const decoded = await new FitParser({
    force: false,
    strict: true,
  }).parseAsync(Buffer.from(await encodeRideFit(store, header().id)));
  expect(decoded.records).toHaveLength(1);
  expect(decoded.records?.[0].power).toBeUndefined();
  expect(decoded.laps?.[0].total_timer_time).toBe(0);
  expect(decoded.sessions?.[0].total_timer_time).toBe(0);
});
