import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Download,
  History as HistoryIcon,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type { RideAPI, RideList, RideSummary } from './recording/types';
import './history.css';

const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
const timestamp = (at: number) => new Date(at).toLocaleString();
const watts = (value: number | null) =>
  value === null ? 'No data' : `${Math.round(value)} W`;
const outcome = (ride: RideSummary) =>
  ride.outcome === 'completed'
    ? 'Completed'
    : ride.outcome === 'interrupted'
      ? 'Interrupted'
      : 'Recovery available';

export default function History({
  api,
  onResume,
  activeRideId,
  onRideChanged,
  renderFeedback,
}: {
  api: RideAPI;
  onResume: (ride: RideSummary) => void | Promise<void>;
  activeRideId?: string;
  onRideChanged?: () => void;
  renderFeedback?: (ride: RideSummary) => ReactNode;
}) {
  const [history, setHistory] = useState<RideList>({ rides: [], errors: [] });
  const [selected, setSelected] = useState<RideSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [stravaEnabled, setStravaEnabled] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const describeError = (cause: unknown) =>
    cause instanceof Error
      ? cause.message
      : 'Ride data could not be saved or read.';

  async function load() {
    setLoading(true);
    setError('');
    try {
      setHistory(await api.list());
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .list()
      .then(
        (data) => {
          if (active) setHistory(data);
        },
        (cause) => {
          if (active) setError(describeError(cause));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api]);
  useEffect(() => {
    let active = true;
    api.stravaEnabled().then(
      (enabled) => {
        if (active) setStravaEnabled(enabled);
      },
      (cause) => {
        if (active) setError(describeError(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [api]);
  async function act(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await operation();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }
  async function open(id: string) {
    await act(async () => {
      setSelected(await api.read(id));
    });
  }
  async function finish(ride: RideSummary) {
    await act(async () => {
      const current = await api.read(ride.id);
      if (current.outcome !== null)
        throw new Error('This ride has already ended. Refresh history.');
      const updated = await api.append(current.id, [
        {
          seq: current.lastSeq + 1,
          at: current.lastRecordedAt,
          elapsedMs: current.elapsedMs,
          activeMs: current.activeMs,
          type: 'finish',
          outcome: 'interrupted',
        },
      ]);
      setSelected(updated);
      setHistory(await api.list());
      setNotice('The saved portion is kept as an interrupted ride.');
      onRideChanged?.();
    });
  }
  return (
    <section className="ride-history" aria-label="Ride history">
      <header className="ride-history-heading">
        <div>
          <p className="eyebrow">YOUR RIDING</p>
          <h1>
            {selected ? selected.prescription.workout.name : 'Ride history'}
          </h1>
          <p>Saved on this device. Export a FIT file whenever you choose.</p>
        </div>
        {selected ? (
          <button
            className="button"
            onClick={() => {
              setSelected(null);
              setNotice('');
            }}
          >
            <ArrowLeft size={17} /> All rides
          </button>
        ) : (
          <button
            className="button"
            disabled={loading || busy}
            onClick={() => void load()}
          >
            <RefreshCw size={17} /> Refresh
          </button>
        )}
      </header>
      {error && (
        <div className="ride-history-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <p className="ride-history-notice" role="status">
          {notice}
        </p>
      )}
      {history.errors.length > 0 && (
        <div className="ride-history-error" role="alert">
          <strong>
            {history.errors.length} saved ride
            {history.errors.length === 1 ? '' : 's'} could not be opened.
          </strong>
          <p>
            The original files remain unchanged. Back up your data before
            repairing damaged files.
          </p>
          {history.errors.map((item) => (
            <p key={item.id}>
              {item.id}: {item.message}
            </p>
          ))}
        </div>
      )}
      {loading && !selected && <p role="status">Opening saved rides...</p>}
      {!loading && !selected && history.rides.length === 0 && (
        <div className="ride-history-empty">
          <HistoryIcon size={34} aria-hidden="true" />
          <h2>Your rides will appear here</h2>
          <p>
            Start a workout to record its intervals and available device
            readings.
          </p>
        </div>
      )}
      {!selected && (
        <div className="ride-history-list">
          {history.rides.map((ride) => (
            <button
              key={ride.id}
              className="ride-history-card"
              disabled={busy}
              onClick={() => void open(ride.id)}
            >
              <span>
                <strong>{ride.prescription.workout.name}</strong>
                <span>{timestamp(ride.startedAt)}</span>
              </span>
              <span>
                <span
                  className={`ride-status ${ride.outcome === 'completed' ? 'complete' : ''}`}
                >
                  {ride.id === activeRideId ? 'Recording' : outcome(ride)}
                </span>
                <span>{clock(ride.activeMs)} ridden</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {selected && (
        <>
          <div className="ride-history-detail-header">
            <span
              className={`ride-status ${selected.outcome === 'completed' ? 'complete' : ''}`}
            >
              {selected.id === activeRideId ? 'Recording' : outcome(selected)}
            </span>
            <span>{timestamp(selected.startedAt)}</span>
            <button
              className="button"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const result = await api.exportFit(selected.id);
                  if (!result.cancelled) setNotice('FIT file exported.');
                })
              }
            >
              <Download size={17} /> Export FIT
            </button>
            {stravaEnabled && selected.outcome === 'completed' && (
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const upload = await api.uploadStrava(selected.id);
                    setNotice(
                      `Strava accepted the activity for processing (upload ${upload.id}: ${upload.status}).`,
                    );
                  })
                }
              >
                <Upload size={17} /> Upload to Strava
              </button>
            )}
          </div>
          {selected.recoveryWarning && (
            <p className="ride-recovery">{selected.recoveryWarning}</p>
          )}
          {selected.outcome === null && selected.id !== activeRideId && (
            <div className="ride-recovery">
              <h2>Continue from your last save</h2>
              <p>
                Saved through {timestamp(selected.lastRecordedAt)}. Resume opens
                the workout paused at {clock(selected.activeMs)}. Reconnect
                devices before continuing; trainer control stays disarmed.
              </p>
              <div className="ride-history-actions">
                <button
                  className="button primary"
                  disabled={busy || Boolean(activeRideId)}
                  onClick={() =>
                    void act(async () => {
                      await onResume(await api.read(selected.id));
                    })
                  }
                >
                  Resume saved ride
                </button>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => void finish(selected)}
                >
                  Keep as interrupted
                </button>
              </div>
            </div>
          )}
          <div className="ride-history-stats">
            <div>
              <span>Ridden / planned</span>
              <strong>
                {clock(selected.activeMs)} /{' '}
                {clock(
                  selected.prescription.workout.blocks.reduce(
                    (sum, block) => sum + block.minutes * 60000,
                    0,
                  ),
                )}
              </strong>
            </div>
            <div>
              <span>Measured average power</span>
              <strong>{watts(selected.power.mean)}</strong>
            </div>
            <div>
              <span>Power coverage</span>
              <strong>
                {selected.activeMs
                  ? Math.round(
                      (selected.power.coveredMs / selected.activeMs) * 100,
                    )
                  : 0}
                %
              </strong>
            </div>
            <div>
              <span>FTP at start</span>
              <strong>
                {selected.prescription.ftp === null
                  ? 'Not set'
                  : `${selected.prescription.ftp} W`}
              </strong>
            </div>
          </div>
          <h2>Planned and completed work</h2>
          <p className="ride-history-help">
            Targets use the saved prescription and FTP. Pauses and app downtime
            add no ridden time. Averages cover fresh measurements only; gaps
            stay unmeasured.
          </p>
          <div className="ride-history-table-wrap">
            <table aria-label="Interval outcomes and measured power">
              <thead>
                <tr>
                  <th>Interval</th>
                  <th>Target</th>
                  <th>Planned</th>
                  <th>Ridden</th>
                  <th>Average power</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {selected.prescription.workout.blocks.map((block, index) => {
                  const interval = selected.intervals[index];
                  return (
                    <tr key={index}>
                      <th scope="row">{block.label}</th>
                      <td>
                        {block.intensity}%
                        {selected.prescription.ftp !== null &&
                          ` / ${Math.round((block.intensity * selected.prescription.ftp) / 100)} W`}
                      </td>
                      <td>{clock(block.minutes * 60000)}</td>
                      <td>{clock(interval.activeMs)}</td>
                      <td>{watts(interval.power.mean)}</td>
                      <td>{interval.outcome.replace('-', ' ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="ride-history-help">
            {selected.sampleCount} sample{selected.sampleCount === 1 ? '' : 's'}{' '}
            saved. {selected.staleCount} stale and {selected.missingCount}{' '}
            missing metric readings. The last durable save was{' '}
            {timestamp(selected.lastRecordedAt)}.
          </p>
          {renderFeedback?.(selected)}
        </>
      )}
    </section>
  );
}
