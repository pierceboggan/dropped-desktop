import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  addDays,
  defaultProfile,
  duration,
  stateSchema,
  workoutById,
  type RiderState,
} from '../src/domain';
import { duplicateWorkout, snapshotWorkout } from '../src/personal-workouts';

let app: ElectronApplication | undefined;
let page: Page;
let dataDir: string;
const failures: string[] = [];
const legacySessions = [
  'endurance-30',
  'endurance-45',
  'endurance-60',
  'endurance-75',
  'endurance-90',
  'endurance-120',
  'tempo-45',
  'tempo-60',
  'recovery-30',
].map((workoutId, index) => ({
  id: `synthetic-legacy-${index}`,
  workoutId,
  date: addDays('2026-10-01', index),
  notes: `Original note ${index}`,
  source: 'manual' as const,
}));
const initial = {
  version: 1,
  profile: {
    ...defaultProfile,
    name: 'Synthetic rider',
    ftp: 220,
    weeklyHours: 15,
    availability: [120, 120, 120, 120, 120, 120, 120],
  },
  planStart: '2026-11-09',
  sessions: legacySessions,
};

test.beforeEach(async () => {
  failures.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(
    path.resolve('.desktop-test-data', 'personal-library-'),
  );
  await writeFile(
    path.join(dataDir, 'rider-state.json'),
    JSON.stringify(initial),
  );
  await launch();
});
test.afterEach(async ({}, info) => {
  if (app && page && !page.isClosed() && info.status !== info.expectedStatus)
    await capture(info, 'personal-library-failure');
  await app?.close();
  app = undefined;
  await rm(dataDir, { recursive: true, force: true });
  expect(failures).toEqual([]);
});
async function launch() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        !['ELECTRON_RUN_AS_NODE', 'DROPPED_DEV_URL', 'NODE_OPTIONS'].includes(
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
    env: { ...env, DROPPED_DATA_DIR: dataDir },
  });
  page = await app.firstWindow();
  page.on('pageerror', (error) => failures.push(error.message));
  await expect(page.locator('h1').first()).toBeVisible();
  await app.context().setOffline(true);
}
async function persisted(): Promise<RiderState> {
  return stateSchema.parse(
    JSON.parse(await readFile(path.join(dataDir, 'rider-state.json'), 'utf8')),
  );
}
async function library(query = '') {
  await page.getByRole('button', { name: /^Workout library/ }).click();
  await page.getByLabel('Search workouts').fill(query);
}
async function openWorkout(name: string) {
  await library(name);
  await page
    .locator('.library-card')
    .filter({ has: page.getByRole('heading', { name, exact: true }) })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
}
async function capture(info: TestInfo, name: string) {
  const screenshot = info.outputPath(`${name}.png`);
  await page.screenshot({ path: screenshot });
  await info.attach(name, { path: screenshot, contentType: 'image/png' });
  if (process.env.DROPPED_EVIDENCE_DIR) {
    await mkdir(process.env.DROPPED_EVIDENCE_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.DROPPED_EVIDENCE_DIR, `${name}.png`),
    });
  }
}

