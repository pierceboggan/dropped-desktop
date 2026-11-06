import { useRef, useState } from 'react';
import { z } from 'zod';
import { Copy, FileUp, Scissors } from 'lucide-react';
import { Modal, WorkoutChart } from './components';
import { WORKOUT_CATEGORIES } from './workouts';
import {
  personalWorkoutSchema,
  proposeShortening,
  workoutCategory,
  type PersonalWorkout,
  type ShorteningProposal,
} from './personal-workouts';
import { MAX_ZWO_BYTES, parseZwo } from './zwo-import';
import './workout-customization.css';

type Props = {
  initial: PersonalWorkout | null;
  busy: boolean;
  onSave: (workout: PersonalWorkout) => Promise<void>;
  onClose: () => void;
};
type Draft = Omit<PersonalWorkout, 'blocks'> & {
  blocks: { label: string; minutes: string; intensity: string }[];
};
const editable = (workout: PersonalWorkout): Draft => ({
  ...workout,
  blocks: workout.blocks.map((block) => ({
    ...block,
    minutes: String(block.minutes),
    intensity: String(block.intensity),
  })),
});
const validated = (draft: Draft) =>
  personalWorkoutSchema.parse({
    ...draft,
    blocks: draft.blocks.map((block) => ({
      ...block,
      minutes: block.minutes.trim() ? Number(block.minutes) : NaN,
      intensity: block.intensity.trim() ? Number(block.intensity) : NaN,
    })),
  });
function errorMessage(cause: unknown) {
  if (cause instanceof z.ZodError) {
    const issue = cause.issues[0];
    return issue.path[0] === 'blocks' && typeof issue.path[1] === 'number'
      ? `Interval ${issue.path[1] + 1}, ${issue.path[2] ?? 'values'}: ${issue.message}`
      : issue.message;
  }
  return cause instanceof Error
    ? cause.message
    : 'The workout could not be saved.';
}

