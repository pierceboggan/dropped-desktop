import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

let server: ViteDevServer;
let app: ElectronApplication;
let page: Page;
let dataDir: string;
const failures: string[] = [];

test.beforeAll(async () => {
  server = await createServer({
    server: { host: '127.0.0.1', port: 5174, strictPort: false },
    logLevel: 'error',
  });
  await server.listen();
});
test.afterAll(async () => {
  await server.close();
});
test.beforeEach(async () => {
  failures.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(path.resolve('.desktop-test-data', 'player-'));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        !['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'DROPPED_DEV_URL'].includes(
          entry[0],
        ),
    ),
  );
  const origin = server.resolvedUrls?.local[0];
  if (!origin) throw new Error('Player fixture server did not start.');
  app = await _electron.launch({
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      'e2e/fixtures/player-main.cjs',
    ],
    env: {
      ...env,
      DROPPED_DATA_DIR: dataDir,
      DROPPED_PLAYER_FIXTURE_URL: `${origin}e2e/fixtures/player.html`,
    },
  });
  page = await app.firstWindow();
  page.on('pageerror', (error) => failures.push(error.message));
  const clockStart = Date.now();
  await page.clock.install({ time: clockStart });
  await page.clock.pauseAt(clockStart + 60_000);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Isolated player fixture' }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
});
test.afterEach(async ({}, info) => {
  if (page && !page.isClosed() && info.status !== info.expectedStatus)
    await page.screenshot({ path: info.outputPath('failure.png') });
  if (app) await app.close();
  await rm(dataDir, { recursive: true, force: true });
  expect(failures).toEqual([]);
});

test('player continues across pages and excludes paused time with keyboard controls', async () => {
  await page.getByRole('button', { name: 'Start simulated workout' }).click();
  await page.clock.runFor(1250);
  await expect(page.getByRole('timer')).toHaveText('0:59');
  await page.locator('summary').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('.player-intervals')).toHaveAttribute('open', '');
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.locator('.player-intervals')).not.toHaveAttribute(
    'open',
    '',
  );
  await page.getByRole('heading', { name: 'Simulated Lunch Lap' }).focus();
  await page.keyboard.press('Space');
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true }),
  ).toBeVisible();
  await page.locator('summary').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('.player-intervals')).toHaveAttribute('open', '');
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true }),
  ).toBeVisible();
  await page.getByRole('heading', { name: 'Simulated Lunch Lap' }).focus();
  await page.clock.runFor(60_000);
  await expect(page.getByRole('timer')).toHaveText('0:59');
  await page.keyboard.press('Space');
  await page
    .getByRole('button', { name: 'Fixture calendar', exact: true })
    .click();
  await page.clock.runFor(60_000);
  await expect(
    page.getByRole('heading', { name: 'Fixture calendar' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Workout player', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Steady endurance', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText('0:59');
  await page.getByRole('heading', { name: 'Simulated Lunch Lap' }).focus();
  await page.keyboard.press('n');
  await expect(
    page.getByRole('heading', { name: 'Cool down', exact: true }),
  ).toBeVisible();
  await page.clock.runFor(60_000);
  await expect(
    page.getByRole('heading', { name: 'Workout ended early' }),
  ).toBeVisible();
  await expect(
    page.getByText('2 of 3 intervals completed; 1 skipped.'),
  ).toBeVisible();
});

test('player pauses after suspended timers and distinguishes cancel from completion', async () => {
  await page.getByRole('button', { name: 'Start simulated workout' }).click();
  await page.clock.runFor(1250);
  await page.clock.fastForward(30_000);
  await expect(page.getByText(/The clock was interrupted/)).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText('0:59');
  await page
    .getByRole('button', { name: 'Cancel workout', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Resume', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Cancel workout', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Cancel workout now', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Workout cancelled' }),
  ).toBeVisible();
  await page
    .getByText('Workout intervals and riding credit', { exact: true })
    .click();
  await expect(page.getByText('aborted · 0:01 ridden')).toBeVisible();
  await expect(page.getByText('Not ridden', { exact: true })).toHaveCount(2);
});

test('player supports missing FTP and explicit stale or disconnected measurements', async () => {
  await page
    .getByRole('checkbox', { name: 'Use synthetic 220 W FTP' })
    .uncheck();
  await page.getByRole('button', { name: 'Start simulated workout' }).click();
  await expect(
    page.getByText('Set FTP in your profile for watts'),
  ).toBeVisible();
  await expect(page.getByLabel('Actual power unavailable')).toHaveCount(0);
  await page.getByRole('button', { name: 'Simulate stale readings' }).click();
  await expect(page.getByLabel('Actual power unavailable')).toBeVisible();
  await expect(page.getByText('Reading stale', { exact: true })).toHaveCount(3);
  await page.getByRole('button', { name: 'Simulate disconnect' }).click();
  await expect(page.getByText('Disconnected', { exact: true })).toHaveCount(3);
});

test('player restores saved progress paused and waits for explicit resume', async () => {
  await page
    .getByRole('button', { name: 'Restore simulated checkpoint' })
    .click();
  await expect(
    page.getByText(/Restored at the last saved position/),
  ).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText('0:45');
  await page.clock.runFor(60_000);
  await expect(page.getByRole('timer')).toHaveText('0:45');
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.clock.runFor(45_250);
  await expect(
    page.getByRole('heading', { name: 'Cool down', exact: true }),
  ).toBeVisible();
  await page
    .getByText('Workout intervals and riding credit', { exact: true })
    .click();
  await expect(page.getByText('skipped · 0:10 ridden')).toBeVisible();
  await expect(page.getByText('completed · 1:00 ridden')).toBeVisible();
});

test('player controls fit desktop sizes with accessible simulated proof', async ({}, info) => {
  await page.clock.resume();
  await page.getByRole('button', { name: 'Start simulated workout' }).click();
  await page.clock.runFor(15_000);
  const evidenceDir = process.env.DROPPED_EVIDENCE_DIR;
  for (const [width, height] of [
    [1440, 960],
    [900, 650],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(
      page.getByText('SIMULATED MEASUREMENTS · Isolated test workout'),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    for (const name of [
      'Pause',
      'Skip interval',
      'Finish ride',
      'Cancel workout',
    ]) {
      const button = page.getByRole('button', { name, exact: true });
      await button.scrollIntoViewIfNeeded();
      const bounds = await button.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    }
    await page.locator('.main-content').evaluate((element) => {
      element.scrollTop = 0;
    });
    const output = info.outputPath(`simulated-player-${width}.png`);
    await page.screenshot({ path: output });
    await info.attach(`simulated-player-${width}`, {
      path: output,
      contentType: 'image/png',
    });
    if (evidenceDir) {
      await mkdir(evidenceDir, { recursive: true });
      await page.screenshot({
        path: path.join(evidenceDir, `simulated-player-${width}.png`),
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
});
