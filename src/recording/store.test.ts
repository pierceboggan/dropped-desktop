import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRideStore } from '../../electron/recording/store.mjs';
import { epoch, header, sample } from './fixtures.test-helper';

let root: string;
let directory: string;
const file = () => path.join(directory, `${header().id}.jsonl`);
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'dropped-rides-test-'));
  directory = path.join(root, 'rides', 'v1');
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('durable ride journal', () => {
  it('persists incrementally, preserves legacy rider bytes and reopens as recoverable', async () => {
    const legacy = '{"version":1,"profile":{"name":"Synthetic"},"sessions":[]}';
    await fs.writeFile(path.join(root, 'rider-state.json'), legacy);
    const store = createRideStore(directory);
    await store.create(header());
    await store.append(header().id, [sample()]);
    const saved = await fs.readFile(file(), 'utf8');
    await store.append(header().id, [sample(2, 2000)]);
    expect((await fs.readFile(file(), 'utf8')).startsWith(saved)).toBe(true);
    const restarted = createRideStore(directory);
    expect(await restarted.read(header().id)).toMatchObject({
      lastSeq: 2,
      activeSeconds: 2,
      recoverable: true,
      status: 'interrupted',
    });
    await expect(
      restarted.append(header().id, [sample(3, 3000)]),
    ).rejects.toThrow('Recover or finish');
    expect(await fs.readFile(path.join(root, 'rider-state.json'), 'utf8')).toBe(
      legacy,
    );
    if (process.platform !== 'win32')
      expect((await fs.stat(file())).mode & 0o777).toBe(0o600);
  });
  it('acknowledges identical last-batch retries and rejects conflicting sequences', async () => {
    const store = createRideStore(directory);
    await store.create(header());
    await store.append(header().id, [sample()]);
    const bytes = await fs.readFile(file(), 'utf8');
    expect((await store.append(header().id, [sample()])).lastSeq).toBe(1);
    const restarted = createRideStore(directory);
    expect((await restarted.append(header().id, [sample()])).lastSeq).toBe(1);
    await expect(
      store.append(header().id, [sample(1, 1000, 400)]),
    ).rejects.toThrow('Conflicting');
    expect(await fs.readFile(file(), 'utf8')).toBe(bytes);
  });
  it('preserves a torn tail and repairs only after saving its exact bytes', async () => {
    const store = createRideStore(directory);
    await store.create(header());
    await store.append(header().id, [sample()]);
    const valid = await fs.readFile(file());
    const tail = '{"kind":"batch","events":[{"seq":2';
    await fs.appendFile(file(), tail);
    const restarted = createRideStore(directory);
    expect((await restarted.read(header().id)).activeMs).toBe(1000);
    expect((await fs.readFile(file())).length).toBe(valid.length + tail.length);
    await restarted.append(header().id, [
      {
        seq: 2,
        at: epoch + 1000,
        elapsedMs: 1000,
        activeMs: 1000,
        type: 'finish',
        outcome: 'interrupted',
      },
    ]);
    const backups = (await fs.readdir(directory)).filter((name) =>
      name.includes('.torn-'),
    );
    expect(backups).toHaveLength(1);
    expect(await fs.readFile(path.join(directory, backups[0]), 'utf8')).toBe(
      tail,
    );
    expect(await createRideStore(directory).read(header().id)).toMatchObject({
      lastSeq: 2,
      recoverable: false,
      outcome: 'interrupted',
    });
  });
  it('surfaces corruption per ride without replacing any complete line', async () => {
    const store = createRideStore(directory);
    await store.create(header());
    await store.append(header().id, [sample()]);
    const broken = (await fs.readFile(file(), 'utf8')).replace(
      '"value":150',
      '"value":151',
    );
    await fs.writeFile(file(), broken);
    await expect(store.read(header().id)).rejects.toThrow('checksum');
    expect((await store.list()).errors).toHaveLength(1);
    expect(await fs.readFile(file(), 'utf8')).toBe(broken);
  });
  it('reports fsync failure and retries an ambiguously committed batch exactly once', async () => {
    let fail = true;
    const open = vi.fn(fs.open).mockImplementation(async (...args) => {
      const handle = await fs.open(...args);
      if (args[1] === 'a' && fail) {
        fail = false;
        vi.spyOn(handle, 'sync').mockRejectedValueOnce(
          new Error('Synthetic disk failure'),
        );
      }
      return handle;
    });
    const store = createRideStore(directory, { io: { ...fs, open } });
    await store.create(header());
    await expect(store.append(header().id, [sample()])).rejects.toThrow(
      'Synthetic disk failure',
    );
    expect((await store.append(header().id, [sample()])).lastSeq).toBe(1);
    expect((await fs.readFile(file(), 'utf8')).trim().split('\n')).toHaveLength(
      2,
    );
  });
  it('serializes competing writes and enforces IDs, batch bounds and immutable headers', async () => {
    const store = createRideStore(directory);
    await store.create(header());
    await Promise.all([
      store.append(header().id, [sample()]),
      store.append(header().id, [sample(2, 2000)]),
    ]);
    await expect(store.read('../rider-state')).rejects.toThrow();
    await expect(
      store.append(
        header().id,
        Array.from({ length: 31 }, () => sample()),
      ),
    ).rejects.toThrow();
    await expect(
      store.create({ ...header(), startedAt: epoch + 1 }),
    ).rejects.toThrow('different prescription');
    expect((await store.read(header().id)).lastSeq).toBe(2);
  });

  it('restores live bookkeeping after an ambiguously committed recovery is retried', async () => {
    const first = createRideStore(directory);
    await first.create(header());
    await first.append(header().id, [sample()]);
    let fail = true;
    const open = vi.fn(fs.open).mockImplementation(async (...args) => {
      const handle = await fs.open(...args);
      if (args[1] === 'a' && fail) {
        fail = false;
        vi.spyOn(handle, 'sync').mockRejectedValueOnce(
          new Error('Synthetic recovery sync failure'),
        );
      }
      return handle;
    });
    const store = createRideStore(directory, { io: { ...fs, open } });
    const recover = {
      seq: 2,
      at: epoch + 3600000,
      elapsedMs: 1000,
      activeMs: 1000,
      type: 'recover' as const,
    };
    await expect(store.append(header().id, [recover])).rejects.toThrow(
      'recovery sync failure',
    );
    expect(await store.append(header().id, [recover])).toMatchObject({
      status: 'recording',
      recoverable: false,
      lastSeq: 2,
    });
    await expect(
      store.append(header().id, [
        {
          ...sample(3, 3601000),
          elapsedMs: 2000,
          activeMs: 2000,
        },
      ]),
    ).resolves.toMatchObject({ lastSeq: 3, activeMs: 2000 });
  });
});
