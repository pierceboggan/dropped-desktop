import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as ResEdit from 'resedit';
import { assertWindowsIcon } from './windows-icon.mjs';

const ico = readFileSync(new URL('../assets/icons/icon.ico', import.meta.url));
const readIcons = () =>
  ResEdit.Data.IconFile.from(ico).icons.map(({ data }) => data);

function embed(icons) {
  const executable = ResEdit.NtExecutable.createEmpty();
  const resources = ResEdit.NtExecutableResource.from(executable);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    1,
    1033,
    icons,
  );
  resources.outputResource(executable);
  return executable.generate();
}

test('approved ICO round-trips through PE resources, including the 256px sentinel', () => {
  const binary = embed(readIcons());
  const resources = ResEdit.NtExecutableResource.from(
    ResEdit.NtExecutable.from(binary),
  );
  const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(
    resources.entries,
  );
  assert.equal(group.icons.length, 7);
  assert.equal(group.icons.at(-1).width, 0);
  assert.equal(group.icons.at(-1).height, 0);
  assertWindowsIcon(binary, ico);
});

test('missing native icon frames fail verification', () => {
  assert.throws(() => assertWindowsIcon(embed(readIcons().slice(1)), ico));
});

test('changed native icon dimensions fail verification', () => {
  const icons = readIcons();
  icons[0].width = 17;
  assert.throws(() => assertWindowsIcon(embed(icons), ico));
});

test('changed native icon payloads fail verification', () => {
  const icons = readIcons();
  const payload = new Uint8Array(icons[0].bin);
  payload[payload.length - 1] ^= 1;
  assert.throws(() => assertWindowsIcon(embed(icons), ico));
});
