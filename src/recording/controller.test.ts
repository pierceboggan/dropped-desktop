import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PlayerController } from '../player/controller';
import { createRideStore } from '../../electron/recording/store.mjs';
import {
  RecordingController,
  recoveryPacket,
  type RecordingDevices,
} from './controller';
import { epoch, header } from './fixtures.test-helper';
import type { RideAPI } from './types';

let directory: string;
const controllers: RecordingController[] = [];
beforeEach(async () => {
  directory = await mkdtemp(
    path.join(os.tmpdir(), 'dropped-recording-controller-'),
  );
});
afterEach(async () => {
  controllers.forEach((controller) => controller.dispose());
  controllers.length = 0;
  await rm(directory, { recursive: true, force: true });
});
function setup(
  apiOverride?: RideAPI,
  devicesOverride?: () => RecordingDevices,
) {
  let time = { monotonicMs: 10000, unixMs: epoch };
  const player = new PlayerController(
    () => ({ monotonicMs: time.monotonicMs, wallTimeMs: time.unixMs }),
    () => header().id,
  );
  const store = createRideStore(directory);
  const api: RideAPI = apiOverride ?? {
    ...store,
    exportFit: async () => ({ cancelled: false }),
  };
  const recording = new RecordingController(
    player,
    api,
    devicesOverride ??
      (() => ({
        trainer: {
          status: 'connected',
          power: { value: 150, at: time.monotonicMs },
        },
        heartRate: { status: 'disconnected' },
      })),
    () => time,
  );
  controllers.push(recording);
  return {
    player,
    recording,
    store,
    setTime(
      monotonicMs: number,
      unixMs = epoch + Math.floor(monotonicMs - 10000),
    ) {
      time = { monotonicMs, unixMs };
    },
    advance(ms: number, wallMs = ms) {
      time = {
        monotonicMs: time.monotonicMs + ms,
        unixMs: time.unixMs + wallMs,
      };
      player.tick();
    },
  };
}
it('keeps elapsed and active deltas consistent across fractional pauses and samples', async () => {
  const { recording, player, store, setTime } = setup();
  await recording.start(header().prescription.workout, 200);
  setTime(10000.1);
  recording.command('pause');
  setTime(10000.51);
  recording.command('resume');
  setTime(11000.91);
  player.tick();
  expect(recording.getSnapshot().error).toBeNull();
  expect(player.getSnapshot()?.status).toBe('running');
  await recording.flush();
  const saved = await store.read(header().id);
  expect(saved).toMatchObject({
    activeMs: 1001,
    elapsedMs: 1001,
    sampleCount: 1,
  });
});
it('records fractional runtime ticks after asynchronous startup through interval completion', async () => {
  const store = createRideStore(directory);
  const context = setup({
    ...store,
    create: async (value) => {
      const saved = await store.create(value);
      context.setTime(10020.731);
      return saved;
    },
    exportFit: async () => ({ cancelled: false }),
  });
  const { recording, player, setTime } = context;
  await recording.start(header().prescription.workout, 200);
  setTime(11021.35);
  player.tick();
  expect(recording.getSnapshot().error).toBeNull();
  await recording.flush();
  expect(await store.read(header().id)).toMatchObject({
    activeMs: 1001,
    elapsedMs: 1022,
    sampleCount: 1,
  });
  for (let index = 2; index <= 120; index++) {
    setTime(10020.731 + index * 1000.619);
    player.tick();
    expect(recording.getSnapshot().error).toBeNull();
    if (index % 10 === 0) await recording.flush();
  }
  await recording.flush();
  const saved = await store.read(header().id);
  expect(saved).toMatchObject({
    outcome: 'completed',
    activeMs: 120000,
    elapsedMs: 120021,
  });
  expect(saved.intervals.map((interval) => interval.activeMs)).toEqual([
    60000, 60000,
  ]);
});
it('retains millisecond checkpoints through fractional skips and recovery', async () => {
  const first = setup();
  await first.recording.start(header().prescription.workout, 200);
  first.setTime(10000.19);
  first.recording.command('pause');
  first.setTime(10100.83);
  first.recording.command('resume');
  first.setTime(11101.46);
  first.player.tick();
  first.recording.command('skip');
  first.recording.command('pause');
  await first.recording.flush();
  const saved = await createRideStore(directory).read(header().id);
  expect(saved.intervals[0]).toMatchObject({
    outcome: 'skipped',
    activeMs: 1001,
  });
  first.recording.dispose();
  const second = setup();
  second.setTime(3_610_000.371);
  second.recording.restore(saved);
  second.setTime(3_620_000.813);
  second.recording.command('resume');
  second.setTime(3_621_001.437);
  second.player.tick();
  await second.recording.flush();
  const resumed = await second.store.read(header().id);
  expect(second.recording.getSnapshot().error).toBeNull();
  expect(resumed.activeMs).toBe(saved.activeMs + 1001);
  expect(resumed.elapsedMs).toBe(saved.elapsedMs + 1001);
  expect(resumed.intervals[0]).toEqual(saved.intervals[0]);
});
it('coalesces telemetry, records pauses and keeps full-command skipped outcomes', async () => {
  const { player, recording, store, advance } = setup();
  await recording.start(header().prescription.workout, 200);
  for (let i = 0; i < 100; i++) advance(10);
  expect(recording.getSnapshot().recording?.summary.sampleCount).toBe(1);
  recording.command('pause');
  advance(10000);
  recording.command('resume');
  advance(1000);
  recording.command('skip');
  await recording.flush();
  const saved = await store.read(header().id);
  expect(saved).toMatchObject({
    activeMs: 2000,
    elapsedMs: 12000,
    intervalIndex: 1,
    lastExecutionSequence: player.getSnapshot()?.sequence,
  });
  expect(saved.intervals[0].outcome).toBe('skipped');
  expect(recoveryPacket(saved).results).toEqual([
    { index: 0, outcome: 'skipped', activeElapsedMs: 2000 },
  ]);
});
it('records heart rate only from the selected heart-rate source', async () => {
  const devices: RecordingDevices = {
    trainer: { status: 'connected', heartRate: { value: 175, at: 11000 } },
    heartRate: {
      status: 'disconnected',
      heartRate: { value: 100, at: 11000 },
    },
  };
  const { recording, store, advance } = setup(undefined, () => devices);
  await recording.start(header().prescription.workout, 200);
  advance(1000);
  await recording.flush();
  expect((await store.read(header().id)).heartRate.coveredMs).toBe(0);
  devices.heartRate = { status: 'connected' };
  advance(1000);
  await recording.flush();
  expect((await store.read(header().id)).heartRate.coveredMs).toBe(0);
  devices.heartRate.heartRate = { value: 130, at: 13000 };
  advance(1000);
  await recording.flush();
  expect((await store.read(header().id)).heartRate).toMatchObject({
    mean: 130,
    coveredMs: 1000,
  });
});
it('restores paused at the durable point, then resumes without downtime or duplicate events', async () => {
  const first = setup();
  await first.recording.start(header().prescription.workout, 200);
  first.advance(1000);
  await first.recording.flush();
  const saved = await createRideStore(directory).read(header().id);
  first.recording.dispose();
  const second = setup();
  second.advance(3600000);
  second.recording.restore(saved);
  expect(second.player.getSnapshot()?.status).toBe('paused');
  second.advance(10000);
  second.recording.command('resume');
  second.advance(1000);
  await second.recording.flush();
  const next = await second.store.read(header().id);
  expect(next.activeMs).toBe(2000);
  expect(next.elapsedMs).toBe(2000);
  expect(next.lastRecordedAt).toBe(epoch + 3611000);
  expect(next.lastSeq).toBe(saved.lastSeq + 2);
  expect(next.lastExecutionSequence).toBe(saved.lastExecutionSequence + 1);
});
it('can keep a restored paused ride as interrupted and prevents terminal restoration', async () => {
  const first = setup();
  await first.recording.start(header().prescription.workout, 200);
  first.advance(1000);
  await first.recording.flush();
  first.recording.dispose();
  const saved = await createRideStore(directory).read(header().id);
  const second = setup();
  second.advance(3600000);
  second.recording.restore(saved);
  second.recording.command('finish');
  await second.recording.flush();
  const ended = await second.store.read(header().id);
  expect(ended).toMatchObject({
    outcome: 'interrupted',
    recoverable: false,
    activeMs: 1000,
  });
  expect(() => recoveryPacket(ended)).toThrow('ended');
});
it('pauses on a save failure and retries retained events before explicit resume', async () => {
  const store = createRideStore(directory);
  const append = vi.fn(store.append);
  const { recording, player, advance } = setup({
    ...store,
    append,
    exportFit: async () => ({ cancelled: false }),
  });
  await recording.start(header().prescription.workout, 200);
  advance(1000);
  append.mockRejectedValueOnce(new Error('Synthetic disk full'));
  await expect(recording.flush()).rejects.toThrow('disk full');
  await Promise.resolve();
  expect(player.getSnapshot()?.status).toBe('paused');
  expect(recording.getSnapshot().error).toBe('Synthetic disk full');
  expect(() => recording.command('resume')).toThrow('needs to finish saving');
  await recording.retry();
  recording.command('resume');
  advance(1000);
  await recording.flush();
  expect((await store.read(header().id)).activeMs).toBe(2000);
});
it('retries ride creation after startup failure without replacing the workout', async () => {
  const store = createRideStore(directory);
  const create = vi.fn(store.create);
  create.mockRejectedValueOnce(new Error('Synthetic ride creation failure'));
  const { recording, player, setTime } = setup({
    ...store,
    create,
    exportFit: async () => ({ cancelled: false }),
  });
  const rideId = header().id;

  await expect(
    recording.start(header().prescription.workout, 200),
  ).rejects.toThrow('Synthetic ride creation failure');
  expect(player.getSnapshot()).toMatchObject({ id: rideId, status: 'paused' });
  expect(recording.getSnapshot().error).toBe('Synthetic ride creation failure');
  expect(await store.list()).toMatchObject({ rides: [], errors: [] });

  await recording.retry();
  expect(create).toHaveBeenCalledTimes(2);
  expect(await store.list()).toMatchObject({
    rides: [expect.objectContaining({ id: rideId, status: 'paused' })],
    errors: [],
  });

  recording.command('resume');
  setTime(11000);
  player.tick();
  await recording.flush();
  const rides = await store.list();
  expect(rides.rides).toHaveLength(1);
  expect(rides.rides[0]).toMatchObject({
    id: rideId,
    status: 'recording',
    activeMs: 1000,
  });
});
it('records a wall-clock discontinuity as paused without backdating below prior saves', async () => {
  const { recording, player, store, advance } = setup();
  await recording.start(header().prescription.workout, 200);
  advance(1000);
  await recording.flush();
  advance(1000, -60000);
  expect(player.getSnapshot()?.pauseReason).toBe('clock-gap');
  await recording.flush();
  const saved = await store.read(header().id);
  expect(saved.activeMs).toBe(1000);
  expect(saved.lastRecordedAt).toBe(epoch + 1000);
});

