import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import {
  dateKey,
  defaultProfile,
  generatePlan,
  monday,
  type RiderState,
} from '../src/domain';
import {
  snapshotWorkout,
  type PersonalWorkout,
} from '../src/personal-workouts';
import { installSyntheticBluetooth } from './bluetooth-fixture';

let app: ElectronApplication;
let page: Page;
let dataDir: string;
let seed: RiderState;
const failures: string[] = [];
const prescription: PersonalWorkout = {
  id: 'personal-987f228d-2f96-4704-886f-3351b7a29b74',
  revision: 1,
  origin: { kind: 'zwo' },
  name: 'Simulated five-minute ride',
  category: 'endurance',
  description: 'Synthetic measurements only.',
  cue: 'Isolated test workout.',
  blocks: [
    { label: 'Ease in', minutes: 1, intensity: 45 },
    { label: 'Steady endurance', minutes: 3, intensity: 65 },
    { label: 'Cool down', minutes: 1, intensity: 40 },
  ],
};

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
  page.on('pageerror', (error) => failures.push(error.message));
  const clockStart = Date.now();
  await page.clock.install({ time: clockStart });
  await page.clock.pauseAt(clockStart + 60_000);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
}
async function startScheduled() {
  await page
    .getByRole('button', { name: /Simulated five-minute ride.*Scheduled ride/ })
    .click();
  await page
    .getByRole('button', { name: 'Start workout', exact: true })
    .click();
  await expect(
    page.getByRole('region', { name: 'Workout player', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
}
async function savedRide() {
  return page.evaluate(
    async () => (await window.dropped!.rides.list()).rides[0],
  );
}
test.beforeEach(async () => {
  failures.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(
    path.resolve('.desktop-test-data', 'player-production-'),
  );
  seed = generatePlan({
    ...defaultProfile,
    name: 'Synthetic player',
    ftp: 220,
    availability: [60, 60, 60, 60, 60, 60, 60],
  });
  seed.planStart = monday(dateKey(new Date()));
  seed.personalWorkouts = [structuredClone(prescription)];
  seed.sessions = [
    {
      id: 'synthetic-scheduled-ride',
      date: seed.planStart,
      workoutId: prescription.id,
      workoutSnapshot: snapshotWorkout(prescription),
      notes: 'Preserve this original scheduled prescription.',
      source: 'manual',
    },
  ];
  await writeFile(path.join(dataDir, 'rider-state.json'), JSON.stringify(seed));
});
test.afterEach(async ({}, info) => {
  if (page && !page.isClosed() && info.status !== info.expectedStatus)
    await page.screenshot({ path: info.outputPath('failure.png') });
  if (app) await app.close();
  await rm(dataDir, { recursive: true, force: true });
  expect(failures).toEqual([]);
});

test('production player preserves snapshots, counts actual work through navigation and saves partial results', async () => {
  await launch();
  await startScheduled();
  await expect(page.getByLabel('Actual power unavailable')).toBeVisible();
  await page.clock.runFor(2250);
  await page.getByRole('heading', { name: prescription.name }).focus();
  await page.keyboard.press('Space');
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true }),
  ).toBeVisible();
  const remaining = await page.getByRole('timer').textContent();
  await page.clock.runFor(10_000);
  await expect(page.getByRole('timer')).toHaveText(remaining!);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page
    .getByRole('button', { name: /Rider profile/ })
    .first()
    .click();
  await expect(
    page.getByRole('button', { name: 'Return to workout' }),
  ).toBeVisible();
  await page.clock.runFor(3000);
  await page.getByRole('button', { name: 'Return to workout' }).click();
  await page
    .getByRole('button', { name: 'Skip interval', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Steady endurance', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Finish ride', exact: true }).click();
  await page
    .getByRole('button', { name: 'Finish ride now', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Workout ended early' }),
  ).toBeVisible();
  await expect
    .poll(async () => (await savedRide()).outcome)
    .toBe('interrupted');
  const ride = await savedRide();
  expect(ride.activeMs).toBeGreaterThanOrEqual(5000);
  expect(ride.activeMs).toBeLessThan(8000);
  expect(ride.intervals.map((interval) => interval.outcome)).toEqual([
    'skipped',
    'aborted',
    'not-started',
  ]);
  expect(ride.plannedSessionId).toBe(seed.sessions[0].id);
  expect(ride.prescription.workout).toEqual(seed.sessions[0].workoutSnapshot);
  expect(ride.prescription.scheduled?.notes).toBe(seed.sessions[0].notes);
  expect(
    JSON.parse(await readFile(path.join(dataDir, 'rider-state.json'), 'utf8')),
  ).toEqual(seed);
});

test('production restart offers paused recovery and preserves saved position without reconnecting devices', async () => {
  seed.profile.ftp = null;
  await writeFile(path.join(dataDir, 'rider-state.json'), JSON.stringify(seed));
  await launch();
  await startScheduled();
  await expect(
    page.getByText('Set FTP in your profile for watts'),
  ).toBeVisible();
  await page.clock.runFor(6250);
  await expect
    .poll(async () => (await savedRide()).activeMs)
    .toBeGreaterThanOrEqual(4000);
  const durable = await savedRide();
  await app.close();
  await launch();
  await page.getByRole('button', { name: 'Ride history', exact: true }).click();
  await page.locator('.ride-history-card').first().click();
  await page.getByRole('button', { name: /Resume/ }).click();
  await expect(
    page.getByText(/Restored at the last saved position/),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Actual power unavailable')).toBeVisible();
  const remaining = await page.getByRole('timer').textContent();
  await page.clock.runFor(60_000);
  await expect(page.getByRole('timer')).toHaveText(remaining!);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.runFor(1250);
  await page
    .getByRole('button', { name: 'Cancel workout', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Cancel workout now', exact: true })
    .click();
  await expect
    .poll(async () => (await savedRide()).outcome)
    .toBe('interrupted');
  const restored = await savedRide();
  expect(restored.id).toBe(durable.id);
  expect(restored.activeMs).toBeGreaterThanOrEqual(durable.activeMs + 1000);
  expect(restored.activeMs).toBeLessThan(durable.activeMs + 3000);
  expect(restored.lastExecutionSequence).toBeGreaterThan(
    durable.lastExecutionSequence,
  );
});

test('production save failure pauses the player and explicit retry preserves the durable recording', async () => {
  await launch();
  await startScheduled();
  await page.clock.runFor(1250);
  const ride = await savedRide();
  const journal = path.join(dataDir, 'rides', 'v1', `${ride.id}.jsonl`);
  const backup = `${journal}.held`;
  await rename(journal, backup);
  await mkdir(journal);
  try {
    await page.clock.runFor(5000);
    await expect(page.getByText(/Recording paused:/)).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Resume', exact: true }),
    ).toBeVisible();
    const remaining = await page.getByRole('timer').textContent();
    await page.clock.runFor(10_000);
    await expect(page.getByRole('timer')).toHaveText(remaining!);
  } finally {
    await rm(journal, { recursive: true });
    await rename(backup, journal);
  }
  await page.getByRole('button', { name: 'Retry recording save' }).click();
  await expect(page.getByText(/Recording paused:/)).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Cancel workout', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Cancel workout now', exact: true })
    .click();
  await expect
    .poll(async () => (await savedRide()).outcome)
    .toBe('interrupted');
  expect((await savedRide()).id).toBe(ride.id);
});

test('production player consumes selected synthetic readings with accessible desktop proof and zero trainer writes', async ({}, info) => {
  await launch();
  await page.clock.resume();
  await page.exposeFunction(
    'testRequestBluetooth',
    (devices: { deviceId: string; deviceName: string }[]) =>
      app.evaluate(
        ({ BrowserWindow }, devices) =>
          new Promise<string>((resolve) => {
            BrowserWindow.getAllWindows()[0].webContents.emit(
              'select-bluetooth-device',
              { preventDefault() {} },
              devices,
              resolve,
            );
          }),
        devices,
      ),
  );
  await page.addInitScript(installSyntheticBluetooth);
  await page.reload();
  await page.getByRole('button', { name: /^Devices/ }).click();
  for (const [role, name] of [
    ['Trainer', 'Simulated KICKR'],
    ['Heart-rate source', 'Simulated Garmin HRM'],
  ]) {
    const region = page.getByRole('region', { name: role, exact: true });
    await region.getByRole('button', { name: /Find|Change|Retry/ }).click();
    await page.getByRole('radio', { name, exact: false }).check();
    await page.getByRole('button', { name: 'Connect selected device' }).click();
    await expect(region.getByRole('status')).toHaveText('Connected');
  }
  await page.getByRole('button', { name: /^Calendar/ }).click();
  await startScheduled();
  await page.evaluate(() => {
    window.testBluetooth.send('cp', [0, 0, 143, 0]);
    window.testBluetooth.send('csc', [2, 1, 0, 0, 4]);
    window.testBluetooth.send('csc', [2, 2, 0, 0, 8]);
    window.testBluetooth.send('hr', [6, 132]);
    const note = document.createElement('p');
    note.className = 'player-notice';
    note.setAttribute('role', 'note');
    note.textContent = 'SIMULATED MEASUREMENTS · Isolated production-app test';
    document.querySelector('.player-heading')!.after(note);
  });
  await expect(
    page.locator('.player-metric').filter({ hasText: 'Actual power' }),
  ).toContainText('143');
  await expect(
    page.locator('.player-metric').filter({ hasText: 'Heart rate' }),
  ).toContainText('132');
  for (const [width, height] of [
    [1440, 960],
    [900, 650],
  ]) {
    await page.setViewportSize({ width, height });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const output = info.outputPath(`production-player-${width}.png`);
    await page.screenshot({ path: output });
    await info.attach(`production-player-${width}`, {
      path: output,
      contentType: 'image/png',
    });
    if (process.env.DROPPED_EVIDENCE_DIR) {
      await mkdir(process.env.DROPPED_EVIDENCE_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(
          process.env.DROPPED_EVIDENCE_DIR,
          `production-player-${width}.png`,
        ),
      });
    }
    const result = await new AxeBuilder({ page })
      .setLegacyMode(true)
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      result.violations.map(({ id, nodes }) => ({
        id,
        targets: nodes.map((node) => node.target),
      })),
    ).toEqual([]);
  }
  await page.clock.runFor(5250);
  await expect(page.getByLabel('Actual power unavailable')).toBeVisible();
  await expect(page.getByText('Reading stale', { exact: true })).toHaveCount(3);
  expect(await page.evaluate(() => window.testBluetooth.writes)).toEqual([]);
});

