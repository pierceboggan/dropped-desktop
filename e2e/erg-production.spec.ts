import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dateKey, defaultProfile, generatePlan, monday } from '../src/domain';
import {
  snapshotWorkout,
  type PersonalWorkout,
} from '../src/personal-workouts';
import { installSyntheticErg } from './erg-production-fixture';

let app: ElectronApplication;
let page: Page;
let dataDir: string;
const errors: string[] = [];
const workout: PersonalWorkout = {
  id: 'personal-1452cc7a-195b-4e1b-af57-57df47b0836a',
  revision: 1,
  origin: { kind: 'zwo' },
  category: 'endurance',
  name: 'Synthetic ERG ride',
  description: 'Simulated trainer only.',
  cue: 'Fixture.',
  blocks: [
    { label: 'Warm up', minutes: 1, intensity: 50 },
    { label: 'Work', minutes: 3, intensity: 75 },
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
  await app.evaluate(({ BrowserWindow }) => {
    // Hidden test windows still need normal frame delivery for native clicks.
    BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false);
  });
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].isVisible(),
    ),
  ).toBe(false);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction(
    'testRequestBluetooth',
    (devices: { deviceId: string; deviceName: string }[]) =>
      app.evaluate(
        ({ BrowserWindow }, choices) =>
          new Promise<string>((resolve, reject) => {
            let prevented = false;
            BrowserWindow.getAllWindows()[0].webContents.emit(
              'select-bluetooth-device',
              {
                preventDefault: () => {
                  prevented = true;
                },
              },
              choices,
              (id: string) =>
                prevented
                  ? resolve(id)
                  : reject(new Error('Automatic selection attempted')),
            );
          }),
        devices,
      ),
  );
  await page.addInitScript(installSyntheticErg);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
}

test.beforeEach(async () => {
  errors.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(path.resolve('.desktop-test-data/erg-production-'));
  const seed = generatePlan({
    ...defaultProfile,
    name: 'Synthetic ERG',
    ftp: 200,
    availability: [60, 60, 60, 60, 60, 60, 60],
  });
  seed.planStart = monday(dateKey(new Date()));
  seed.personalWorkouts = [workout];
  seed.sessions = [
    {
      id: 'erg-scheduled',
      date: seed.planStart,
      workoutId: workout.id,
      workoutSnapshot: snapshotWorkout(workout),
      notes: '',
      source: 'manual',
    },
  ];
  await writeFile(path.join(dataDir, 'rider-state.json'), JSON.stringify(seed));
  await launch();
});
test.afterEach(async ({}, info) => {
  if (page && !page.isClosed() && info.status !== info.expectedStatus)
    await page.screenshot({ path: info.outputPath('failure.png') });
  await app?.close();
  await rm(dataDir, { recursive: true, force: true });
  expect(errors).toEqual([]);
});

const navigation = () =>
  page.getByRole('navigation', { name: 'Main navigation' });
const controls = () => page.locator('.erg-controls');
async function connect() {
  await navigation()
    .getByRole('button', { name: /^Devices/ })
    .click();
  const region = page.getByRole('region', { name: 'Trainer', exact: true });
  await region.getByRole('button', { name: /Find|Retry|Change/ }).click();
  await page.getByRole('radio', { name: /Simulated FTMS KICKR/ }).check();
  await page.getByRole('button', { name: 'Connect selected device' }).click();
  await expect(region.getByRole('status')).toHaveText('Connected');
  await expect(
    page.locator('.device-metric[aria-label="Cadence"] .metric-value'),
  ).toHaveText('80');
}
async function start() {
  await navigation()
    .getByRole('button', { name: /^Calendar/ })
    .click();
  await page
    .getByRole('button', { name: /Synthetic ERG ride.*Scheduled ride/ })
    .click();
  await page
    .getByRole('button', { name: 'Start workout', exact: true })
    .click();
  await expect(
    page.getByRole('region', { name: 'Workout player', exact: true }),
  ).toBeVisible();
}
async function prepare() {
  await page.getByRole('button', { name: /^Prepare ERG/ }).click();
  await expect(controls().getByRole('checkbox')).toBeVisible();
}
async function enable() {
  if (!(await controls().count())) await prepare();
  await controls().getByRole('checkbox').check();
  await controls()
    .getByRole('button', { name: 'Enable ERG', exact: true })
    .click();
  await expect(controls().getByRole('status')).toContainText('ERG is active');
}
const writes = () => page.evaluate(() => window.ergGatt.writes);
const reset = () =>
  expect.poll(async () => (await writes()).at(-1)).toEqual([1]);

