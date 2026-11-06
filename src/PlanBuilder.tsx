import { useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';
import {
  addDays,
  dateKey,
  DAYS,
  duration,
  formatMinutes,
  GOALS,
  monday,
  type Profile,
  type RideSession,
} from './domain';
import { resolveSessionWorkout } from './personal-workouts';
import {
  buildPlan,
  calendarFingerprint,
  styleConflict,
  TRAINING_STYLES,
  type PlanInput,
  type PlanPreview,
} from './planning';
import './plan-builder.css';

export default function PlanBuilder({
  profile,
  sessions,
  onApply,
  onCancel,
}: {
  profile: Profile;
  sessions: RideSession[];
  onApply: (preview: PlanPreview) => Promise<void>;
  onCancel: () => void;
}) {
  const today = dateKey(new Date());
  const [input, setInput] = useState<PlanInput>({
    startDate: monday(today) === today ? today : addDays(monday(today), 7),
    weeks: 4,
    goal: profile.goal,
    experience: profile.experience,
    weeklyHours: profile.weeklyHours,
    availability: [...profile.availability],
    recentWeeklyHours: 0,
    style: 'mostly-easy',
  });
  const [recentHours, setRecentHours] = useState('');
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const saveLock = useRef(false);
  const update = <K extends keyof PlanInput>(key: K, value: PlanInput[K]) =>
    setInput((current) => ({ ...current, [key]: value }));
  const focusHeading = () =>
    requestAnimationFrame(() => heading.current?.focus());
  function showError(cause: unknown) {
    setError(
      cause instanceof z.ZodError
        ? cause.issues
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join(' ')
        : cause instanceof Error
          ? cause.message
          : 'The plan could not be saved. Try again.',
    );
    requestAnimationFrame(() => errorRef.current?.focus());
  }
  function previewPlan(event: FormEvent) {
    event.preventDefault();
    try {
      if (!recentHours.trim())
        throw new Error(
          'Enter your average weekly riding hours over the last four weeks. Use 0 if you are starting or returning.',
        );
      setPreview(buildPlan(input, sessions));
      setConfirmed(false);
      setError('');
      focusHeading();
    } catch (cause) {
      showError(cause);
    }
  }
  const stale =
    preview && preview.calendarFingerprint !== calendarFingerprint(sessions);
  async function apply() {
    if (!preview || !confirmed || stale || saveLock.current) return;
    saveLock.current = true;
    setBusy(true);
    setError('');
    try {
      await onApply(preview);
    } catch (cause) {
      showError(cause);
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="plan-builder"
      aria-labelledby="plan-builder-title"
      aria-busy={busy}
    >
      <header className="plan-builder-header">
        <p className="eyebrow">YOUR NEXT BLOCK</p>
        <h1 id="plan-builder-title" tabIndex={-1} ref={heading}>
          {preview ? 'Review your training plan' : 'Build a training plan'}
        </h1>
        <p>
          Make room for steady progress, with recovery built into the calendar.
        </p>
      </header>
      {error && (
        <p className="plan-error" role="alert" tabIndex={-1} ref={errorRef}>
          {error}
        </p>
      )}
      {preview ? (
        <div className="plan-preview">
          <div className="plan-summary">
            <h2>
              {TRAINING_STYLES[preview.input.style].title} /{' '}
              {GOALS[preview.input.goal].title}
            </h2>
            <p>
              {preview.sessions.length} new rides from {preview.input.startDate}
              . Weekly ceiling: {formatMinutes(preview.input.weeklyHours * 60)}.
              {preview.input.eventDate &&
                ` Event: ${preview.input.eventDate}; that day stays free.`}
            </p>
            <p>
              Existing rides stay in place. Your saved profile stays unchanged;
              these limits belong to this block.
            </p>
          </div>
          <aside className="plan-notices" aria-label="Plan considerations">
            <h2>Before you apply</h2>
            <ul>
              {preview.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </aside>
          <div className="plan-table-scroll">
            <table>
              <caption>Weekly workload, including existing rides</caption>
              <thead>
                <tr>
                  <th scope="col">Week of</th>
                  <th scope="col">Phase</th>
                  <th scope="col">Existing</th>
                  <th scope="col">Adding</th>
                  <th scope="col">Total / limit</th>
                  <th scope="col">Demanding days</th>
                </tr>
              </thead>
              <tbody>
                {preview.weeks.map((week) => (
                  <tr key={week.startDate}>
                    <th scope="row">{week.startDate}</th>
                    <td>{week.phase}</td>
                    <td>{formatMinutes(week.existingMinutes)}</td>
                    <td>{formatMinutes(week.addedMinutes)}</td>
                    <td>
                      {formatMinutes(week.existingMinutes + week.addedMinutes)}{' '}
                      / {formatMinutes(week.targetMinutes)}
                    </td>
                    <td>{week.demandingDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="plan-help">
            Demanding means any tempo-or-harder work. Two clear calendar days
            separate those sessions. Recovery and taper weeks use easy rides.
          </p>
          {preview.weeks.map((week) => (
            <details className="plan-week-detail" key={week.startDate}>
              <summary>
                Rides for {week.startDate} ({week.phase})
              </summary>
              <ul>
                {[
                  ...sessions.filter(
                    (ride) => monday(ride.date) === week.startDate,
                  ),
                  ...preview.sessions.filter(
                    (ride) => monday(ride.date) === week.startDate,
                  ),
                ]
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .map((ride) => (
                    <li key={ride.id}>
                      <time dateTime={ride.date}>{ride.date}</time>
                      <span>{resolveSessionWorkout(ride).name}</span>
                      <span>
                        {formatMinutes(duration(resolveSessionWorkout(ride)))} /{' '}
                        {preview.sessions.includes(ride) ? 'Adding' : 'Keeping'}
                      </span>
                    </li>
                  ))}
              </ul>
              {week.existingMinutes + week.addedMinutes === 0 && (
                <p>
                  Rest week. Available time is too short for an easy library
                  ride within this reduced budget.
                </p>
              )}
            </details>
          ))}
          {stale && (
            <p role="alert" className="plan-error">
              Your calendar changed. Return to the settings and preview again.
            </p>
          )}
          <label className="plan-confirm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy || Boolean(stale)}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>
              I reviewed the rides and recovery weeks. Add this plan while
              keeping my existing calendar.
            </span>
          </label>
          <div className="plan-actions">
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                setPreview(null);
                setError('');
                focusHeading();
              }}
            >
              Edit plan settings
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button primary"
              disabled={!confirmed || busy || Boolean(stale)}
              onClick={() => void apply()}
            >
              {busy ? 'Saving plan...' : 'Apply plan'}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={previewPlan} noValidate>
          <div className="plan-fields">
            <label className="field">
              Start date (Monday)
              <input
                type="date"
                min={today}
                value={input.startDate}
                onChange={(event) => update('startDate', event.target.value)}
              />
            </label>
            <label className="field">
              Block length
              <select
                aria-label="Block length"
                value={input.weeks}
                onChange={(event) =>
                  update(
                    'weeks',
                    Number(event.target.value) as PlanInput['weeks'],
                  )
                }
              >
                {[4, 8, 12].map((weeks) => (
                  <option key={weeks} value={weeks}>
                    {weeks} weeks
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Goal
              <select
                aria-label="Goal"
                value={input.goal}
                onChange={(event) =>
                  update('goal', event.target.value as PlanInput['goal'])
                }
              >
                {Object.entries(GOALS).map(([id, goal]) => (
                  <option key={id} value={id}>
                    {goal.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Event date (optional)
              <input
                type="date"
                value={input.eventDate ?? ''}
                onChange={(event) =>
                  update('eventDate', event.target.value || undefined)
                }
                aria-describedby="plan-event-help"
              />
            </label>
            <p id="plan-event-help" className="plan-help plan-wide">
              An event needs a distance or climbing goal and at least four
              calendar weeks. Choose a block that reaches the event date. The
              last days become lighter.
            </p>
            <label className="field">
              Riding experience
              <select
                aria-label="Riding experience"
                value={input.experience}
                onChange={(event) =>
                  update(
                    'experience',
                    event.target.value as PlanInput['experience'],
                  )
                }
              >
                <option value="new">New or returning</option>
                <option value="regular">Regular rider</option>
                <option value="experienced">Experienced rider</option>
              </select>
            </label>
            <label className="field">
              Recent weekly riding hours
              <input
                type="number"
                min="0"
                max="15"
                step="0.25"
                required
                value={recentHours}
                aria-describedby="plan-recent-help"
                onChange={(event) => {
                  setRecentHours(event.target.value);
                  update('recentWeeklyHours', Number(event.target.value));
                }}
              />
            </label>
            <p id="plan-recent-help" className="plan-help plan-wide">
              Use your average over the last four weeks, including easy and
              outdoor rides. Enter 0 when starting from a break.
            </p>
            <label className="field">
              Weekly riding limit (hours)
              <input
                type="number"
                min="0.5"
                max="15"
                step="0.25"
                value={input.weeklyHours}
                onChange={(event) =>
                  update('weeklyHours', Number(event.target.value))
                }
                aria-describedby="plan-limit-help"
              />
            </label>
            <p id="plan-limit-help" className="plan-help">
              This is a ceiling. Leave time for other exercise and recovery. The
              block starts from recent riding and uses less time during recovery
              weeks.
            </p>
          </div>
          <fieldset className="plan-availability">
            <legend>Available riding days</legend>
            <p className="plan-help">
              Set each day's maximum in minutes. Complete build-week rides need
              at least 30 minutes.
            </p>
            <div className="plan-days">
              {DAYS.map((day, index) => (
                <div key={day}>
                  <label className="plan-day-toggle">
                    <input
                      type="checkbox"
                      checked={input.availability[index] > 0}
                      onChange={(event) =>
                        update(
                          'availability',
                          input.availability.map((minutes, i) =>
                            i === index
                              ? event.target.checked
                                ? 60
                                : 0
                              : minutes,
                          ),
                        )
                      }
                    />
                    {day}
                  </label>
                  <label className="field">
                    <span className="plan-help">Minutes</span>
                    <input
                      type="number"
                      min="0"
                      max="240"
                      step="5"
                      aria-label={`${day} available minutes`}
                      value={input.availability[index]}
                      onChange={(event) =>
                        update(
                          'availability',
                          input.availability.map((minutes, i) =>
                            i === index ? Number(event.target.value) : minutes,
                          ),
                        )
                      }
                    />
                  </label>
                </div>
              ))}
            </div>
          </fieldset>
          <fieldset className="plan-styles">
            <legend>Training style</legend>
            <div className="plan-style-options">
              {Object.entries(TRAINING_STYLES).map(([key, style]) => {
                const value = key as PlanInput['style'];
                const reason = styleConflict({ ...input, style: value });
                return (
                  <label
                    key={key}
                    className={`plan-style ${input.style === value ? 'selected' : ''}`}
                  >
                    <span className="plan-style-title">
                      <input
                        type="radio"
                        name="plan-style"
                        aria-label={style.title}
                        value={value}
                        checked={input.style === value}
                        onChange={() => update('style', value)}
                        aria-describedby={`style-${value}-help`}
                      />
                      {style.title}
                    </span>
                    <span>{style.description}</span>
                    <span>{style.recovery}</span>
                    <span
                      id={`style-${value}-help`}
                      className={reason ? 'plan-style-warning' : 'plan-help'}
                    >
                      {reason ?? style.suitability}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <details className="plan-evidence">
            <summary>Evidence and limits</summary>
            <p>
              Research supports several intensity distributions. A 2024 review
              of 17 studies found a small VO2peak benefit for polarized
              training, strongest in highly trained athletes; performance
              results varied. Direct evidence for sweet spot as the best use of
              limited time remains sparse.
            </p>
            <p>
              Experience gates, progression ceilings and recovery spacing here
              are conservative product choices. They provide a starting
              structure. Personal health, fueling and recovery need your
              judgment.
            </p>
            <a
              href="https://pmc.ncbi.nlm.nih.gov/articles/PMC11329428/"
              target="_blank"
              rel="noreferrer"
            >
              Read the 2024 systematic review
            </a>
          </details>
          <div className="plan-actions">
            <button
              type="button"
              className="button secondary"
              onClick={onCancel}
            >
              Cancel
            </button>
            <button type="submit" className="button primary">
              Preview plan
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
