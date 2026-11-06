import { createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { PlayerController } from '../../src/player/controller';
import { WORKOUTS } from '../../src/domain';
import {
  TrainerControl,
  type TrainerControlHandle,
} from '../../src/trainer/TrainerControl';
import { simulatedGatt } from './erg-gatt';
import '../../src/styles.css';

const trainer = simulatedGatt();
const player = new PlayerController();
const handle = createRef<TrainerControlHandle>();
let freezeSignals = false;
player.start(WORKOUTS[0], 200);
const original = player.getSnapshot()!;
const checkpoint = {
  id: original.id,
  snapshot: original.snapshot,
  startedAt: original.startedAt,
  sequence: original.sequence,
  intervalIndex: original.intervalIndex,
  intervalElapsedMs: original.intervalElapsedMs,
  activeElapsedMs: original.activeElapsedMs,
  results: original.results,
  recoverable: true,
  endReason: null,
};
const root = createRoot(document.getElementById('root')!);
const fixture = {
  writes: () => trainer.writes,
  connections: trainer.connections,
  connected: trainer.connected,
  pause: () => player.dispatch('pause'),
  resume: () => player.dispatch('resume'),
  skip: () => player.dispatch('skip'),
  stop: () => player.dispatch('finish'),
  navigate: () => handle.current?.disengage('Navigating away.'),
  freeze: () => {
    freezeSignals = true;
  },
  hold: trainer.hold,
  respond: trainer.respond,
  disconnect: trainer.disconnect,
  loseControl: trainer.loseControl,
  reconnect: async () => {
    trainer.writes.length = 0;
    trainer.resumeResponses();
    await trainer.connect();
    trainer.telemetry();
    trainer.devices.tick();
  },
  restore: () => {
    player.dispatch('cancel');
    player.restore(checkpoint);
  },
};
declare global {
  interface Window {
    ergFixture: typeof fixture;
  }
}
window.ergFixture = fixture;
void trainer
  .connect()
  .then(() => {
    trainer.telemetry();
    root.render(
      <main>
        <h1>Simulated ERG controls</h1>
        <TrainerControl
          ref={handle}
          player={player}
          devices={trainer.devices}
        />
      </main>,
    );
    setInterval(() => {
      if (!freezeSignals) trainer.telemetry();
      trainer.devices.tick();
      player.tick();
    }, 250);
  })
  .catch((error: unknown) => {
    root.render(
      <p role="alert">
        {error instanceof Error ? error.message : String(error)}
      </p>,
    );
  });
