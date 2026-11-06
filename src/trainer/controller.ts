import {
  FtmsChannel,
  FtmsResultError,
  powerCommand,
  readPowerRange,
  targetWatts,
  type FtmsPort,
  type PowerRange,
} from './ftms';

export const FRESHNESS_MS = 3000;
export const MIN_CADENCE = 50;
export const RAMP_WATTS_PER_SECOND = 25;

export interface ErgInput {
  lifecycle: 'idle' | 'running' | 'paused' | 'completed' | 'stopped';
  rideId: string;
  skipSequence: number;
  targetWatts: number | null;
  at: number;
  cadence: { value: number; at: number } | null;
  power: { value: number; at: number } | null;
}

export interface ErgSnapshot {
  phase: 'off' | 'arming' | 'active' | 'releasing' | 'fault';
  armed: boolean;
  acknowledgedWatts: number | null;
  release: 'unneeded' | 'pending' | 'acknowledged' | 'unconfirmed';
  message: string;
  ceiling: number | null;
}

const initialState: ErgSnapshot = {
  phase: 'off',
  armed: false,
  acknowledgedWatts: null,
  release: 'unneeded',
  message: 'ERG is off. Enable it explicitly for this ride.',
  ceiling: null,
};

export class ErgController {
  readonly range: PowerRange;
  private readonly channel: FtmsChannel;
  private snapshot = initialState;
  private listeners = new Set<() => void>();
  private input?: ErgInput;
  private owned = false;
  private started = false;
  private busy = false;
  private disposed = false;
  private retiring = false;
  private lastTargetAt = -Infinity;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly unsubscribe: (() => void)[];

