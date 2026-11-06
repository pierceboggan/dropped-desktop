import { createRoot } from 'react-dom/client';
import { ErgControls } from '../../src/trainer/ErgControls';
import { ErgController, type ErgInput } from '../../src/trainer/controller';
import { simulatedGatt } from './erg-gatt';
import '../../src/styles.css';

const trainer = simulatedGatt();
let controller: ErgController;
let lifecycle: ErgInput['lifecycle'] = 'running';
let skipSequence = 0;
let freezeSignals = false;

function feed() {
  const at = performance.now();
  if (!freezeSignals) trainer.telemetry();
  const readings = trainer.devices.getSnapshot().trainer;
  controller.update({
    lifecycle,
    rideId: 'simulated-workout',
    skipSequence,
    targetWatts: 150,
    at,
    cadence: readings.cadence ?? null,
    power: readings.power ?? null,
  });
}
const root = createRoot(document.getElementById('root')!);
let version = 0;
function render() {
  root.render(
    <main>
      <h1>Simulated ERG controls</h1>
      <ErgControls
        key={version}
        controller={controller}
        trainerName="Simulated FTMS trainer"
      />
    </main>,
  );
}
async function connect() {
  await trainer.connect();
  controller = new ErgController(await trainer.devices.openTrainerControl());
  feed();
  render();
}

const fixture = {
  writes: () => trainer.writes,
  connections: trainer.connections,
  connected: trainer.connected,
  state: () => controller.getSnapshot(),
  pause: () => {
    lifecycle = 'paused';
    feed();
  },
  resume: () => {
    lifecycle = 'running';
    feed();
  },
  skip: () => {
    skipSequence++;
    feed();
  },
  stop: () => {
    lifecycle = 'stopped';
    feed();
  },
  freeze: () => {
    freezeSignals = true;
  },
  hold: () => {
    trainer.hold();
  },
  respond: (opcode: number, result = 1) => trainer.respond(opcode, result),
  disconnect: () => trainer.disconnect(),
  loseControl: trainer.loseControl,
  reconnect: async () => {
    controller.dispose();
    trainer.writes.length = 0;
    trainer.resumeResponses();
    version++;
    await connect();
  },
};
declare global {
  interface Window {
    ergFixture: typeof fixture;
  }
}
window.ergFixture = fixture;
void connect()
  .then(() => setInterval(feed, 250))
  .catch((error: unknown) => {
    root.render(
      <p role="alert">
        {error instanceof Error ? error.message : String(error)}
      </p>,
    );
  });
