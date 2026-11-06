import type { DeviceController } from '../bluetooth/controller';
import type { PlayerController } from '../player/controller';
import { targetWatts } from '../player/engine';
import type { ExecutionState } from '../player/types';
import { ErgController } from './controller';

type Devices = Pick<
  DeviceController,
  'getSnapshot' | 'subscribe' | 'openTrainerControl' | 'requireTrainerReconnect'
>;
type Player = Pick<
  PlayerController,
  'getSnapshot' | 'subscribe' | 'subscribeEvents'
>;
export interface TrainerBindingSnapshot {
  controller: ErgController | null;
  preparing: boolean;
  message: string;
  trainerName: string;
  session: number;
}

export class PlayerTrainerBinding {
  private snapshot: TrainerBindingSnapshot = {
    controller: null,
    preparing: false,
    message:
      'Connect your trainer, then prepare ERG. Resistance changes require separate consent.',
    trainerName: 'Selected trainer',
    session: 0,
  };
  private listeners = new Set<() => void>();
  private unsubscribe: (() => void)[] = [];
  private generation = 0;
  private active = false;
  private lastRecovery: ExecutionState | null = null;
  private recoveryNeedsDisconnect = false;

  constructor(
    private readonly player: Player,
    private readonly devices: Devices,
  ) {}

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  start() {
    if (this.active) return;
    this.active = true;
    this.unsubscribe = [
      this.player.subscribe(() => this.update()),
      this.devices.subscribe(() => this.update()),
      this.player.subscribeEvents((event) => {
        if (
          event.type === 'paused' ||
          event.type === 'ended' ||
          (event.type === 'interval-ended' &&
            event.result.outcome !== 'completed')
        )
          this.disengage(
            'Workout paused, skipped or ended. Enable ERG again when ready.',
          );
      }),
    ];
    this.update();
  }

  async prepare() {
    if (!this.active || this.snapshot.preparing) return;
    const current = this.snapshot.controller?.getSnapshot();
    if (current?.armed || current?.phase === 'releasing') {
      this.set({
        message:
          'Disengage ERG and wait for the reset result before preparing another session.',
      });
      return;
    }
    this.update();
    if (this.recoveryNeedsDisconnect) {
      this.set({
        message:
          'This ride was restored. Disconnect and reconnect the trainer before preparing ERG.',
      });
      return;
    }
    this.snapshot.controller?.dispose();
    const generation = ++this.generation;
    this.set({
      controller: null,
      preparing: true,
      message:
        'Checking the selected trainer. No resistance commands are sent during preparation.',
    });
    try {
      const port = await this.devices.openTrainerControl();
      if (!this.active || generation !== this.generation) {
        port.close();
        return;
      }
      let controller: ErgController;
      try {
        controller = new ErgController(port);
      } catch (error) {
        port.close();
        throw error;
      }
      this.set({
        controller,
        preparing: false,
        session: generation,
        trainerName:
          this.devices.getSnapshot().trainer.name ?? 'Selected trainer',
        message:
          'Trainer prepared. Review the ceiling and consent below to enable ERG.',
      });
      this.update();
    } catch (error) {
      if (this.active && generation === this.generation)
        this.set({
          preparing: false,
          message: error instanceof Error ? error.message : String(error),
        });
    }
  }

  disengage = (reason = 'Manual override. ERG is off.') => {
    this.generation++;
    this.snapshot.controller?.disengage(reason);
    if (this.snapshot.preparing)
      this.set({
        preparing: false,
        message: `${reason} Preparation cancelled; no control was requested.`,
      });
  };

  stop() {
    this.active = false;
    this.disengage('Leaving workout. ERG is off.');
    this.unsubscribe.splice(0).forEach((unsubscribe) => unsubscribe());
    this.snapshot.controller?.dispose();
    this.set({ controller: null });
  }

  private set(change: Partial<TrainerBindingSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }

  private update(state = this.player.getSnapshot()) {
    if (!this.active) return;
    const trainer = this.devices.getSnapshot().trainer;
    if (state?.pauseReason === 'recovery' && state !== this.lastRecovery) {
      this.lastRecovery = state;
      this.devices.requireTrainerReconnect();
      this.recoveryNeedsDisconnect =
        trainer.status === 'connected' || trainer.status === 'connecting';
      this.disengage('Restored workout. Reconnect and enable ERG separately.');
      this.snapshot.controller?.dispose();
      this.set({
        controller: null,
        message:
          'Restored workout stays paused. Reconnect the trainer, resume the workout, then enable ERG separately.',
      });
    }
    if (trainer.status !== 'connected' && trainer.status !== 'connecting')
      this.recoveryNeedsDisconnect = false;
    if (!state) {
      this.disengage('No running workout. ERG is off.');
      return;
    }
    this.snapshot.controller?.update({
      lifecycle:
        state.status === 'ended'
          ? state.endReason === 'completed'
            ? 'completed'
            : 'stopped'
          : state.status,
      rideId: state.id,
      skipSequence: state.results.filter(
        (result) => result.outcome === 'skipped',
      ).length,
      targetWatts: targetWatts(state),
      at: state.lastClock.monotonicMs,
      cadence:
        trainer.status === 'connected' ? (trainer.cadence ?? null) : null,
      power: trainer.status === 'connected' ? (trainer.power ?? null) : null,
    });
  }
}
