import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  BrowserWindow,
  Dialog,
  IpcMain,
  IpcMainInvokeEvent,
} from 'electron';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import FitParser from 'fit-file-parser';
import { registerRideIPC } from '../../electron/recording/ipc.mjs';
import { header, sample } from './fixtures.test-helper';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'dropped-ride-ipc-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

it('guards every IPC route and keeps file paths inside the native save dialog', async () => {
  const handlers = new Map<
    string,
    (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>
  >();
  const handle = vi.fn<IpcMain['handle']>((name, listener) => {
    handlers.set(name, async (event, ...args) => listener(event, ...args));
  });
  const selected = path.join(directory, 'synthetic.fit');
  const showSaveDialog = vi
    .fn()
    .mockResolvedValue({ canceled: false, filePath: selected });
  const upload = vi.fn(async (_fit: Uint8Array, _name: string) => ({
    id: 42,
    status: 'processing',
  }));
  const ride = header();
  ride.prescription.workout.blocks = [ride.prescription.workout.blocks[0]];
  const trusted = {} as IpcMainInvokeEvent;
  const untrusted = {} as IpcMainInvokeEvent;
  const window = {} as BrowserWindow;
  registerRideIPC({
    ipcMain: { handle } as Pick<IpcMain, 'handle'> as IpcMain,
    dialog: { showSaveDialog } as Pick<Dialog, 'showSaveDialog'> as Dialog,
    trustedSender: (event) => event === trusted,
    getWindow: () => window,
    userData: directory,
    strava: { enabled: true, upload },
  });
  for (const listener of handlers.values())
    await expect(listener(untrusted, header().id)).rejects.toThrow('Untrusted');
  await handlers.get('rides:create')!(trusted, ride);
  await handlers.get('rides:append')!(trusted, header().id, [sample()]);
  await expect(
    handlers.get('rides:read')!(trusted, '../rider-state.json'),
  ).rejects.toThrow();
  await expect(
    handlers.get('rides:create')!(trusted, 'x'.repeat(256001)),
  ).rejects.toThrow('too large');
  expect(await handlers.get('rides:export-fit')!(trusted, header().id)).toEqual(
    { cancelled: false },
  );
  expect(await handlers.get('rides:strava-enabled')!(trusted)).toBe(true);
  await expect(
    handlers.get('rides:upload-strava')!(trusted, header().id),
  ).rejects.toThrow('Only completed rides');
  await handlers.get('rides:append')!(trusted, header().id, [
    {
      seq: 2,
      at: header().startedAt + 60000,
      elapsedMs: 60000,
      activeMs: 60000,
      type: 'sample',
      power: {
        status: 'fresh',
        value: 150,
        observedAt: header().startedAt + 60000,
      },
      cadence: { status: 'missing', value: null, observedAt: null },
      heartRate: { status: 'missing', value: null, observedAt: null },
    },
  ]);
  await handlers.get('rides:append')!(trusted, header().id, [
    {
      seq: 3,
      at: header().startedAt + 60000,
      elapsedMs: 60000,
      activeMs: 60000,
      type: 'interval-end',
      index: 0,
      outcome: 'completed',
    },
    {
      seq: 4,
      at: header().startedAt + 60000,
      elapsedMs: 60000,
      activeMs: 60000,
      type: 'finish',
      outcome: 'completed',
    },
  ]);
  expect(
    await handlers.get('rides:upload-strava')!(trusted, header().id),
  ).toEqual({ id: 42, status: 'processing' });
  expect(upload).toHaveBeenCalledWith(
    expect.any(Uint8Array),
    'Synthetic interval ride',
  );
  const uploadFit = await new FitParser({
    force: false,
    strict: true,
  }).parseAsync(Buffer.from(upload.mock.calls[0][0]));
  expect(uploadFit.records?.[0].power).toBe(150);
  expect(showSaveDialog).toHaveBeenCalledWith(
    window,
    expect.objectContaining({
      filters: [{ name: 'FIT activity', extensions: ['fit'] }],
    }),
  );
  const fit = await new FitParser({ force: false, strict: true }).parseAsync(
    await readFile(selected),
  );
  expect(fit.records?.[0].power).toBe(150);
  showSaveDialog.mockResolvedValueOnce({ canceled: true });
  expect(await handlers.get('rides:export-fit')!(trusted, header().id)).toEqual(
    { cancelled: true },
  );
});