  constructor(
    private readonly port: FtmsPort,
    private readonly now = () => performance.now(),
  ) {
    this.range = readPowerRange(port.feature, port.powerRange);
    if (this.range.min > 50 || this.range.step > RAMP_WATTS_PER_SECOND)
      throw new Error(
        'This trainer range cannot support the conservative ERG ramp.',
      );
    this.channel = new FtmsChannel(port);
    this.unsubscribe = [
      port.onInvalidated(() =>
        this.lost(
          'Trainer disconnected. Resistance state is unknown. Reconnect and enable ERG again.',
        ),
      ),
      port.onStatus((value) => {
        if (!this.snapshot.armed && !this.owned && !this.busy) return;
        const code = value.byteLength ? value.getUint8(0) : -1;
        // External mode/target changes and permission loss must never trigger a control fight.
        if (code === 0xff || (code >= 0x01 && code <= 0x15) || code === -1)
          this.lost(
            'Trainer control changed externally. ERG is off; resistance state is unknown.',
          );
      }),
    ];
    this.timer = setInterval(() => this.tick(), 250);
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  update(input: ErgInput) {
    if (this.disposed || this.retiring) return;
    const changedRide = this.input && this.input.rideId !== input.rideId;
    const skipped =
      this.input && this.input.skipSequence !== input.skipSequence;
    this.input = input;
    if (this.snapshot.armed && (changedRide || skipped))
      this.disengage(
        skipped
          ? 'Interval skipped. Enable ERG again when ready.'
          : 'Workout changed. ERG is off.',
      );
    this.tick();
  }

  arm(ceiling: number, consent: boolean) {
    if (this.disposed || this.retiring || this.busy || this.snapshot.armed)
      return;
    if (!consent) {
      this.set({
        message:
          'Confirm that Dropped may control this trainer before enabling ERG.',
      });
      return;
    }
    if (!this.channel.usable) {
      this.set({
        phase: 'fault',
        message: 'Reconnect the trainer before enabling ERG.',
      });
      return;
    }
    try {
      this.validate(ceiling);
    } catch (error) {
      this.set({
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    this.set({
      armed: true,
      phase: 'arming',
      ceiling,
      release: 'unneeded',
      acknowledgedWatts: null,
      message: 'Requesting trainer control. Disengage ERG remains available.',
    });
    void this.run();
  }

  disengage(reason = 'Manual override. ERG is off.') {
    if (this.disposed || (!this.snapshot.armed && !this.owned && !this.busy))
      return;
    this.set({
      armed: false,
      phase: 'releasing',
      release: 'pending',
      message: `${reason} Waiting for the trainer to acknowledge reset; resistance may remain.`,
    });
    void this.run();
  }

  /** Stops target production synchronously, then retains listeners until reset settles. */
  dispose() {
    if (this.disposed || this.retiring) return;
    this.retiring = true;
    clearInterval(this.timer);
    this.disengage('Leaving workout. ERG is off.');
    if (!this.busy) this.cleanup();
  }

  private set(change: Partial<ErgSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }

  private validate(ceiling = this.snapshot.ceiling ?? 0) {
    const input = this.input;
    const now = this.now();
    const fresh = (at: number) =>
      Number.isFinite(at) && now >= at && now - at < FRESHNESS_MS;
    if (!this.port.isCurrent())
      throw new Error('Connect a supported trainer before enabling ERG.');
    if (!input || input.lifecycle !== 'running')
      throw new Error('Start or resume the workout before enabling ERG.');
    if (!fresh(input.at))
      throw new Error('Workout updates are stale. ERG is off.');
    if (
      !input.cadence ||
      !fresh(input.cadence.at) ||
      !Number.isFinite(input.cadence.value) ||
      input.cadence.value < MIN_CADENCE ||
      input.cadence.value > 250
    )
      throw new Error(
        `Keep cadence at or above ${MIN_CADENCE} rpm with a fresh signal to use ERG.`,
      );
    if (
      !input.power ||
      !fresh(input.power.at) ||
      !Number.isFinite(input.power.value) ||
      input.power.value < 0 ||
      input.power.value > 3000
    )
      throw new Error(
        'Trainer power data is unavailable or stale. ERG is off.',
      );
    if (input.targetWatts === null)
      throw new Error('Set FTP to provide a watt target before enabling ERG.');
    return targetWatts(input.targetWatts, ceiling, this.range);
  }

  private tick() {
    if (this.disposed || this.retiring || !this.snapshot.armed) return;
    try {
      this.validate();
    } catch (error) {
      this.disengage(error instanceof Error ? error.message : String(error));
      return;
    }
    void this.run();
  }

  private lost(message: string) {
    if (this.disposed) return;
    this.channel.invalidate(new Error(message));
    this.owned = false;
    this.started = false;
    this.set({
      armed: false,
      phase: 'fault',
      release:
        this.snapshot.release === 'unneeded' && !this.busy
          ? 'unneeded'
          : 'unconfirmed',
      acknowledgedWatts: null,
      message,
    });
  }

  private async run() {
    if (this.busy || this.disposed) return;
    this.busy = true;
    try {
      if (this.snapshot.armed && !this.owned) {
        this.validate();
        await this.channel.execute(Uint8Array.of(0x00));
        this.requireCurrent();
        this.owned = true;
      }
      if (this.snapshot.armed && this.owned) {
        const target = this.validate();
        const previous = this.snapshot.acknowledgedWatts;
        const elapsed = this.now() - this.lastTargetAt;
        if (previous === null || target < previous || elapsed >= 1000) {
          const ramp =
            previous === null
              ? Math.max(this.range.min, Math.min(50, target))
              : Math.min(target, previous + RAMP_WATTS_PER_SECOND);
          const next = targetWatts(ramp, this.snapshot.ceiling!, this.range);
          if (previous !== next) {
            await this.channel.execute(powerCommand(next));
            this.requireCurrent();
            this.lastTargetAt = this.now();
            this.set({ acknowledgedWatts: next, release: 'unconfirmed' });
          }
        }
        if (this.snapshot.armed && !this.started) {
          this.validate();
          await this.channel.execute(Uint8Array.of(0x07));
          this.requireCurrent();
          this.started = true;
        }
        if (this.snapshot.armed)
          this.set({
            phase: 'active',
            message: 'ERG is active. Use Disengage ERG for manual override.',
          });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof FtmsResultError && error.result === 5)
        this.owned = false;
      this.set({
        armed: false,
        phase: 'fault',
        release: 'unconfirmed',
        message,
      });
    } finally {
      if (!this.snapshot.armed && this.owned && this.channel.usable) {
        this.set({ phase: 'releasing', release: 'pending' });
        try {
          await this.channel.execute(Uint8Array.of(0x01));
          this.requireCurrent();
          this.set({
            phase: 'off',
            release: 'acknowledged',
            acknowledgedWatts: null,
            message: `${this.snapshot.message} Trainer reset acknowledged. Defaults may still apply resistance. Enable ERG again explicitly.`,
          });
        } catch (error) {
          this.set({
            phase: 'fault',
            release: 'unconfirmed',
            message: `${error instanceof Error ? error.message : String(error)} Reset is unconfirmed; stop pedaling if resistance feels wrong.`,
          });
        }
        this.owned = false;
        this.started = false;
      } else if (!this.snapshot.armed && this.snapshot.release === 'pending') {
        this.set({
          phase: 'fault',
          release: 'unconfirmed',
          message:
            'ERG is off. Trainer reset is unconfirmed; stop pedaling if resistance feels wrong.',
        });
      }
      this.busy = false;
      if (this.retiring) this.cleanup();
    }
  }

  private cleanup() {
    if (this.disposed) return;
    this.disposed = true;
    clearInterval(this.timer);
    this.unsubscribe.forEach((unsubscribe) => unsubscribe());
    this.channel.close();
    this.port.close();
    this.listeners.clear();
  }

  private requireCurrent() {
    if (!this.channel.usable)
      throw new Error(
        'Trainer connection changed. Resistance state is unknown.',
      );
  }
}
