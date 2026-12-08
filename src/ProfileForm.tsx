import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  Flag,
  Mountain,
  Route,
  ShieldCheck,
} from 'lucide-react';
import {
  DAYS,
  GOALS,
  defaultProfile,
  formatMinutes,
  profileSchema,
  type Profile,
} from './domain';
import { Brand } from './components';
import {
  accessibleValidationPilot,
  mapValidationIssues,
} from './validation-pilot';

const goalIcons = { consistency: Flag, endurance: Route, climbing: Mountain };
type ProfileField = 'name' | 'weeklyHours' | 'availability' | 'ftp';
const profileFieldLabels: Record<ProfileField, string> = {
  name: 'Name',
  weeklyHours: 'Weekly training limit',
  availability: 'Available days',
  ftp: 'Functional threshold power',
};
const profileFieldIds: Record<ProfileField, string> = {
  name: 'profile-name',
  weeklyHours: 'profile-weekly-hours',
  availability: 'profile-availability-0',
  ftp: 'profile-ftp',
};
const profileKeyFields: Partial<Record<keyof Profile, ProfileField>> = {
  name: 'name',
  weeklyHours: 'weeklyHours',
  availability: 'availability',
  ftp: 'ftp',
};
export default function ProfileForm({
  initial,
  onboarding = false,
  busy,
  onSave,
  onCancel,
}: {
  initial?: Profile;
  onboarding?: boolean;
  busy: boolean;
  onSave: (profile: Profile) => Promise<void>;
  onCancel?: () => void;
}) {
  const [profile, setProfile] = useState<Profile>(initial ?? defaultProfile);
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<ProfileField, string>>
  >({});
  const focusAfterValidation = useRef<ProfileField | null>(null);
  useEffect(() => {
    const field = focusAfterValidation.current;
    if (field) {
      document.getElementById(profileFieldIds[field])?.focus();
      focusAfterValidation.current = null;
    }
  }, [fieldErrors]);
  const update = <K extends keyof Profile>(key: K, value: Profile[K]) => {
    const nextProfile = { ...profile, [key]: value };
    setProfile(nextProfile);
    const field = profileKeyFields[key];
    if (accessibleValidationPilot && field && fieldErrors[field]) {
      const result = profileSchema.safeParse(nextProfile);
      const mapped: Partial<Record<ProfileField, string>> = result.success
        ? {}
        : mapValidationIssues(
            result.error.issues,
            (issue) => (issue.path[0] === field ? field : undefined),
            profileFieldLabels,
          ).errors;
      setFieldErrors((current) => {
        if (!current[field]) return current;
        const next = { ...current };
        if (mapped[field]) next[field] = mapped[field];
        else delete next[field];
        return next;
      });
    }
  };
  const capacity = profile.availability.reduce(
    (sum, minutes) => sum + minutes,
    0,
  );
  const validate = (section: number) => {
    if (section === 0) return profileSchema.shape.name.safeParse(profile.name);
    if (section === 1)
      return profileSchema
        .pick({ weeklyHours: true, availability: true })
        .safeParse(profile);
    return profileSchema.safeParse(profile);
  };
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = validate(onboarding ? step : 2);
    if (!result.success) {
      if (accessibleValidationPilot) {
        const mapped = mapValidationIssues(
          result.error.issues,
          (issue) => {
            if (onboarding && step === 0) return 'name';
            const field = issue.path[0];
            return field === 'name' ||
              field === 'weeklyHours' ||
              field === 'availability' ||
              field === 'ftp'
              ? field
              : undefined;
          },
          profileFieldLabels,
        );
        setFieldErrors(mapped.errors);
        focusAfterValidation.current = mapped.firstField ?? null;
        setError(mapped.firstField ? '' : result.error.issues[0].message);
        return;
      }
      setError(result.error.issues[0].message);
      return;
    }
    setFieldErrors({});
    setError('');
    if (onboarding && step < 2) {
      setStep(step + 1);
      return;
    }
    try {
      await onSave(profileSchema.parse(profile));
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Your profile could not be saved. Try again.',
      );
    }
  }
  const sectionVisible = (section: number) => !onboarding || step === section;
  const form = (
    <form className="profile-form" onSubmit={submit} noValidate>
      {sectionVisible(0) && (
        <section>
          {onboarding ? (
            <>
              <h1>
                Good rides start
                <br />
                with a little space.
              </h1>
              <p className="intro-copy">
                Let's make training fit your life. A few details will help us
                put your first weeks on the calendar.
              </p>
            </>
          ) : (
            <>
              <h2>About you</h2>
              <p className="section-copy">The rider behind the routine.</p>
            </>
          )}
          <div className="field">
            <label htmlFor={profileFieldIds.name}>
              What should we call you?
            </label>
            <input
              id={profileFieldIds.name}
              autoComplete="given-name"
              value={profile.name}
              onChange={(event) => update('name', event.target.value)}
              maxLength={40}
              placeholder="Your first name"
              aria-invalid={fieldErrors.name ? true : undefined}
              aria-describedby={
                fieldErrors.name ? 'profile-name-error' : undefined
              }
            />
            {fieldErrors.name && (
              <span id="profile-name-error" className="form-error field-error">
                {fieldErrors.name}
              </span>
            )}
          </div>
          <fieldset className="goal-fieldset">
            <legend>What are you riding toward?</legend>
            <div className="goal-options">
              {Object.entries(GOALS).map(([key, goal]) => {
                const value = key as Profile['goal'];
                const Icon = goalIcons[value];
                return (
                  <label
                    className={`goal-option ${profile.goal === key ? 'selected' : ''}`}
                    key={key}
                  >
                    <input
                      type="radio"
                      name="goal"
                      value={key}
                      checked={profile.goal === key}
                      onChange={() => update('goal', value)}
                    />
                    <Icon size={21} />
                    <span>
                      <strong>{goal.title}</strong>
                      <small>{goal.detail}</small>
                    </span>
                    <span className="radio-mark">
                      {profile.goal === key && <Check size={12} />}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </section>
      )}
      {sectionVisible(1) && (
        <section>
          <h1 className={!onboarding ? 'section-heading' : ''}>
            {onboarding ? 'Make room for the ride.' : 'Time to train'}
          </h1>
          <p className="intro-copy">
            Choose a weekly limit, then tell us when you can ride. Your starter
            plan will stay within both.
          </p>
          <div className="field hours-field">
            <label htmlFor={profileFieldIds.weeklyHours}>
              Weekly training limit <strong>{profile.weeklyHours} hours</strong>
            </label>
            <input
              id={profileFieldIds.weeklyHours}
              type="range"
              min="2"
              max="15"
              step="0.5"
              value={profile.weeklyHours}
              onChange={(event) =>
                update('weeklyHours', Number(event.target.value))
              }
              aria-invalid={fieldErrors.weeklyHours ? true : undefined}
              aria-describedby={
                fieldErrors.weeklyHours
                  ? 'profile-weekly-hours-error'
                  : undefined
              }
            />
            {fieldErrors.weeklyHours && (
              <span
                id="profile-weekly-hours-error"
                className="form-error field-error"
              >
                {fieldErrors.weeklyHours}
              </span>
            )}
            <span className="range-labels">
              <span>2 hours</span>
              <span>15 hours</span>
            </span>
          </div>
          <fieldset
            id="profile-availability"
            className="availability"
            aria-invalid={fieldErrors.availability ? true : undefined}
            aria-describedby={
              fieldErrors.availability
                ? 'profile-availability-error'
                : undefined
            }
          >
            <legend>Your available days</legend>
            <p>Select a day and set its maximum riding time.</p>
            {fieldErrors.availability && (
              <p
                id="profile-availability-error"
                className="form-error field-error"
              >
                {fieldErrors.availability}
              </p>
            )}
            {DAYS.map((day, index) => (
              <div
                className={`availability-row ${profile.availability[index] ? 'enabled' : ''}`}
                key={day}
              >
                <label>
                  <input
                    id={`profile-availability-${index}`}
                    type="checkbox"
                    checked={profile.availability[index] > 0}
                    aria-invalid={fieldErrors.availability ? true : undefined}
                    aria-describedby={
                      fieldErrors.availability
                        ? 'profile-availability-error'
                        : undefined
                    }
                    onChange={(event) =>
                      update(
                        'availability',
                        profile.availability.map((minutes, i) =>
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
                {profile.availability[index] > 0 ? (
                  <select
                    aria-label={`${day} available time`}
                    value={profile.availability[index]}
                    onChange={(event) =>
                      update(
                        'availability',
                        profile.availability.map((minutes, i) =>
                          i === index ? Number(event.target.value) : minutes,
                        ),
                      )
                    }
                  >
                    {[30, 45, 60, 75, 90, 120, 150, 180, 210, 240].map(
                      (minutes) => (
                        <option key={minutes} value={minutes}>
                          {formatMinutes(minutes)}
                        </option>
                      ),
                    )}
                  </select>
                ) : (
                  <span>Day off</span>
                )}
              </div>
            ))}
          </fieldset>
          <p className="inline-note">
            You have {formatMinutes(capacity)} available. We'll plan up to{' '}
            {formatMinutes(Math.min(capacity, profile.weeklyHours * 60))} per
            week, with a lighter final week.
          </p>
        </section>
      )}
      {sectionVisible(2) && (
        <section>
          <h1 className={!onboarding ? 'section-heading' : ''}>
            {onboarding ? 'Start where you are.' : 'Your training background'}
          </h1>
          <p className="intro-copy">
            A useful starting point comes from your experience. You can change
            these details anytime.
          </p>
          <label className="field">
            How often do you ride?
            <select
              value={profile.experience}
              onChange={(event) =>
                update(
                  'experience',
                  event.target.value as Profile['experience'],
                )
              }
            >
              <option value="new">I'm starting or returning to cycling</option>
              <option value="regular">I ride regularly</option>
              <option value="experienced">
                I have experience with structured training
              </option>
            </select>
          </label>
          <div className="field">
            <label htmlFor={profileFieldIds.ftp}>
              Functional threshold power{' '}
              <span className="optional">Optional</span>
            </label>
            <div className="input-unit">
              <input
                id={profileFieldIds.ftp}
                aria-label="Functional threshold power"
                type="number"
                min="50"
                max="600"
                step="1"
                placeholder="e.g. 220"
                value={profile.ftp ?? ''}
                onChange={(event) =>
                  update(
                    'ftp',
                    event.target.value === ''
                      ? null
                      : Number(event.target.value),
                  )
                }
                aria-invalid={fieldErrors.ftp ? true : undefined}
                aria-describedby={
                  fieldErrors.ftp ? 'profile-ftp-error' : undefined
                }
              />
              <span>watts</span>
            </div>
            {fieldErrors.ftp && (
              <span id="profile-ftp-error" className="form-error field-error">
                {fieldErrors.ftp}
              </span>
            )}
            <small>
              If you have a recent FTP estimate, we'll use it to show power
              targets. Effort cues work without one.
            </small>
          </div>
          {onboarding && (
            <div className="plan-explanation">
              <ShieldCheck size={23} />
              <div>
                <h3>A starting point you can shape</h3>
                <p>
                  Your four-week block is mostly easy riding. Depending on your
                  goal and time, it includes up to one tempo session a week. The
                  final week gives you a little more room.
                </p>
                <p>
                  These are starter workouts based on simple rules. Adjust the
                  plan to how you feel; it doesn't adapt automatically.
                </p>
              </div>
            </div>
          )}
          {!onboarding && (
            <p className="inline-note">
              Saving your profile keeps existing rides in place. Use "Rebuild
              starter plan" on the calendar to create a new block from these
              preferences. Existing rides over your new limits will be flagged.
            </p>
          )}
        </section>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        {onboarding && step > 0 && (
          <button
            className="button secondary"
            type="button"
            onClick={() => {
              setError('');
              setFieldErrors({});
              setStep(step - 1);
            }}
          >
            Back
          </button>
        )}
        {onCancel && (
          <button className="button secondary" type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="button primary" type="submit" disabled={busy}>
          {busy
            ? 'Saving...'
            : onboarding
              ? step < 2
                ? 'Continue'
                : 'Build my first weeks'
              : 'Save profile'}
          {!busy && <ArrowRight size={17} />}
        </button>
      </div>
      {onboarding && (
        <p className="privacy-copy">
          <ShieldCheck size={14} /> Yours, on this device. No account needed.
        </p>
      )}
    </form>
  );
  if (!onboarding) return form;
  return (
    <div className="onboarding">
      <aside className="onboarding-aside">
        <Brand />
        <div className="onboarding-message">
          <span className="route-symbol">
            <Route size={36} strokeWidth={1.3} />
          </span>
          <h2>
            Life happens.
            <br />
            Keep riding.
          </h2>
          <p>
            Training for the time you have,
            <br />
            and the places you want to go.
          </p>
        </div>
        <svg
          className="road-illustration"
          viewBox="0 0 500 380"
          aria-hidden="true"
        >
          <path
            className="contour"
            d="M-60 220 Q90 0 270 110 T580 80 M-40 260 Q90 40 270 145 T580 120 M-30 305 Q110 90 290 190 T580 170 M-10 350 Q150 170 300 235 T580 220"
          />
          <path
            className="road"
            d="M60 410 C-50 250 420 340 370 180 S100 110 215 -20"
          />
          <path
            className="road-center"
            d="M60 410 C-50 250 420 340 370 180 S100 110 215 -20"
          />
          <circle cx="367" cy="171" r="13" className="route-dot" />
          <circle cx="367" cy="171" r="4" fill="var(--sidebar)" />
        </svg>
        <div className="aside-bottom">A little structure. More open road.</div>
      </aside>
      <main className="onboarding-main">
        <div
          className="onboarding-progress"
          aria-label={`Step ${step + 1} of 3`}
        >
          {['Your direction', 'Your week', 'Your starting point'].map(
            (label, index) => (
              <span className={index <= step ? 'current' : ''} key={label}>
                <i>{index < step ? <Check size={12} /> : index + 1}</i>
                {label}
              </span>
            ),
          )}
        </div>
        {form}
      </main>
    </div>
  );
}
