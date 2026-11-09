import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build, Platform } from 'electron-builder';
import { assertWindowsIcon } from './windows-icon.mjs';

const require = createRequire(import.meta.url);
const output = path.resolve('release/icon-check');
await build({
  targets: Platform.current().createTarget('dir'),
  publish: 'never',
  config: { directories: { output } },
});

let executable;
if (process.platform === 'darwin') {
  const contents = path.join(
    output,
    process.arch === 'x64' ? 'mac' : `mac-${process.arch}`,
    'Dropped.app',
    'Contents',
  );
  const iconFile = execFileSync(
    'plutil',
    [
      '-extract',
      'CFBundleIconFile',
      'raw',
      '-o',
      '-',
      path.join(contents, 'Info.plist'),
    ],
    { encoding: 'utf8' },
  ).trim();
  assert.equal(path.extname(iconFile), '.icns');
  for (const key of [
    'NSBluetoothAlwaysUsageDescription',
    'NSBluetoothPeripheralUsageDescription',
  ]) {
    const description = execFileSync(
      'plutil',
      ['-extract', key, 'raw', '-o', '-', path.join(contents, 'Info.plist')],
      { encoding: 'utf8' },
    ).trim();
    assert.match(description, /trainer and heart-rate sensor/);
  }
  assert.deepEqual(
    await readFile(path.join(contents, 'Resources', iconFile)),
    await readFile('assets/icons/icon.icns'),
  );
  executable = path.join(contents, 'MacOS', 'Dropped');
} else if (process.platform === 'win32') {
  executable = path.join(
    output,
    process.arch === 'x64' ? 'win-unpacked' : `win-${process.arch}-unpacked`,
    'Dropped.exe',
  );
  assertWindowsIcon(
    await readFile(executable),
    await readFile('assets/icons/icon.ico'),
  );
} else if (process.platform === 'linux') {
  executable = path.join(
    output,
    process.arch === 'x64'
      ? 'linux-unpacked'
      : `linux-${process.arch}-unpacked`,
    'dropped-desktop',
  );
} else {
  throw new Error(`Unsupported package test platform: ${process.platform}`);
}

console.log(`Testing packaged app boundaries and persistence in ${executable}`);
const result = spawnSync(
  process.execPath,
  [
    require.resolve('@playwright/test/cli'),
    'test',
    '--grep',
    'app icon|Bluetooth|production|personal library|scheduled personal',
    '--output',
    'test-results/packaged',
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      DROPPED_EXECUTABLE: executable,
      PLAYWRIGHT_HTML_OUTPUT_DIR: 'playwright-report/packaged',
    },
  },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
