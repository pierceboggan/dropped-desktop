import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Locator,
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
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import {
  addDays,
  defaultProfile,
  duration,
  formatMinutes,
  generatePlan,
  monday,
  parseDate,
  WORKOUTS,
  workoutById,
  type RiderState,
} from '../src/domain';
import { applyPlan, buildPlan, type PlanInput } from '../src/planning';

let app: ElectronApplication;
let page: Page;
let dataDir: string;
let startupMs: number;
const failures: string[] = [];
const syntheticProfile = { ...defaultProfile, name: 'Alex', ftp: 220 };
const evidenceDir = process.env.DROPPED_EVIDENCE_DIR;
const validationPilotEnabled =
  process.env.VITE_ACCESSIBLE_VALIDATION_PILOT === 'true';
const contrastResults: object[] = [];

function launchEnvironment() {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (
      value !== undefined &&
      key !== 'ELECTRON_RUN_AS_NODE' &&
      key !== 'DROPPED_DEV_URL' &&
      key !== 'NODE_OPTIONS'
    )
      env[key] = value;
  return { ...env, DROPPED_DATA_DIR: dataDir };
}
function launchArguments() {
  return [
    // Match Playwright's Linux launcher in both test processes.
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    ...(process.env.DROPPED_EXECUTABLE ? [] : ['.']),
  ];
}
async function launch(seed?: RiderState, developmentURL?: string) {
  if (seed)
    await writeFile(
      path.join(dataDir, 'rider-state.json'),
      JSON.stringify(seed),
    );
  const start = performance.now();
  app = await _electron.launch({
    executablePath: process.env.DROPPED_EXECUTABLE,
    args: launchArguments(),
    env: {
      ...launchEnvironment(),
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
async function secondLaunch() {
  const executable = await app.evaluate(() => process.execPath);
  const child = spawn(executable, launchArguments(), {
    env: launchEnvironment(),
    windowsHide: true,
    signal: AbortSignal.timeout(10_000),
  });
  let errors = '';
  child.stdout.resume();
  child.stderr.on('data', (data) => (errors += data.toString()));
  const [code] = await once(child, 'close');
  expect(code, errors).toBe(0);
}
async function contrast(
  locator: Locator,
  property = 'color',
  minimum = 4.5,
  outside = false,
) {
  const result = await locator.evaluate(
    (element, { property, outside }) => {
      function rgba(value: string) {
        const values = value.match(/[\d.]+/g)?.map(Number);
        if (!values || values.length < 3)
          throw new Error(`Unsupported computed color: ${value}`);
        return [values[0], values[1], values[2], values[3] ?? 1];
      }
      const foreground = rgba(
        getComputedStyle(element).getPropertyValue(property),
      );
      const layers = [];
      let ancestor: Element | null = outside ? element.parentElement : element;
      while (ancestor) {
        layers.unshift(rgba(getComputedStyle(ancestor).backgroundColor));
        ancestor = ancestor.parentElement;
      }
      const background = layers.reduce(
        (base, layer) =>
          base.map(
            (channel, index) =>
              channel * (1 - layer[3]) + layer[index] * layer[3],
          ),
        [255, 255, 255],
      );
      const painted = background.map(
        (channel, index) =>
          channel * (1 - foreground[3]) + foreground[index] * foreground[3],
      );
      function luminance(channels: number[]) {
        const linear = channels.map((channel) => {
          const value = channel / 255;
          return value <= 0.04045
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
        });
        return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
      }
      const light = luminance(painted);
      const dark = luminance(background);
      return {
        foreground,
        background,
        ratio: (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05),
      };
    },
    { property, outside },
  );
  contrastResults.push({
    selector: locator.toString(),
    property,
    minimum,
    outside,
    ...result,
  });
  expect(
    result.ratio,
    `${locator} ${property}: ${JSON.stringify(result)}`,
  ).toBeGreaterThanOrEqual(minimum);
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
  contrastResults.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(path.resolve('.desktop-test-data', 'run-'));
});
test.afterEach(async ({}, info) => {
  if (contrastResults.length)
    await info.attach('computed-contrast', {
      body: JSON.stringify(contrastResults, null, 2),
      contentType: 'application/json',
    });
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

test('app icon loads the approved artwork with its transparent framing', async ({}, info) => {
  await launch();
  const actual = await app.evaluate(({ app, nativeImage }) => {
    const path = process.getBuiltinModule('path');
    const fs = process.getBuiltinModule('fs');
    const { createHash } = process.getBuiltinModule('crypto');
    const directory = path.join(
      app.isPackaged
        ? process.resourcesPath
        : path.join(app.getAppPath(), 'assets'),
      'icons',
    );
    const image = nativeImage.createFromPath(path.join(directory, 'icon.png'));
    const { width, height } = image.getSize();
    const bitmap = image.toBitmap();
    const alphaAt = (x: number, y: number) => bitmap[(y * width + x) * 4 + 3];
    return {
      packaged: app.isPackaged,
      size: image.getSize(),
      corners: [
        alphaAt(0, 0),
        alphaAt(width - 1, 0),
        alphaAt(0, height - 1),
        alphaAt(width - 1, height - 1),
      ],
      center: alphaAt(Math.floor(width / 2), Math.floor(height / 2)),
      hashes: ['icon.png', 'icon.ico'].map((file) =>
        createHash('sha256')
          .update(fs.readFileSync(path.join(directory, file)))
          .digest('hex'),
      ),
      runtimeIconEmpty: nativeImage
        .createFromPath(
          path.join(
            directory,
            process.platform === 'win32' ? 'icon.ico' : 'icon.png',
          ),
        )
        .isEmpty(),
    };
  });
  expect(actual.packaged).toBe(Boolean(process.env.DROPPED_EXECUTABLE));
  expect(actual.size).toEqual({ width: 1024, height: 1024 });
  expect(actual.corners).toEqual([0, 0, 0, 0]);
  expect(actual.center).toBe(254);
  expect(actual.runtimeIconEmpty).toBe(false);
  expect(actual.hashes).toEqual(
    await Promise.all(
      ['icon.png', 'icon.ico'].map(async (file) =>
        createHash('sha256')
          .update(await readFile(path.join('assets', 'icons', file)))
          .digest('hex'),
      ),
    ),
  );
  await info.attach('app-icon', {
    path: 'assets/icons/icon.png',
    contentType: 'image/png',
  });
  await info.attach('app-icon-checks', {
    body: JSON.stringify(actual, null, 2),
    contentType: 'application/json',
  });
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

test('validation pilot associates errors with fields and clears them after correction', async ({}, info) => {
  test.skip(!validationPilotEnabled, 'Enable the owner-only validation pilot.');
  await launch();

  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const name = page.getByLabel('What should we call you?');
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleName('What should we call you?');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAttribute('aria-describedby', 'profile-name-error');
  await expect(name).toHaveAccessibleDescription(
    'Name: Enter your first name.',
  );
  await expect(page.locator('#profile-name-error')).toHaveText(
    'Name: Enter your first name.',
  );
  await name.fill('Alex');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#profile-name-error')).toHaveCount(0);

  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  for (const day of ['Tuesday', 'Wednesday', 'Thursday', 'Saturday', 'Sunday'])
    await page.getByRole('checkbox', { name: day, exact: true }).uncheck();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const availability = page.locator('#profile-availability');
  const monday = page.getByRole('checkbox', { name: 'Monday', exact: true });
  await expect(monday).toBeFocused();
  await expect(availability).toHaveAttribute('aria-invalid', 'true');
  await expect(availability).toHaveAttribute(
    'aria-describedby',
    'profile-availability-error',
  );
  await expect(page.locator('#profile-availability-error')).toContainText(
    'Available days: Choose at least one day',
  );
  const screenshot = info.outputPath('validation-pilot-errors.jpg');
  await page.screenshot({
    path: screenshot,
    type: 'jpeg',
    quality: 75,
    clip: { x: 670, y: 365, width: 680, height: 175 },
  });
  await info.attach('validation-pilot-errors', {
    path: screenshot,
    contentType: 'image/jpeg',
  });
  await page.getByRole('checkbox', { name: 'Tuesday', exact: true }).check();
  await expect(availability).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#profile-availability-error')).toHaveCount(0);

  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const ftp = page.getByLabel('Functional threshold power', { exact: true });
  await ftp.fill('0');
  await page.getByRole('button', { name: 'Build my first weeks' }).click();
  await expect(ftp).toBeFocused();
  await expect(ftp).toHaveAccessibleName('Functional threshold power');
  await expect(ftp).toHaveAttribute('aria-describedby', 'profile-ftp-error');
  await expect(ftp).toHaveAccessibleDescription(/Functional threshold power:/);
  await expect(page.locator('#profile-ftp-error')).toContainText(
    'Functional threshold power:',
  );
  await ftp.fill('601');
  await expect(ftp).toHaveAttribute('aria-invalid', 'true');
  await expect(ftp).toHaveAttribute('aria-describedby', 'profile-ftp-error');
  await expect(page.locator('#profile-ftp-error')).toBeVisible();
  await expect(ftp).toHaveAccessibleDescription(/Functional threshold power:/);
  await ftp.fill('220');
  await expect(ftp).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#profile-ftp-error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Build my first weeks' }).click();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: /Rider profile/ }).click();
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  const editName = page.getByLabel('What should we call you?');
  await editName.fill('');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(editName).toBeFocused();
  await expect(editName).toHaveAttribute(
    'aria-describedby',
    'profile-name-error',
  );
  await editName.fill('Alex');
  await expect(page.locator('#profile-name-error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();

  await page.getByRole('button', { name: /Calendar/ }).click();
  await page
    .getByRole('button', { name: 'Schedule a ride', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  const date = dialog.getByLabel('Ride date');
  await date.fill('');
  await dialog.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(date).toBeFocused();
  await expect(date).toHaveAccessibleName('Ride date');
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  await expect(date).toHaveAttribute('aria-describedby', 'schedule-date-error');
  await expect(date).toHaveAccessibleDescription(/Ride date:/);
  await expect(dialog.locator('#schedule-date-error')).toContainText(
    'Ride date:',
  );
  await date.fill('2026-12-07');
  await date.fill('2026-12-08');
  await expect(date).not.toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.locator('#schedule-date-error')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('validation pilot keeps workout-driven schedule conflicts at form level', async ({}, info) => {
  test.skip(!validationPilotEnabled, 'Enable the owner-only validation pilot.');
  const planInput: PlanInput = {
    startDate: '2026-11-02',
    weeks: 4,
    goal: 'endurance',
    experience: 'regular',
    weeklyHours: 2,
    recentWeeklyHours: 2,
    availability: [240, 240, 240, 240, 240, 240, 240],
    style: 'mostly-easy',
  };
  const preview = buildPlan(planInput, [], '2026-11-02');
  const applied = applyPlan(preview, [], '2026-11-02');
  const seed = generatePlan(syntheticProfile, '2026-11-03');
  const existingRide = {
    id: 'existing-ride',
    date: '2026-11-02',
    workoutId: 'endurance-60',
    notes: '',
    source: 'manual' as const,
  };
  applied.sessions = [existingRide];
  applied.plan.sessionIds = [existingRide.id];
  seed.sessions = [existingRide];
  seed.trainingPlans = [applied.plan];
  const date = addDays(planInput.startDate, 1);
  await launch(seed);

  await page.getByRole('button', { name: /Calendar/ }).click();
  await page
    .getByRole('button', { name: 'Schedule a ride', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  const dateInput = dialog.getByLabel('Ride date');
  const workout = dialog.getByLabel('Workout', { exact: true });
  await dateInput.fill(date);
  await workout.selectOption('endurance-90');
  await dialog.getByRole('button', { name: 'Add to calendar' }).click();

  await expect(dialog.getByRole('alert')).toContainText('plan limit');
  await expect(dateInput).not.toHaveAttribute('aria-invalid', 'true');
  await expect(workout).not.toHaveAttribute('aria-invalid', 'true');
  const screenshot = info.outputPath('schedule-conflict-form-warning.jpg');
  await dialog.screenshot({ path: screenshot, type: 'jpeg', quality: 60 });
  await info.attach('schedule-conflict-form-warning', {
    path: screenshot,
    contentType: 'image/jpeg',
  });
  await workout.selectOption('endurance-30');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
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
  await page.getByLabel('Workout', { exact: true }).selectOption('tempo-60');
  await page.getByLabel('Notes').fill('Moved to Wednesday.');
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByText('Moved to Wednesday.')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Over the ridge', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.workout-meta').first()).toContainText('60 min');
  await expect(page.locator('.workout-meta').first()).toContainText('5-6 / 10');
  await expect(page.locator('.interval-row')).toHaveCount(7);
  await expect(page.locator('.interval-row').nth(1)).toContainText('187 W');
  await expect(page.locator('.workout-chart svg').first()).toHaveAttribute(
    'aria-label',
    /Over the ridge: 60 minutes.*Tempo 1, 12 minutes at 85% FTP/,
  );
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await expect(page.getByLabel('Workout', { exact: true })).toHaveValue(
    'tempo-60',
  );
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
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
      .reduce((sum, ride) => sum + duration(workoutById(ride.workoutId)), 0);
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
  await page.getByRole('button', { name: 'Tempo 10', exact: true }).click();
  await expect(page.locator('.library-card')).toHaveCount(10);
  await page.getByLabel('Search workouts').fill('unmatched');
  await expect(
    page.getByRole('heading', { name: 'No workouts match.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Show all workouts' }).click();
  await page.getByRole('button', { name: /Rolling hills/ }).click();
  if (process.env.VITE_ACCESSIBLE_INTERVAL_TABLE === 'true') {
    const table = page.getByRole('table', { name: 'One block at a time' });
    await expect(table.getByRole('columnheader')).toHaveText([
      'Block',
      'Time',
      'Target',
    ]);
    await expect(table.getByRole('rowheader')).toHaveCount(7);
  } else {
    await expect(page.getByRole('table')).toHaveCount(0);
  }
  await expect(page.locator('.interval-row')).toHaveCount(7);
  await expect(page.locator('.interval-row').nth(1)).toContainText('180 W');
  await page.locator('.interval-section').scrollIntoViewIfNeeded();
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
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(900, 650),
  );
  const rider = page.locator('.rider-button');
  async function checkSidebarBounds(control: Locator, name: string) {
    await control.focus();
    await expect(control).toBeInViewport();
    const bounds = await control.evaluate((element) => {
      const sidebar = element.closest('.sidebar')!.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return {
        top: rect.top - Math.max(0, sidebar.top),
        bottom: Math.min(window.innerHeight, sidebar.bottom) - rect.bottom,
        left: rect.left - Math.max(0, sidebar.left),
        right: Math.min(window.innerWidth, sidebar.right) - rect.right,
      };
    });
    await info.attach(`minimum-height-${name}-bounds`, {
      body: JSON.stringify(bounds),
      contentType: 'application/json',
    });
    // Chromium rounds scroll offsets to CSS pixels while layout stays fractional.
    for (const [edge, pixels] of Object.entries(bounds))
      expect(pixels, `${name} ${edge} inset`).toBeGreaterThanOrEqual(-1);
  }
  await checkSidebarBounds(rider, 'rider');
  await contrast(rider.locator('small'));
  await accessibility(info, 'minimum-height-detail');
  await rider.click();
  await expect(
    page.getByRole('heading', { name: 'Your rider profile' }),
  ).toBeVisible();
  await checkSidebarBounds(
    page.locator('.sidebar nav button').first(),
    'navigation',
  );
});

test('expanded library combines zone, purpose and duration filters and retains them after details', async ({}, info) => {
  await launch(generatePlan({ ...syntheticProfile, ftp: null }, '2026-11-03'));
  await page.locator('.sidebar nav button').nth(1).click();
  await expect(page.locator('.library-card')).toHaveCount(60);
  for (const workout of WORKOUTS) {
    const card = page.locator('.library-card').filter({
      has: page.getByRole('heading', { name: workout.name, exact: true }),
    });
    await expect(card.locator('.library-card-top > span').last()).toHaveText(
      formatMinutes(duration(workout)),
    );
  }
  await evidence('workout-library', info);
  for (const [label, count] of [
    ['Endurance', 14],
    ['Tempo', 10],
    ['Sweet Spot', 12],
    ['Threshold', 10],
    ['VO2 Max', 10],
    ['Recovery', 4],
  ] as const) {
    const filter = page.getByRole('button', {
      name: `${label} ${count}`,
      exact: true,
    });
    await filter.click();
    await expect(filter).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.library-card')).toHaveCount(count);
    await expect(page.locator('.library-card .category')).toHaveText(
      Array(count).fill(label),
    );
    await expect(page.locator('.zone-guide')).toContainText(label);
  }
  await page
    .getByRole('button', { name: 'Sweet Spot 12', exact: true })
    .click();
  await page.getByLabel('Duration', { exact: true }).selectOption('medium');
  await expect(page.locator('.library-card')).toHaveCount(4);
  await page.getByLabel('Duration', { exact: true }).selectOption('long');
  await expect(page.locator('.library-card')).toHaveCount(6);
  await page.getByLabel('Duration', { exact: true }).selectOption('short');
  await expect(page.locator('.library-card')).toHaveCount(2);
  await page.getByLabel('Search workouts').fill('  HONEY BADGER ');
  await expect(page.locator('.library-card')).toHaveCount(1);
  await page.getByRole('button', { name: /Honey Badger/ }).click();
  await expect(page.locator('.workout-meta')).toContainText('41 min');
  await expect(page.locator('.ride-cue')).toContainText('brief phrases');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByLabel('Search workouts')).toHaveValue(
    '  HONEY BADGER ',
  );
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue(
    'short',
  );
  await expect(page.locator('.library-card')).toHaveCount(1);
  await page.getByLabel('Duration', { exact: true }).selectOption('long');
  await expect(
    page.getByRole('heading', { name: 'No workouts match.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Show all workouts' }).click();
  await expect(page.locator('.library-card')).toHaveCount(60);
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('all');
  await page.getByLabel('Search workouts').fill('longer climbs');
  await expect(page.getByRole('button', { name: /Maple Miles/ })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page
    .getByRole('button', { name: 'Sweet Spot 12', exact: true })
    .click();
  await accessibility(info, 'expanded-library');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(900, 650),
  );
  await page.locator('.library-controls').scrollIntoViewIfNeeded();
  await expect(page.locator('.library-controls')).toBeInViewport({ ratio: 1 });
  for (const button of await page.locator('.filter-tabs button').all())
    await expect(button).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await expect(page.getByLabel('Search workouts')).toBeInViewport();
  await evidence('workout-library-compact', info);
  await accessibility(info, 'compact-library');
});

test('above-FTP workouts render and schedule offline alongside legacy saved rides', async ({}, info) => {
  const seed = generatePlan({ ...syntheticProfile, ftp: null }, '2026-11-03');
  const legacyIds = [
    'endurance-30',
    'endurance-45',
    'endurance-60',
    'endurance-75',
    'endurance-90',
    'endurance-120',
    'tempo-45',
    'tempo-60',
    'recovery-30',
  ];
  seed.sessions = legacyIds.map((workoutId, i) => ({
    id: `legacy-${i}`,
    workoutId,
    date: addDays(seed.planStart, i),
    notes: 'Saved before the library expansion.',
    source: 'manual',
  }));
  await launch(seed);
  await page.context().setOffline(true);
  await page.locator('.sidebar nav button').nth(1).click();
  await page.getByRole('button', { name: 'VO2 Max 10', exact: true }).click();
  await page.getByRole('button', { name: /Matchbox/ }).click();
  await expect(page.locator('.workout-meta')).toContainText('31 min');
  await expect(page.locator('.workout-meta')).toContainText('8-9 / 10');
  await expect(page.locator('.interval-row')).toHaveCount(15);
  await expect(page.locator('.interval-row').nth(3)).toContainText('118% FTP');
  await expect(page.locator('.ride-cue')).toContainText('very deep breathing');
  await expect(page.locator('.chart-tick')).toHaveText([
    '50%',
    '75%',
    '100%',
    '120%',
  ]);
  await expect(page.locator('.chart-block.vo2')).toHaveCount(6);
  const chartBounds = await page
    .locator('.workout-chart svg')
    .evaluate((svg) => {
      const height = svg.getAttribute('viewBox')!.split(' ').map(Number)[3];
      return [...svg.querySelectorAll('rect')].every(
        (rect) =>
          Number(rect.getAttribute('y')) >= 0 &&
          Number(rect.getAttribute('y')) +
            Number(rect.getAttribute('height')) <=
            height,
      );
    });
  expect(chartBounds).toBe(true);
  await evidence('vo2-workout-detail', info);
  await accessibility(info, 'above-ftp-detail');
  await page.getByRole('button', { name: 'Schedule this ride' }).click();
  await expect(page.getByLabel('Workout', { exact: true })).toHaveValue(
    'vo2-matchbox',
  );
  expect(
    await page
      .locator('optgroup')
      .evaluateAll((groups) =>
        groups.map((group) => group.getAttribute('label')),
      ),
  ).toEqual([
    'Endurance',
    'Tempo',
    'Sweet Spot',
    'Threshold',
    'VO2 Max',
    'Recovery',
  ]);
  await page.getByLabel('Ride date').fill('2026-12-08');
  await page.getByLabel('Notes').fill('Synthetic short repeats.');
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.sidebar nav button').first().click();
  await expect(page.locator('.workout-tile .tile-category')).toHaveText(
    'VO2 Max',
  );
  await expect(page.locator('.balance-labels')).toContainText('Tempo & above');
  await expect(page.locator('.balance-labels')).toContainText('6m');
  await page.locator('.workout-tile').click();
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await page
    .getByLabel('Workout', { exact: true })
    .selectOption('threshold-seesaw-society');
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Seesaw Society' }),
  ).toBeVisible();
  await expect(page.locator('.workout-meta')).toContainText('46 min');
  await expect(
    page.locator('.interval-row').filter({ hasText: '105% FTP' }),
  ).toHaveCount(6);
  const saved = JSON.parse(
    await readFile(path.join(dataDir, 'rider-state.json'), 'utf8'),
  ) as RiderState;
  expect(
    saved.sessions.filter((ride) => ride.id.startsWith('legacy-')),
  ).toEqual(seed.sessions);
  expect(
    saved.sessions.find((ride) => !ride.id.startsWith('legacy-'))?.workoutId,
  ).toBe('threshold-seesaw-society');
  await app.close();
  await launch();
  expect(
    JSON.parse(await readFile(path.join(dataDir, 'rider-state.json'), 'utf8')),
  ).toEqual(saved);
  await page.locator('.sidebar nav button').nth(1).click();
  await page.getByRole('button', { name: 'Recovery 4', exact: true }).click();
  await page.getByRole('button', { name: /Coffee spin/ }).click();
  await expect(page.locator('.workout-meta')).toContainText('30 min');
  await expect(page.locator('.interval-row')).toHaveCount(3);
  await page.locator('.sidebar nav button').nth(2).click();
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  await page
    .getByLabel('Functional threshold power', { exact: true })
    .fill('220');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Edit profile', exact: true }),
  ).toBeVisible();
  await page.locator('.sidebar nav button').nth(1).click();
  await page.getByRole('button', { name: 'VO2 Max 10', exact: true }).click();
  await page.getByRole('button', { name: /Matchbox/ }).click();
  await expect(page.locator('.interval-row').nth(3)).toContainText('260 W');
  await expect(page.locator('.chart-caption')).toContainText('220 W FTP');
});

test('a second process preserves saved rides and unfinished edits in the owning window', async () => {
  const seed = generatePlan(syntheticProfile, '2026-11-03');
  await launch(seed);
  await page.locator('.workout-tile').first().click();
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await page.getByLabel('Notes').fill('Keep this confirmed edit.');
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByText('Keep this confirmed edit.')).toBeVisible();
  await page.locator('.sidebar nav button').nth(2).click();
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  await page.getByLabel('What should we call you?').fill('Still editing');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].minimize(),
  );
  await secondLaunch();
  expect(
    await app.evaluate(({ BrowserWindow }) => ({
      count: BrowserWindow.getAllWindows().length,
      minimized: BrowserWindow.getAllWindows()[0].isMinimized(),
      visible: BrowserWindow.getAllWindows()[0].isVisible(),
    })),
  ).toEqual({ count: 1, minimized: false, visible: true });
  await expect(page.getByLabel('What should we call you?')).toHaveValue(
    'Still editing',
  );
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Still editing', exact: true }),
  ).toBeVisible();
  const saved = JSON.parse(
    await readFile(path.join(dataDir, 'rider-state.json'), 'utf8'),
  ) as RiderState;
  expect(saved.profile.name).toBe('Still editing');
  expect(
    saved.sessions.filter((ride) => ride.notes === 'Keep this confirmed edit.'),
  ).toHaveLength(1);
  if (process.platform === 'darwin') {
    await page.close();
    const reopened = app.waitForEvent('window');
    await secondLaunch();
    page = await reopened;
    await expect(
      page.getByRole('heading', { name: 'Your time. Your training.' }),
    ).toBeVisible();
  }
  await app.close();
  await launch();
  expect(
    JSON.parse(await readFile(path.join(dataDir, 'rider-state.json'), 'utf8')),
  ).toEqual(saved);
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
      bluetoothApi: Object.keys(window.dropped?.bluetooth ?? {}),
      rideApi: Object.keys(window.dropped?.rides ?? {}),
    })),
  ).toEqual({
    require: 'undefined',
    process: 'undefined',
    api: ['read', 'write', 'rides', 'bluetooth'],
    bluetoothApi: ['begin', 'choose', 'end', 'onDevices'],
    rideApi: ['create', 'append', 'list', 'read', 'exportFit'],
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

test('CSP rejects a reachable loopback endpoint while the renderer is online', async () => {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    response.writeHead(200, { 'Access-Control-Allow-Origin': '*' });
    response.end('reachable fixture');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing fixture address');
    const url = `http://127.0.0.1:${address.port}/csp-fixture`;
    await launch(generatePlan(syntheticProfile, '2026-11-03'));
    expect(await (await fetch(url)).text()).toBe('reachable fixture');
    expect(
      await app.evaluate(
        async ({ net }, url) => (await net.fetch(url)).text(),
        url,
      ),
    ).toBe('reachable fixture');
    const baseline = requests;
    const result = await page.evaluate(async (url) => {
      const violation = new Promise<{ directive: string; uri: string }>(
        (resolve) => {
          document.addEventListener(
            'securitypolicyviolation',
            (event) => {
              resolve({
                directive: event.effectiveDirective,
                uri: event.blockedURI,
              });
            },
            { once: true },
          );
        },
      );
      const outcome = await fetch(url).then(
        () => 'allowed',
        () => 'blocked',
      );
      return { outcome, violation: await violation };
    }, url);
    expect(result).toEqual({
      outcome: 'blocked',
      violation: { directive: 'connect-src', uri: url },
    });
    expect(requests).toBe(baseline);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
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

test('offline edits and optional FTP work, with keyboard focus contained in the ride editor', async ({}, info) => {
  const seed = generatePlan({ ...syntheticProfile, ftp: null }, '2026-11-03');
  await launch(seed);
  await app.evaluate(() => {
    const fs = process.getBuiltinModule('fs/promises');
    const writeFile = fs.writeFile;
    // Keep this fixture's editor visible while the main-process save is pending.
    fs.writeFile = async (...args: Parameters<typeof fs.writeFile>) => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      await writeFile(...args);
    };
  });
  await page.context().setOffline(true);
  await page.locator('.workout-tile').first().click();
  await expect(page.locator('.interval-row').first()).toContainText('% FTP');
  if (process.env.VITE_ACCESSIBLE_INTERVAL_TABLE === 'true') {
    const table = page.getByRole('table', { name: 'One block at a time' });
    await expect(
      table.getByRole('row').nth(1).getByRole('cell').nth(1),
    ).toContainText('% FTP');
  }
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  const editedDate = await page.getByLabel('Ride date').inputValue();
  const editedWorkout = await page
    .getByLabel('Workout', { exact: true })
    .inputValue();
  const editedRide = seed.sessions.find(
    (ride) => ride.date === editedDate && ride.workoutId === editedWorkout,
  )!;
  expect(editedRide).toBeDefined();
  await page.getByLabel('Notes').fill('<b>Keep this as a note</b>');
  await page.getByRole('button', { name: 'Save ride', exact: true }).focus();
  await page.keyboard.press('Tab');
  expect(
    await page
      .getByRole('dialog')
      .evaluate((dialog) => dialog.contains(document.activeElement)),
  ).toBe(true);
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.ride-notes p')).toHaveText(
    '<b>Keep this as a note</b>',
  );
  await expect(page.locator('.ride-notes b')).toHaveCount(0);
  const statePath = path.join(dataDir, 'rider-state.json');
  const saved = JSON.parse(await readFile(statePath, 'utf8')) as RiderState;
  expect(saved.sessions.find((ride) => ride.id === editedRide.id)?.notes).toBe(
    '<b>Keep this as a note</b>',
  );
  await info.attach('before-restart-state', {
    body: JSON.stringify(saved),
    contentType: 'application/json',
  });
  const trace = info.outputPath('before-restart-trace.zip');
  await app.context().tracing.stop({ path: trace });
  await info.attach('before-restart-trace', {
    path: trace,
    contentType: 'application/zip',
  });
  await app.close();
  await launch();
  expect(JSON.parse(await readFile(statePath, 'utf8'))).toEqual(saved);
  expect(
    JSON.parse((await page.evaluate(() => window.dropped!.read()))!),
  ).toEqual(saved);
  const dateLabel = parseDate(editedDate).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  await page
    .locator('.calendar-day')
    .filter({ has: page.getByLabel(dateLabel, { exact: true }) })
    .locator('.workout-tile')
    .click();
  await expect(page.locator('.ride-notes p')).toHaveText(
    '<b>Keep this as a note</b>',
  );
});

test('onboarding colors keep readable text, controls and keyboard focus', async () => {
  await launch();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await contrast(page.locator('.onboarding-message p'));
  await contrast(page.locator('.intro-copy'));
  await contrast(page.locator('.goal-option.selected small'));
  await contrast(page.locator('.goal-option.selected > svg'), 'color', 3);
  await contrast(page.locator('.goal-option.selected'), 'border-top-color', 3);
  await contrast(
    page.locator('.selected .radio-mark'),
    'background-color',
    3,
    true,
  );
  const input = page.getByLabel('What should we call you?');
  await contrast(input, 'border-top-color', 3);
  await page.keyboard.press('Tab');
  await input.focus();
  await expect(input).toHaveCSS('outline-style', 'solid');
  await contrast(input, 'outline-color', 3, true);
  const goal = page.locator('.goal-option.selected');
  await goal.locator('input').focus();
  await expect(goal).toHaveCSS('outline-style', 'solid');
  await contrast(goal, 'outline-color', 3, true);
  const action = page.getByRole('button', { name: 'Continue', exact: true });
  await contrast(action);
  await action.hover();
  await contrast(action);
  await action.click();
  await contrast(page.getByRole('alert'));
});

test('workspace colors preserve contrast for selection, hover, chart fills and secondary text', async () => {
  await launch(generatePlan(syntheticProfile, '2026-11-03'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await contrast(page.locator('.sidebar nav .active'));
  await contrast(page.locator('.workspace-label'));
  await contrast(page.locator('.rider-button small'));
  await contrast(page.locator('.page-heading p'));
  await contrast(page.locator('.local-status'));
  const navigation = page.locator('.sidebar nav button').nth(1);
  await navigation.hover();
  await contrast(navigation);
  await page.keyboard.press('Tab');
  await navigation.focus();
  await expect(navigation).toHaveCSS('outline-style', 'solid');
  await contrast(navigation, 'outline-color', 3, true);
  for (const tile of await page.locator('.workout-tile').all()) {
    await tile.hover();
    await contrast(tile.locator('.tile-category'));
    for (const bar of await tile.locator('.chart-block').all())
      await contrast(bar, 'fill', 3);
  }
  await navigation.click();
  for (const selection of await page.locator('.filter-tabs .selected').all())
    await contrast(selection);
  for (const category of [
    'endurance',
    'tempo',
    'sweet-spot',
    'threshold',
    'vo2',
    'recovery',
  ]) {
    await contrast(page.locator(`.chart-block.${category}`).first(), 'fill', 3);
    await contrast(page.locator(`.category.${category}`).first());
  }
  await contrast(page.locator('.library-card p').first());
  await page.getByRole('button', { name: /Rolling hills/ }).click();
  await contrast(page.locator('.chart-tick').first(), 'fill');
  await contrast(page.locator('.chart-caption'));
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

test('performance: startup and a 1000-session calendar have repeatable CPU-throttled measurements', async ({}, info) => {
  const seed = generatePlan(syntheticProfile, '2026-11-03');
  seed.sessions = Array.from({ length: 1000 }, (_, index) => ({
    id: `synthetic-${index}`,
    workoutId: 'endurance-60',
    date: addDays(seed.planStart, index),
    source: 'manual',
    notes: 'Synthetic performance fixture',
  }));
  await launch(seed);
  const cpuThrottleRate = 4;
  const cdpSession = await page.context().newCDPSession(page);
  const measureWorkload = async () => {
    const navigationStart = performance.now();
    await page
      .getByRole('button', { name: 'Workout library', exact: false })
      .first()
      .click();
    await expect(page.locator('.library-card')).toHaveCount(60);
    const navigationMs = performance.now() - navigationStart;
    const calendarStart = performance.now();
    await page
      .getByRole('button', { name: 'Calendar', exact: false })
      .first()
      .click();
    await expect(page.locator('.workout-tile')).toHaveCount(7);
    await page.getByRole('button', { name: 'Next week', exact: true }).click();
    await expect(page.locator('.workout-tile')).toHaveCount(7);
    return { navigationMs, calendarMs: performance.now() - calendarStart };
  };
  await cdpSession.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const unthrottled = await measureWorkload();
  await page
    .getByRole('button', { name: 'Previous week', exact: true })
    .click();
  await expect(page.locator('.workout-tile')).toHaveCount(7);
  await cdpSession.send('Emulation.setCPUThrottlingRate', {
    rate: cpuThrottleRate,
  });
  const throttled = await measureWorkload();
  await cdpSession.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await cdpSession.detach();
  const metrics = {
    platform: process.platform,
    background: process.env.DROPPED_BACKGROUND_TESTS === '1',
    electron: await app.evaluate(() => process.versions.electron),
    startupMs,
    cpuThrottleRate,
    unthrottled,
    throttled,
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
  expect(unthrottled.navigationMs).toBeLessThan(3_000);
  expect(unthrottled.calendarMs).toBeLessThan(5_000);
});
