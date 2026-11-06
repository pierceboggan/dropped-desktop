import assert from 'node:assert/strict';
import * as ResEdit from 'resedit';

export function assertWindowsIcon(executable, ico) {
  const binary = ResEdit.NtExecutable.from(executable);
  const resources = ResEdit.NtExecutableResource.from(binary);
  const expected = ResEdit.Data.IconFile.from(ico).icons;
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
  assert.ok(
    groups.some((group) => {
      const icons = group.getIconItemsFromEntries(resources.entries);
      return (
        icons.length === expected.length &&
        icons.every((icon, index) => {
          const source = expected[index].data;
          // PE icon groups encode a 256px dimension as zero.
          return (
            (icon.width === 0 ? 256 : icon.width) === source.width &&
            (icon.height === 0 ? 256 : icon.height) === source.height &&
            Buffer.from(icon.isRaw() ? icon.bin : icon.generate()).equals(
              Buffer.from(source.isRaw() ? source.bin : source.generate()),
            )
          );
        })
      );
    }),
    'The Windows executable must embed every approved ICO frame.',
  );
}
