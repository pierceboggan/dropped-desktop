import * as fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRideStore } from './store.mjs';
import { encodeRideFit } from './fit.mjs';
import { rideIdSchema } from './model.mjs';

export function registerRideIPC({
  ipcMain,
  dialog,
  trustedSender,
  getWindow,
  userData,
  strava,
}) {
  const store = createRideStore(path.join(userData, 'rides', 'v1'));
  function handle(channel, operation) {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!trustedSender(event)) throw new Error('Untrusted request.');
      if (JSON.stringify(args).length > 256_000)
        throw new Error('Ride request is too large.');
      return operation(...args);
    });
  }
  handle('rides:create', (header) => store.create(header));
  handle('rides:append', (id, events) => store.append(id, events));
  handle('rides:read', (id) => store.read(id));
  handle('rides:strava-enabled', () => strava.enabled);
  handle('rides:upload-strava', async (input) => {
    const id = rideIdSchema.parse(input);
    const ride = await store.read(id);
    if (ride.outcome !== 'completed')
      throw new Error('Only completed rides can be uploaded to Strava.');
    const name = ride.prescription.workout.name
      .replace(/[^a-zA-Z0-9 _-]+/g, '')
      .trim()
      .slice(0, 60);
    return strava.upload(
      await encodeRideFit(store, id),
      name || 'Dropped ride',
    );
  });
  handle('rides:list', () => store.list());
  handle('rides:export-fit', async (input) => {
    const id = rideIdSchema.parse(input);
    const ride = await store.read(id);
    const name = ride.prescription.workout.name
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .slice(0, 60);
    const selection = await dialog.showSaveDialog(getWindow(), {
      title: 'Export ride as FIT',
      defaultPath: `${name}-${new Date(ride.startedAt).toISOString().slice(0, 10)}.fit`,
      filters: [{ name: 'FIT activity', extensions: ['fit'] }],
    });
    if (selection.canceled || !selection.filePath) return { cancelled: true };
    const data = await encodeRideFit(store, id);
    const temporary = path.join(
      path.dirname(selection.filePath),
      `.${path.basename(selection.filePath)}.${randomUUID()}.tmp`,
    );
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await fs.rename(temporary, selection.filePath);
    } catch (error) {
      await fs.unlink(temporary);
      throw error;
    }
    return { cancelled: false };
  });
  return store;
}
