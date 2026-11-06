import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Pause, Play, SkipForward, Square, X } from 'lucide-react';
import { Modal } from '../components';
import { WORKOUT_CATEGORIES } from '../domain';
import {
  intervalDurationMs,
  prescribedTargetWatts,
  remainingMs,
} from './engine';
import {
  formatClock,
  playerShortcut,
  type PlayerMetric,
  type PlayerTelemetry,
} from './presentation';
import type { ExecutionCommand, ExecutionState } from './types';
import './player.css';

const readingStatus = {
  fresh: 'Live',
  stale: 'Reading stale',
  missing: 'Waiting for reading',
  disconnected: 'Disconnected',
};

function Metric({
  label,
  unit,
  reading,
}: {
  label: string;
  unit: string;
  reading: PlayerMetric;
}) {
  return (
    <div className="player-metric">
      <dt>{label}</dt>
      <dd>
        <strong
          aria-label={
            reading.value === null ? `${label} unavailable` : undefined
          }
        >
          {reading.value === null ? '--' : Math.round(reading.value)}
        </strong>
        <span>{unit}</span>
      </dd>
      <dd className="player-reading-note">
        <p className={reading.status === 'fresh' ? 'player-fresh' : ''}>
          {readingStatus[reading.status]}
        </p>
        {reading.source && <small>{reading.source}</small>}
      </dd>
    </div>
  );
}

