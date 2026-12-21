import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { PersonalWorkout } from '../src/personal-workouts';
import { MAX_ZWO_BYTES } from '../src/zwo-import';

let server: ViteDevServer;
let app: ElectronApplication | undefined;
let page: Page;
let dataDir: string;
const failures: string[] = [];

test.beforeAll(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
});
test.afterAll(async () => {
  await server?.close();
});
test.afterEach(async () => {
  await app?.close();
  app = undefined;
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
  expect(failures).toEqual([]);
});
async function open(mode = 'edit') {
  failures.length = 0;
  const temporary = path.resolve('test-results');
  await mkdir(temporary, { recursive: true });
  dataDir = await mkdtemp(path.join(temporary, 'synthetic-customization-'));
  const env = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => {
      const [key, value] = entry;
      return (
        value !== undefined &&
        !['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS'].includes(key)
      );
    }),
  );
  app = await _electron.launch({
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      path.resolve('e2e/fixtures/customization.cjs'),
    ],
    env: {
      ...env,
      DROPPED_TEST_DATA: dataDir,
      DROPPED_TEST_URL: `${server.resolvedUrls!.local[0]}e2e/fixtures/customization.html?mode=${mode}`,
    },
  });
  page = await app.firstWindow();
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].isVisible(),
    ),
  ).toBe(process.env.DROPPED_BACKGROUND_TESTS !== '1');
  page.on('pageerror', (error) => failures.push(error.message));
  await expect(page.getByRole('dialog')).toBeVisible();
}
async function saved(): Promise<PersonalWorkout> {
  return JSON.parse(await page.getByLabel('Saved draft').innerText());
}
const file = (steps: string) =>
  Buffer.from(
    `<workout_file><name>Synthetic import</name><sportType>bike</sportType><workout>${steps}</workout></workout_file>`,
  );

test('editor duplicates, edits and requires approval before shortening', async ({}, info) => {
  await open();
  await page.getByLabel('Workout name', { exact: true }).fill('My short tempo');
  await page.getByLabel('Interval 2 intensity').fill('84');
  await page.getByLabel('Target minutes').fill('40');
  await page.getByRole('button', { name: 'Preview shortening' }).click();
  await expect(
    page.getByRole('region', { name: 'Shortening proposal' }),
  ).toContainText('45 minutes to 40 minutes');
  await expect(page.getByLabel('Interval 2 minutes')).toHaveValue('8');
  await expect(
    page.getByRole('button', { name: 'Save personal workout' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Apply shortened intervals' }).click();
  await expect(page.getByLabel('Interval 2 minutes')).toHaveValue('6');
  await expect(page.getByLabel('Interval 1 minutes')).toHaveValue('8');
  const screenshot = info.outputPath('personal-workout-editor.png');
  await page.screenshot({ path: screenshot });
  await info.attach('Personal workout editor', {
    path: screenshot,
    contentType: 'image/png',
  });
  if (process.env.DROPPED_EVIDENCE_DIR) {
    await mkdir(process.env.DROPPED_EVIDENCE_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(
        process.env.DROPPED_EVIDENCE_DIR,
        'personal-workout-editor.png',
      ),
    });
  }
  await page.getByRole('button', { name: 'Save personal workout' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const workout = await saved();
  expect(workout.name).toBe('My short tempo');
  expect(workout.blocks.reduce((sum, block) => sum + block.minutes, 0)).toBe(
    40,
  );
  expect(workout.blocks[1].intensity).toBe(84);
  expect(workout.blocks[2].minutes).toBe(3);
});

test('editor refuses impossible shortening, invalid intensity, and retains failed saves', async () => {
  await open('failure');
  await page.getByLabel('Target minutes').fill('30');
  await page.getByRole('button', { name: 'Preview shortening' }).click();
  await expect(page.getByRole('alert')).toContainText('39 minutes');
  await expect(page.getByLabel('Interval 2 minutes')).toHaveValue('8');
  await page.getByLabel('Target minutes').fill('');
  await page.getByLabel('Interval 2 intensity').fill('121');
  await page.getByRole('button', { name: 'Save personal workout' }).click();
  expect(
    await page
      .getByLabel('Interval 2 intensity')
      .evaluate((input) => (input as HTMLInputElement).validity.rangeOverflow),
  ).toBe(true);
  await expect(page.getByLabel('Saved draft')).toBeEmpty();
  await page.getByLabel('Interval 2 intensity').fill('85');
  await page.getByRole('button', { name: 'Save personal workout' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Synthetic disk-full error.',
  );
  await expect(page.getByLabel('Interval 2 intensity')).toHaveValue('85');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('ZWO import rejects unsafe files and keeps markup inert behind explicit review', async () => {
  await open('import');
  const upload = page.getByLabel('Choose a ZWO file (up to 128 KiB)');
  await upload.setInputFiles({
    name: 'unsafe.zwo',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<!DOCTYPE workout_file [<!ENTITY x SYSTEM "file:///test">]><workout_file/>',
    ),
  });
  await expect(page.getByRole('alert')).toContainText('forbidden');
  await upload.setInputFiles({
    name: 'ramp.zwo',
    mimeType: 'application/xml',
    buffer: file('<Warmup Duration="600" PowerLow=".4" PowerHigh=".8"/>'),
  });
  await expect(page.getByRole('alert')).toContainText(
    'cannot be represented faithfully',
  );
  await upload.setInputFiles({
    name: 'safe.zwo',
    mimeType: 'application/xml',
    buffer: file(
      '<SteadyState Duration="600" Power=".65"><textevent timeoffset="1" message="&lt;img src=x onerror=alert(1)&gt;"/></SteadyState>',
    ),
  });
  await expect(
    page.getByRole('region', { name: 'Import warnings' }),
  ).toContainText('Timed text cues are omitted');
  await expect(page.locator('.personal-workout-editor img')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save personal workout' }).click();
  await expect(page.getByLabel('Saved draft')).toBeEmpty();
  await page
    .getByLabel('I reviewed the import warnings and intervals.')
    .check();
  await page.getByRole('button', { name: 'Save personal workout' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await saved()).blocks).toEqual([
    { label: 'Steady effort', minutes: 10, intensity: 65 },
  ]);
});

test('ZWO import accepts the supported size limit and rejects one byte over', async () => {
  await open('import');
  const valid = file('<SteadyState Duration="600" Power=".65"/>');
  const atLimit = Buffer.concat([
    valid,
    Buffer.alloc(MAX_ZWO_BYTES - valid.length, 0x20),
  ]);
  await page.getByLabel('Choose a ZWO file (up to 128 KiB)').setInputFiles({
    name: 'at-limit.zwo',
    mimeType: 'application/xml',
    buffer: atLimit,
  });
  await expect(page.getByLabel('Workout name', { exact: true })).toHaveValue(
    'Synthetic import',
  );

  await page.reload();
  await expect(page.getByRole('dialog')).toBeVisible();
  const overLimit = Buffer.concat([
    valid,
    Buffer.alloc(MAX_ZWO_BYTES - valid.length + 1, 0x20),
  ]);
  await page.getByLabel('Choose a ZWO file (up to 128 KiB)').setInputFiles({
    name: 'over-limit.zwo',
    mimeType: 'application/xml',
    buffer: overLimit,
  });
  await expect(page.getByRole('alert')).toHaveText(
    'ZWO files must be 128 KiB or smaller.',
  );
  await expect(page.getByLabel('Workout name', { exact: true })).toHaveCount(0);
});
