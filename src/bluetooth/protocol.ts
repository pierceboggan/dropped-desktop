// Field layouts and units: Bluetooth SIG GSS, HRS and CSCS. See docs/bluetooth.md.
export const UUID = {
  heartRate: 0x180d,
  heartMeasurement: 0x2a37,
  cyclingPower: 0x1818,
  powerMeasurement: 0x2a63,
  csc: 0x1816,
  cscMeasurement: 0x2a5b,
  fitnessMachine: 0x1826,
  indoorBike: 0x2ad2,
} as const;
export const gattUuid = (id: number) =>
  `0000${id.toString(16)}-0000-1000-8000-00805f9b34fb`;
export type Crank = { revolutions: number; time: number };
export type Measurement = { power?: number; cadence?: number; crank?: Crank };

class Packet {
  private offset = 0;
  constructor(private value: DataView) {
    if (value.byteLength > 512)
      throw new Error('Oversized Bluetooth measurement.');
  }
  get remaining() {
    return this.value.byteLength - this.offset;
  }
  skip(size: number) {
    if (this.remaining < size)
      throw new Error('Incomplete Bluetooth measurement.');
    const start = this.offset;
    this.offset += size;
    return start;
  }
  u8() {
    return this.value.getUint8(this.skip(1));
  }
  u16() {
    return this.value.getUint16(this.skip(2), true);
  }
  i16() {
    return this.value.getInt16(this.skip(2), true);
  }
  end() {
    if (this.remaining !== 0)
      throw new Error('Unexpected Bluetooth measurement fields.');
  }
}
function flags(value: number, reserved: number) {
  if (value & reserved)
    throw new Error('Unsupported Bluetooth measurement flags.');
}
export function parseHeartRate(value: DataView) {
  const packet = new Packet(value);
  const bits = packet.u8();
  flags(bits, 0xe0);
  const heartRate = bits & 1 ? packet.u16() : packet.u8();
  if (bits & 8) packet.skip(2);
  if (bits & 16) {
    while (packet.remaining >= 2) packet.skip(2);
  }
  packet.end();
  return { heartRate, contact: bits & 4 ? Boolean(bits & 2) : undefined };
}
export function parseCyclingPower(value: DataView): Measurement {
  const packet = new Packet(value);
  const bits = packet.u16();
  flags(bits, 0xe000);
  const power = packet.i16();
  if (bits & 1) packet.skip(1);
  if (bits & 4) packet.skip(2);
  if (bits & 16) packet.skip(6);
  const crank =
    bits & 32 ? { revolutions: packet.u16(), time: packet.u16() } : undefined;
  for (const [bit, size] of [
    [6, 4],
    [7, 4],
    [8, 3],
    [9, 2],
    [10, 2],
    [11, 2],
  ]) {
    if (bits & (1 << bit)) packet.skip(size);
  }
  packet.end();
  return { power, crank };
}
export function parseCSC(value: DataView): Measurement {
  const packet = new Packet(value);
  const bits = packet.u8();
  flags(bits, 0xfc);
  if (!(bits & 3)) throw new Error('CSC measurement has no revolution data.');
  if (bits & 1) packet.skip(6);
  const crank =
    bits & 2 ? { revolutions: packet.u16(), time: packet.u16() } : undefined;
  packet.end();
  return { crank };
}
export function parseIndoorBike(value: DataView): Measurement {
  const packet = new Packet(value);
  const bits = packet.u16();
  flags(bits, 0xe000);
  const sizes = [2, 2, 2, 2, 3, 1, 2, 2, 5, 1, 1, 2, 2];
  const present = (bit: number) =>
    bit === 0 ? !(bits & 1) : Boolean(bits & (1 << bit));
  const expected = sizes.reduce(
    (sum, size, bit) => sum + (present(bit) ? size : 0),
    0,
  );
  // Older published GATT XML uses a 16-bit resistance field; current SIG GSS
  // uses 8 bits. Exact flag-derived packet length distinguishes these layouts.
  if (bits & 32 && packet.remaining === expected + 1) sizes[5] = 2;
  const result: Measurement = {};
  for (let bit = 0; bit < sizes.length; bit++) {
    if (!present(bit)) continue;
    if (bit === 2) result.cadence = packet.u16() / 2;
    else if (bit === 6) result.power = packet.i16();
    else packet.skip(sizes[bit]);
  }
  packet.end();
  return result;
}

export const STALE_MS = 5_000;
export class CadenceTracker {
  private previous?: Crank;
  private lastPacket = 0;
  private lastMovement = 0;
  update(crank: Crank, now: number): number | undefined {
    const previous = this.previous;
    const gap = now - this.lastPacket;
    this.previous = crank;
    this.lastPacket = now;
    if (!previous || gap >= STALE_MS || gap < 0) {
      this.lastMovement = now;
      return undefined;
    }
    const revolutions =
      (crank.revolutions - previous.revolutions + 65536) % 65536;
    const ticks = (crank.time - previous.time + 65536) % 65536;
    if (revolutions === 0 && ticks === 0)
      return now - this.lastMovement >= 3_000 ? 0 : undefined;
    this.lastMovement = now;
    // Reject reset/out-of-order counters and impossible human crank rates.
    const rpm = ticks ? (revolutions * 60 * 1024) / ticks : Infinity;
    return rpm > 0 && rpm <= 300 ? rpm : undefined;
  }
}
