import { createRoot } from 'react-dom/client';
import { ErgControls } from '../../src/trainer/ErgControls';
import { ErgController, type ErgInput } from '../../src/trainer/controller';
import { SimulatedTrainer } from '../../src/trainer/test-fixtures';
import '../../src/styles.css';

let trainer = new SimulatedTrainer();
let controller = new ErgController(trainer);
let lifecycle: ErgInput['lifecycle'] = 'running';
let skipSequence = 0;
let freezeSignals = false;
let signalsAt = performance.now();

function feed() {
  const at = performance.now();
  if (!freezeSignals) signalsAt = at;
  controller.update({
    lifecycle,
    rideId: 'simulated-workout',
    skipSequence,
    targetWatts: 150,
    at,
    cadence: { value: 80, at: signalsAt },
    power: { value: 100, at: signalsAt },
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
feed();
render();
setInterval(feed, 250);

const fixture = {
  writes: () => trainer.writes,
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
    trainer.autoRespond = false;
  },
  respond: (opcode: number, result = 1) => trainer.respond(opcode, result),
  disconnect: () => trainer.disconnect(),
  reconnect: () => {
    controller.dispose();
    trainer = new SimulatedTrainer();
    controller = new ErgController(trainer);
    version++;
    feed();
    render();
  },
};
declare global {
  interface Window {
    ergFixture: typeof fixture;
  }
}
window.ergFixture = fixture;