test('production ERG requires separate consent and disarms on pause, skip and finish', async () => {
  await connect();
  await start();
  await prepare();
  expect(await writes()).toEqual([]);
  await expect(
    controls().getByRole('button', { name: 'Enable ERG', exact: true }),
  ).toBeDisabled();
  await enable();
  expect((await writes()).slice(0, 3)).toEqual([[0], [5, 50, 0], [7]]);
  expect(await page.evaluate(() => window.ergGatt.connections())).toBe(1);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await reset();
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(controls().locator('header')).toContainText('Off');
  await expect(controls().getByRole('checkbox')).not.toBeChecked();
  await enable();
  await page
    .getByRole('button', { name: 'Skip interval', exact: true })
    .click();
  await reset();
  await enable();
  await page.getByRole('button', { name: 'Finish ride', exact: true }).click();
  await page
    .getByRole('button', { name: 'Finish ride now', exact: true })
    .click();
  await reset();
  await expect(controls().locator('header')).toContainText('Off');
});

test('production navigation and every page shortcut disengage the persistent controller', async () => {
  await connect();
  await start();
  for (const route of [
    /^Calendar/,
    /^Workout library/,
    /^Rider profile/,
    /^Ride history/,
    /^Training adjustments/,
    /^Devices/,
  ]) {
    await enable();
    await navigation().getByRole('button', { name: route }).click();
    await expect(controls()).toBeHidden();
    await reset();
    await navigation()
      .getByRole('button', { name: 'Workout player', exact: true })
      .click();
    await expect(controls().locator('header')).toContainText('Off');
  }
  for (const shortcut of ['1', '2', '3', '4']) {
    await enable();
    await page.keyboard.press(
      `${process.platform === 'darwin' ? 'Meta' : 'Control'}+${shortcut}`,
    );
    await expect(controls()).toBeHidden();
    await reset();
    await navigation()
      .getByRole('button', { name: 'Workout player', exact: true })
      .click();
    await expect(controls().getByRole('checkbox')).not.toBeChecked();
  }
  expect(await page.evaluate(() => window.ergGatt.connections())).toBe(1);
});

test('production navigation while a target is pending suppresses Start and waits before reset', async () => {
  await connect();
  await start();
  await prepare();
  await page.evaluate(() => window.ergGatt.hold(5));
  await controls().getByRole('checkbox').check();
  await controls()
    .getByRole('button', { name: 'Enable ERG', exact: true })
    .click();
  await expect.poll(writes).toEqual([[0], [5, 50, 0]]);
  await navigation()
    .getByRole('button', { name: /^Calendar/ })
    .click();
  await expect(controls()).toBeHidden();
  expect(await writes()).toEqual([[0], [5, 50, 0]]);
  await page.evaluate(() => window.ergGatt.respond(5, 1));
  await expect.poll(writes).toEqual([[0], [5, 50, 0], [1]]);
  await navigation()
    .getByRole('button', { name: 'Workout player', exact: true })
    .click();
  await expect(controls().getByRole('status')).toContainText(
    'reset acknowledged',
  );
  await expect(controls().getByRole('checkbox')).not.toBeChecked();
});

test('production connection loss during reset stays unconfirmed and reconnect cannot arm ERG', async () => {
  await connect();
  await start();
  await enable();
  await page.evaluate(() => window.ergGatt.hold(1));
  await controls()
    .getByRole('button', { name: 'Disengage ERG', exact: true })
    .click();
  await reset();
  await page.evaluate(() => window.ergGatt.drop());
  await expect(controls().getByRole('alert')).toContainText('unconfirmed');
  await page.evaluate(() => window.ergGatt.respond(1, 1));
  await expect(controls().getByRole('alert')).toContainText('unconfirmed');
  const previous = (await writes()).length;
  await connect();
  await navigation()
    .getByRole('button', { name: 'Workout player', exact: true })
    .click();
  await prepare();
  expect(await writes()).toHaveLength(previous);
  await expect(controls().getByRole('checkbox')).not.toBeChecked();
  await enable();
  await page.evaluate(() => window.ergGatt.cadence(0));
  await expect(controls().locator('header')).toContainText('Off');
});

test('production restart restores paused without ownership and requires reconnect plus new consent', async () => {
  await connect();
  await start();
  await enable();
  await expect
    .poll(async () =>
      page.evaluate(
        async () =>
          (await window.dropped!.rides.list()).rides[0]?.activeMs ?? 0,
      ),
    )
    .toBeGreaterThanOrEqual(4000);
  await app.close();
  await launch();
  expect(await page.evaluate(() => window.ergGatt.connections())).toBe(0);
  expect(await writes()).toEqual([]);
  await navigation()
    .getByRole('button', { name: 'Ride history', exact: true })
    .click();
  await page.locator('.ride-history-card').first().click();
  await page.getByRole('button', { name: /Resume/ }).click();
  await expect(
    page.getByText(/Restored at the last saved position/),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true }),
  ).toBeVisible();
  expect(await writes()).toEqual([]);
  await connect();
  await navigation()
    .getByRole('button', { name: 'Workout player', exact: true })
    .click();
  await prepare();
  await controls().getByRole('checkbox').check();
  await controls()
    .getByRole('button', { name: 'Enable ERG', exact: true })
    .click();
  await expect(controls().getByRole('status')).toContainText('Start or resume');
  expect(await writes()).toEqual([]);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(controls().getByRole('checkbox')).not.toBeChecked();
  expect(await writes()).toEqual([]);
  await enable();
});