it('retries the exact ambiguous batch before newer events that arrived in flight', async () => {
  const store = createRideStore(directory);
  let rejectAcknowledgement: (() => void) | undefined;
  let committed: (() => void) | undefined;
  const didCommit = new Promise<void>((resolve) => {
    committed = resolve;
  });
  let fail = false;
  const append = vi.fn(async (id, events) => {
    const saved = await store.append(id, events);
    if (fail) {
      fail = false;
      committed?.();
      await new Promise<void>((_resolve, reject) => {
        rejectAcknowledgement = () =>
          reject(new Error('Synthetic lost acknowledgement'));
      });
    }
    return saved;
  });
  const { recording, player, advance } = setup({
    ...store,
    append,
    exportFit: async () => ({ cancelled: false }),
  });
  await recording.start(header().prescription.workout, 200);
  advance(1000);
  fail = true;
  const flight = recording.flush();
  await didCommit;
  advance(1000);
  rejectAcknowledgement?.();
  await expect(flight).rejects.toThrow('lost acknowledgement');
  await recording.retry();
  expect(append.mock.calls[1]).toEqual(append.mock.calls[2]);
  expect(player.getSnapshot()?.status).toBe('paused');
  expect(await store.read(header().id)).toMatchObject({
    activeMs: 2000,
    status: 'paused',
  });
  recording.command('resume');
  advance(1000);
  await recording.flush();
  expect((await store.read(header().id)).activeMs).toBe(3000);
});

it('keeps restored paused skips paused until an explicit resume', async () => {
  const first = setup();
  await first.recording.start(header().prescription.workout, 200);
  first.advance(1000);
  await first.recording.flush();
  first.recording.dispose();
  const saved = await createRideStore(directory).read(header().id);
  const second = setup();
  second.advance(3600000);
  second.recording.restore(saved);
  second.advance(10000);
  second.recording.command('skip');
  await second.recording.flush();
  expect(second.player.getSnapshot()?.status).toBe('paused');
  expect(await second.store.read(header().id)).toMatchObject({
    status: 'paused',
    intervalIndex: 1,
    activeMs: 1000,
    elapsedMs: 1000,
  });
  second.recording.command('resume');
  second.advance(1000);
  await second.recording.flush();
  expect(await second.store.read(header().id)).toMatchObject({
    activeMs: 2000,
    status: 'recording',
  });
});