export default function WorkoutCustomization({
  initial,
  busy,
  onSave,
  onClose,
}: Props) {
  const [draft, setDraft] = useState<Draft | null>(() =>
    initial ? editable(initial) : null,
  );
  const [warnings, setWarnings] = useState<string[]>([]);
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [target, setTarget] = useState('');
  const [proposal, setProposal] = useState<ShorteningProposal | null>(null);
  const pending = useRef(false);
  const disabled = busy || reading || saving;
  const parsed = draft
    ? personalWorkoutSchema.safeParse({
        ...draft,
        blocks: draft.blocks.map((block) => ({
          ...block,
          minutes: block.minutes.trim() ? Number(block.minutes) : NaN,
          intensity: block.intensity.trim() ? Number(block.intensity) : NaN,
        })),
      })
    : null;
  const preview = parsed?.success ? parsed.data : null;

  function change(next: Draft) {
    setDraft(next);
    setProposal(null);
    setError('');
  }
  async function importFile(file: File | undefined) {
    if (!file || pending.current) return;
    pending.current = true;
    setReading(true);
    setError('');
    try {
      if (file.size > MAX_ZWO_BYTES)
        throw new Error('ZWO files must be 128 KiB or smaller.');
      const imported = parseZwo(await file.text());
      setDraft(editable(imported.workout));
      setWarnings(imported.warnings);
      setReviewed(false);
      setProposal(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      pending.current = false;
      setReading(false);
    }
  }
  return (
    <Modal
      title={draft ? 'Personal workout' : 'Import a ZWO workout'}
      onClose={() => {
        if (!pending.current && !busy) onClose();
      }}
    >
      <div className="personal-workout-editor">
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!draft ? (
          <div className="personal-import">
            <FileUp size={28} aria-hidden="true" />
            <p>Import a file from your device. It stays on this device.</p>
            <p id="zwo-support">
              Supports constant-power cycling intervals and repeated
              work/recovery pairs, with whole-minute durations and 0-120% FTP.
              Ramps, cadence targets and free rides require a different workout
              model and will be rejected.
            </p>
            <label htmlFor="zwo-file">Choose a ZWO file (up to 128 KiB)</label>
            <input
              id="zwo-file"
              type="file"
              accept=".zwo,.xml"
              disabled={disabled}
              aria-describedby="zwo-support"
              onChange={(event) => {
                void importFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            {reading && <p role="status">Reading the local file...</p>}
          </div>
        ) : (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (pending.current || busy) return;
              if (warnings.length && !reviewed) {
                setError('Review the import warnings before saving.');
                return;
              }
              pending.current = true;
              setSaving(true);
              setError('');
              try {
                await onSave(validated(draft));
              } catch (cause) {
                setError(errorMessage(cause));
              } finally {
                pending.current = false;
                setSaving(false);
              }
            }}
          >
            <div className="personal-workout-note">
              <Copy size={18} aria-hidden="true" />
              <p>
                Save your own version. Scheduled rides keep the prescription
                captured when you added them.
              </p>
            </div>
            {warnings.length > 0 && (
              <section
                className="personal-import-warnings"
                aria-label="Import warnings"
              >
                <h3>Review this import</h3>
                <ul>
                  {warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
                <label className="personal-review-check">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    required
                    disabled={disabled}
                    onChange={(event) => setReviewed(event.target.checked)}
                  />
                  I reviewed the import warnings and intervals.
                </label>
              </section>
            )}
            <fieldset disabled={disabled} className="personal-workout-fields">
              <label htmlFor="personal-name">Workout name</label>
              <input
                id="personal-name"
                required
                maxLength={80}
                value={draft.name}
                onChange={(event) =>
                  change({ ...draft, name: event.target.value })
                }
              />
              <label htmlFor="personal-description">Description</label>
              <textarea
                id="personal-description"
                maxLength={2000}
                value={draft.description}
                onChange={(event) =>
                  change({ ...draft, description: event.target.value })
                }
              />
              <label htmlFor="personal-cue">Effort cue</label>
              <textarea
                id="personal-cue"
                maxLength={1000}
                value={draft.cue}
                onChange={(event) =>
                  change({ ...draft, cue: event.target.value })
                }
              />
            </fieldset>
            {preview && (
              <section
                aria-label="Personal workout preview"
                className="personal-preview"
              >
                <p>
                  <strong>
                    {preview.blocks.reduce(
                      (sum, block) => sum + block.minutes,
                      0,
                    )}{' '}
                    minutes
                  </strong>
                  {' · '}
                  {WORKOUT_CATEGORIES[workoutCategory(preview)].label}
                  {' · '}
                  {preview.blocks.length} intervals
                </p>
                <WorkoutChart workout={preview} compact />
              </section>
            )}
            <section aria-label="Edit intervals">
              <h3>Intervals</h3>
              <p>
                Use 1-180 minutes per interval, 0-120% FTP, and 5-360 minutes
                overall. Keep adequate preparation and recovery when making your
                own edits.
              </p>
              <fieldset disabled={disabled} className="personal-intervals">
                {draft.blocks.map((block, index) => (
                  <div className="personal-interval" key={index}>
                    <label htmlFor={`personal-label-${index}`}>
                      Interval {index + 1}
                      <input
                        id={`personal-label-${index}`}
                        maxLength={80}
                        required
                        value={block.label}
                        onChange={(event) =>
                          change({
                            ...draft,
                            blocks: draft.blocks.map((item, position) =>
                              position === index
                                ? { ...item, label: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <label htmlFor={`personal-minutes-${index}`}>
                      Minutes
                      <input
                        id={`personal-minutes-${index}`}
                        type="number"
                        min={1}
                        max={180}
                        step={1}
                        required
                        aria-label={`Interval ${index + 1} minutes`}
                        value={block.minutes}
                        onChange={(event) =>
                          change({
                            ...draft,
                            blocks: draft.blocks.map((item, position) =>
                              position === index
                                ? { ...item, minutes: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <label htmlFor={`personal-intensity-${index}`}>
                      % FTP
                      <input
                        id={`personal-intensity-${index}`}
                        type="number"
                        min={0}
                        max={120}
                        step={1}
                        required
                        aria-label={`Interval ${index + 1} intensity`}
                        value={block.intensity}
                        onChange={(event) =>
                          change({
                            ...draft,
                            blocks: draft.blocks.map((item, position) =>
                              position === index
                                ? { ...item, intensity: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                  </div>
                ))}
              </fieldset>
            </section>
            <section
              className="personal-shortening"
              aria-label="Shorten workout"
            >
              <h3>
                <Scissors size={18} aria-hidden="true" /> Shorten this workout
              </h3>
              <p>
                A proposal keeps all easy preparation and recovery, each repeat
                and its intensity. Main intervals retain at least 75% of their
                duration and a minimum for their training zone. This is a
                conservative editing rule, not a guarantee of equivalent
                training benefit.
              </p>
              <div className="personal-shortening-controls">
                <label htmlFor="personal-target">
                  Target minutes
                  <input
                    id="personal-target"
                    type="number"
                    min={5}
                    max={359}
                    step={1}
                    value={target}
                    disabled={disabled}
                    onChange={(event) => {
                      setTarget(event.target.value);
                      setProposal(null);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="button secondary"
                  disabled={disabled}
                  onClick={() => {
                    try {
                      setProposal(
                        proposeShortening(validated(draft), Number(target)),
                      );
                      setError('');
                    } catch (cause) {
                      setProposal(null);
                      setError(errorMessage(cause));
                    }
                  }}
                >
                  Preview shortening
                </button>
              </div>
              {proposal && (
                <div
                  className="personal-shortening-review"
                  role="region"
                  aria-label="Shortening proposal"
                >
                  <h4>
                    {proposal.originalMinutes} minutes to{' '}
                    {proposal.targetMinutes} minutes
                  </h4>
                  <table>
                    <thead>
                      <tr>
                        <th>Changed interval</th>
                        <th>Before</th>
                        <th>After</th>
                        <th>Intensity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {proposal.changes.map((change, index) => (
                        <tr key={index}>
                          <th scope="row">{change.label}</th>
                          <td>{change.from} min</td>
                          <td>{change.to} min</td>
                          <td>{change.intensity}% FTP</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p>
                    Preparation, recoveries and all other intervals stay
                    unchanged. These edits are applied only after your approval.
                  </p>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={disabled}
                    onClick={() => {
                      setDraft(editable(proposal.workout));
                      setProposal(null);
                      setTarget('');
                    }}
                  >
                    Apply shortened intervals
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={disabled}
                    onClick={() => {
                      setProposal(null);
                      setTarget('');
                    }}
                  >
                    Keep current intervals
                  </button>
                </div>
              )}
            </section>
            <div className="form-actions">
              <button
                type="button"
                className="button secondary"
                disabled={disabled}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="button primary"
                disabled={disabled || !!proposal}
              >
                {saving || busy ? 'Saving...' : 'Save personal workout'}
              </button>
            </div>
            {proposal && (
              <p className="personal-pending">
                Apply the shortening proposal or change the target before
                saving.
              </p>
            )}
          </form>
        )}
      </div>
    </Modal>
  );
}
