import type { FtmsPort } from './ftms';

export const packet = (...bytes: number[]) =>
  new DataView(Uint8Array.from(bytes).buffer);
export const features = () => packet(0x02, 0x40, 0, 0, 8, 0, 0, 0);
export const range = () => packet(0, 0, 0xd0, 0x07, 1, 0);

export class SimulatedTrainer implements FtmsPort {
  id = {};
  feature = features();
  powerRange = range();
  current = true;
  autoRespond = true;
  result = 1;
  writes: number[][] = [];
  control = new Set<(value: DataView) => void>();
  status = new Set<(value: DataView) => void>();
  invalidated = new Set<() => void>();
  isCurrent = () => this.current;
  writeControl = async (value: Uint8Array) => {
    this.writes.push(Array.from(value));
    if (this.autoRespond) this.respond(value[0], this.result);
  };
  onControl = (listener: (value: DataView) => void) => {
    this.control.add(listener);
    return () => {
      this.control.delete(listener);
    };
  };
  onStatus = (listener: (value: DataView) => void) => {
    this.status.add(listener);
    return () => {
      this.status.delete(listener);
    };
  };
  onInvalidated = (listener: () => void) => {
    this.invalidated.add(listener);
    return () => {
      this.invalidated.delete(listener);
    };
  };
  close() {
    this.control.clear();
    this.status.clear();
    this.invalidated.clear();
  }
  retire() {
    this.current = false;
  }
  respond(opcode: number, result = 1) {
    this.control.forEach((listener) => listener(packet(0x80, opcode, result)));
  }
  notify(...bytes: number[]) {
    this.status.forEach((listener) => listener(packet(...bytes)));
  }
  disconnect() {
    this.current = false;
    this.invalidated.forEach((listener) => listener());
  }
}
