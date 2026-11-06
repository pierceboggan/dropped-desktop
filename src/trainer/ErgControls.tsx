import { useId, useState, useSyncExternalStore } from 'react';
import type { ErgController } from './controller';
import { MAX_ERG_WATTS } from './ftms';
import './erg.css';

export function ErgControls({
  controller,
  trainerName,
}: {
  controller: ErgController;
  trainerName: string;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const [consent, setConsent] = useState(false);
  const [ceiling, setCeiling] = useState('200');
  const id = useId();
  const busy = state.phase === 'arming' || state.phase === 'releasing';
  return (
    <section className="erg-controls" aria-labelledby={`${id}-title`}>
      <header>
        <h3 id={`${id}-title`}>ERG trainer control</h3>
        <strong>{state.armed ? 'Armed' : 'Off'}</strong>
      </header>
      <p>{trainerName} uses FTMS to follow the current workout target.</p>
      <p className="erg-warning">
        Resistance can increase as cadence falls. Disengage ERG stops new
        targets immediately and requests a trainer reset. If resistance feels
        wrong, stop pedaling and let the trainer respond.
      </p>
      <p role={state.phase === 'fault' ? 'alert' : 'status'}>{state.message}</p>
      {state.acknowledgedWatts !== null && state.armed && (
        <p>
          Trainer acknowledged {state.acknowledgedWatts} W. Ceiling:{' '}
          {state.ceiling} W.
        </p>
      )}
      <label htmlFor={`${id}-ceiling`}>My ERG ceiling (watts)</label>
      <input
        id={`${id}-ceiling`}
        type="number"
        min={50}
        max={MAX_ERG_WATTS}
        step={1}
        value={ceiling}
        disabled={state.armed || busy}
        onChange={(event) => setCeiling(event.target.value)}
      />
      <p className="erg-detail">
        Targets above this ceiling turn ERG off. Start at 50 W or below, then
        increase by at most 25 W each second. Use a ceiling suited to this ride.
      </p>
      <label className="erg-consent">
        <input
          type="checkbox"
          checked={consent}
          disabled={state.armed || busy}
          onChange={(event) => setConsent(event.target.checked)}
        />
        <span>
          I am ready for resistance to change. Allow Dropped to take control of
          this trainer, including control held by another app or device.
        </span>
      </label>
      <div className="erg-actions">
        <button
          type="button"
          className="button primary"
          disabled={!consent || state.armed || busy}
          onClick={() => {
            controller.arm(Number(ceiling), consent);
            setConsent(false);
          }}
        >
          Enable ERG
        </button>
        <button
          type="button"
          className="erg-disengage"
          onClick={() => controller.disengage()}
        >
          Disengage ERG
        </button>
      </div>
      <p className="erg-detail">
        Pause, skipped intervals, connection loss, stale signals or cadence
        below 50 rpm turn ERG off. Resume requires fresh signals and another
        Enable ERG. A reset acknowledgement confirms device defaults; resistance
        can remain.
      </p>
    </section>
  );
}
