import { useId, useRef, useState, type FormEvent } from 'react';
import { effortFeedbackSchema, type RideFeedback } from './adaptationData';
import './adaptations.css';

const EFFORTS = [
  { value: 'easy', label: 'Easier than expected' },
  { value: 'as-expected', label: 'About as expected' },
  { value: 'too-hard', label: 'Too hard today' },
] as const;

export default function PostWorkoutFeedback({
  rideId,
  rideRevision,
  initial,
  busy = false,
  onSave,
  onSkip,
}: {
  rideId: string;
  rideRevision: number;
  initial?: RideFeedback;
  busy?: boolean;
  onSave: (feedback: RideFeedback) => Promise<void>;
  onSkip?: () => void;
}) {
  const [effort, setEffort] = useState<RideFeedback['effort'] | ''>(
    initial?.effort ?? '',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const lock = useRef(false);
  const group = useId();
  const unavailable = busy || saving;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || busy) return;
    if (!effort) {
      setError('Choose how the ride felt, or leave feedback for later.');
      return;
    }
    lock.current = true;
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const feedback = effortFeedbackSchema.parse({
        kind: 'ride',
        rideId,
        rideRevision,
        effort,
        recordedAt: Date.now(),
      });
      if (feedback.kind !== 'ride')
        throw new Error('The feedback does not refer to a ride.');
      await onSave(feedback);
      setSaved(true);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Your feedback could not be saved. Try again.',
      );
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="adaptation-panel" onSubmit={submit}>
      <h2>How did that ride feel?</h2>
      <p className="section-copy">
        Your optional feedback stays on this device. Saving it leaves your plan
        unchanged.
      </p>
      <fieldset disabled={unavailable}>
        <legend>Effort compared with what you expected</legend>
        <div className="adaptation-efforts">
          {EFFORTS.map(({ value, label }) => (
            <label key={value} className="adaptation-effort">
              <input
                type="radio"
                name={group}
                value={value}
                checked={effort === value}
                onChange={() => {
                  setEffort(value);
                  setSaved(false);
                  setError('');
                }}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {effort === 'too-hard' && (
        <p className="section-copy">
          This can support a smaller next session. Each proposed adjustment will
          explain its limits and ask for your approval.
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {saved && <p role="status">Feedback saved on this device.</p>}
      <div className="form-actions">
        {onSkip && (
          <button
            type="button"
            className="button secondary"
            disabled={unavailable}
            onClick={onSkip}
          >
            Leave feedback for later
          </button>
        )}
        <button
          type="submit"
          className="button primary"
          disabled={unavailable || !effort || saved}
        >
          {saving ? 'Saving feedback...' : 'Save effort feedback'}
        </button>
      </div>
    </form>
  );
}
