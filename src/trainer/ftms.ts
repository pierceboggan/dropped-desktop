// Bluetooth SIG FTMS 1.0.1, sections 4.3, 4.14, 4.16 and 4.17.
export interface PowerRange {
  min: number;
  max: number;
  step: number;
}

export interface FtmsPort {
  readonly id: object;
  readonly feature: DataView;
  readonly powerRange: DataView;
  isCurrent(): boolean;
  writeControl(value: Uint8Array): Promise<void>;
  onControl(listener: (value: DataView) => void): () => void;
  onStatus(listener: (value: DataView) => void): () => void;
  onInvalidated(listener: () => void): () => void;
  retire(): void;
  close(): void;
}

export function readPowerRange(feature: DataView, value: DataView): PowerRange {
  if (feature.byteLength !== 8 || !(feature.getUint32(4, true) & (1 << 3)))
    throw new Error(
      'This trainer does not advertise FTMS target-power control.',
    );
  if (value.byteLength !== 6)
    throw new Error('The trainer returned an invalid supported power range.');
  const range = {
    min: value.getInt16(0, true),
    max: value.getInt16(2, true),
    step: value.getUint16(4, true),
  };
  if (
    range.min < 0 ||
    range.max <= range.min ||
    range.step < 1 ||
    range.step > range.max - range.min
  )
    throw new Error('The trainer returned an unusable supported power range.');
  return range;
}

export const MAX_ERG_WATTS = 600;
export const COMMAND_TIMEOUT_MS = 3000;

export function targetWatts(watts: number, ceiling: number, range: PowerRange) {
  if (!Number.isInteger(ceiling) || ceiling < 50 || ceiling > MAX_ERG_WATTS)
    throw new Error(`Choose an ERG ceiling from 50 to ${MAX_ERG_WATTS} W.`);
  if (
    !Number.isFinite(watts) ||
    watts < Math.max(1, range.min) ||
    watts > Math.min(ceiling, range.max)
  )
    throw new Error(
      'The workout target exceeds the trainer range or your ERG ceiling.',
    );
  // Quantize down so a device increment can never exceed the rider's limit.
  const result =
    range.min + Math.floor((watts - range.min) / range.step) * range.step;
  if (result < 1)
    throw new Error('The trainer cannot represent this power target.');
  return result;
}

export function powerCommand(watts: number): Uint8Array {
  if (!Number.isInteger(watts) || watts < 1 || watts > MAX_ERG_WATTS)
    throw new Error('Invalid ERG power command.');
  return Uint8Array.of(0x05, watts & 0xff, watts >> 8);
}

export class FtmsResultError extends Error {
  constructor(readonly result: number) {
    super(
      {
        2: 'The trainer does not support this command.',
        3: 'The trainer rejected the command parameter.',
        4: 'The trainer could not complete the command.',
        5: 'The trainer denied control. Check other controlling apps.',
      }[result] ?? 'The trainer returned an unknown result.',
    );
  }
}

type Pending = {
  opcode: number;
  writeDone: boolean;
  result?: number;
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** One outstanding procedure; an ambiguous result retires this connection's channel. */
export class FtmsChannel {
  private pending?: Pending;
  private failure?: Error;
  private readonly unsubscribe: () => void;

  constructor(private readonly port: FtmsPort) {
    this.unsubscribe = port.onControl((value) => this.receive(value));
  }

  get usable() {
    return !this.failure && this.port.isCurrent();
  }

  execute(command: Uint8Array): Promise<void> {
    if (!this.usable)
      return Promise.reject(this.failure ?? new Error('Trainer disconnected.'));
    if (this.pending)
      return Promise.reject(
        new Error('An FTMS procedure is already in progress.'),
      );
    return new Promise<void>((resolve, reject) => {
      const pending: Pending = {
        opcode: command[0],
        writeDone: false,
        resolve,
        reject,
        timer: setTimeout(
          () =>
            this.invalidate(
              new Error(
                'Trainer command timed out. Resistance state is unknown. Reconnect before enabling ERG.',
              ),
            ),
          COMMAND_TIMEOUT_MS,
        ),
      };
      this.pending = pending;
      // The indication may arrive before the browser resolves the GATT write.
      try {
        // Submit before returning so override can distinguish a submitted write
        // from future work. Keep pending installed for synchronous indications.
        const write = this.port.writeControl(command);
        Promise.resolve(write).then(
          () => {
            if (this.pending !== pending) return;
            pending.writeDone = true;
            this.finish();
          },
          (error: unknown) =>
            this.invalidate(
              new Error(
                `Trainer write failed: ${error instanceof Error ? error.message : String(error)}. Resistance state is unknown.`,
              ),
            ),
        );
      } catch (error) {
        this.invalidate(
          new Error(
            `Trainer write failed: ${error instanceof Error ? error.message : String(error)}. Resistance state is unknown.`,
          ),
        );
      }
    });
  }

  invalidate(error: Error) {
    if (this.failure) return;
    this.failure = error;
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(this.failure);
      this.pending = undefined;
    }
    this.port.retire();
  }

  close() {
    if (this.pending)
      this.invalidate(
        new Error('Trainer control channel closed during a procedure.'),
      );
    this.failure ??= new Error('Trainer control channel closed.');
    this.unsubscribe();
  }

  private receive(value: DataView) {
    if (!this.pending || this.failure) return;
    if (
      value.byteLength !== 3 ||
      value.getUint8(0) !== 0x80 ||
      value.getUint8(1) !== this.pending.opcode ||
      value.getUint8(2) < 1 ||
      value.getUint8(2) > 5
    ) {
      this.invalidate(
        new Error(
          'Invalid trainer response. Resistance state is unknown. Reconnect before enabling ERG.',
        ),
      );
      return;
    }
    this.pending.result = value.getUint8(2);
    this.finish();
  }

  private finish() {
    const pending = this.pending;
    if (!pending?.writeDone || pending.result === undefined) return;
    clearTimeout(pending.timer);
    this.pending = undefined;
    if (pending.result === 1) pending.resolve();
    else pending.reject(new FtmsResultError(pending.result));
  }
}
