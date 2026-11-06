import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
  type TestInfo,
} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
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
  monday,
  riderStateV2Schema,
  workoutById,
  type RiderState,
} from '../src/domain';
import { snapshotWorkout } from '../src/personal-workouts';
import type { RideEvent, RideHeader } from '../src/recording/types';

let app: ElectronApplication | undefined;
let page: Page;
let dataDir: string;
let statePath: string;
let original: RiderState;
const pageErrors: string[] = [];

function seed(): RiderState {
  const today = dateKey(new Date());
  const targetDate = addDays(today, 1);
  const start = addDays(monday(today), -14);
  return riderStateV2Schema.parse({
    version: 2,
    profile: {
      ...defaultProfile,
      name: 'Synthetic adaptation rider',
      weeklyHours: 15,
      availability: [240, 240, 240, 240, 240, 240, 240],
    },
    planStart: start,
    sessions: [
      {
        id: 'target',
        workoutId: 'endurance-75',
        date: targetDate,
        notes: 'Keep my synthetic note.',
        source: 'manual',
      },
      {
        id: 'protected',
        workoutId: 'endurance-45',
        date: targetDate,
        notes: 'Unrelated manual ride.',
        source: 'manual',
      },
    ],
    personalWorkouts: [],
    favoriteWorkoutIds: ['endurance-75'],
    trainingPlans: [
      {
        version: 1,
        id: 'synthetic-plan',
        createdAt: new Date().toISOString(),
        input: {
          startDate: start,
          weeks: 4,
          goal: 'endurance',
          experience: 'regular',
          weeklyHours: 15,
          recentWeeklyHours: 6,
          availability: [240, 240, 240, 240, 240, 240, 240],
          style: 'mostly-easy',
        },
        sessionIds: ['target'],
        weeks: Array.from({ length: 4 }, (_, index) => ({
          startDate: addDays(start, index * 7),
          phase: 'build',
          targetMinutes: 400,
        })),
      },
    ],
    effortFeedback: [],
    adaptationReceipts: [],
  });
}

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
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), '.'],
    env: { ...env, DROPPED_DATA_DIR: dataDir, DROPPED_BACKGROUND_TESTS: '1' },
  });
  page = await app.firstWindow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function recordSyntheticRide(feedback = true) {
  const workout = snapshotWorkout(workoutById('endurance-75'));
  const header: RideHeader = {
    version: 1,
    id: randomUUID(),
    startedAt: Date.now() - 2 * 60 * 60_000,
    prescription: { workout, ftp: null },
  };
  await page.evaluate((header) => window.dropped!.rides.create(header), header);
  let activeMs = 0;
  const events: RideEvent[] = workout.blocks.map((block, index) => {
    activeMs += block.minutes * 60_000;
    return {
      seq: index + 1,
      at: header.startedAt + activeMs,
      elapsedMs: activeMs,
      activeMs,
      type: 'interval-end',
      index,
      outcome: 'completed',
    };
  });
  events.push({
    seq: events.length + 1,
    at: header.startedAt + activeMs,
    elapsedMs: activeMs,
    activeMs,
    type: 'finish',
    outcome: 'completed',
  });
  const ride = await page.evaluate(
    ({ id, events }) => window.dropped!.rides.append(id, events),
    { id: header.id, events },
  );
  expect(ride).toMatchObject({
    outcome: 'completed',
    recoverable: false,
    activeMs,
    power: { mean: null },
    heartRate: { mean: null },
  });
  if (feedback) {
    const state = await saved();
    state.effortFeedback = [
      {
        kind: 'ride',
        rideId: ride.id,
        rideRevision: ride.lastSeq,
        effort: 'too-hard',
        recordedAt: Date.now(),
      },
    ];
    await page.evaluate(
      (state) => window.dropped!.write(JSON.stringify(state)),
      state,
    );
  }
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Your time. Your training.' }),
  ).toBeVisible();
  return ride;
}

async function saved() {
  return riderStateV2Schema.parse(
    JSON.parse(await readFile(statePath, 'utf8')),
  );
}

