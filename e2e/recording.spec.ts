import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createServer, type ViteDevServer } from 'vite';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import FitParser from 'fit-file-parser';
import { createRideStore } from '../electron/recording/store.mjs';
import { epoch, header, sample } from '../src/recording/fixtures.test-helper';

let server: ViteDevServer;
let app: ElectronApplication;
let page: Page;
let dataDir: string;
test.beforeAll(async () => {
  server = await createServer({
    server: { host: '127.0.0.1', port: 5180, strictPort: false },
    logLevel: 'error',
  });
  await server.listen();
});
test.afterAll(async () => {
  await server.close();
});
test.beforeEach(async () => {
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(path.resolve('.desktop-test-data', 'recording-'));
  const store = createRideStore(path.join(dataDir, 'rides', 'v1'));
  await store.create(header());
  await store.append(header().id, [
    { ...sample(1, 1000), executionSequence: 2 },
    {
      seq: 2,
      at: epoch + 1000,
      elapsedMs: 1000,
      activeMs: 1000,
      type: 'interval-end',
      index: 0,
      outcome: 'skipped',
      executionSequence: 4,
    },
    { ...sample(3, 2000, 0), executionSequence: 4 },
  ]);
  await launchFixture();
});
async function launchFixture() {
  const origin = server.resolvedUrls?.local[0];
  if (!origin) throw new Error('Recording fixture did not start.');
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
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      'e2e/fixtures/recording-main.cjs',
    ],
    env: {
      ...env,
      DROPPED_DATA_DIR: dataDir,
      DROPPED_RECORDING_FIXTURE_URL: `${origin}e2e/fixtures/recording.html`,
    },
  });
  page = await app.firstWindow();
  await expect(
    page.getByRole('heading', { name: 'Ride history' }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
test.afterEach(async ({}, info) => {
  if (page && !page.isClosed() && info.status !== info.expectedStatus)
    await page.screenshot({ path: info.outputPath('failure.png') });
  if (app) await app.close();
  await rm(dataDir, { recursive: true, force: true });
});

test('ride history refresh failure keeps rides visible and clears after retry', async () => {
  await expect(
    page.getByRole('button', { name: /Synthetic interval ride/ }),
  ).toBeVisible();

  await page.evaluate(() => {
    const fixture = window.rideFixture as typeof window.rideFixture & {
      failNextList(): void;
      setNextListWorkoutName(name: string): void;
    };
    fixture.setNextListWorkoutName('Refreshed synthetic interval ride');
    fixture.failNextList();
  });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();

  await expect(page.getByRole('alert')).toContainText(
    'Synthetic ride history refresh failed.',
  );
  await expect(
    page.getByRole('button', { name: /Synthetic interval ride/ }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Refresh', exact: true }).click();

  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(
    page.getByRole('button', {
      name: /Refreshed synthetic interval ride/,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Synthetic interval ride/ }),
  ).toHaveCount(0);
});

test('history shows measured versus planned work and exports a strictly decodable FIT file', async ({}, info) => {
  await page.getByRole('button', { name: /Synthetic interval ride/ }).click();
  await expect(
    page.getByRole('cell', { name: 'skipped', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('cell', { name: '0 W', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Continue from your last save')).toBeVisible();
  const accessibility = await new AxeBuilder({ page })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  const evidence = process.env.DROPPED_EVIDENCE_DIR ?? info.outputDir;
  await mkdir(evidence, { recursive: true });
  const screenshot = path.join(evidence, 'ride-history-recovery.png');
  await page.screenshot({ path: screenshot, fullPage: true });
  await info.attach('Ride history with synthetic data', {
    path: screenshot,
    contentType: 'image/png',
  });
  const destination = path.join(dataDir, 'export.fit');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, destination);
  await page.getByRole('button', { name: 'Export FIT', exact: true }).click();
  await expect(page.getByText('FIT file exported.')).toBeVisible();
  const data = await new FitParser({ force: false, strict: true }).parseAsync(
    await readFile(destination),
  );
  expect(data.records?.map((record) => record.power)).toEqual([150, 0]);
  expect(data.sessions?.[0].total_timer_time).toBe(2);
  expect(data.laps?.map((lap) => lap.total_timer_time)).toEqual([1, 1]);
});

test('recovery requires explicit resume and retains durable skipped intervals', async () => {
  await page.clock.install({ time: epoch + 3_600_000 });
  await page.clock.pauseAt(epoch + 3_601_000);
  await page.reload();
  await page.getByRole('button', { name: /Synthetic interval ride/ }).click();
  await page.getByRole('button', { name: 'Resume saved ride' }).click();
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText('0:59');
  await page.clock.runFor(60000);
  await expect(page.getByRole('timer')).toHaveText('0:59');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.runFor(2000);
  await page
    .getByRole('button', { name: 'Save recording', exact: true })
    .click();
  await expect(page.getByText('Recording saved.')).toBeVisible();
  const saved = await createRideStore(path.join(dataDir, 'rides', 'v1')).read(
    header().id,
  );
  expect(saved.activeMs).toBe(4000);
  expect(saved.elapsedMs).toBe(4000);
  expect(saved.intervals[0].outcome).toBe('skipped');
  await page.clock.runFor(1000);
  const closed = app.waitForEvent('close');
  if (process.platform === 'win32') {
    const pid = app.process().pid;
    if (!pid) throw new Error('The recording fixture has no process ID.');
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F']);
  } else {
    app.process().kill('SIGKILL');
  }
  await closed;
  await launchFixture();
  await page.getByRole('button', { name: /Synthetic interval ride/ }).click();
  await expect(page.getByText('Continue from your last save')).toBeVisible();
  const recovered = await createRideStore(
    path.join(dataDir, 'rides', 'v1'),
  ).read(header().id);
  expect(recovered).toMatchObject({
    activeMs: 4000,
    elapsedMs: 4000,
    recoverable: true,
  });
});

test('declining resume preserves the partial ride as terminal interrupted', async () => {
  await page.getByRole('button', { name: /Synthetic interval ride/ }).click();
  await page.getByRole('button', { name: 'Keep as interrupted' }).click();
  await expect(
    page.getByText('The saved portion is kept as an interrupted ride.'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Resume saved ride' }),
  ).toHaveCount(0);
  const saved = await createRideStore(path.join(dataDir, 'rides', 'v1')).read(
    header().id,
  );
  expect(saved).toMatchObject({
    outcome: 'interrupted',
    recoverable: false,
    activeMs: 2000,
  });
});

test('real monotonic clocks keep a new ride recording across pause and resume', async () => {
  await page.getByRole('button', { name: 'Start synthetic ride' }).click();
  const activeRide = async () => {
    const list = await page.evaluate(() => window.rideFixture.list());
    return list.rides.find((ride) => ride.id !== header().id);
  };
  await expect
    .poll(async () => (await activeRide())?.activeMs ?? 0)
    .toBeGreaterThan(1000);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page
    .getByRole('button', { name: 'Save recording', exact: true })
    .click();
  const paused = await activeRide();
  expect(paused?.status).toBe('paused');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect
    .poll(async () => (await activeRide())?.activeMs ?? 0)
    .toBeGreaterThan(paused!.activeMs + 1000);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect((await activeRide())?.status).toBe('recording');
});
