import { afterEach, expect, it, vi } from 'vitest';
import { applyEvent, initialSummary } from '../../electron/recording/model.mjs';
import { RideRecorder } from './recorder';
import { header, sample } from './fixtures.test-helper';
import type { RideAPI, RideEvent } from './types';

const recorders: RideRecorder[] = [];
afterEach(() => {
  recorders.forEach((recorder) => recorder.dispose());
  recorders.length = 0;
  vi.useRealTimers();
});
function api() {
  let state = initialSummary(header());
  return {
    create: vi.fn(async () => state),
    append: vi.fn(async (_id: string, events: RideEvent[]) => {
      for (const event of events) state = applyEvent(state, event);
      return state;
    }),
    read: vi.fn(async () => state),
    list: vi.fn(async () => ({ rides: [state], errors: [] })),
    exportFit: vi.fn(async () => ({ cancelled: false })),
    stravaEnabled: vi.fn(async () => false),
    uploadStrava: vi.fn(async () => ({ id: 1, status: 'processing' })),
  } satisfies RideAPI;
}
it('flushes at five seconds and clears the acknowledged batch', async () => {
  vi.useFakeTimers();
  const bridge = api();
  const recorder = await RideRecorder.start(bridge, header());
  recorders.push(recorder);
  recorder.enqueue(sample());
  await vi.advanceTimersByTimeAsync(4999);
  expect(bridge.append).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(bridge.append).toHaveBeenCalledTimes(1);
  expect(recorder.getSnapshot()).toMatchObject({ pending: 0, error: null });
});
it('keeps failed batches intact for explicit retry and surfaces the failure', async () => {
  const bridge = api();
  bridge.append.mockRejectedValueOnce(new Error('Synthetic disk full'));
  const recorder = await RideRecorder.start(bridge, header());
  recorders.push(recorder);
  recorder.enqueue(sample());
  await expect(recorder.flush()).rejects.toThrow('disk full');
  expect(recorder.getSnapshot()).toMatchObject({
    pending: 1,
    error: 'Synthetic disk full',
  });
  expect(() => recorder.enqueue(sample(2, 2000))).toThrow(
    'paused until saving',
  );
  await recorder.flush();
  expect(recorder.getSnapshot()).toMatchObject({ pending: 0, error: null });
  expect(bridge.append.mock.calls[0]).toEqual(bridge.append.mock.calls[1]);
});
it('bounds all pending and in-flight events even when the disk stalls', async () => {
  const bridge = api();
  let release: (() => void) | undefined;
  bridge.append.mockImplementationOnce(async (_id, events) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return events.reduce(applyEvent, initialSummary(header()));
  });
  const recorder = await RideRecorder.start(bridge, header());
  recorders.push(recorder);
  for (let seq = 1; seq <= 30; seq++) recorder.enqueue(sample(seq, seq * 1000));
  expect(() => recorder.enqueue(sample(31, 31000))).toThrow('buffer is full');
  expect(recorder.getSnapshot().pending).toBe(30);
  release?.();
  await recorder.flush();
  expect(recorder.getSnapshot().pending).toBe(0);
});