test('personal library persists edits, favorites and frozen calendar prescriptions offline', async ({}, info) => {
  await openWorkout('Rolling hills');
  await page.getByRole('button', { name: /Duplicate/ }).click();
  await page
    .getByLabel('Workout name', { exact: true })
    .fill('Synthetic short tempo');
  await page.getByLabel('Target minutes').fill('40');
  await page.getByRole('button', { name: 'Preview shortening' }).click();
  await expect(
    page.getByRole('region', { name: 'Shortening proposal' }),
  ).toContainText('45 minutes to 40 minutes');
  await expect(page.getByLabel('Interval 2 minutes')).toHaveValue('8');
  await page.getByRole('button', { name: 'Apply shortened intervals' }).click();
  await page.getByRole('button', { name: 'Save personal workout' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await openWorkout('Synthetic short tempo');
  await page.getByRole('button', { name: 'Add favorite' }).click();
  await expect
    .poll(async () => (await persisted()).favoriteWorkoutIds.length)
    .toBe(1);
  await page.getByRole('button', { name: 'Schedule this ride' }).click();
  await page.getByLabel('Ride date').fill('2026-11-10');
  await page.getByLabel('Notes').fill('Frozen original prescription');
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const scheduledState = await persisted();
  const personal = scheduledState.personalWorkouts[0];
  const scheduled = scheduledState.sessions.find(
    (session) => session.workoutId === personal.id,
  )!;
  expect(scheduled.workoutSnapshot?.revision).toBe(1);
  expect(duration(scheduled.workoutSnapshot!)).toBe(40);

  await openWorkout('Synthetic short tempo');
  await page.getByRole('button', { name: /Edit personal workout/ }).click();
  await page
    .getByLabel('Workout name', { exact: true })
    .fill('Synthetic longer tempo');
  await page.getByLabel('Interval 2 minutes').fill('15');
  await page.getByLabel('Interval 2 intensity').fill('87');
  await page.getByRole('button', { name: 'Save personal workout' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const changed = await persisted();
  expect(changed.personalWorkouts[0].revision).toBe(2);
  expect(
    changed.sessions.find((session) => session.id === scheduled.id),
  ).toEqual(scheduled);
  expect(
    changed.sessions.filter((session) =>
      session.id.startsWith('synthetic-legacy'),
    ),
  ).toEqual(legacySessions);
  expect(workoutById('tempo-45').blocks[1].minutes).toBe(8);
  await openWorkout('Synthetic longer tempo');
  await page.getByRole('button', { name: 'Schedule this ride' }).click();
  await page.getByLabel('Ride date').fill('2026-11-12');
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const second = (await persisted()).sessions.find(
    (session) =>
      session.workoutId === personal.id && session.id !== scheduled.id,
  )!;
  expect(second.workoutSnapshot?.revision).toBe(2);
  expect(duration(second.workoutSnapshot!)).toBe(49);

  await app!.close();
  app = undefined;
  await launch();
  await library();
  await page.getByRole('button', { name: /^Favorites/ }).click();
  await expect(page.locator('.library-card')).toHaveCount(1);
  await expect(page.locator('.library-card')).toContainText(
    'Synthetic longer tempo',
  );
  await capture(info, 'personal-favorites-offline');
  await page.getByRole('button', { name: /^Calendar/ }).click();
  await page
    .locator('.workout-tile')
    .filter({ hasText: 'Synthetic short tempo' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Synthetic short tempo',
  );
  await expect(page.locator('.workout-meta')).toContainText('40 min');
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await page
    .getByLabel('Notes')
    .fill('Changed note keeps the old prescription');
  await page.getByRole('button', { name: 'Save ride' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(
    (await persisted()).sessions.find((session) => session.id === scheduled.id)
      ?.workoutSnapshot,
  ).toEqual(scheduled.workoutSnapshot);
  await capture(info, 'personal-scheduled-snapshot');
  await openWorkout('Synthetic longer tempo');
  await page.getByRole('button', { name: 'Remove favorite' }).click();
  await expect
    .poll(async () => (await persisted()).favoriteWorkoutIds)
    .toEqual([]);
  await library();
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await expect(page.locator('.library-card')).toHaveCount(0);
  await page.getByRole('button', { name: 'Personal', exact: true }).click();
  await expect(page.locator('.library-card')).toHaveCount(1);
});

test('production ZWO import saves exact intervals after explicit review and survives restart', async ({}, info) => {
  await library();
  await page.getByRole('button', { name: /Import ZWO/ }).click();
  const upload = page.getByLabel('Choose a ZWO file (up to 128 KiB)');
  await upload.setInputFiles({
    name: 'unsafe.zwo',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<!DOCTYPE workout_file [<!ENTITY x SYSTEM "file:///test">]><workout_file/>',
    ),
  });
  await expect(page.getByRole('alert')).toContainText('forbidden');
  expect((await persisted()).personalWorkouts).toHaveLength(0);
  await upload.setInputFiles({
    name: 'synthetic.zwo',
    mimeType: 'application/xml',
    buffer:
      Buffer.from(`<workout_file><name>Synthetic imported repeats</name><sportType>bike</sportType>
      <description>&lt;img src=x onerror=alert(1)&gt;</description><workout>
      <Warmup Duration="300" PowerLow=".45" PowerHigh=".45"/>
      <IntervalsT Repeat="2" OnDuration="360" OffDuration="180" OnPower=".82" OffPower=".45"/>
      <Cooldown Duration="300" PowerLow=".4" PowerHigh=".4"/></workout></workout_file>`),
  });
  await page.getByRole('button', { name: 'Save personal workout' }).click();
  expect((await persisted()).personalWorkouts).toHaveLength(0);
  await page
    .getByLabel('I reviewed the import warnings and intervals.')
    .check();
  await page.getByRole('button', { name: 'Save personal workout' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = await persisted();
  expect(saved.sessions).toEqual(legacySessions);
  expect(
    saved.personalWorkouts[0].blocks.map(({ minutes, intensity }) => [
      minutes,
      intensity,
    ]),
  ).toEqual([
    [5, 45],
    [6, 82],
    [3, 45],
    [6, 82],
    [3, 45],
    [5, 40],
  ]);
  await app!.close();
  app = undefined;
  await launch();
  await openWorkout('Synthetic imported repeats');
  await expect(page.locator('.detail-heading')).toContainText(
    '<img src=x onerror=alert(1)>',
  );
  await expect(page.locator('.detail-heading img')).toHaveCount(0);
  await expect(page.locator('.interval-row')).toHaveCount(6);
  await expect(page.locator('.workout-meta')).toContainText('28 min');
  await capture(info, 'personal-zwo-import-offline');
});

test('scheduled personal snapshot remains editable after its source is absent', async () => {
  const personal = duplicateWorkout(workoutById('tempo-45'));
  personal.name = 'Archived personal prescription';
  const scheduled = {
    id: 'synthetic-archived-personal',
    workoutId: personal.id,
    workoutSnapshot: snapshotWorkout(personal),
    date: '2026-11-10',
    source: 'manual' as const,
    notes: 'The original prescription survives its source.',
  };
  const seed = {
    ...(await persisted()),
    sessions: [...legacySessions, scheduled],
  };
  await page.evaluate(async (value) => {
    await window.dropped!.write(JSON.stringify(value));
  }, seed);
  await page.reload();
  await page
    .locator('.workout-tile')
    .filter({ hasText: personal.name })
    .click();
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  const selector = page.getByRole('combobox', { name: 'Workout', exact: true });
  await expect(selector).toHaveValue(personal.id);
  await expect(selector.locator('option:checked')).toContainText(personal.name);
  await page.getByLabel('Ride date').fill('2026-11-12');
  await page
    .getByLabel('Notes')
    .fill('Moved while preserving the original blocks.');
  await page.getByRole('button', { name: 'Save ride' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = await persisted();
  expect(saved.personalWorkouts).toHaveLength(0);
  expect(saved.sessions.find((session) => session.id === scheduled.id)).toEqual(
    {
      ...scheduled,
      date: '2026-11-12',
      notes: 'Moved while preserving the original blocks.',
    },
  );
});
