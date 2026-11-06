import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';

let directory: string;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  await mkdir('test-results', { recursive: true });
  directory = await mkdtemp(path.resolve('test-results/erg-fixture-'));
  await build({
    base: './',
    logLevel: 'error',
    build: {
      outDir: path.join(directory, 'renderer'),
      rollupOptions: { input: path.resolve('e2e/fixtures/erg.html') },
    },
  });
});
test.beforeEach(async () => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) =>
        value !== undefined &&
        !['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'DROPPED_DEV_URL'].includes(
          key,
        ),
    ),
  ) as Record<string, string>;
  app = await _electron.launch({
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      'e2e/fixtures/erg-main.cjs',
    ],
    env: {
      ...env,
      DROPPED_DATA_DIR: await mkdtemp(path.join(directory, 'data-')),
      DROPPED_ERG_FIXTURE_DIR: path.join(directory, 'renderer'),
    },
  });
  page = await app.firstWindow();
  await expect(
    page.getByRole('heading', { name: 'Simulated ERG controls' }),
  ).toBeVisible();
});
test.afterEach(async () => {
  await app?.close();
});
test.afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function enable() {
  if (!(await page.getByRole('checkbox').count())) await prepare();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enable ERG', exact: true }).click();
  await expect(page.locator('.erg-controls').getByRole('status')).toContainText(
    'ERG is active',
  );
}
async function prepare() {
  await page.getByRole('button', { name: /^Prepare ERG/ }).click();
  await expect(page.getByRole('checkbox')).toBeVisible();
}
const status = () => page.locator('.erg-controls').getByRole('status');
const off = () =>
  expect(page.locator('.erg-controls header')).toContainText('Off');

test('ERG consent, ramp, pause and explicit resume use the real controls', async () => {
  expect(await page.evaluate(() => window.ergFixture.writes())).toEqual([]);
  await prepare();
  await expect(
    page.getByRole('button', { name: 'Enable ERG', exact: true }),
  ).toBeDisabled();
  expect(await page.evaluate(() => window.ergFixture.writes())).toEqual([]);
  expect(await page.evaluate(() => window.ergFixture.connections())).toBe(1);
  await enable();
  expect(
    (await page.evaluate(() => window.ergFixture.writes())).slice(0, 3),
  ).toEqual([[0], [5, 50, 0], [7]]);
  await page.evaluate(() => window.ergFixture.pause());
  await expect(status()).toContainText('reset acknowledged');
  await page.evaluate(() => window.ergFixture.resume());
  await expect(
    page.getByRole('button', { name: 'Enable ERG', exact: true }),
  ).toBeDisabled();
  await off();
  await enable();
  await page
    .getByRole('button', { name: 'Disengage ERG', exact: true })
    .click();
  await expect(status()).toContainText('reset acknowledged');
});

test('ERG manual override during startup waits for the pending response and prevents targets', async () => {
  await prepare();
  await page.evaluate(() => window.ergFixture.hold());
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enable ERG', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.ergFixture.writes()))
    .toEqual([[0]]);
  await page
    .getByRole('button', { name: 'Disengage ERG', exact: true })
    .click();
  await off();
  await page.evaluate(() => window.ergFixture.respond(0));
  await expect
    .poll(() => page.evaluate(() => window.ergFixture.writes()))
    .toEqual([[0], [1]]);
  await page.evaluate(() => window.ergFixture.respond(1, 4));
  await expect(page.getByRole('alert')).toContainText('Reset is unconfirmed');
});

test('ERG stale telemetry and connection replacement remain disarmed', async () => {
  await enable();
  await page.evaluate(() => window.ergFixture.freeze());
  await expect(status()).toContainText('reset acknowledged');
  await off();
  await page.evaluate(async () => {
    window.ergFixture.disconnect();
    await window.ergFixture.reconnect();
  });
  expect(await page.evaluate(() => window.ergFixture.writes())).toEqual([]);
  await prepare();
  await expect(status()).toContainText('ERG is off');
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  expect(await page.evaluate(() => window.ergFixture.connections())).toBe(2);
});

test('ERG selected-connection loss invalidates pending writes and never takes control after reconnect', async () => {
  await enable();
  await page.evaluate(() => window.ergFixture.disconnect());
  await expect(page.getByRole('alert')).toContainText(
    'Resistance state is unknown',
  );
  await page.evaluate(() => window.ergFixture.reconnect());
  expect(await page.evaluate(() => window.ergFixture.writes())).toEqual([]);
  await prepare();
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await enable();
  await page.evaluate(() => window.ergFixture.loseControl());
  await expect(page.getByRole('alert')).toContainText(
    'control changed externally',
  );
  expect(await page.evaluate(() => window.ergFixture.connected())).toBe(true);
});

test('ERG skip and stop disarm before another target can be applied', async () => {
  await enable();
  await page.evaluate(() => window.ergFixture.skip());
  await expect(status()).toContainText('reset acknowledged');
  expect(
    (await page.evaluate(() => window.ergFixture.writes())).at(-1),
  ).toEqual([1]);
  await enable();
  await page.evaluate(() => window.ergFixture.stop());
  await expect(status()).toContainText('reset acknowledged');
  await off();
});

test('ERG navigation handle disengages and actual paused restore requires reconnect plus separate consent', async () => {
  await enable();
  await page.evaluate(() => window.ergFixture.navigate());
  await off();
  await expect(status()).toContainText('reset acknowledged');
  await page.evaluate(() => window.ergFixture.restore());
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Prepare ERG', exact: true }).click();
  await expect(page.getByRole('status')).toContainText(
    'Disconnect and reconnect',
  );
  await page.evaluate(async () => {
    window.ergFixture.disconnect();
    await window.ergFixture.reconnect();
  });
  await prepare();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enable ERG', exact: true }).click();
  await expect(status()).toContainText('Start or resume');
  expect(await page.evaluate(() => window.ergFixture.writes())).toEqual([]);
  await page.evaluate(() => window.ergFixture.resume());
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  expect(await page.evaluate(() => window.ergFixture.writes())).toEqual([]);
  await enable();
});
