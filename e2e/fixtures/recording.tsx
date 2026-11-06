import { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/manrope/700.css';
import '../../src/styles.css';
import History from '../../src/History';
import { PlayerController } from '../../src/player/controller';
import { WorkoutPlayer } from '../../src/player/WorkoutPlayer';
import { RecordingController } from '../../src/recording/controller';
import type { RideAPI } from '../../src/recording/types';
import { header } from '../../src/recording/fixtures.test-helper';

declare global {
  interface Window {
    rideFixture: RideAPI;
  }
}
const absent = { status: 'disconnected' as const, value: null, source: null };
function Fixture() {
  const [player] = useState(() => new PlayerController());
  const [recording] = useState(
    () =>
      new RecordingController(player, window.rideFixture, () => ({
        trainer: { status: 'disconnected' },
        heartRate: { status: 'disconnected' },
      })),
  );
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot);
  const status = useSyncExternalStore(
    recording.subscribe,
    recording.getSnapshot,
  );
  const [showPlayer, setShowPlayer] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    recording.connect();
    const timer = setInterval(player.tick, 250);
    return () => {
      clearInterval(timer);
      recording.dispose();
    };
  }, [player, recording]);
  return (
    <main style={{ padding: 48 }}>
      <p style={{ marginBottom: 24 }}>
        Synthetic private fixture. No devices connected.
      </p>
      {status.error && <p role="alert">{status.error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!state && (
        <button
          className="button"
          onClick={() =>
            void recording.start(header().prescription.workout, 200).then(
              () => setShowPlayer(true),
              (cause: Error) => setNotice(cause.message),
            )
          }
        >
          Start synthetic ride
        </button>
      )}
      {showPlayer && state ? (
        <>
          <WorkoutPlayer
            state={state}
            measurementMode="simulated"
            telemetry={{ power: absent, cadence: absent, heartRate: absent }}
            onCommand={recording.command}
            onDevices={() => {}}
          />
          <div className="ride-history-actions">
            <button
              className="button"
              onClick={() =>
                void recording.flush().then(
                  () => setNotice('Recording saved.'),
                  (cause: Error) => setNotice(cause.message),
                )
              }
            >
              Save recording
            </button>
            <button className="button" onClick={() => setShowPlayer(false)}>
              Fixture history
            </button>
          </div>
        </>
      ) : (
        <History
          api={window.rideFixture}
          activeRideId={state?.status !== 'ended' ? state?.id : undefined}
          onResume={(ride) => {
            recording.restore(ride);
            setShowPlayer(true);
          }}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