async function openReview() {
  await page
    .getByRole('button', { name: 'Training adjustments', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Review training adjustments' }),
  ).toBeVisible();
}

async function evidence(info: TestInfo, name: string) {
  const directory =
    process.env.DROPPED_EVIDENCE_DIR ?? info.outputPath('evidence');
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await info.attach(name, { path: file, contentType: 'image/png' });
}

test.beforeEach(async () => {
  pageErrors.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(path.resolve('.desktop-test-data', 'adaptations-'));
  statePath = path.join(dataDir, 'rider-state.json');
  original = seed();
  await writeFile(statePath, JSON.stringify(original));
  await launch();
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  await rm(dataDir, { recursive: true, force: true });
  expect(pageErrors).toEqual([]);
});

test('production effort feedback is optional and saves independently of adjustment approval', async ({}, info) => {
  const ride = await recordSyntheticRide(false);
  await page.getByRole('button', { name: 'Ride history', exact: true }).click();
  await page.getByRole('button', { name: /Scenic Detour/ }).click();
  await expect(
    page.getByRole('heading', { name: 'How did that ride feel?' }),
  ).toBeVisible();
  const save = page.getByRole('button', { name: 'Save effort feedback' });
  await expect(save).toBeDisabled();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await page
    .getByRole('radio', { name: 'Too hard today', exact: true })
    .check();
  expect((await saved()).effortFeedback).toEqual([]);
  await openReview();
  await expect(
    page.getByRole('button', { name: 'Accept this adjustment' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Ride history', exact: true }).click();
  await page.getByRole('button', { name: /Scenic Detour/ }).click();
  await expect(save).toBeDisabled();
  await page
    .getByRole('radio', { name: 'Too hard today', exact: true })
    .check();
  await save.click();
  await expect.poll(async () => (await saved()).effortFeedback.length).toBe(1);
  expect((await saved()).effortFeedback[0]).toMatchObject({
    kind: 'ride',
    rideId: ride.id,
    rideRevision: ride.lastSeq,
    effort: 'too-hard',
  });
  expect((await saved()).sessions).toEqual(original.sessions);
  expect((await saved()).adaptationReceipts).toEqual([]);
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(900, 650),
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const accessibility = await new AxeBuilder({ page })
    .setLegacyMode()
    .analyze();
  expect(accessibility.violations).toEqual([]);
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1100, 900),
  );
  await page
    .getByRole('heading', { name: 'How did that ride feel?' })
    .scrollIntoViewIfNeeded();
  await evidence(info, 'adaptation-effort-feedback');
  await openReview();
  await expect(
    page.getByRole('button', { name: 'Accept this adjustment' }),
  ).toBeVisible();
  expect((await saved()).adaptationReceipts).toEqual([]);
});

test('production adaptations require consent and preserve accept/undo across restart', async ({}, info) => {
  await recordSyntheticRide();
  await page.context().setOffline(true);
  await openReview();
  const review = page.getByRole('region', {
    name: 'Review training adjustments',
  });
  await expect(
    review.getByText('Try a shorter ride', { exact: true }),
  ).toBeVisible();
  await expect(review).toContainText('Limits and uncertainty');
  expect((await saved()).sessions).toEqual(original.sessions);
  expect((await saved()).adaptationReceipts).toEqual([]);
  await evidence(info, 'adaptation-before-approval');
  const accessibility = await new AxeBuilder({ page })
    .setLegacyMode()
    .analyze();
  expect(accessibility.violations).toEqual([]);
  await review
    .getByRole('button', { name: 'Accept this adjustment', exact: true })
    .click();
  await expect
    .poll(async () => (await saved()).adaptationReceipts.length)
    .toBe(1);
  const accepted = await saved();
  expect(accepted.sessions[0].workoutId).toBe('endurance-60');
  expect(accepted.sessions[0].notes).toBe(original.sessions[0].notes);
  expect(accepted.sessions[1]).toEqual(original.sessions[1]);
  expect(accepted.adaptationReceipts[0].after).toEqual(accepted.sessions[0]);
  await expect(
    review.getByRole('button', { name: 'Accept this adjustment' }),
  ).toHaveCount(0);
  await evidence(info, 'adaptation-accepted');
  await app!.close();
  app = undefined;
  await launch();
  await openReview();
  await page
    .getByRole('button', { name: 'Undo adjustment', exact: true })
    .click();
  await expect
    .poll(async () => (await saved()).adaptationReceipts[0].undoneAt)
    .not.toBeNull();
  const undone = await saved();
  expect(undone.sessions).toEqual(original.sessions);
  expect(undone.effortFeedback).toEqual(accepted.effortFeedback);
  expect(undone.favoriteWorkoutIds).toEqual(original.favoriteWorkoutIds);
  await evidence(info, 'adaptation-undone');
  await page.reload();
  await openReview();
  await expect(
    page.getByRole('button', { name: 'Undo adjustment', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Accept this adjustment', exact: true }),
  ).toHaveCount(0);
});

test('production missed-session reports keep unknown work out of catch-up scheduling', async () => {
  const state = await saved();
  state.sessions.push({
    ...state.sessions[0],
    id: 'missed',
    date: addDays(dateKey(new Date()), -1),
  });
  state.trainingPlans[0].sessionIds.push('missed');
  await page.evaluate(
    (state) => window.dropped!.write(JSON.stringify(state)),
    state,
  );
  await page.reload();
  await openReview();
  await page
    .getByText('Past sessions with unknown completion', { exact: true })
    .click();
  await expect(
    page.getByText('A missing recording leaves completion unknown.', {
      exact: false,
    }),
  ).toBeVisible();
  expect((await saved()).effortFeedback).toEqual([]);
  await page
    .getByRole('button', { name: 'I missed this session', exact: true })
    .click();
  await expect.poll(async () => (await saved()).effortFeedback.length).toBe(1);
  expect((await saved()).effortFeedback[0]).toMatchObject({
    kind: 'missed-session',
    sessionId: 'missed',
  });
  expect((await saved()).sessions).toEqual(state.sessions);
  expect((await saved()).adaptationReceipts).toEqual([]);
  await expect(
    page.getByText('You reported missed work.', { exact: false }),
  ).toBeVisible();
});

test('production adaptation writes surface failure and retain consent for retry', async () => {
  await recordSyntheticRide();
  await openReview();
  const backup = path.join(dataDir, 'original-rider-state.json');
  await rename(statePath, backup);
  await mkdir(statePath);
  await page.getByRole('button', { name: 'Accept this adjustment' }).click();
  await expect(
    page
      .getByRole('region', { name: 'Review training adjustments' })
      .getByRole('alert'),
  ).toBeVisible();
  expect(JSON.parse(await readFile(backup, 'utf8')).adaptationReceipts).toEqual(
    [],
  );
  await expect(
    page.getByText('Adjustment saved. You can undo it below.', { exact: true }),
  ).toHaveCount(0);
  await rm(statePath, { recursive: true });
  await rename(backup, statePath);
  await page.getByRole('button', { name: 'Accept this adjustment' }).click();
  await expect
    .poll(async () => (await saved()).adaptationReceipts.length)
    .toBe(1);
});

test('production acceptance rejects a changed on-disk plan without overwriting it', async ({}, info) => {
  await recordSyntheticRide();
  await openReview();
  const changed = await saved();
  changed.sessions[0].notes = 'A newer synthetic calendar edit.';
  await writeFile(statePath, JSON.stringify(changed));
  await page.getByRole('button', { name: 'Accept this adjustment' }).click();
  await expect(
    page
      .getByRole('region', { name: 'Review training adjustments' })
      .getByRole('alert'),
  ).toContainText(/changed|fresh|review/i);
  expect((await saved()).sessions).toEqual(changed.sessions);
  expect((await saved()).adaptationReceipts).toEqual([]);
  await evidence(info, 'adaptation-stale-rejected');
});
