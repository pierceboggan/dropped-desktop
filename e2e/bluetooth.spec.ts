import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultProfile, generatePlan } from '../src/domain';
import { installSyntheticBluetooth } from './bluetooth-fixture';

let app: ElectronApplication;
let page: Page;
let dataDir: string;
let originalState: string;
const failures: string[] = [];
test.beforeEach(async () => {
  failures.length = 0;
  await mkdir('.desktop-test-data', { recursive: true });
  dataDir = await mkdtemp(path.resolve('.desktop-test-data', 'bluetooth-'));
  originalState = JSON.stringify(
    generatePlan({ ...defaultProfile, name: 'Synthetic rider' }, '2026-11-03'),
  );
  await writeFile(path.join(dataDir, 'rider-state.json'), originalState);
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
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].isVisible(),
    ),
  ).toBe(process.env.DROPPED_BACKGROUND_TESTS !== '1');
  page.on('pageerror', (error) => failures.push(error.message));
  await page.exposeFunction(
    'testRequestBluetooth',
    (devices: { deviceId: string; deviceName: string }[]) =>
      app.evaluate(
        ({ BrowserWindow }, devices) =>
          new Promise<string>((resolve, reject) => {
            let prevented = false;
            BrowserWindow.getAllWindows()[0].webContents.emit(
              'select-bluetooth-device',
              {
                preventDefault: () => {
                  prevented = true;
                },
              },
              devices,
              (id: string) =>
                prevented
                  ? resolve(id)
                  : reject(new Error('Chooser did not prevent auto-selection')),
            );
          }),
        devices,
      ),
  );
  await page.addInitScript(installSyntheticBluetooth);
  await page.reload();
  await page.getByRole('button', { name: /^Devices/ }).click();
});
test.afterEach(async () => {
  if (app) {
    if (page && !page.isClosed()) {
      expect(
        await page.evaluate(() => window.testBluetooth?.writes ?? []),
      ).toEqual([]);
      expect(
        await readFile(path.join(dataDir, 'rider-state.json'), 'utf8'),
      ).toBe(originalState);
    }
    await app.close();
  }
  await rm(dataDir, { recursive: true, force: true });
  expect(failures).toEqual([]);
});
async function select(role: 'Trainer' | 'Heart-rate source', name: string) {
  const region = page.getByRole('region', { name: role, exact: true });
  await region.getByRole('button', { name: /Find|Change|Retry/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name, exact: false }).check();
  await dialog.getByRole('button', { name: 'Connect selected device' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(region.getByRole('status')).toHaveText('Connected');
}
const reading = (name: string) =>
  page.locator(`.device-metric[aria-label="${name}"]`);
async function capture(name: string, output: string) {
  await page.evaluate(() => {
    const heading = document.querySelector('.page-heading p')!;
    heading.textContent =
      'SIMULATED TEST · Synthetic devices and readings. Hardware has not been verified.';
  });
  await page.screenshot({ path: output, fullPage: true });
  if (process.env.DROPPED_EVIDENCE_DIR) {
    await mkdir(process.env.DROPPED_EVIDENCE_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.DROPPED_EVIDENCE_DIR, `${name}.png`),
      fullPage: true,
    });
  }
}
test('Bluetooth simulated streams, explicit HR switching, freshness, reconnect and zero control writes', async ({}, info) => {
  await select('Trainer', 'Simulated KICKR');
  await select('Heart-rate source', 'Simulated Garmin HRM');
  await page.evaluate(() => {
    window.testBluetooth.send('cp', [0, 0, 210, 0]);
    window.testBluetooth.send('csc', [2, 1, 0, 0, 4]);
    window.testBluetooth.send('csc', [2, 2, 0, 0, 8]);
    window.testBluetooth.send('hr', [6, 148]);
  });
  await expect(reading('Power').locator('.metric-value')).toHaveText('210');
  await expect(reading('Cadence').locator('.metric-value')).toHaveText('60');
  await expect(reading('Heart rate').locator('.metric-value')).toHaveText(
    '148',
  );
  await capture(
    'bluetooth-simulated-live',
    info.outputPath('simulated-live.png'),
  );
  const accessibility = await new AxeBuilder({ page })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  await select('Heart-rate source', 'Simulated Fenix 7S');
  await page.evaluate(() => {
    window.testBluetooth.send('watch', [0, 155]);
    window.testBluetooth.send('hr', [0, 200]);
  });
  await expect(reading('Heart rate').locator('.metric-value')).toHaveText(
    '155',
  );
  expect(await page.evaluate(() => window.testBluetooth.connected())).toEqual([
    'trainer',
    'watch',
  ]);
  await expect(reading('Power').locator('.metric-value')).toHaveText('--', {
    timeout: 8000,
  });
  await expect(reading('Power')).toContainText('Stale');
  await page.evaluate(() => window.testBluetooth.send('cp', [0, 0, 0, 0]));
  await expect(reading('Power').locator('.metric-value')).toHaveText('0');
  await page.evaluate(() => window.testBluetooth.drop('trainer'));
  await expect(
    page.getByRole('region', { name: 'Trainer', exact: true }),
  ).toContainText('Connection lost');
  await expect(reading('Power').locator('.metric-value')).toHaveText('--');
  await select('Trainer', 'Simulated KICKR');
  await page.evaluate(() => window.testBluetooth.send('cp', [0, 0, 225, 0]));
  await expect(reading('Power').locator('.metric-value')).toHaveText('225');
  await page.getByRole('button', { name: /^Calendar/ }).click();
  expect(await page.evaluate(() => window.testBluetooth.connected())).toEqual([
    'trainer',
    'watch',
  ]);
  await page.getByRole('button', { name: /^Devices/ }).click();
  await page
    .getByRole('region', { name: 'Trainer', exact: true })
    .getByRole('button', { name: 'Disconnect' })
    .click();
  await expect(reading('Power').locator('.metric-value')).toHaveText('--');
});
test('Bluetooth search controls disable during a scan and re-enable afterward', async ({}, info) => {
  const trainer = page.getByRole('region', { name: 'Trainer', exact: true });
  const heartRate = page.getByRole('region', {
    name: 'Heart-rate source',
    exact: true,
  });
  const trainerSearch = trainer.getByRole('button', {
    name: /Find|Change|Retry/,
  });
  const heartRateSearch = heartRate.getByRole('button', {
    name: /Find|Change|Retry/,
  });

  await trainerSearch.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Choose your trainer');
  await expect(trainerSearch).toBeDisabled();
  await expect(heartRateSearch).toBeDisabled();
  await page.screenshot({
    path: info.outputPath('bluetooth-search-controls-disabled.jpg'),
    clip: { x: 1150, y: 500, width: 280, height: 200 },
    type: 'jpeg',
    quality: 65,
  });
  expect(
    await heartRateSearch.evaluate((button: HTMLButtonElement) => {
      let clicks = 0;
      button.addEventListener('click', () => clicks++);
      button.click();
      return clicks;
    }),
  ).toBe(0);
  await expect(dialog).toContainText('Choose your trainer');

  await dialog.getByRole('radio', { name: /Simulated KICKR/ }).check();
  await dialog.getByRole('button', { name: 'Connect selected device' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(trainer.getByRole('status')).toHaveText('Connected');
  await expect(trainerSearch).toBeEnabled();
  await expect(heartRateSearch).toBeEnabled();
});
test('Bluetooth chooser requires explicit selection and supports cancel, no devices, repeat scan and compact layout', async ({}, info) => {
  await page.getByRole('button', { name: 'Find heart-rate source' }).click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  await expect(
    page.getByRole('button', { name: 'Connect selected device' }),
  ).toBeDisabled();
  expect(await page.evaluate(() => window.testBluetooth.connected())).toEqual(
    [],
  );
  await capture(
    'bluetooth-simulated-chooser',
    info.outputPath('simulated-chooser.png'),
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Find heart-rate source' }),
  ).toBeFocused();
  await page.evaluate(() => {
    window.testBluetooth.mode = 'empty';
  });
  await page.getByRole('button', { name: 'Find trainer' }).click();
  await expect(page.getByRole('dialog')).toContainText(
    'No matching devices yet',
  );
  await page.getByRole('button', { name: 'Cancel search' }).click();
  await page.evaluate(() => {
    window.testBluetooth.mode = 'normal';
  });
  await select('Trainer', 'Simulated FTMS trainer');
  await page.evaluate(() =>
    window.testBluetooth.send('ftms', [0x45, 2, 180, 0, 240, 0, 170]),
  );
  await expect(reading('Power').locator('.metric-value')).toHaveText('240');
  await expect(reading('Cadence').locator('.metric-value')).toHaveText('90');
  await expect(reading('Heart rate').locator('.metric-value')).toHaveText('--');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(900, 650),
  );
  await capture(
    'bluetooth-simulated-compact',
    info.outputPath('simulated-compact.png'),
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const accessibility = await new AxeBuilder({ page })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});
test('Bluetooth reports denied, unavailable, busy and unsupported telemetry', async () => {
  const trainer = page.getByRole('region', { name: 'Trainer', exact: true });
  await page.evaluate(() => {
    window.testBluetooth.mode = 'denied';
  });
  await trainer.getByRole('button', { name: 'Find trainer' }).click();
  await expect(trainer).toContainText('access was denied');
  await page.evaluate(() => {
    window.testBluetooth.mode = 'normal';
    window.testBluetooth.available = false;
  });
  await trainer.getByRole('button', { name: 'Retry search' }).click();
  await expect(trainer).toContainText('unavailable or turned off');
  for (const [mode, message] of [
    ['busy', 'could not connect'],
    ['unsupported', 'No supported telemetry'],
  ] as const) {
    await page.evaluate((mode) => {
      window.testBluetooth.available = true;
      window.testBluetooth.mode = mode;
    }, mode);
    await trainer.getByRole('button', { name: 'Retry search' }).click();
    await page.getByRole('radio', { name: /Simulated KICKR/ }).check();
    await page.getByRole('button', { name: 'Connect selected device' }).click();
    await expect(trainer).toContainText(message);
  }
});
test('Bluetooth IPC rejects untrusted windows, unknown selections, stale tokens and closes on reload', async () => {
  const boundary = await app.evaluate(async ({ BrowserWindow }, preload) => {
    const untrusted = new BrowserWindow({
      show: false,
      webPreferences: {
        preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    try {
      await untrusted.loadURL('dropped://app/');
      return await untrusted.webContents.executeJavaScript(
        'window.dropped.bluetooth.begin().then(() => "allowed", () => "blocked")',
      );
    } finally {
      untrusted.destroy();
    }
  }, path.resolve('electron/preload.cjs'));
  expect(boundary).toBe('blocked');
  expect(
    await page.evaluate(async () => {
      const bridge = window.dropped!.bluetooth;
      const id = await bridge.begin();
      const result = await bridge.choose(id, 'unknown').then(
        () => 'allowed',
        () => 'blocked',
      );
      await bridge.end(id);
      return result;
    }),
  ).toBe('blocked');
  await page.getByRole('button', { name: 'Find trainer' }).click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  expect(
    await page.evaluate(() =>
      window.dropped!.bluetooth.choose('stale', 'trainer').then(
        () => 'allowed',
        () => 'blocked',
      ),
    ),
  ).toBe('blocked');
  await page.reload();
  await page.getByRole('button', { name: /^Devices/ }).click();
  await select('Trainer', 'Simulated KICKR');
  const results = await page.evaluate(async () => ({
    notifications: (
      await navigator.permissions.query({ name: 'notifications' })
    ).state,
    geolocation: (await navigator.permissions.query({ name: 'geolocation' }))
      .state,
    isolated: typeof Reflect.get(window, 'require') === 'undefined',
  }));
  expect(results).toEqual({
    notifications: 'denied',
    geolocation: 'denied',
    isolated: true,
  });
});
