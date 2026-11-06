import { describe, expect, it } from 'vitest';
import {
  CadenceTracker,
  parseCSC,
  parseCyclingPower,
  parseHeartRate,
  parseIndoorBike,
} from './protocol';

const packet = (...bytes: number[]) =>
  new DataView(Uint8Array.from(bytes).buffer);
const word = (value: number) => [value & 255, (value >> 8) & 255];

describe('Heart Rate Measurement', () => {
  it('reads 8/16-bit HR, contact and optional energy/RR fields', () => {
    expect(parseHeartRate(packet(0, 0))).toEqual({
      heartRate: 0,
      contact: undefined,
    });
    expect(parseHeartRate(packet(6, 148))).toEqual({
      heartRate: 148,
      contact: true,
    });
    expect(parseHeartRate(packet(4, 148)).contact).toBe(false);
    expect(parseHeartRate(packet(0x1f, 0x2c, 1, 0x14, 0, 0, 4, 0, 2))).toEqual({
      heartRate: 300,
      contact: true,
    });
    expect(parseHeartRate(packet(0x10, 123)).heartRate).toBe(123);
  });
  it.each([[], [1, 1], [8, 120, 0], [16, 120, 1], [0, 120, 0], [32, 120]])(
    'rejects malformed or unknown layouts %j',
    (...bytes) => {
      expect(() => parseHeartRate(packet(...bytes))).toThrow();
    },
  );
});
describe('Cycling Power and CSC', () => {
  it('reads signed watts and zero with crank data after optional wheel data', () => {
    expect(parseCyclingPower(packet(0, 0, 0xf6, 0xff)).power).toBe(-10);
    expect(parseCyclingPower(packet(0, 0, 0, 0)).power).toBe(0);
    const bytes = packet(
      0x35,
      0,
      0xfa,
      0,
      50,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      8,
      0x34,
      0x12,
      0,
      4,
    );
    expect(parseCyclingPower(bytes)).toEqual({
      power: 250,
      crank: { revolutions: 0x1234, time: 1024 },
    });
  });
  it('bounds every optional cycling-power field including packed angles', () => {
    const bytes = [0xf5, 0x1f, 0, 0, ...new Array<number>(30).fill(0)];
    expect(parseCyclingPower(packet(...bytes)).power).toBe(0);
    for (let length = 0; length < bytes.length; length++)
      expect(() =>
        parseCyclingPower(packet(...bytes.slice(0, length))),
      ).toThrow();
    expect(() => parseCyclingPower(packet(0, 0x80, 0, 0))).toThrow();
    expect(() => parseCyclingPower(packet(0, 0, 0, 0, 1))).toThrow();
  });
  it('consumes wheel fields without mistaking wheel ticks for crank ticks', () => {
    expect(parseCSC(packet(1, 1, 0, 0, 0, 0, 8))).toEqual({ crank: undefined });
    expect(parseCSC(packet(3, 1, 0, 0, 0, 0, 8, 5, 0, 0, 4))).toEqual({
      crank: { revolutions: 5, time: 1024 },
    });
    for (const bytes of [[], [0], [4], [2, 1, 0, 0], [1, 0, 0]])
      expect(() => parseCSC(packet(...bytes))).toThrow();
  });
});
describe('FTMS Indoor Bike Data', () => {
  it('uses bit 1 for average speed, bit 2 for cadence, and preserves legitimate zeros', () => {
    expect(
      parseIndoorBike(
        packet(
          0x46,
          0,
          ...word(3000),
          ...word(2900),
          ...word(181),
          ...word(-10),
        ),
      ),
    ).toEqual({ cadence: 90.5, power: -10 });
    expect(parseIndoorBike(packet(0x45, 0, 0, 0, 0, 0))).toEqual({
      cadence: 0,
      power: 0,
    });
    expect(parseIndoorBike(packet(1, 0))).toEqual({});
    expect(parseIndoorBike(packet(2, 0, 0, 0, 0, 0))).toEqual({});
  });
  it('handles all optional fields, current/legacy resistance widths and HR without publishing it', () => {
    for (const resistance of [[5], [5, 0]]) {
      const bytes = [
        0xfe,
        0x1f,
        ...word(3000),
        ...word(2900),
        ...word(180),
        ...word(175),
        0,
        0,
        0,
        ...resistance,
        ...word(210),
        ...word(200),
        0,
        0,
        0,
        0,
        0,
        140,
        0,
        0,
        0,
        0,
        0,
      ];
      expect(parseIndoorBike(packet(...bytes))).toEqual({
        cadence: 90,
        power: 210,
      });
    }
    // Test truncation with the unambiguous layout (resistance flag clear).
    const bytes = [0xde, 0x1f, ...new Array<number>(26).fill(0)];
    expect(parseIndoorBike(packet(...bytes))).toEqual({ cadence: 0, power: 0 });
    for (let length = 0; length < bytes.length; length++)
      expect(() =>
        parseIndoorBike(packet(...bytes.slice(0, length))),
      ).toThrow();
    expect(() => parseIndoorBike(packet(0, 0xe0, 0, 0))).toThrow();
  });
});
describe('crank cadence', () => {
  it('handles revolution/timestamp rollover at 1/1024 seconds', () => {
    const tracker = new CadenceTracker();
    expect(
      tracker.update({ revolutions: 65535, time: 65024 }, 0),
    ).toBeUndefined();
    expect(tracker.update({ revolutions: 0, time: 512 }, 1000)).toBe(60);
    expect(tracker.update({ revolutions: 2, time: 1536 }, 2000)).toBe(120);
  });
  it('reports coasting only after repeated fresh unchanged counters and re-baselines after gaps', () => {
    const tracker = new CadenceTracker();
    const crank = { revolutions: 4, time: 4096 };
    expect(tracker.update(crank, 0)).toBeUndefined();
    expect(tracker.update(crank, 1000)).toBeUndefined();
    expect(tracker.update(crank, 2000)).toBeUndefined();
    expect(tracker.update(crank, 3000)).toBe(0);
    expect(tracker.update({ revolutions: 5, time: 5120 }, 4000)).toBe(60);
    expect(
      tracker.update({ revolutions: 100, time: 5120 }, 70_000),
    ).toBeUndefined();
    expect(tracker.update({ revolutions: 0, time: 0 }, 71_000)).toBeUndefined();
    expect(tracker.update({ revolutions: 1, time: 0 }, 72_000)).toBeUndefined();
  });
});
