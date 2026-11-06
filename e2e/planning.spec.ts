import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
  type TestInfo,
} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';

let server: ViteDevServer;
let app: ElectronApplication;
let page: Page;
let dataDir: string;
const failures: string[] = [];

test.beforeAll(async () => {
  server = await createServer({
    configFile: false,
    plugins: [react()],
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
});
test.afterAll(async () => {
  await server?.close();
});
test.beforeEach(async () => {
  failures.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(path.resolve('.desktop-test-data', 'planning-'));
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
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      'e2e/fixtures/plan-builder-main.cjs',
    ],
    env: {
      ...env,
      DROPPED_DATA_DIR: dataDir,
      PLANNER_FIXTURE_URL: `${server.resolvedUrls!.local[0]}e2e/fixtures/plan-builder.html`,
    },
  });
  page = await app.firstWindow();
  page.on('pageerror', (error) => failures.push(error.message));
  await expect(
    page.getByRole('heading', { name: 'Build a training plan' }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
});
test.afterEach(async ({}, info) => {
  if (page && !page.isClosed() && info.status !== info.expectedStatus)
    await page.screenshot({
      path: info.outputPath('planning-failure.png'),
      fullPage: true,
    });
  await app?.close();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
  expect(failures).toEqual([]);
});
async function preview() {
  await page.getByLabel('Recent weekly riding hours').fill('4');
  await page.getByRole('button', { name: 'Preview plan', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Review your training plan' }),
  ).toBeFocused();
}
async function accessibility(info: TestInfo, name: string) {
  const result = await new AxeBuilder({ page })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  await info.attach(name, {
    body: JSON.stringify({
      violations: result.violations,
      incomplete: result.incomplete,
    }),
    contentType: 'application/json',
  });
  expect(
    result.violations.map((violation) => ({
      id: violation.id,
      nodes: violation.nodes.map((node) => node.target),
    })),
  ).toEqual([]);
}
async function evidence(info: TestInfo, name: string) {
  const file = info.outputPath(`${name}.png`);
  await page.locator('.plan-builder').screenshot({ path: file });
  await info.attach(name, { path: file, contentType: 'image/png' });
  if (process.env.DROPPED_EVIDENCE_DIR) {
    await mkdir(process.env.DROPPED_EVIDENCE_DIR, { recursive: true });
    await page.locator('.plan-builder').screenshot({
      path: path.join(process.env.DROPPED_EVIDENCE_DIR, `${name}.png`),
    });
  }
}

test('plan builder create, review and explicit append preserve manual rides across reload', async ({}, info) => {
  await accessibility(info, 'planning-form');
  await evidence(info, 'plan-builder-settings');
  await preview();
  await accessibility(info, 'planning-preview');
  await expect(
    page.getByRole('button', { name: 'Apply plan', exact: true }),
  ).toBeDisabled();
  await page
    .getByText(/^Rides for /)
    .first()
    .click();
  await expect(page.getByText('30m / Keeping', { exact: true })).toBeVisible();
  await evidence(info, 'plan-builder-preview');
  await page.getByRole('checkbox', { name: 'I reviewed the rides' }).check();
  await page.getByRole('button', { name: 'Apply plan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Plan saved' })).toBeVisible();
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('synthetic-plan-builder')!),
  );
  expect(saved.trainingPlans).toHaveLength(1);
  expect(saved.sessions[0].notes).toBe('Synthetic manual ride');
  expect(
    saved.sessions.filter(
      (ride: { date: string }) => ride.date === saved.sessions[0].date,
    ),
  ).toHaveLength(1);
  expect(saved.trainingPlans[0].sessionIds.length).toBe(
    saved.sessions.length - 1,
  );
  await page.reload();
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem('synthetic-plan-builder')!),
    ),
  ).toEqual(saved);
});

test('plan builder surfaces insufficient time and date or style conflicts', async () => {
  await page.getByRole('button', { name: 'Preview plan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'average weekly riding hours',
  );
  await page.getByLabel('Recent weekly riding hours').fill('0');
  await page
    .getByLabel('Riding experience', { exact: true })
    .selectOption('new');
  await page.getByRole('radio', { name: 'Polarized', exact: true }).check();
  await page.getByRole('button', { name: 'Preview plan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('new or returning');
  await page.getByRole('radio', { name: 'Mostly easy', exact: true }).check();
  for (const day of [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday',
  ])
    await page.getByLabel(`${day} available minutes`).fill('0');
  await page.getByRole('button', { name: 'Preview plan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('30-minute riding day');
  await page.getByLabel('Tuesday available minutes').fill('60');
  const start = await page.getByLabel('Start date (Monday)').inputValue();
  await page.getByLabel('Event date (optional)').fill(start);
  await page.getByRole('button', { name: 'Preview plan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('four calendar weeks');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Calendar unchanged' }),
  ).toBeVisible();
});

test('plan builder rejects stale preview and keeps a failed save recoverable', async () => {
  await preview();
  await page.getByRole('button', { name: 'Simulate calendar change' }).click();
  await expect(page.getByRole('alert')).toContainText('calendar changed');
  await expect(
    page.getByRole('button', { name: 'Apply plan', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Edit plan settings' }).click();
  await preview();
  await page.getByRole('checkbox', { name: 'I reviewed the rides' }).check();
  await page.getByRole('button', { name: 'Simulate save failure' }).click();
  await page.getByRole('button', { name: 'Apply plan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Synthetic disk failure');
  expect(
    await page.evaluate(() => localStorage.getItem('synthetic-plan-builder')),
  ).toBeNull();
  await page.getByRole('button', { name: 'Restore saving' }).click();
  await page.getByRole('button', { name: 'Apply plan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Plan saved' })).toBeVisible();
});

test('plan builder supports keyboard review and narrow layouts', async ({}, info) => {
  await page.setViewportSize({ width: 900, height: 650 });
  await page.getByLabel('Recent weekly riding hours').fill('4');
  await page.getByRole('button', { name: 'Preview plan', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Review your training plan' }),
  ).toBeFocused();
  await page.getByRole('checkbox', { name: 'I reviewed the rides' }).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('button', { name: 'Edit plan settings' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('button', { name: 'Apply plan', exact: true }),
  ).toBeFocused();
  await accessibility(info, 'planning-narrow');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
