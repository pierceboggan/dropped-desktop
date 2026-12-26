import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FitParser from 'fit-file-parser';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRideStore } from '../../electron/recording/store.mjs';
import { encodeRideFit } from '../../electron/recording/fit.mjs';
import {
  authorizeWithLoopback,
  createStravaExport,
} from '../../electron/recording/strava.mjs';
import { epoch, header, sample } from './fixtures.test-helper';

const { openMock } = vi.hoisted(() => ({ openMock: vi.fn() }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  openMock.mockImplementation(actual.open);
  return { ...actual, open: openMock };
});

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'dropped-strava-test-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

it('verifies the one-time authorization callback state on loopback', async () => {
  const openExternal = vi.fn(async (value: string) => {
    const authorization = new URL(value);
    const callback = new URL(authorization.searchParams.get('redirect_uri')!);
    callback.searchParams.set('code', 'one-time-code');
    callback.searchParams.set(
      'state',
      authorization.searchParams.get('state')!,
    );
    const response = await fetch(callback);
    expect(response.status).toBe(200);
    await response.text();
  });
  const result = await authorizeWithLoopback({
    clientId: 'client',
    openExternal,
  });
  expect(result).toMatchObject({ code: 'one-time-code' });
  expect(openExternal).toHaveBeenCalledOnce();
});

it('keeps waiting after a callback with a mismatched state', async () => {
  const openExternal = vi.fn(async (value: string) => {
    const authorization = new URL(value);
    const callback = new URL(authorization.searchParams.get('redirect_uri')!);
    callback.searchParams.set('code', 'one-time-code');
    callback.searchParams.set('state', 'unexpected-state');
    const invalidResponse = await fetch(callback);
    expect(invalidResponse.status).toBe(400);

    callback.searchParams.set(
      'state',
      authorization.searchParams.get('state')!,
    );
    const validResponse = await fetch(callback);
    expect(validResponse.status).toBe(200);
    await validResponse.text();
  });

  const result = await authorizeWithLoopback({
    clientId: 'client',
    openExternal,
  });
  expect(result).toMatchObject({ code: 'one-time-code' });
  expect(openExternal).toHaveBeenCalledOnce();
});

it('keeps Strava export disabled unless explicitly enabled with credentials', async () => {
  const strava = createStravaExport({
    clientId: 'client',
    clientSecret: 'secret',
    tokenPath: path.join(directory, 'strava-auth.json'),
  });
  expect(strava.enabled).toBe(false);
  await expect(strava.upload(new Uint8Array(), 'Test ride')).rejects.toThrow(
    'not enabled',
  );
  expect(
    createStravaExport({
      enabled: true,
      clientId: 'client',
      tokenPath: path.join(directory, 'strava-auth.json'),
    }).enabled,
  ).toBe(false);
});

it('uploads a generated completed-ride FIT file and stores OAuth tokens privately', async () => {
  const rideStore = createRideStore(path.join(directory, 'rides'));
  const ride = header();
  ride.prescription.workout.blocks = [ride.prescription.workout.blocks[0]];
  await rideStore.create(ride);
  await rideStore.append(header().id, [
    sample(1, 60000),
    {
      seq: 2,
      at: epoch + 60000,
      elapsedMs: 60000,
      activeMs: 60000,
      type: 'interval-end',
      index: 0,
      outcome: 'completed',
    },
    {
      seq: 3,
      at: epoch + 60000,
      elapsedMs: 60000,
      activeMs: 60000,
      type: 'finish',
      outcome: 'completed',
    },
  ]);
  const tokenPath = path.join(directory, 'private', 'strava-auth.json');
  const authorize = vi.fn(async () => ({
    code: 'authorization-code',
    redirectUri: 'http://127.0.0.1:1234/callback',
  }));
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: 'access',
          refresh_token: 'refresh',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          athlete: { id: 123, username: 'strava-athlete' },
        }),
        { status: 200 },
      ),
    )
    .mockImplementationOnce(async (_input, init) => {
      const body = init?.body as FormData;
      const file = body.get('file') as File;
      const decoded = await new FitParser({
        force: false,
        strict: true,
      }).parseAsync(Buffer.from(await file.arrayBuffer()));
      expect(file.name).toBe('Synthetic interval ride.fit');
      expect(body.get('data_type')).toBe('fit');
      expect(decoded.records?.[0].power).toBe(150);
      return new Response(JSON.stringify({ id: 77, status: 'processing' }), {
        status: 201,
      });
    });
  const strava = createStravaExport({
    enabled: true,
    clientId: 'client',
    clientSecret: 'secret',
    tokenPath,
    authorize,
    fetchImpl,
  });
  const result = await strava.upload(
    await encodeRideFit(rideStore, header().id),
    'Synthetic interval ride',
  );
  expect(result).toEqual({ id: 77, status: 'processing' });
  expect(authorize).toHaveBeenCalledWith(
    expect.objectContaining({ clientId: 'client' }),
  );
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(JSON.parse(await readFile(tokenPath, 'utf8'))).toEqual({
    access_token: 'access',
    refresh_token: 'refresh',
    expires_at: expect.any(Number),
  });
  expect((await stat(tokenPath)).mode & 0o777).toBe(0o600);
});

it('removes the temporary token file when syncing fails', async () => {
  const tokenPath = path.join(directory, 'private', 'strava-auth.json');
  const syncError = new Error('sync failed');
  const realOpen = openMock.getMockImplementation();
  if (!realOpen)
    throw new Error('The filesystem open implementation is missing.');
  openMock.mockImplementationOnce(async (...args) => {
    const handle = await realOpen(...args);
    vi.spyOn(handle, 'sync').mockRejectedValue(syncError);
    return handle;
  });
  const strava = createStravaExport({
    enabled: true,
    clientId: 'client',
    clientSecret: 'secret',
    tokenPath,
    authorize: async () => ({
      code: 'authorization-code',
      redirectUri: 'http://127.0.0.1:1234/callback',
    }),
    fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: 'access',
          refresh_token: 'refresh',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        }),
        { status: 200 },
      ),
    ),
  });

  await expect(strava.upload(new Uint8Array(), 'Test ride')).rejects.toBe(
    syncError,
  );
  expect(await readdir(path.dirname(tokenPath))).toEqual([]);
});