export function WorkoutPlayer({
  state,
  telemetry,
  onCommand,
  onDevices,
  measurementMode = 'live',
  children,
}: {
  state: ExecutionState;
  telemetry: PlayerTelemetry;
  onCommand: (command: ExecutionCommand) => void;
  onDevices: () => void;
  measurementMode?: 'live' | 'simulated';
  children?: ReactNode;
}) {
  const [confirm, setConfirm] = useState<'finish' | 'cancel' | null>(null);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const ended = state.status === 'ended';
  const { workout, ftp, scheduled } = state.snapshot;
  const block = workout.blocks[state.intervalIndex];
  const next = workout.blocks[state.intervalIndex + 1];
  const target = prescribedTargetWatts(state);
  const completed = state.results.filter(
    (result) => result.outcome === 'completed',
  ).length;
  const skipped = state.results.filter(
    (result) => result.outcome === 'skipped',
  ).length;
  const endedLabel =
    state.endReason === 'completed'
      ? 'Workout completed'
      : state.endReason === 'cancelled'
        ? 'Workout cancelled'
        : 'Workout ended early';

  function command(action: ExecutionCommand) {
    try {
      onCommand(action);
      setError('');
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'The player could not apply that control.',
      );
    }
  }
  useEffect(() => {
    heading.current?.focus();
  }, [state.id, ended]);
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const interactive =
        event.target instanceof Element &&
        Boolean(
          event.target.closest(
            'button, a, input, select, textarea, summary, [contenteditable="true"], [role="slider"], [role="textbox"]',
          ),
        );
      const action = playerShortcut(
        event,
        state.status,
        interactive,
        Boolean(document.querySelector('dialog[open]')),
      );
      if (!action) return;
      event.preventDefault();
      if (action === 'request-finish') setConfirm('finish');
      else if (action === 'request-cancel') setConfirm('cancel');
      else command(action);
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  return (
    <section className="workout-player" aria-label="Workout player">
      <header className="player-heading">
        <div>
          <p className="player-eyebrow">
            {WORKOUT_CATEGORIES[workout.category].label} workout
          </p>
          <h1 ref={heading} tabIndex={-1}>
            {workout.name}
          </h1>
          <p>
            {scheduled
              ? `Scheduled for ${scheduled.date}`
              : 'From your workout library'}
          </p>
        </div>
        <button className="button secondary" onClick={onDevices}>
          Devices
        </button>
      </header>
      {measurementMode === 'simulated' && (
        <p className="player-notice" role="note">
          SIMULATED MEASUREMENTS · Isolated test workout
        </p>
      )}
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      <p className="player-announcement" role="status" aria-live="polite">
        {ended
          ? endedLabel
          : `${state.status === 'paused' ? 'Paused. ' : ''}Interval ${state.intervalIndex + 1} of ${workout.blocks.length}: ${block.label}. Target ${block.intensity}% FTP${target === null ? '' : `, ${target} watts`}.`}
      </p>
      {state.pauseReason === 'clock-gap' && (
        <p className="player-notice">
          The clock was interrupted. Your workout paused at the last observed
          position. Check your setup, then resume when ready. The unobserved gap
          has no riding credit.
        </p>
      )}
      {state.pauseReason === 'recovery' && (
        <p className="player-notice">
          Restored at the last saved position. Reconnect your devices, then
          choose Resume when ready. Time while the app was closed has no riding
          credit. Trainer control requires separate consent.
        </p>
      )}
      {ended ? (
        <section className="player-result" aria-label="Workout result">
          {state.endReason === 'completed' ? (
            <Check size={28} />
          ) : (
            <Square size={28} />
          )}
          <h2>{endedLabel}</h2>
          <p>{formatClock(state.activeElapsedMs)} active time.</p>
          <p>
            {completed} of {workout.blocks.length} intervals completed;{' '}
            {skipped} skipped.
          </p>
          <p>Your calendar prescription stays unchanged.</p>
        </section>
      ) : (
        <>
          <div className="player-stage">
            <section className="player-countdown" aria-label="Current interval">
              <p>
                Interval {state.intervalIndex + 1} / {workout.blocks.length}
              </p>
              <h2>{block.label}</h2>
              <div
                className="player-time"
                role="timer"
                aria-label="Interval remaining"
                aria-live="off"
              >
                {formatClock(
                  intervalDurationMs(state) - state.intervalElapsedMs,
                  true,
                )}
              </div>
              <p>
                {state.status === 'paused'
                  ? 'Paused'
                  : 'Remaining in this interval'}
              </p>
              <progress
                max={intervalDurationMs(state)}
                value={state.intervalElapsedMs}
                aria-label="Current interval progress"
              />
            </section>
            <div className="player-readings">
              <dl className="player-power">
                <div className="player-metric player-target">
                  <dt>Target power</dt>
                  <dd>
                    <strong>
                      {target === null ? block.intensity : target}
                    </strong>
                    <span>{target === null ? '% FTP' : 'W'}</span>
                  </dd>
                  <dd className="player-reading-note">
                    <p>
                      {target === null
                        ? 'Set FTP in your profile for watts'
                        : `${block.intensity}% of ${ftp} W FTP`}
                    </p>
                  </dd>
                </div>
                <Metric
                  label="Actual power"
                  unit="W"
                  reading={telemetry.power}
                />
              </dl>
              <dl className="player-supporting">
                <Metric
                  label="Cadence"
                  unit="rpm"
                  reading={telemetry.cadence}
                />
                <Metric
                  label="Heart rate"
                  unit="bpm"
                  reading={telemetry.heartRate}
                />
              </dl>
            </div>
          </div>
          <div className="player-progress">
            <p>
              <strong>{formatClock(state.activeElapsedMs)}</strong> active time
            </p>
            <p>
              <strong>{formatClock(remainingMs(state), true)}</strong> workout
              remaining
            </p>
          </div>
          <div className="player-controls" aria-label="Player controls">
            <button
              className="button primary"
              onClick={() =>
                command(state.status === 'running' ? 'pause' : 'resume')
              }
              aria-keyshortcuts="Space"
            >
              {state.status === 'running' ? (
                <Pause size={18} />
              ) : (
                <Play size={18} />
              )}
              {state.status === 'running' ? 'Pause' : 'Resume'}
            </button>
            <button
              className="button secondary"
              onClick={() => command('skip')}
              aria-keyshortcuts="N"
            >
              <SkipForward size={18} /> Skip interval
            </button>
            <button
              className="button secondary"
              onClick={() => setConfirm('finish')}
              aria-keyshortcuts="F"
            >
              <Square size={16} /> Finish ride
            </button>
            <button
              className="button secondary"
              onClick={() => setConfirm('cancel')}
              aria-keyshortcuts="Escape"
            >
              <X size={18} /> Cancel workout
            </button>
          </div>
          <p className="player-keyboard">
            Space: pause/resume · N: skip · F: finish · Escape: cancel.
            Shortcuts apply while this player is open and focus is outside
            controls.
          </p>
          <section className="player-next" aria-label="Next interval">
            <h2>{next ? `Up next: ${next.label}` : 'Final interval'}</h2>
            <p>
              {next
                ? `${formatClock(next.minutes * 60_000)} at ${next.intensity}% FTP`
                : 'Complete this interval to reach the end of the workout.'}
            </p>
            <p>{workout.cue}</p>
          </section>
        </>
      )}
      {children}
      <details className="player-intervals">
        <summary>Workout intervals and riding credit</summary>
        <ol>
          {workout.blocks.map((interval, index) => {
            const result = state.results.find((item) => item.index === index);
            return (
              <li
                key={index}
                aria-current={
                  !ended && index === state.intervalIndex ? 'step' : undefined
                }
              >
                <span>{interval.label}</span>
                <span>
                  {formatClock(interval.minutes * 60_000)} ·{' '}
                  {interval.intensity}% FTP
                </span>
                <strong>
                  {result
                    ? `${result.outcome} · ${formatClock(result.activeElapsedMs)} ridden`
                    : !ended && index === state.intervalIndex
                      ? state.status
                      : 'Not ridden'}
                </strong>
              </li>
            );
          })}
        </ol>
      </details>
      <p className="player-policy">
        Timing continues across app pages. A clock gap over 5 seconds or a
        wall-clock jump pauses at the last observation. Pauses and skipped time
        receive no riding credit. Quitting ends this in-memory player.
      </p>
      {confirm && !ended && (
        <Modal
          title={
            confirm === 'finish' ? 'Finish this ride?' : 'Cancel this workout?'
          }
          onClose={() => setConfirm(null)}
        >
          <div className="player-confirm">
            <p>
              Your {formatClock(state.activeElapsedMs)} of active riding stays
              classified as partial. The current interval will be marked aborted
              and future intervals will stay unridden.
            </p>
            <div className="player-controls">
              <button
                className="button secondary"
                onClick={() => setConfirm(null)}
              >
                Keep riding
              </button>
              <button
                className="button destructive"
                onClick={() => {
                  command(confirm);
                  setConfirm(null);
                }}
              >
                {confirm === 'finish'
                  ? 'Finish ride now'
                  : 'Cancel workout now'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
