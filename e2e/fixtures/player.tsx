import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/manrope/700.css';
import { Brand } from '../../src/components';
import type { Workout } from '../../src/domain';
import { WorkoutPlayer } from '../../src/player/WorkoutPlayer';
import { playerMetric } from '../../src/player/presentation';
import { usePlayer } from '../../src/player/usePlayer';
import '../../src/styles.css';

const simulated: Workout = {
  id: 'simulated-player-fixture',
  name: 'Simulated Lunch Lap',
  category: 'endurance',
  description: 'Isolated player test fixture.',
  cue: 'Keep enough breath to chat in full sentences.',
  blocks: [
    { label: 'Ease in', minutes: 1, intensity: 45 },
    { label: 'Steady endurance', minutes: 1, intensity: 65 },
    { label: 'Cool down', minutes: 1, intensity: 40 },
  ],
};

function Fixture() {
  const { controller, state } = usePlayer();
  const [page, setPage] = useState('player');
  const [ftp, setFtp] = useState(true);
  const [telemetryMode, setTelemetryMode] = useState<
    'fresh' | 'stale' | 'disconnected'
  >('fresh');
  const reading = (value: number, source: string) =>
    playerMetric(
      telemetryMode !== 'disconnected',
      {
        value,
        at: performance.now() - (telemetryMode === 'stale' ? 5000 : 0),
        source,
      },
      performance.now(),
      5000,
    );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <Brand />
        </div>
        <nav aria-label="Fixture navigation">
          <button onClick={() => setPage('player')}>Workout player</button>
          <button onClick={() => setPage('calendar')}>Fixture calendar</button>
        </nav>
        <div className="sidebar-plan">
          <p>Isolated synthetic fixture</p>
          <p>Live rider data stays untouched.</p>
        </div>
      </aside>
      <div className="main-shell">
        <header className="titlebar">Player component proof</header>
        <main className="main-content">
          {page === 'calendar' ? (
            <h1>Fixture calendar</h1>
          ) : state ? (
            <WorkoutPlayer
              state={state}
              onCommand={controller.dispatch}
              onDevices={() => setPage('calendar')}
              measurementMode="simulated"
              telemetry={{
                power: reading(143, 'Synthetic power'),
                cadence: reading(88, 'Synthetic cadence'),
                heartRate: reading(132, 'Synthetic heart rate'),
              }}
            />
          ) : (
            <>
              <h1>Isolated player fixture</h1>
              <label>
                <input
                  type="checkbox"
                  checked={ftp}
                  onChange={(event) => setFtp(event.target.checked)}
                />
                Use synthetic 220 W FTP
              </label>
              <button
                className="button primary"
                onClick={() => controller.start(simulated, ftp ? 220 : null)}
              >
                Start simulated workout
              </button>
              <button
                className="button secondary"
                onClick={() =>
                  controller.restore({
                    id: 'simulated-restored-ride',
                    recoverable: true,
                    endReason: null,
                    snapshot: { workout: simulated, ftp: 220, scheduled: null },
                    startedAt: Date.now() - 600_000,
                    sequence: 4,
                    intervalIndex: 1,
                    intervalElapsedMs: 15_000,
                    activeElapsedMs: 25_000,
                    results: [
                      { index: 0, outcome: 'skipped', activeElapsedMs: 10_000 },
                    ],
                  })
                }
              >
                Restore simulated checkpoint
              </button>
            </>
          )}
          <div className="player-controls">
            <button
              className="button secondary"
              onClick={() => setTelemetryMode('stale')}
            >
              Simulate stale readings
            </button>
            <button
              className="button secondary"
              onClick={() => setTelemetryMode('disconnected')}
            >
              Simulate disconnect
            </button>
          </div>
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
