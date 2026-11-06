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
  const trusted = {} as IpcMainInvokeEvent;
  const untrusted = {} as IpcMainInvokeEvent;
  const window = {} as BrowserWindow;
  registerRideIPC({
    ipcMain: { handle } as Pick<IpcMain, 'handle'> as IpcMain,
    dialog: { showSaveDialog } as Pick<Dialog, 'showSaveDialog'> as Dialog,
    trustedSender: (event) => event === trusted,
    getWindow: () => window,
    userData: directory,
  });
  for (const listener of handlers.values())
    await expect(listener(untrusted, header().id)).rejects.toThrow('Untrusted');
  await handlers.get('rides:create')!(trusted, header());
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
