import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
  type TestInfo,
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
import { performance } from 'node:perf_hooks';
import {
  addDays,
  defaultProfile,
  generatePlan,
  monday,
  type RiderState,
} from '../src/domain';

let app: ElectronApplication;
let page: Page;
let dataDir: string;
let startupMs: number;
const failures: string[] = [];
const syntheticProfile = { ...defaultProfile, name: 'Alex', ftp: 220 };
const evidenceDir = process.env.DROPPED_EVIDENCE_DIR;

async function launch(seed?: RiderState, developmentURL?: string) {
  if (seed)
    await writeFile(
      path.join(dataDir, 'rider-state.json'),
      JSON.stringify(seed),
    );
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (
      value !== undefined &&
      key !== 'ELECTRON_RUN_AS_NODE' &&
      key !== 'DROPPED_DEV_URL'
    )
      env[key] = value;
  const start = performance.now();
  app = await _electron.launch({
    executablePath: process.env.DROPPED_EXECUTABLE,
    args: process.env.DROPPED_EXECUTABLE ? [] : ['.'],
    env: {
      ...env,
      DROPPED_DATA_DIR: dataDir,
      ...(developmentURL ? { DROPPED_DEV_URL: developmentURL } : {}),
    },
  });
  page = await app.firstWindow();
  await app
    .context()
    .tracing.start({ screenshots: true, snapshots: true, sources: false });
  page.on('pageerror', (error) => failures.push(error.message));
  await expect(page.locator('h1').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  startupMs = performance.now() - start;
}
async function evidence(name: string, info: TestInfo) {
  const file = info.outputPath(`${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await info.attach(name, { path: file, contentType: 'image/png' });
  if (evidenceDir) {
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({
      path: path.join(evidenceDir, `${name}.png`),
      fullPage: true,
    });
  }
}
async function accessibility(info: TestInfo, name: string) {
  // Electron cannot create axe's auxiliary browser page. The app has no iframes.
  const result = await new AxeBuilder({ page })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const reportPath = info.outputPath(`accessibility-${name}.json`);
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        violations: result.violations,
        incomplete: result.incomplete,
        passes: result.passes.map((rule) => rule.id),
      },
      null,
      2,
    ),
  );
  await info.attach(`accessibility-${name}`, {
    path: reportPath,
    contentType: 'application/json',
  });
  expect
    .soft(
      result.violations.map((item) => ({
        id: item.id,
        targets: item.nodes.map((node) => node.target),
      })),
      `Accessibility: ${name}`,
    )
    .toEqual([]);
}

test.beforeEach(async () => {
  failures.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(path.resolve('.desktop-test-data', 'run-'));
});
test.afterEach(async ({}, info) => {
  if (page && !page.isClosed() && info.status !== info.expectedStatus)
    await evidence('failure', info);
  if (app && page && !page.isClosed()) {
    const trace = info.outputPath('trace.zip');
    await app
      .context()
      .tracing.stop(
        info.status !== info.expectedStatus ? { path: trace } : undefined,
      );
    if (info.status !== info.expectedStatus)
      await info.attach('trace', {
        path: trace,
        contentType: 'application/zip',
      });
  }
  if (app) await app.close();
  await rm(dataDir, { recursive: true, force: true });
  expect(failures).toEqual([]);
});

test('onboarding validates preferences and persists a real Electron profile across restart', async ({}, info) => {
  await launch();
  await evidence('Dropped - Welcome', info);
  await accessibility(info, 'onboarding-goal');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Enter your first name.');
  await page.getByLabel('What should we call you?').fill('Alex');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await accessibility(info, 'onboarding-availability');
  for (const label of [
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Saturday',
    'Sunday',
  ])
    await page.getByRole('checkbox', { name: label, exact: true }).uncheck();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Choose at least one day',
  );
  for (const label of [
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Saturday',
    'Sunday',
  ])
    await page.getByRole('checkbox', { name: label, exact: true }).check();
  await page.getByLabel('Saturday available time').selectOption('120');
  await page.getByLabel('Sunday available time').selectOption('90');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page
    .getByLabel('Functional threshold power', { exact: true })
    .fill('0');
  await page.getByRole('button', { name: 'Build my first weeks' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page
    .getByLabel('Functional threshold power', { exact: true })
    .fill('220');
  await accessibility(info, 'onboarding-background');
  await page.getByRole('button', { name: 'Build my first weeks' }).click();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
  const before = JSON.parse(
    await readFile(path.join(dataDir, 'rider-state.json'), 'utf8'),
  ) as RiderState;
  expect(before.profile.name).toBe('Alex');
  expect(before.sessions).toHaveLength(20);
  await app.close();
  await launch();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Alex Your rider profile/ }),
  ).toBeVisible();
  expect(
    JSON.parse(await readFile(path.join(dataDir, 'rider-state.json'), 'utf8')),
  ).toEqual(before);
});

test('calendar navigation, scheduling, capacity validation, editing and removal work end to end', async ({}, info) => {
  const seed = generatePlan(syntheticProfile, '2026-11-03');
  await launch(seed);
  await evidence('Dropped - Training calendar', info);
  await accessibility(info, 'calendar');
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(page.locator('.week-title')).toContainText('Nov 16');
  await page
    .getByRole('button', { name: 'Previous week', exact: true })
    .click();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await page.getByRole('button', { name: 'View your starter block' }).click();
  await expect(page.locator('.week-title')).toContainText('Nov 9');
  await page
    .getByRole('button', { name: 'Schedule a ride', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await accessibility(info, 'schedule-dialog');
  await dialog.getByLabel('Ride date').fill('');
  await dialog.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByLabel('Ride date').fill('2026-11-14');
  await dialog
    .getByLabel('Workout', { exact: true })
    .selectOption('recovery-30');
  await dialog.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(dialog.getByRole('alert')).toContainText('weekly limit');
  await dialog.getByLabel('Ride date').fill('2026-12-07');
  await dialog.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(dialog.getByRole('alert')).toContainText('0 minutes available');
  await dialog.getByLabel('Ride date').fill('2026-12-08');
  await dialog
    .getByLabel('Workout', { exact: true })
    .selectOption('endurance-90');
  await dialog.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(dialog.getByRole('alert')).toContainText('60 minutes available');
  await dialog
    .getByLabel('Workout', { exact: true })
    .selectOption('endurance-45');
  await dialog.getByLabel('Notes').fill('A gentle loop before work.');
  await dialog.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(dialog).not.toBeVisible();
  await page.locator('.workout-tile').first().click();
  await expect(page.getByText('A gentle loop before work.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await page.getByLabel('Ride date').fill('2026-12-09');
  await page.getByLabel('Notes').fill('Moved to Wednesday.');
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByText('Moved to Wednesday.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove from calendar' }).click();
  await page.getByRole('button', { name: 'Keep ride', exact: true }).click();
  await expect(page.getByText('Moved to Wednesday.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove from calendar' }).click();
  await page.getByRole('button', { name: 'Remove ride', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
  await expect(page.locator('.workout-tile')).toHaveCount(0);
  const saved = JSON.parse(
    await readFile(path.join(dataDir, 'rider-state.json'), 'utf8'),
  ) as RiderState;
  expect(saved.sessions).toHaveLength(seed.sessions.length);
});

test('profile edits persist, keyboard navigation works and a rebuilt plan honors new limits', async ({}, info) => {
  const seed = generatePlan(syntheticProfile, '2026-11-03');
  await launch(seed);
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+3' : 'Control+3',
  );
  await expect(
    page.getByRole('heading', { name: 'Your rider profile' }),
  ).toBeVisible();
  await evidence('Dropped - Rider profile', info);
  await accessibility(info, 'profile');
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  await accessibility(info, 'profile-edit');
  await page.getByLabel('What should we call you?').fill('Sam');
  await page.getByRole('slider').fill('3');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Sam', exact: true }),
  ).toBeVisible();
  await app.close();
  await launch();
  await page.getByRole('button', { name: 'Rebuild starter plan' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Rebuild starter plan' }),
  ).toBeFocused();
  await page.getByRole('button', { name: 'Rebuild starter plan' }).click();
  await page.getByRole('button', { name: 'Replace calendar' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const saved = JSON.parse(
    await readFile(path.join(dataDir, 'rider-state.json'), 'utf8'),
  ) as RiderState;
  expect(saved.profile.name).toBe('Sam');
  for (const week of new Set(saved.sessions.map((ride) => monday(ride.date)))) {
    const minutes = saved.sessions
      .filter((ride) => monday(ride.date) === week)
      .reduce((sum, ride) => sum + Number(ride.workoutId.split('-')[1]), 0);
    expect(minutes).toBeLessThanOrEqual(180);
  }
});

test('workout library and detail show real intervals, optional power targets and responsive layouts', async ({}, info) => {
  await launch(generatePlan(syntheticProfile, '2026-11-03'));
  await page
    .getByRole('button', { name: 'Workout library', exact: false })
    .first()
    .click();
  await accessibility(info, 'library');
  await page.getByRole('button', { name: 'tempo', exact: true }).click();
  await expect(page.locator('.library-card')).toHaveCount(2);
  await page.getByLabel('Search workouts').fill('unmatched');
  await expect(
    page.getByRole('heading', { name: 'No workouts match.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Show all workouts' }).click();
  await page.getByRole('button', { name: /Rolling hills/ }).click();
  await expect(page.locator('.interval-row')).toHaveCount(7);
  await expect(page.locator('.interval-row').nth(1)).toContainText('180 W');
  await evidence('Dropped - Workout detail', info);
  await accessibility(info, 'detail');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(900, 700),
  );
  await expect(
    page.getByRole('button', { name: 'Schedule this ride' }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await evidence('Dropped - Compact desktop', info);
  await accessibility(info, 'compact-detail');
});

test('offline reload, IPC limits, sandbox and denied navigation preserve the desktop boundary', async () => {
  await launch(generatePlan(syntheticProfile, '2026-11-03'));
  await page.context().setOffline(true);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => ({
      require: typeof Reflect.get(window, 'require'),
      process: typeof Reflect.get(window, 'process'),
      api: Object.keys(window.dropped ?? {}),
    })),
  ).toEqual({
    require: 'undefined',
    process: 'undefined',
    api: ['read', 'write'],
  });
  expect(
    await page.evaluate(async () => {
      try {
        await window.dropped!.write('x'.repeat(2_000_001));
        return 'accepted';
      } catch {
        return 'rejected';
      }
    }),
  ).toBe('rejected');
  expect(
    await page.evaluate(async () => {
      try {
        await window.dropped!.write('{"version":99}');
        return 'accepted';
      } catch {
        return 'rejected';
      }
    }),
  ).toBe('rejected');
  await page.evaluate(() => window.open('https://example.invalid/'));
  expect(app.windows()).toHaveLength(1);
  expect(
    await page.evaluate(async () => {
      try {
        await fetch('https://example.invalid/');
        return 'allowed';
      } catch {
        return 'blocked';
      }
    }),
  ).toBe('blocked');
  const untrusted = await app.evaluate(
    async ({ BrowserWindow }, preloadPath) => {
      const window = new BrowserWindow({
        show: false,
        webPreferences: {
          preload: preloadPath,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      try {
        await window.loadURL('data:text/html,<title>Untrusted test</title>');
        return await window.webContents.executeJavaScript(
          'window.dropped.read().then(() => "allowed").catch(() => "blocked")',
        );
      } finally {
        window.destroy();
      }
    },
    path.resolve('electron/preload.cjs'),
  );
  expect(untrusted).toBe('blocked');
  const original = page.url();
  await page.evaluate(() => {
    const anchor = document.createElement('a');
    anchor.href = 'https://example.invalid/';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  });
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.getURL(),
    ),
  ).toBe(original);
  // Read through Electron because CDP keeps a cancelled navigation pending.
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(
        'document.querySelector("h1").textContent',
      ),
    ),
  ).toBe('Your time. Your training.');
});

test('failed disk writes keep edits visible for retry and never show a false saved state', async () => {
  await launch(generatePlan(syntheticProfile, '2026-11-03'));
  const statePath = path.join(dataDir, 'rider-state.json');
  const backup = path.join(dataDir, 'original-rider-state.json');
  await rename(statePath, backup);
  await mkdir(statePath);
  await page
    .getByRole('button', { name: 'Rider profile', exact: false })
    .first()
    .click();
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  await page.getByLabel('What should we call you?').fill('Retry rider');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Error');
  await expect(page.getByLabel('What should we call you?')).toHaveValue(
    'Retry rider',
  );
  await expect(page.getByRole('status')).toHaveCount(0);
  await rm(statePath, { recursive: true });
  await rename(backup, statePath);
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Retry rider', exact: true }),
  ).toBeVisible();
  expect(JSON.parse(await readFile(statePath, 'utf8')).profile.name).toBe(
    'Retry rider',
  );
});

test('offline edits and optional FTP work, with keyboard focus contained in the ride editor', async () => {
  await launch(generatePlan({ ...syntheticProfile, ftp: null }, '2026-11-03'));
  await page.context().setOffline(true);
  await page.locator('.workout-tile').first().click();
  await expect(page.locator('.interval-row').first()).toContainText('% FTP');
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await page.getByLabel('Notes').fill('<b>Keep this as a note</b>');
  await page.getByRole('button', { name: 'Save ride', exact: true }).focus();
  await page.keyboard.press('Tab');
  expect(
    await page
      .getByRole('dialog')
      .evaluate((dialog) => dialog.contains(document.activeElement)),
  ).toBe(true);
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByText('<b>Keep this as a note</b>')).toBeVisible();
  await expect(page.locator('.ride-notes b')).toHaveCount(0);
  await app.close();
  await launch();
  await page.locator('.workout-tile').first().click();
  await expect(page.getByText('<b>Keep this as a note</b>')).toBeVisible();
});

test('development: the Electron renderer loads through Vite with its CSP intact', async () => {
  test.skip(
    Boolean(process.env.DROPPED_EXECUTABLE),
    'The packaged app uses the production protocol.',
  );
  const { createServer } = await import('vite');
  const server = await createServer();
  try {
    await server.listen();
    await launch(undefined, 'http://127.0.0.1:5173');
    await expect(
      page.getByRole('heading', {
        name: 'Good rides start with a little space.',
      }),
    ).toBeVisible();
    await page.getByLabel('What should we call you?').fill('Dev rider');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Make room for the ride.' }),
    ).toBeVisible();
  } finally {
    await server.close();
  }
});

test('corrupt saved data produces a recoverable error without overwriting the original', async () => {
  const original = '{"version":1,"profile":"broken"}';
  await writeFile(path.join(dataDir, 'rider-state.json'), original);
  await launch();
  await expect(
    page.getByRole('heading', { name: 'Your training data needs attention.' }),
  ).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('kept');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(
    page.getByRole('heading', { name: 'Your training data needs attention.' }),
  ).toBeVisible();
  expect(await readFile(path.join(dataDir, 'rider-state.json'), 'utf8')).toBe(
    original,
  );
});

test('performance: startup, navigation and a 1000-session calendar have repeatable measurements', async ({}, info) => {
  const seed = generatePlan(syntheticProfile, '2026-11-03');
  seed.sessions = Array.from({ length: 1000 }, (_, index) => ({
    id: `synthetic-${index}`,
    workoutId: 'endurance-60',
    date: addDays(seed.planStart, index),
    source: 'manual',
    notes: 'Synthetic performance fixture',
  }));
  await launch(seed);
  const start = performance.now();
  await page
    .getByRole('button', { name: 'Workout library', exact: false })
    .first()
    .click();
  await expect(page.locator('.library-card')).toHaveCount(9);
  const navigationMs = performance.now() - start;
  const calendarStart = performance.now();
  await page
    .getByRole('button', { name: 'Calendar', exact: false })
    .first()
    .click();
  await expect(page.locator('.workout-tile')).toHaveCount(7);
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(page.locator('.workout-tile')).toHaveCount(7);
  const calendarMs = performance.now() - calendarStart;
  const metrics = {
    platform: process.platform,
    electron: await app.evaluate(() => process.versions.electron),
    startupMs,
    navigationMs,
    calendarMs,
    sessions: 1000,
  };
  const metricsPath = info.outputPath('performance-metrics.json');
  await writeFile(metricsPath, JSON.stringify(metrics, null, 2));
  await info.attach('performance-metrics', {
    path: metricsPath,
    contentType: 'application/json',
  });
  console.log('PERFORMANCE', JSON.stringify(metrics));
  if (evidenceDir)
    await writeFile(
      path.join(evidenceDir, 'performance-metrics.json'),
      JSON.stringify(metrics, null, 2),
    );
  expect(startupMs).toBeLessThan(15_000);
  expect(navigationMs).toBeLessThan(3_000);
  expect(calendarMs).toBeLessThan(5_000);
});
