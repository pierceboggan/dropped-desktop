import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import FitParser from 'fit-file-parser';
import { defaultProfile, generatePlan, stateSchema } from '../src/domain';
import { epoch, header, sample } from '../src/recording/fixtures.test-helper';

let app: ElectronApplication;
let page: Page;
let dataDir: string;
const seed = () =>
  generatePlan(
    { ...defaultProfile, name: 'Synthetic rider', ftp: 220 },
    '2026-11-09',
  );

async function launch() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        !['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'DROPPED_DEV_URL'].includes(
          entry[0],
        ),
    ),
  );
  app = await _electron.launch({
    executablePath: process.env.DROPPED_EXECUTABLE,
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      ...(process.env.DROPPED_EXECUTABLE ? [] : ['.']),
    ],
    env: { ...env, DROPPED_DATA_DIR: dataDir, DROPPED_BACKGROUND_TESTS: '1' },
  });
  page = await app.firstWindow();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
}
test.beforeEach(async () => {
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(path.resolve('.desktop-test-data', 'persistence-'));
});
test.afterEach(async () => {
  if (app) await app.close();
  await rm(dataDir, { recursive: true, force: true });
});

test('production migration preserves v1 bytes until a profile save and rejects legacy writes', async () => {
  const { profile, sessions, planStart } = seed();
  sessions[0].notes = 'Preserve this synthetic note.';
  const legacy = { version: 1, profile, sessions, planStart };
  const original = JSON.stringify(legacy, null, 2);
  const statePath = path.join(dataDir, 'rider-state.json');
  await writeFile(statePath, original);
  await launch();
  expect(await readFile(statePath, 'utf8')).toBe(original);
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+3' : 'Control+3',
  );
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  await page.getByLabel('What should we call you?').fill('Synthetic update');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Synthetic update', exact: true }),
  ).toBeVisible();
  const saved = await readFile(statePath, 'utf8');
  expect(JSON.parse(saved)).toEqual({
    ...stateSchema.parse(legacy),
    profile: { ...profile, name: 'Synthetic update' },
  });
  const rejection = await page.evaluate(async (legacy) => {
    try {
      await window.dropped!.write(legacy);
      return 'accepted';
    } catch (error) {
      return String(error);
    }
  }, original);
  expect(rejection).toContain('Unsupported rider data');
  expect(await readFile(statePath, 'utf8')).toBe(saved);
  await app.close();
  await launch();
  expect(await page.evaluate(() => window.dropped!.read())).toBe(saved);
});

test('production ride bridge persists exact batches across restart and exports decoded FIT', async () => {
  await writeFile(
    path.join(dataDir, 'rider-state.json'),
    JSON.stringify(seed()),
  );
  await launch();
  const initial = header();
  await page.evaluate((value) => window.dropped!.rides.create(value), initial);
  const events = [sample(1, 1000), sample(2, 2000, 0)];
  await page.evaluate(
    ({ id, events }) => window.dropped!.rides.append(id, events),
    { id: initial.id, events },
  );
  await app.close();
  await launch();
  const recovered = await page.evaluate(
    (id) => window.dropped!.rides.read(id),
    initial.id,
  );
  expect(recovered).toMatchObject({
    recoverable: true,
    activeMs: 2000,
    lastSeq: 2,
  });
  const duplicate = await page.evaluate(
    ({ id, events }) => window.dropped!.rides.append(id, events),
    { id: initial.id, events },
  );
  expect(duplicate.lastSeq).toBe(2);
  await page.evaluate(
    ({ id, at }) =>
      window.dropped!.rides.append(id, [
        {
          seq: 3,
          at,
          activeMs: 2000,
          elapsedMs: 2000,
          type: 'finish',
          outcome: 'interrupted',
        },
      ]),
    { id: initial.id, at: epoch + 2000 },
  );
  const destination = path.join(dataDir, 'synthetic.fit');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, destination);
  expect(
    await page.evaluate(
      (id) => window.dropped!.rides.exportFit(id),
      initial.id,
    ),
  ).toEqual({ cancelled: false });
  const fit = await new FitParser({ force: false, strict: true }).parseAsync(
    await readFile(destination),
  );
  expect(fit.records?.map((record) => record.power)).toEqual([150, 0]);
  expect(fit.sessions?.[0].total_timer_time).toBe(2);
  expect(fit.laps?.[0].total_timer_time).toBe(2);
  await app.close();
  await launch();
  expect(
    await page.evaluate((id) => window.dropped!.rides.read(id), initial.id),
  ).toMatchObject({
    recoverable: false,
    outcome: 'interrupted',
    lastSeq: 3,
  });
});

test('production ride IPC rejects untrusted windows and malformed or oversized requests', async () => {
  await writeFile(
    path.join(dataDir, 'rider-state.json'),
    JSON.stringify(seed()),
  );
  await launch();
  const blocked = await app.evaluate(async ({ BrowserWindow, app }) => {
    const nodePath = process.getBuiltinModule('path');
    const window = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: nodePath.join(app.getAppPath(), 'electron/preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    try {
      await window.loadURL(
        'data:text/html,<title>Untrusted recording fixture</title>',
      );
      return await window.webContents.executeJavaScript(
        'window.dropped.rides.list().then(() => "allowed").catch(() => "blocked")',
      );
    } finally {
      window.destroy();
    }
  });
  expect(blocked).toBe('blocked');
  const results = await page.evaluate(async (valid) => {
    const attempts = [
      () => window.dropped!.rides.read('../rider-state.json'),
      () => window.dropped!.rides.append(valid.id, []),
      () =>
        window.dropped!.rides.create({
          ...valid,
          prescription: {
            ...valid.prescription,
            workout: {
              ...valid.prescription.workout,
              description: 'x'.repeat(256_001),
            },
          },
        }),
    ];
    return Promise.all(
      attempts.map(async (attempt) => {
        try {
          await attempt();
          return 'accepted';
        } catch {
          return 'blocked';
        }
      }),
    );
  }, header());
  expect(results).toEqual(['blocked', 'blocked', 'blocked']);
  expect(await page.evaluate(() => window.dropped!.rides.list())).toEqual({
    rides: [],
    errors: [],
  });
});