test('production history protects an ended ride while its final recording batch awaits retry', async () => {
  await launch();
  await startScheduled();
  await page.clock.runFor(2250);
  const ride = await savedRide();
  const journal = path.join(dataDir, 'rides', 'v1', `${ride.id}.jsonl`);
  const backup = `${journal}.held`;
  await rename(journal, backup);
  await mkdir(journal);
  try {
    await page
      .getByRole('button', { name: 'Finish ride', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Finish ride now', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Workout ended early' }),
    ).toBeVisible();
    await expect(page.getByText(/Recording paused:/)).toBeVisible();
  } finally {
    await rm(journal, { recursive: true });
    await rename(backup, journal);
  }
  await page.getByRole('button', { name: 'Ride history', exact: true }).click();
  await page.locator('.ride-history-card').first().click();
  await expect(
    page.getByRole('button', { name: 'Keep as interrupted' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Resume saved ride' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry recording save' }).click();
  await expect(page.getByText(/Recording paused:/)).toHaveCount(0);
  await expect
    .poll(async () => (await savedRide()).outcome)
    .toBe('interrupted');
  const saved = await savedRide();
  expect(saved.id).toBe(ride.id);
  expect(saved.activeMs).toBeGreaterThanOrEqual(2000);
  expect(saved.intervals[0].outcome).toBe('aborted');
});
