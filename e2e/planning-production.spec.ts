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
import {
  addDays,
  dateKey,
  defaultProfile,
  generatePlan,
  monday,
  stateSchema,
  workoutById,
  type RiderState,
} from '../src/domain';
import { duplicateWorkout, snapshotWorkout } from '../src/personal-workouts';
import { buildPlan, planSessionConflict } from '../src/planning';

let app: ElectronApplication | undefined;
let page: Page;
let dataDir: string;
const failures: string[] = [];
const today = dateKey(new Date());
const startDate = monday(today) === today ? today : addDays(monday(today), 7);
const originalId = 'synthetic-personal-ride';

function seedState(): RiderState {
  const personal = duplicateWorkout(workoutById('endurance-60'));
  personal.name = 'Saved sixty-minute ride';
  const savedPrescription = snapshotWorkout(personal);
  const currentPersonal = {
    ...personal,
    name: 'Current thirty-minute copy',
    revision: 2,
    blocks: workoutById('endurance-30').blocks,
  };
  return {
    ...generatePlan(
      {
        ...defaultProfile,
        name: 'Synthetic planner',
        weeklyHours: 2,
        availability: [0, 60, 0, 0, 0, 60, 0],
      },
      today,
    ),
    sessions: [
      {
        id: originalId,
        workoutId: personal.id,
        workoutSnapshot: savedPrescription,
        date: addDays(startDate, 1),
        notes: 'Keep my saved prescription',
        source: 'manual',
      },
      {
        id: 'synthetic-past-starter',
        workoutId: 'tempo-45',
        date: addDays(startDate, -28),
        notes: 'Keep original starter meaning',
        source: 'starter',
      },
    ],
    personalWorkouts: [currentPersonal],
    favoriteWorkoutIds: [personal.id],
    effortFeedback: [
      {
        kind: 'missed-session',
        sessionId: 'synthetic-past-starter',
        recordedAt: Date.now(),
      },
    ],
  };
}
async function launch(seed?: RiderState) {
  if (seed)
    await writeFile(
      path.join(dataDir, 'rider-state.json'),
      JSON.stringify(seed),
    );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) =>
        value !== undefined &&
        !['ELECTRON_RUN_AS_NODE', 'DROPPED_DEV_URL', 'NODE_OPTIONS'].includes(
          key,
        ),
    ),
  ) as Record<string, string>;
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
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
async function readState() {
  return stateSchema.parse(
    JSON.parse(await readFile(path.join(dataDir, 'rider-state.json'), 'utf8')),
  );
}
async function openBuilder() {
  await page.getByRole('button', { name: 'Build a plan', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Build a training plan' }),
  ).toBeVisible();
}
async function preparePreview() {
  await openBuilder();
  await page.getByLabel('Recent weekly riding hours').fill('3');
  await page.getByLabel('Weekly riding limit (hours)').fill('5');
  for (const [day, minutes] of [
    ['Monday', 60],
    ['Tuesday', 60],
    ['Wednesday', 0],
    ['Thursday', 60],
    ['Friday', 0],
    ['Saturday', 120],
    ['Sunday', 0],
  ] as const)
    await page.getByLabel(`${day} available minutes`).fill(String(minutes));
  await page.getByRole('button', { name: 'Preview plan', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Review your training plan' }),
  ).toBeVisible();
}
async function applyPreview() {
  await page.getByRole('checkbox', { name: 'I reviewed the rides' }).check();
  await page.getByRole('button', { name: 'Apply plan', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
}
async function capture(info: TestInfo, name: string) {
  const file = info.outputPath(`${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await info.attach(name, { path: file, contentType: 'image/png' });
  if (process.env.DROPPED_EVIDENCE_DIR) {
    await mkdir(process.env.DROPPED_EVIDENCE_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.DROPPED_EVIDENCE_DIR, `${name}.png`),
      fullPage: true,
    });
  }
}
async function accessibility(info: TestInfo) {
  const result = await new AxeBuilder({ page })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  await info.attach('production-planning-accessibility', {
    body: JSON.stringify({
      violations: result.violations,
      incomplete: result.incomplete,
    }),
    contentType: 'application/json',
  });
  expect(
    result.violations.map((rule) => ({
      id: rule.id,
      nodes: rule.nodes.map((node) => node.target),
    })),
  ).toEqual([]);
}
test.beforeEach(async () => {
  failures.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(
    path.resolve('.desktop-test-data', 'planning-production-'),
  );
});
test.afterEach(async ({}, info) => {
  if (app && page && !page.isClosed() && info.status !== info.expectedStatus)
    await capture(info, 'production-planning-failure');
  await app?.close();
  app = undefined;
  await rm(dataDir, { recursive: true, force: true });
  expect(failures).toEqual([]);
});

test('production builder appends reviewed plans and preserves v2 metadata and personal snapshots across restart', async ({}, info) => {
  const seed = seedState();
  await launch(seed);
  await preparePreview();
  await accessibility(info);
  await page
    .getByText(/^Rides for /)
    .first()
    .click();
  await expect(
    page.getByText('Saved sixty-minute ride', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('1h / Keeping', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Apply plan', exact: true }),
  ).toBeDisabled();
  expect(await readState()).toEqual(seed);
  await capture(info, 'plan-builder-production-preview');
  await page
    .getByRole('checkbox', { name: 'I reviewed the rides' })
    .scrollIntoViewIfNeeded();
  await capture(info, 'plan-builder-production-confirmation');
  await applyPreview();
  const applied = await readState();
  expect(applied.trainingPlans).toHaveLength(1);
  expect(applied.sessions.slice(0, seed.sessions.length)).toEqual(
    seed.sessions,
  );
  expect(applied.profile).toEqual(seed.profile);
  expect(applied.personalWorkouts).toEqual(seed.personalWorkouts);
  expect(applied.favoriteWorkoutIds).toEqual(seed.favoriteWorkoutIds);
  expect(applied.effortFeedback).toEqual(seed.effortFeedback);
  expect(applied.trainingPlans[0].sessionIds).not.toContain(originalId);
  expect(applied.trainingPlans[0].input.weeklyHours).toBe(5);
  for (const session of applied.sessions.filter((ride) =>
    applied.trainingPlans[0].sessionIds.includes(ride.id),
  )) {
    const plan = applied.trainingPlans[0];
    expect(
      planSessionConflict(
        plan.input,
        applied.sessions,
        session,
        plan.weeks.find((week) => week.startDate === monday(session.date))!,
      ),
    ).toBeNull();
  }
  await capture(info, 'plan-builder-production-calendar');
  await app!.close();
  app = undefined;
  await launch();
  expect(await readState()).toEqual(applied);
  await expect(
    page.getByRole('button', { name: /Saved sixty-minute ride/ }),
  ).toBeVisible();
  await accessibility(info);
});

test('production builder keeps failed saves unapplied and supports a single atomic retry', async () => {
  const seed = seedState();
  await launch(seed);
  await preparePreview();
  const file = path.join(dataDir, 'rider-state.json');
  const backup = path.join(dataDir, 'rider-state-before-plan.json');
  await rename(file, backup);
  await mkdir(file);
  await page.getByRole('checkbox', { name: 'I reviewed the rides' }).check();
  await page.getByRole('button', { name: 'Apply plan', exact: true }).click();
  await expect(page.locator('.plan-builder').getByRole('alert')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Review your training plan' }),
  ).toBeVisible();
  expect(JSON.parse(await readFile(backup, 'utf8'))).toEqual(seed);
  await rm(file, { recursive: true });
  await rename(backup, file);
  await page.getByRole('button', { name: 'Apply plan', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
  const applied = await readState();
  expect(applied.trainingPlans).toHaveLength(1);
  expect(applied.trainingPlans[0].sessionIds.length).toBe(
    applied.sessions.length - seed.sessions.length,
  );
});

test('production calendar edits preserve planned-day availability and protected recovery limits', async () => {
  await launch(seedState());
  await preparePreview();
  await applyPreview();
  const applied = await readState();
  const plan = applied.trainingPlans[0];
  const mondayRide = applied.sessions.find((ride) => ride.date === startDate)!;
  expect(plan.sessionIds).toContain(mondayRide.id);
  // Monday is unavailable in the profile, but explicitly available in this block.
  await page
    .locator('.workout-tile')
    .filter({ hasText: workoutById(mondayRide.workoutId).name })
    .first()
    .click();
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await page.getByLabel('Notes').fill('Plan availability still applies');
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(
    (await readState()).sessions.find((ride) => ride.id === mondayRide.id)
      ?.notes,
  ).toBe('Plan availability still applies');
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await page
    .getByLabel('Workout', { exact: true })
    .selectOption('endurance-90');
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'available riding time',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await page.getByRole('button', { name: /Back/ }).first().click();
  const saturdayRide = applied.sessions.find(
    (ride) => ride.date === addDays(startDate, 5),
  )!;
  await page
    .locator('.workout-tile')
    .filter({ hasText: workoutById(saturdayRide.workoutId).name })
    .first()
    .click();
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await page
    .getByLabel('Workout', { exact: true })
    .selectOption('endurance-90');
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'plan limit',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await page.getByRole('button', { name: /Back/ }).first().click();
  for (let week = 0; week < 3; week++)
    await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await page.locator('.workout-tile').first().click();
  await page.getByRole('button', { name: 'Edit scheduled ride' }).click();
  await page
    .getByLabel('Workout', { exact: true })
    .selectOption('tempo-false-flat-club');
  await page.getByRole('button', { name: 'Save ride', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'Recovery',
  );
  expect(
    (await readState()).sessions
      .filter((ride) => monday(ride.date) === plan.weeks[3].startDate)
      .every((ride) => ride.workoutId.startsWith('recovery-')),
  ).toBe(true);
});

test('production plan application respects the limits of an overlapping saved plan', async () => {
  const seed = seedState();
  const input = {
    startDate,
    weeks: 4 as const,
    goal: 'endurance' as const,
    experience: 'regular' as const,
    weeklyHours: 5,
    recentWeeklyHours: 3,
    availability: [60, 60, 0, 60, 0, 120, 0],
    style: 'mostly-easy' as const,
  };
  const preview = buildPlan(input, seed.sessions);
  const protectedRide = {
    id: 'synthetic-protected-plan-ride',
    workoutId: 'endurance-30',
    date: startDate,
    source: 'manual' as const,
    notes: 'Protect this recovery week',
  };
  seed.sessions.push(protectedRide);
  seed.trainingPlans = [
    {
      version: 1,
      id: 'synthetic-existing-plan',
      createdAt: new Date().toISOString(),
      input,
      sessionIds: [protectedRide.id],
      weeks: preview.weeks
        .map(({ startDate, phase, targetMinutes }) => ({
          startDate,
          phase,
          targetMinutes,
        }))
        .map((week, index) =>
          index ? week : { ...week, phase: 'recovery', targetMinutes: 90 },
        ),
    },
  ];
  await launch(seed);
  await preparePreview();
  await page.getByRole('checkbox', { name: 'I reviewed the rides' }).check();
  await page.getByRole('button', { name: 'Apply plan', exact: true }).click();
  await expect(page.locator('.plan-builder').getByRole('alert')).toBeVisible();
  expect(await readState()).toEqual(seed);
});

test('production builder rejects an externally changed calendar and previews the latest saved data', async () => {
  const seed = seedState();
  await launch(seed);
  await preparePreview();
  const changed: RiderState = {
    ...seed,
    sessions: seed.sessions.map((ride) =>
      ride.id === originalId
        ? { ...ride, notes: 'Saved externally while previewing' }
        : ride,
    ),
    profile: { ...seed.profile, ftp: 240 },
  };
  await writeFile(
    path.join(dataDir, 'rider-state.json'),
    JSON.stringify(changed),
  );
  await page.getByRole('checkbox', { name: 'I reviewed the rides' }).check();
  await page.getByRole('button', { name: 'Apply plan', exact: true }).click();
  await expect(
    page.locator('.plan-builder').getByRole('alert').first(),
  ).toContainText('calendar changed');
  await expect(
    page.getByRole('button', { name: 'Apply plan', exact: true }),
  ).toBeDisabled();
  expect(await readState()).toEqual(changed);
  await page.getByRole('button', { name: 'Edit plan settings' }).click();
  await page.getByRole('button', { name: 'Preview plan', exact: true }).click();
  await applyPreview();
  const applied = await readState();
  expect(applied.profile).toEqual(changed.profile);
  expect(applied.sessions.slice(0, changed.sessions.length)).toEqual(
    changed.sessions,
  );
  expect(applied.trainingPlans).toHaveLength(1);
});

test('production calendar protects preserved manual intensity across a plan boundary', async () => {
  const seed = seedState();
  seed.profile.availability[6] = 60;
  seed.sessions.push({
    id: 'preserved-manual-tempo',
    date: startDate,
    workoutId: 'tempo-45',
    source: 'manual',
    notes: 'Preserve this demanding day',
  });
  await launch(seed);
  await preparePreview();
  await applyPreview();
  const applied = await readState();
  expect(applied.trainingPlans[0].sessionIds).not.toContain(
    'preserved-manual-tempo',
  );
  await page
    .getByRole('button', { name: 'Schedule a ride', exact: true })
    .click();
  await page.getByLabel('Workout', { exact: true }).selectOption('tempo-45');
  await page.getByLabel('Ride date').fill(addDays(startDate, -1));
  await page
    .getByRole('button', { name: 'Add to calendar', exact: true })
    .click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'two clear calendar days',
  );
  expect(await readState()).toEqual(applied);
});
