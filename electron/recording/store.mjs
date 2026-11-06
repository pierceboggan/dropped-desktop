import * as fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  applyEvent,
  batchSchema,
  headerSchema,
  initialSummary,
  recoveredSummary,
  rideIdSchema,
} from './model.mjs';

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_LINE_BYTES = 128 * 1024;
const MAX_RIDES = 5000;
const hash = (previous, data) =>
  createHash('sha256')
    .update(previous)
    .update(JSON.stringify(data))
    .digest('hex');
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

async function syncDirectory(directory, io) {
  // Windows does not support opening directories for fsync through Node.
  if (process.platform === 'win32') return;
  const handle = await io.open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function* lines(file) {
  let pending = Buffer.alloc(0);
  let offset = 0;
  for await (const chunk of createReadStream(file, {
    highWaterMark: 64 * 1024,
  })) {
    pending = Buffer.concat([pending, chunk]);
    let end;
    while ((end = pending.indexOf(10)) !== -1) {
      if (end > MAX_LINE_BYTES)
        throw new Error('Ride journal line is too large.');
      const bytes = pending.subarray(0, end + 1);
      offset += bytes.length;
      if (offset > MAX_FILE_BYTES)
        throw new Error('Ride journal is too large.');
      yield {
        text: bytes.subarray(0, -1).toString('utf8'),
        offset,
        tail: false,
      };
      pending = pending.subarray(end + 1);
    }
    if (pending.length > MAX_LINE_BYTES)
      throw new Error('Ride journal line is too large.');
  }
  if (pending.length) yield { bytes: pending, offset, tail: true };
}

export function createRideStore(directory, { io = fs } = {}) {
  let queue = Promise.resolve();
  let queued = 0;
  const cache = new Map();
  const live = new Set();
  const fileFor = (id) =>
    path.join(directory, `${rideIdSchema.parse(id)}.jsonl`);
  function serialize(operation) {
    if (queued >= 64)
      return Promise.reject(
        new Error('Ride storage is busy. Retry when saving finishes.'),
      );
    queued++;
    const result = queue.then(operation).finally(() => queued--);
    // The returned promise preserves each failure; later operations may retry.
    queue = result.catch(() => {});
    return result;
  }
  function remember(id, state) {
    cache.delete(id);
    cache.set(id, state);
    if (cache.size > 8) cache.delete(cache.keys().next().value);
  }
  const present = (state) => {
    const result = structuredClone(
      live.has(state.summary.id)
        ? state.summary
        : recoveredSummary(state.summary),
    );
    if (state.tail)
      result.recoveryWarning =
        'The final save was interrupted. The last complete batch is available; partial bytes are preserved.';
    return result;
  };

  async function load(id, onEvent) {
    const file = fileFor(id);
    const stat = await io.stat(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES)
      throw new Error('Invalid ride journal size.');
    let state;
    for await (const line of lines(file)) {
      if (line.tail) {
        if (!state)
          throw new Error('Ride header is incomplete. Original data kept.');
        state.tail = line.bytes;
        continue;
      }
      let record;
      try {
        record = JSON.parse(line.text);
      } catch {
        throw new Error('Ride journal is corrupt. Original data kept.');
      }
      if (!state) {
        if (record.kind !== 'header' || record.hash !== hash('', record.data))
          throw new Error('Ride header is corrupt. Original data kept.');
        const header = headerSchema.parse(record.data);
        if (header.id !== id) throw new Error('Ride header ID does not match.');
        state = {
          summary: initialSummary(header),
          hash: record.hash,
          bytes: line.offset,
          lastBatch: [],
          tail: null,
        };
      } else {
        if (
          record.kind !== 'batch' ||
          record.hash !== hash(state.hash, record.events)
        )
          throw new Error('Ride journal checksum failed. Original data kept.');
        const events = batchSchema.parse(record.events);
        for (const event of events) {
          const previous = state.summary;
          state.summary = applyEvent(previous, event);
          await onEvent?.(event, previous, state.summary);
        }
        state.hash = record.hash;
        state.bytes = line.offset;
        state.lastBatch = events;
      }
    }
    if (!state) throw new Error('Ride journal is empty. Original data kept.');
    return state;
  }

  async function repairTail(id, state) {
    if (!state.tail) return;
    const file = fileFor(id);
    const backup = `${file}.torn-${randomUUID()}`;
    const preserved = await io.open(backup, 'wx', 0o600);
    try {
      await preserved.writeFile(state.tail);
      await preserved.sync();
    } finally {
      await preserved.close();
    }
    await syncDirectory(directory, io);
    const handle = await io.open(file, 'r+');
    try {
      await handle.truncate(state.bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    state.tail = null;
  }

  return {
    create(input) {
      return serialize(async () => {
        const header = headerSchema.parse(input);
        const file = fileFor(header.id);
        await io.mkdir(directory, { recursive: true, mode: 0o700 });
        try {
          const existing = await load(header.id);
          const existingHeader = headerSchema.parse({
            version: existing.summary.version,
            id: existing.summary.id,
            startedAt: existing.summary.startedAt,
            ...(existing.summary.plannedSessionId
              ? { plannedSessionId: existing.summary.plannedSessionId }
              : {}),
            prescription: existing.summary.prescription,
          });
          if (!same(existingHeader, header))
            throw new Error(
              'Ride ID already belongs to a different prescription.',
            );
          if (existing.summary.lastSeq === 0) live.add(header.id);
          remember(header.id, existing);
          return present(existing);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        const entries = await io.readdir(directory);
        if (
          entries.filter((name) => name.endsWith('.jsonl')).length >= MAX_RIDES
        )
          throw new Error(
            'Ride storage limit reached. Back up your rides before continuing.',
          );
        const temporary = `${file}.creating-${randomUUID()}`;
        const record = { kind: 'header', data: header, hash: hash('', header) };
        const data = `${JSON.stringify(record)}\n`;
        const handle = await io.open(temporary, 'wx', 0o600);
        try {
          await handle.writeFile(data);
          await handle.sync();
        } finally {
          await handle.close();
        }
        try {
          await io.link(temporary, file);
          await syncDirectory(directory, io);
        } finally {
          await io.unlink(temporary);
        }
        const state = {
          summary: initialSummary(header),
          hash: record.hash,
          bytes: Buffer.byteLength(data),
          lastBatch: [],
          tail: null,
        };
        live.add(header.id);
        remember(header.id, state);
        return present(state);
      });
    },
    append(id, input) {
      return serialize(async () => {
        const events = batchSchema.parse(input);
        const file = fileFor(id);
        try {
          const state = cache.get(id) ?? (await load(id));
          const first = events[0];
          if (first.seq <= state.summary.lastSeq) {
            if (!same(events, state.lastBatch))
              throw new Error(
                'Conflicting or obsolete ride sequence. Saved data kept.',
              );
            const handle = await io.open(file, 'r+');
            try {
              await handle.sync();
            } finally {
              await handle.close();
            }
            if (events.some((event) => event.type === 'recover')) live.add(id);
            remember(id, state);
            return present(state);
          }
          if (
            !live.has(id) &&
            first.type !== 'recover' &&
            first.type !== 'finish'
          )
            throw new Error(
              'Recover or finish this interrupted recording before adding data.',
            );
          let summary = state.summary;
          for (const event of events) summary = applyEvent(summary, event);
          const stat = await io.stat(file);
          if (stat.size !== state.bytes + (state.tail?.length ?? 0))
            throw new Error(
              'Ride journal changed outside this process. Reload it before saving.',
            );
          await repairTail(id, state);
          const digest = hash(state.hash, events);
          const data = `${JSON.stringify({ kind: 'batch', events, hash: digest })}\n`;
          const size = Buffer.byteLength(data);
          if (state.bytes + size > MAX_FILE_BYTES)
            throw new Error('Ride journal storage limit reached.');
          const handle = await io.open(file, 'a', 0o600);
          try {
            await handle.writeFile(data);
            await handle.sync();
          } finally {
            await handle.close();
          }
          const next = {
            summary,
            hash: digest,
            bytes: state.bytes + size,
            lastBatch: events,
            tail: null,
          };
          live.add(id);
          remember(id, next);
          return present(next);
        } catch (error) {
          cache.delete(id);
          throw error;
        }
      });
    },
    read(id) {
      return serialize(async () => {
        const state = await load(id);
        remember(id, state);
        return present(state);
      });
    },
    list() {
      return serialize(async () => {
        let entries;
        try {
          entries = await io.readdir(directory);
        } catch (error) {
          if (error.code === 'ENOENT') return { rides: [], errors: [] };
          throw error;
        }
        const names = entries.filter((name) => name.endsWith('.jsonl')).sort();
        if (names.length > MAX_RIDES)
          throw new Error('Ride history exceeds the supported storage limit.');
        const rides = [];
        const errors = [];
        for (const name of names) {
          const id = name.slice(0, -6);
          try {
            rides.push(present(await load(id)));
          } catch (error) {
            errors.push({ id, message: error.message });
          }
        }
        rides.sort((a, b) => b.startedAt - a.startedAt);
        return { rides, errors };
      });
    },
    visit(id, onEvent) {
      return serialize(async () => present(await load(id, onEvent)));
    },
  };
}
