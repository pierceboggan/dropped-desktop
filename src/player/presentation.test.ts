import { describe, expect, it } from 'vitest';
import { formatClock, playerMetric, playerShortcut } from './presentation';

describe('player telemetry and controls', () => {
  const reading = { value: 0, at: 1000, source: 'Simulated trainer' };
  it('keeps real zero values, with an explicit stale boundary and connected-source requirement', () => {
    expect(playerMetric(true, reading, 5999, 5000).value).toBe(0);
    expect(playerMetric(true, reading, 6000, 5000)).toMatchObject({
      status: 'stale',
      value: null,
    });
    expect(playerMetric(false, reading, 1500, 5000)).toMatchObject({
      status: 'disconnected',
      value: null,
    });
    expect(playerMetric(true, undefined, 1500, 5000).status).toBe('missing');
    expect(playerMetric(true, reading, 999, 5000).status).toBe('stale');
    expect(
      playerMetric(true, { ...reading, value: NaN }, 1500, 5000).status,
    ).toBe('missing');
  });
  it('shows the remaining second until its exact boundary and formats long rides', () => {
    expect(formatClock(1, true)).toBe('0:01');
    expect(formatClock(0, true)).toBe('0:00');
    expect(formatClock(3_661_900)).toBe('1:01:01');
  });
  const key = {
    key: ' ',
    repeat: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  };
  it('limits shortcuts to an active player without intercepting fields, buttons, dialogs, or navigation', () => {
    expect(playerShortcut(key, 'running', false, false)).toBe('pause');
    expect(playerShortcut(key, 'paused', false, false)).toBe('resume');
    expect(playerShortcut({ ...key, key: 'n' }, 'running', false, false)).toBe(
      'skip',
    );
    expect(playerShortcut({ ...key, key: 'f' }, 'running', false, false)).toBe(
      'request-finish',
    );
    expect(
      playerShortcut({ ...key, key: 'Escape' }, 'running', false, false),
    ).toBe('request-cancel');
    expect(playerShortcut(key, 'running', true, false)).toBeNull();
    expect(playerShortcut(key, 'running', false, true)).toBeNull();
    expect(playerShortcut(key, 'ended', false, false)).toBeNull();
    expect(
      playerShortcut({ ...key, repeat: true }, 'running', false, false),
    ).toBeNull();
    expect(
      playerShortcut({ ...key, ctrlKey: true }, 'running', false, false),
    ).toBeNull();
  });
});
