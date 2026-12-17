import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bike,
  Bluetooth,
  BookOpen,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Flag,
  Leaf,
  MapPin,
  Mountain,
  History as HistoryIcon,
  Play,
  Star,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Target,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import {
  addDays,
  CATEGORY_IDS,
  categoryRange,
  dateKey,
  DAYS,
  duration,
  formatMinutes,
  generatePlan,
  GOALS,
  intensityCategory,
  monday,
  parseDate,
  sessionSchema,
  weekMinutes,
  WORKOUTS,
  WORKOUT_CATEGORIES,
  workoutById,
  type Profile,
  type RiderState,
  type RideSession,
  type Workout,
  type WorkoutCategory,
} from './domain';
import { loadState, saveState } from './storage';
import {
  Brand,
  Category,
  Modal,
  SaveMessage,
  WorkoutChart,
  WorkoutTile,
} from './components';
import ProfileForm from './ProfileForm';
import Devices, { useDevices } from './Devices';
import History from './History';
import PlanBuilder from './PlanBuilder';
import WorkoutCustomization from './WorkoutCustomization';
import PostWorkoutFeedback from './PostWorkoutFeedback';
import TrainingAdjustments, {
  adaptationContext,
  type PersistRider,
} from './TrainingAdjustments';
import { saveEffortFeedback } from './adaptations';
import type { RideFeedback } from './adaptationData';
import { applyPlan } from './planning';
import {
  scheduleConflict,
  sessionConflict,
  weekBudget,
} from './calendar-context';
import {
  duplicateWorkout,
  resolveSessionWorkout,
  savePersonalWorkout,
  snapshotWorkout,
  toggleFavorite,
  type PersonalWorkout,
} from './personal-workouts';
import { usePlayer } from './player/usePlayer';
import { useRideRecording } from './player/useRideRecording';
import { WorkoutPlayer } from './player/WorkoutPlayer';
import { formatClock, playerMetric } from './player/presentation';
import { STALE_MS } from './bluetooth/protocol';
import type { RideSummary } from './recording/types';
import {
  accessibleValidationPilot,
  mapValidationIssues,
} from './validation-pilot';
import './integration.css';
import {
  TrainerControl,
  type TrainerControlHandle,
} from './trainer/TrainerControl';

type Page =
  | 'calendar'
  | 'library'
  | 'profile'
  | 'devices'
  | 'player'
  | 'history'
  | 'builder'
  | 'adjustments';
type Detail = { workoutId: string; sessionId?: string };
type LibraryFilters = {
  category: 'all' | WorkoutCategory;
  query: string;
  duration: 'all' | 'short' | 'medium' | 'long';
  collection: 'all' | 'personal' | 'favorites';
};
const defaultLibraryFilters: LibraryFilters = {
  category: 'all',
  query: '',
  duration: 'all',
  collection: 'all',
};
const shortDate = (date: string) =>
  parseDate(date).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
const fullDate = (date: string) =>
  parseDate(date).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
const shortcutModifier = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl+';
const pageTitles: Record<Page, string> = {
  calendar: 'Calendar',
  library: 'Workout library',
  profile: 'Rider profile',
  devices: 'Devices',
  player: 'Workout player',
  history: 'Ride history',
  builder: 'Build a training plan',
  adjustments: 'Training adjustments',
};
const accessibleIntervalTableEnabled =
  import.meta.env.VITE_ACCESSIBLE_INTERVAL_TABLE === 'true';

function intervalTarget(block: Workout['blocks'][number], ftp: number | null) {
  return ftp
    ? `${Math.round((ftp * block.intensity) / 100)} W`
    : `${block.intensity}% FTP`;
}

export default function App() {
  const devices = useDevices();
  const player = usePlayer();
  const recording = useRideRecording(player.controller, devices.controller);
  const [state, setState] = useState<RiderState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState<Page>('calendar');
  const [libraryFilters, setLibraryFilters] = useState(defaultLibraryFilters);
  const [week, setWeek] = useState(monday(dateKey(new Date())));
  const [detail, setDetail] = useState<Detail | null>(null);
  const [editProfile, setEditProfile] = useState(false);
  const [editor, setEditor] = useState<{
    date: string;
    session?: RideSession;
    workoutId?: string;
  } | null>(null);
  const [rebuild, setRebuild] = useState(false);
  const [customization, setCustomization] = useState<{
    initial: PersonalWorkout | null;
  } | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const saveLock = useRef(false);
  const currentState = useRef<RiderState | null>(null);
  const trainerControl = useRef<TrainerControlHandle>(null);
  const content = useRef<HTMLElement>(null);

  async function load() {
    setLoading(true);
    setLoadError('');
    try {
      const saved = await loadState();
      currentState.current = saved;
      setState(saved);
      if (saved) setWeek(monday(saved.planStart));
    } catch (cause) {
      setLoadError(
        cause instanceof Error
          ? cause.message
          : 'Your saved data could not be read.',
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 5000);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    content.current?.scrollTo(0, 0);
    content.current?.focus();
  }, [page, detail, editProfile]);
  useEffect(() => {
    function navigate(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        !['1', '2', '3', '4'].includes(event.key) ||
        document.querySelector('dialog[open]')
      )
        return;
      event.preventDefault();
      trainerControl.current?.disengage('Navigating away.');
      setPage(
        event.key === '1'
          ? 'calendar'
          : event.key === '2'
            ? 'library'
            : event.key === '3'
              ? 'profile'
              : 'devices',
      );
      setDetail(null);
      setEditProfile(false);
    }
    window.addEventListener('keydown', navigate);
    return () => window.removeEventListener('keydown', navigate);
  }, []);
  const persist: PersistRider = async (update, notice) => {
    if (saveLock.current)
      throw new Error('A save is already in progress. Try again in a moment.');
    saveLock.current = true;
    setBusy(true);
    setError('');
    try {
      const current =
        typeof update === 'function' ? await loadState() : currentState.current;
      if (typeof update === 'function' && !current)
        throw new Error(
          'Your saved rider profile is unavailable. Reopen the app before saving.',
        );
      if (typeof update === 'function') {
        currentState.current = current;
        setState(current);
      }
      const next =
        typeof update === 'function' ? await update(current!) : update;
      await saveState(next);
      currentState.current = next;
      setState(next);
      setMessage(notice);
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  };
  function go(next: Page) {
    trainerControl.current?.disengage('Navigating away.');
    setPage(next);
    setDetail(null);
    setEditProfile(false);
    setError('');
  }
  async function startWorkout(workout: Workout, session?: RideSession) {
    try {
      setError('');
      if (recording.controller)
        await recording.controller.start(
          workout,
          currentState.current?.profile.ftp ?? null,
          session,
        );
      else
        player.controller.start(
          workout,
          currentState.current?.profile.ftp ?? null,
          session,
        );
      go('player');
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'The workout could not start.',
      );
    }
  }
  async function restoreRide(ride: RideSummary) {
    if (!recording.controller || !recording.api)
      throw new Error(
        'Workout recovery requires the desktop recording bridge.',
      );
    const saved = await recording.api.read(ride.id);
    recording.controller.restore(saved);
    go('player');
  }
  function feedbackFor(ride: RideSummary) {
    if (
      !state ||
      !recording.api ||
      ride.outcome === null ||
      ride.recoverable ||
      ride.activeMs <= 0
    )
      return null;
    const api = recording.api;
    return (
      <PostWorkoutFeedback
        key={`${ride.id}:${ride.lastSeq}`}
        rideId={ride.id}
        rideRevision={ride.lastSeq}
        initial={state.effortFeedback.find(
          (entry): entry is RideFeedback =>
            entry.kind === 'ride' && entry.rideId === ride.id,
        )}
        busy={busy}
        onSave={async (feedback) => {
          await persist(
            async (current) => ({
              ...current,
              effortFeedback: saveEffortFeedback(
                adaptationContext(current, await api.list(), null),
                feedback,
              ),
            }),
            'Effort feedback saved.',
          );
        }}
      />
    );
  }
  if (loading)
    return (
      <div className="loading-screen">
        <Brand />
        <div className="loading-skeleton" />
        <p>Opening your training space...</p>
      </div>
    );
  if (loadError)
    return (
      <div className="load-error">
        <ShieldCheck size={36} />
        <h1>Your training data needs attention.</h1>
        <p role="alert">{loadError}</p>
        <p>
          The saved file has been preserved. Check that your device has
          available storage and that the app can access its data folder.
        </p>
        <button className="button primary" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  if (!state)
    return (
      <ProfileForm
        onboarding
        busy={busy}
        onSave={async (profile) => {
          const next = generatePlan(profile);
          await persist(next, 'Your first weeks are ready.');
          setWeek(next.planStart);
        }}
      />
    );

  const selectedSession = detail?.sessionId
    ? state.sessions.find((session) => session.id === detail.sessionId)
    : undefined;
  const total = weekMinutes(state.sessions, week);
  const weekSessions = state.sessions.filter(
    (session) => monday(session.date) === week,
  );
  const workingMinutes = weekSessions.reduce((sum, session) => {
    const workout = resolveSessionWorkout(session);
    return (
      sum +
      workout.blocks
        .filter(
          (block) => block.intensity >= WORKOUT_CATEGORIES.tempo.minIntensity,
        )
        .reduce((minutes, block) => minutes + block.minutes, 0)
    );
  }, 0);
  const nextSession = [...state.sessions]
    .sort((a, b) => a.date.localeCompare(b.date))
    .find((session) => session.date >= dateKey(new Date()));
  const days = Array.from({ length: 7 }, (_, index) => addDays(week, index));
  const viewWorkout = (session: RideSession) =>
    setDetail({ workoutId: session.workoutId, sessionId: session.id });
  const issues = weekSessions.filter((session) =>
    sessionConflict(state, session),
  );
  const budget = weekBudget(state, week);
  const selectedWorkout = detail
    ? selectedSession
      ? resolveSessionWorkout(selectedSession)
      : workoutById(detail.workoutId, state.personalWorkouts)
    : null;
  const runtime = player.state;
  const active = runtime !== null && runtime.status !== 'ended';
  const protectedRideId = active
    ? runtime.id
    : recording.status?.recording &&
        (recording.status.recording.pending > 0 || recording.status.error)
      ? recording.status.recording.summary.id
      : undefined;
  const snapshot = devices.snapshot;
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <Brand />
        </div>
        <div className="workspace-label">YOUR TRAINING SPACE</div>
        <nav aria-label="Main navigation">
          {runtime && (
            <button
              className={page === 'player' ? 'active' : ''}
              onClick={() => go('player')}
              aria-current={page === 'player' ? 'page' : undefined}
            >
              <Play size={19} />
              Workout player
            </button>
          )}
          <button
            className={page === 'calendar' ? 'active' : ''}
            onClick={() => go('calendar')}
            aria-current={page === 'calendar' ? 'page' : undefined}
          >
            <CalendarDays size={19} />
            Calendar<span className="nav-shortcut">{shortcutModifier}1</span>
          </button>
          <button
            className={page === 'library' ? 'active' : ''}
            onClick={() => go('library')}
            aria-current={page === 'library' ? 'page' : undefined}
          >
            <BookOpen size={19} />
            Workout library
            <span className="nav-shortcut">{shortcutModifier}2</span>
          </button>
          <button
            className={page === 'profile' ? 'active' : ''}
            onClick={() => go('profile')}
            aria-current={page === 'profile' ? 'page' : undefined}
          >
            <UserRound size={19} />
            Rider profile
            <span className="nav-shortcut">{shortcutModifier}3</span>
          </button>
          <button
            className={page === 'history' ? 'active' : ''}
            onClick={() => go('history')}
            aria-current={page === 'history' ? 'page' : undefined}
          >
            <HistoryIcon size={19} /> Ride history
          </button>
          <button
            className={page === 'adjustments' ? 'active' : ''}
            onClick={() => go('adjustments')}
            aria-current={page === 'adjustments' ? 'page' : undefined}
          >
            <Target size={19} /> Training adjustments
          </button>
          <button
            className={page === 'devices' ? 'active' : ''}
            onClick={() => go('devices')}
            aria-current={page === 'devices' ? 'page' : undefined}
          >
            <Bluetooth size={19} />
            Devices
            <span className="nav-shortcut">{shortcutModifier}4</span>
          </button>
        </nav>
        <div className="sidebar-plan">
          <div className="plan-line">
            <span className="small-route">
              <RouteMark />
            </span>
            <span>Room to ride</span>
          </div>
          <p>{GOALS[state.profile.goal].title}</p>
          <span>{state.profile.weeklyHours} hours a week, on your terms.</span>
          <button
            onClick={() => {
              go('calendar');
              setWeek(state.planStart);
            }}
          >
            View your starter block
            <ArrowRight size={15} />
          </button>
        </div>
        <div className="sidebar-footer">
          <span className="offline-state">
            <span />
            All yours. Saved locally.
          </span>
          <button className="rider-button" onClick={() => go('profile')}>
            <span className="avatar">
              {state.profile.name.charAt(0).toUpperCase()}
            </span>
            <span>
              <strong>{state.profile.name}</strong>
              <small>Your rider profile</small>
            </span>
            <Settings2 size={16} />
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="titlebar">
          <div>
            <span>Dropped</span>
            <ChevronRight size={13} />
            <strong>{detail ? 'Workout details' : pageTitles[page]}</strong>
          </div>
          <span className="local-status">
            <ShieldCheck size={14} />
            {window.dropped ? 'On this device' : 'Browser preview'}
          </span>
        </header>
        <main className="main-content" ref={content} tabIndex={-1}>
          {active && page !== 'player' && (
            <div className="active-workout-bar">
              <span>
                {runtime.snapshot.workout.name} · {runtime.status} ·{' '}
                {formatClock(runtime.activeElapsedMs)} active
              </span>
              <button
                className="button secondary small"
                onClick={() => go('player')}
              >
                Return to workout
              </button>
            </div>
          )}
          {recording.status?.error && (
            <div className="error-banner" role="alert">
              <span>Recording paused: {recording.status.error}</span>
              <button
                className="button secondary"
                onClick={() => {
                  void recording.controller
                    ?.retry()
                    .catch((cause) =>
                      setError(
                        cause instanceof Error
                          ? cause.message
                          : 'The recording could not be saved.',
                      ),
                    );
                }}
              >
                Retry recording save
              </button>
            </div>
          )}
          {error && (
            <div className="error-banner" role="alert">
              {error}
              <button
                className="icon-button"
                onClick={() => setError('')}
                aria-label="Dismiss error"
              >
                <X size={16} />
              </button>
            </div>
          )}
          {detail && selectedWorkout ? (
            <WorkoutDetail
              workout={selectedWorkout}
              session={selectedSession}
              profile={state.profile}
              onBack={() => setDetail(null)}
              onStart={() =>
                void startWorkout(selectedWorkout, selectedSession)
              }
              startDisabled={active || Boolean(recording.status?.preparing)}
              onDuplicate={() =>
                setCustomization({ initial: duplicateWorkout(selectedWorkout) })
              }
              onEdit={
                !selectedSession &&
                state.personalWorkouts.some(
                  (workout) => workout.id === selectedWorkout.id,
                )
                  ? () =>
                      setCustomization({
                        initial: state.personalWorkouts.find(
                          (workout) => workout.id === selectedWorkout.id,
                        )!,
                      })
                  : undefined
              }
              favorite={state.favoriteWorkoutIds.includes(selectedWorkout.id)}
              onFavorite={async () => {
                await persist(
                  (current) => ({
                    ...current,
                    favoriteWorkoutIds: toggleFavorite(
                      current.favoriteWorkoutIds,
                      selectedWorkout.id,
                      current.personalWorkouts,
                    ),
                  }),
                  'Favorites updated.',
                );
              }}
              onSchedule={() =>
                setEditor({
                  date:
                    selectedSession?.date ??
                    (week > dateKey(new Date()) ? week : dateKey(new Date())),
                  workoutId: selectedSession?.workoutId ?? detail.workoutId,
                  session: selectedSession,
                })
              }
              onRemove={
                selectedSession
                  ? async () => {
                      await persist(
                        (current) => ({
                          ...current,
                          sessions: current.sessions.filter(
                            (session) => session.id !== selectedSession.id,
                          ),
                        }),
                        'Ride removed from your calendar.',
                      );
                      setDetail(null);
                    }
                  : undefined
              }
              busy={busy}
            />
          ) : page === 'player' && runtime ? (
            <WorkoutPlayer
              state={runtime}
              onCommand={
                recording.controller?.command ?? player.controller.dispatch
              }
              onDevices={() => go('devices')}
              telemetry={{
                power: playerMetric(
                  snapshot.trainer.status === 'connected',
                  snapshot.trainer.power,
                  snapshot.now,
                  STALE_MS,
                ),
                cadence: playerMetric(
                  snapshot.trainer.status === 'connected',
                  snapshot.trainer.cadence,
                  snapshot.now,
                  STALE_MS,
                ),
                heartRate: playerMetric(
                  snapshot.heartRate.status === 'connected',
                  snapshot.heartRate.heartRate,
                  snapshot.now,
                  STALE_MS,
                ),
              }}
            >
              {recording.api ? (
                <p className="recording-status" role="status">
                  {recording.status?.preparing
                    ? 'Preparing a durable recording...'
                    : recording.status?.recording?.pending
                      ? `${recording.status.recording.pending} updates waiting to save. Keep the app open.`
                      : 'Recording saved on this device.'}
                </p>
              ) : (
                <p className="player-notice">
                  Practice timer only. Ride recording and recovery require the
                  desktop app.
                </p>
              )}
              {runtime.status === 'ended' &&
                recording.status?.recording?.summary.outcome &&
                !recording.status.recording.pending &&
                feedbackFor(recording.status.recording.summary)}
            </WorkoutPlayer>
          ) : page === 'history' ? (
            recording.api ? (
              <History
                api={recording.api}
                onResume={restoreRide}
                activeRideId={protectedRideId}
                renderFeedback={feedbackFor}
              />
            ) : (
              <div className="page-heading">
                <div>
                  <h1>Ride history</h1>
                  <p>
                    Recording, recovery and FIT export are available in the
                    desktop app.
                  </p>
                </div>
              </div>
            )
          ) : page === 'builder' ? (
            <PlanBuilder
              profile={state.profile}
              sessions={state.sessions}
              onCancel={() => go('calendar')}
              onApply={async (preview) => {
                await persist((current) => {
                  const result = applyPlan(preview, current.sessions);
                  const next = {
                    ...current,
                    sessions: result.sessions,
                    trainingPlans: [...current.trainingPlans, result.plan],
                  };
                  for (const ride of next.sessions.filter((ride) =>
                    result.plan.sessionIds.includes(ride.id),
                  )) {
                    const conflict = scheduleConflict(next, ride);
                    if (conflict) throw new Error(conflict);
                  }
                  return next;
                }, 'Training plan added to your calendar.');
                setWeek(preview.input.startDate);
                go('calendar');
              }}
            />
          ) : page === 'adjustments' ? (
            recording.api ? (
              <TrainingAdjustments
                state={state}
                api={recording.api}
                persist={persist}
                busy={busy}
              />
            ) : (
              <div className="page-heading">
                <div>
                  <h1>Training adjustments</h1>
                  <p>Open the desktop app to review saved ride evidence.</p>
                </div>
              </div>
            )
          ) : page === 'devices' ? (
            <Devices devices={devices} />
          ) : page === 'calendar' ? (
            <>
              <div className="page-heading">
                <div>
                  <h1>Your time. Your training.</h1>
                  <p>
                    A little structure for the roads ahead, {state.profile.name}
                    .
                  </p>
                </div>
                <div className="integration-actions">
                  <button
                    className="button secondary"
                    onClick={() => go('builder')}
                  >
                    Build a plan
                  </button>
                  <button
                    className="button primary"
                    onClick={() =>
                      setEditor({
                        date:
                          week > dateKey(new Date())
                            ? week
                            : dateKey(new Date()),
                      })
                    }
                  >
                    <Plus size={17} />
                    Schedule a ride
                  </button>
                </div>
              </div>
              <div className="plan-banner">
                <div className="plan-banner-icon">
                  <Mountain size={24} strokeWidth={1.5} />
                </div>
                <div>
                  <strong>Your first four weeks</strong>
                  <p>
                    {shortDate(state.planStart)} –{' '}
                    {shortDate(addDays(state.planStart, 27))}
                    <span className="inline-dot" />
                    Mostly easy, with room to grow.
                  </p>
                </div>
                <span className="subtle-badge">Starter plan</span>
                <button
                  className="text-button"
                  onClick={() => setRebuild(true)}
                >
                  <RefreshCw size={14} />
                  Rebuild starter plan
                </button>
              </div>
              <section
                className="calendar-section"
                aria-label="Weekly training calendar"
              >
                <div className="calendar-toolbar">
                  <div className="week-title">
                    <h2>
                      {parseDate(week).toLocaleDateString(undefined, {
                        month: 'long',
                        year: 'numeric',
                      })}
                    </h2>
                    <span>
                      {shortDate(week)} – {shortDate(addDays(week, 6))}
                    </span>
                  </div>
                  <div className="calendar-controls">
                    <button
                      className="button small secondary"
                      onClick={() => setWeek(monday(dateKey(new Date())))}
                    >
                      Today
                    </button>
                    <div className="week-arrows">
                      <button
                        className="icon-button"
                        aria-label="Previous week"
                        onClick={() => setWeek(addDays(week, -7))}
                      >
                        <ChevronLeft size={18} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label="Next week"
                        onClick={() => setWeek(addDays(week, 7))}
                      >
                        <ChevronRight size={18} />
                      </button>
                    </div>
                    <span className="week-view">Week view</span>
                  </div>
                </div>
                <div className="week-summary">
                  <span>
                    <Bike size={15} />
                    <strong>{weekSessions.length} rides</strong> scheduled
                  </span>
                  <span>
                    <Clock3 size={15} />
                    <strong>{formatMinutes(total)}</strong> of{' '}
                    {formatMinutes(budget)} available
                  </span>
                  <div
                    className="week-budget"
                    role="meter"
                    aria-label="Weekly time used"
                    aria-valuenow={total}
                    aria-valuemin={0}
                    aria-valuemax={Math.max(total, budget)}
                  >
                    <span
                      style={{
                        width: `${budget > 0 ? Math.min(100, (total / budget) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>
                {issues.length > 0 && (
                  <p className="limit-warning" role="status">
                    Some rides exceed your saved availability. Open a ride to
                    reschedule it, or update your profile.
                  </p>
                )}
                <div className="calendar-grid">
                  {days.map((date, index) => {
                    const sessions = state.sessions.filter(
                      (session) => session.date === date,
                    );
                    const isToday = date === dateKey(new Date());
                    return (
                      <div
                        className={`calendar-day ${isToday ? 'today' : ''}`}
                        key={date}
                      >
                        <div className="day-header">
                          <span>{DAYS[index].slice(0, 3)}</span>
                          <strong aria-label={fullDate(date)}>
                            {parseDate(date).getDate()}
                          </strong>
                          {isToday && <span className="today-dot" />}
                        </div>
                        <div className="day-content">
                          {sessions.map((session) => (
                            <WorkoutTile
                              key={session.id}
                              workout={resolveSessionWorkout(session)}
                              source={session.source}
                              onClick={() => viewWorkout(session)}
                            />
                          ))}
                          {!sessions.length && (
                            <div className="rest-day">
                              <Leaf size={19} strokeWidth={1.3} />
                              <strong>
                                {state.profile.availability[index]
                                  ? 'Open for a ride'
                                  : 'Room to recover'}
                              </strong>
                              <span>
                                {state.profile.availability[index]
                                  ? `${formatMinutes(state.profile.availability[index])} available`
                                  : 'Enjoy the off-bike time'}
                              </span>
                            </div>
                          )}
                          <button
                            className="add-day"
                            aria-label={`Add ride on ${fullDate(date)}`}
                            onClick={() => setEditor({ date })}
                          >
                            <Plus size={15} />
                            <span>Add ride</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="calendar-legend">
                  {CATEGORY_IDS.map((category) => (
                    <span key={category}>
                      <i className={category} />
                      {WORKOUT_CATEGORIES[category].label}
                    </span>
                  ))}
                  <p>All calendar rides are planned sessions.</p>
                </div>
              </section>
              <div className="calendar-bottom">
                <section className="week-balance">
                  <div className="section-title">
                    <h2>The shape of your week</h2>
                    <span>
                      {total
                        ? `${Math.round(((total - workingMinutes) / total) * 100)}% easy time`
                        : 'Ready when you are'}
                    </span>
                  </div>
                  {total > 0 ? (
                    <>
                      <div className="balance-track">
                        <div
                          className="easy-segment"
                          style={{
                            width: `${((total - workingMinutes) / total) * 100}%`,
                          }}
                        />
                        <div
                          className="tempo-segment"
                          style={{
                            width: `${(workingMinutes / total) * 100}%`,
                          }}
                        />
                      </div>
                      <div className="balance-labels">
                        <span>
                          <i />
                          Easy riding{' '}
                          <strong>
                            {formatMinutes(total - workingMinutes)}
                          </strong>
                        </span>
                        <span>
                          <i />
                          Tempo & above{' '}
                          <strong>{formatMinutes(workingMinutes)}</strong>
                        </span>
                      </div>
                      <p>
                        Easy time includes warm-ups and recoveries. The starter
                        block leaves most of your riding at a conversational
                        effort.
                      </p>
                    </>
                  ) : (
                    <>
                      <p>
                        This week is open. Add a ride, or jump to the beginning
                        of your starter block.
                      </p>
                      <button
                        className="text-button"
                        onClick={() => setWeek(state.planStart)}
                      >
                        Go to plan start
                        <ArrowRight size={15} />
                      </button>
                    </>
                  )}
                </section>
                <section className="next-ride">
                  <div className="section-title">
                    <h2>Next on the horizon</h2>
                    <Flag size={17} />
                  </div>
                  {nextSession ? (
                    <button onClick={() => viewWorkout(nextSession)}>
                      <span className="next-ride-icon">
                        <Bike size={24} />
                      </span>
                      <span>
                        <small>{fullDate(nextSession.date)}</small>
                        <strong>
                          {resolveSessionWorkout(nextSession).name}
                        </strong>
                        <span>
                          {formatMinutes(
                            duration(resolveSessionWorkout(nextSession)),
                          )}{' '}
                          ·{' '}
                          {
                            WORKOUT_CATEGORIES[
                              resolveSessionWorkout(nextSession).category
                            ].label
                          }
                        </span>
                      </span>
                      <ArrowUpRight size={20} />
                    </button>
                  ) : (
                    <p>
                      Your calendar is clear. Schedule a ride when you're ready.
                    </p>
                  )}
                  <div className="honest-note">
                    <ShieldCheck size={14} />
                    <span>
                      Planned workouts. Adjust to your experience and how you
                      feel.
                    </span>
                  </div>
                </section>
              </div>
            </>
          ) : page === 'library' ? (
            <Library
              allWorkouts={[...WORKOUTS, ...state.personalWorkouts]}
              personalIds={state.personalWorkouts.map((workout) => workout.id)}
              favoriteIds={state.favoriteWorkoutIds}
              onImport={() => setCustomization({ initial: null })}
              filters={libraryFilters}
              onFilter={setLibraryFilters}
              onOpen={(workout) => setDetail({ workoutId: workout.id })}
            />
          ) : (
            <>
              <div className="page-heading">
                <div>
                  <h1>Your rider profile</h1>
                  <p>A routine that starts with you.</p>
                </div>
                {!editProfile && (
                  <button
                    className="button primary"
                    onClick={() => setEditProfile(true)}
                  >
                    <Settings2 size={17} />
                    Edit profile
                  </button>
                )}
              </div>
              {editProfile ? (
                <div className="profile-edit">
                  <ProfileForm
                    initial={state.profile}
                    busy={busy}
                    onCancel={() => setEditProfile(false)}
                    onSave={async (profile) => {
                      await persist(
                        (current) => ({ ...current, profile }),
                        'Profile saved on this device.',
                      );
                      setEditProfile(false);
                    }}
                  />
                </div>
              ) : (
                <ProfileView profile={state.profile} />
              )}
            </>
          )}
          <div
            hidden={page !== 'player' || Boolean(detail)}
            className="trainer-control-panel"
          >
            <TrainerControl
              ref={trainerControl}
              player={player.controller}
              devices={devices.controller}
            />
          </div>
        </main>
      </div>
      {message && <SaveMessage>{message}</SaveMessage>}
      {customization && (
        <WorkoutCustomization
          initial={customization.initial}
          busy={busy}
          onClose={() => setCustomization(null)}
          onSave={async (draft) => {
            await persist(
              (current) => ({
                ...current,
                personalWorkouts: savePersonalWorkout(
                  current.personalWorkouts,
                  draft,
                ),
              }),
              'Personal workout saved.',
            );
            setCustomization(null);
            go('library');
            setDetail({ workoutId: draft.id });
          }}
        />
      )}
      {editor && (
        <ScheduleEditor
          state={state}
          initial={editor}
          busy={busy}
          onClose={() => setEditor(null)}
          onSave={async (ride) => {
            await persist(
              (current) => {
                const conflict = scheduleConflict(current, ride);
                if (conflict) throw new Error(conflict);
                return {
                  ...current,
                  sessions: [
                    ...current.sessions.filter(
                      (session) => session.id !== ride.id,
                    ),
                    ride,
                  ].sort((a, b) => a.date.localeCompare(b.date)),
                };
              },
              editor.session ? 'Ride updated.' : 'Ride added to your calendar.',
            );
            setWeek(monday(ride.date));
            setEditor(null);
          }}
        />
      )}
      {rebuild && (
        <Modal title="Make a fresh start?" onClose={() => setRebuild(false)}>
          <p className="modal-copy">
            This replaces every ride in your calendar with a new four-week
            starter block based on your current profile, beginning{' '}
            {shortDate(generatePlan(state.profile).planStart)}. Your profile
            stays saved.
          </p>
          <p className="modal-copy">
            Custom rides and notes will be removed. This cannot be undone.
          </p>
          <div className="form-actions">
            <button
              className="button secondary"
              onClick={() => setRebuild(false)}
            >
              Keep my calendar
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={async () => {
                try {
                  await persist((current) => {
                    const starter = generatePlan(current.profile);
                    return {
                      ...current,
                      sessions: starter.sessions,
                      planStart: starter.planStart,
                      trainingPlans: [],
                    };
                  }, 'Your starter block has been rebuilt.');
                  setWeek(currentState.current!.planStart);
                  setRebuild(false);
                } catch (cause) {
                  setError(
                    cause instanceof Error
                      ? cause.message
                      : 'Could not rebuild your plan.',
                  );
                  setRebuild(false);
                }
              }}
            >
              {busy ? 'Saving...' : 'Replace calendar'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function RouteMark() {
  return (
    <svg
      viewBox="0 0 30 30"
      width="26"
      height="26"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6 24V14a5 5 0 0 1 10 0v1a4 4 0 0 0 8 0V6"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <circle cx="24" cy="5" r="3" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}
function Library({
  allWorkouts,
  personalIds,
  favoriteIds,
  onImport,
  filters,
  onFilter,
  onOpen,
}: {
  allWorkouts: Workout[];
  personalIds: string[];
  favoriteIds: string[];
  onImport: () => void;
  filters: LibraryFilters;
  onFilter: (filters: LibraryFilters) => void;
  onOpen: (workout: Workout) => void;
}) {
  const query = filters.query.trim().toLowerCase();
  const workouts = allWorkouts
    .filter((workout) => {
      const minutes = duration(workout);
      return (
        (filters.category === 'all' || workout.category === filters.category) &&
        (filters.collection === 'all' ||
          (filters.collection === 'personal' &&
            personalIds.includes(workout.id)) ||
          (filters.collection === 'favorites' &&
            favoriteIds.includes(workout.id))) &&
        `${workout.name} ${workout.description} ${WORKOUT_CATEGORIES[workout.category].label}`
          .toLowerCase()
          .includes(query) &&
        (filters.duration === 'all' ||
          (filters.duration === 'short' && minutes <= 45) ||
          (filters.duration === 'medium' && minutes > 45 && minutes <= 60) ||
          (filters.duration === 'long' && minutes > 60))
      );
    })
    .sort((a, b) => duration(a) - duration(b));
  const category =
    filters.category === 'all' ? null : WORKOUT_CATEGORIES[filters.category];
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Find your next ride.</h1>
          <p>A little structure for whatever road you choose.</p>
        </div>
        <div className="integration-actions">
          <span className="subtle-badge">{allWorkouts.length} workouts</span>
          <button className="button secondary" onClick={onImport}>
            Import ZWO
          </button>
        </div>
      </div>
      <div className="library-controls">
        <div
          className="filter-tabs"
          role="group"
          aria-label="Workout collection"
        >
          {(['all', 'personal', 'favorites'] as const).map((collection) => (
            <button
              key={collection}
              className={filters.collection === collection ? 'selected' : ''}
              aria-pressed={filters.collection === collection}
              onClick={() => onFilter({ ...filters, collection })}
            >
              {collection === 'all'
                ? 'Entire library'
                : collection === 'personal'
                  ? 'Personal'
                  : 'Favorites'}
            </button>
          ))}
        </div>
        <div
          className="filter-tabs"
          role="group"
          aria-label="Filter workouts by zone"
        >
          {(['all', ...CATEGORY_IDS] as const).map((item) => (
            <button
              aria-pressed={filters.category === item}
              className={filters.category === item ? 'selected' : ''}
              key={item}
              onClick={() => onFilter({ ...filters, category: item })}
            >
              {item === 'all' ? 'All workouts' : WORKOUT_CATEGORIES[item].label}{' '}
              <span>
                {item === 'all'
                  ? allWorkouts.length
                  : allWorkouts.filter((workout) => workout.category === item)
                      .length}
              </span>
            </button>
          ))}
        </div>
        <div className="library-search-row">
          <input
            type="search"
            aria-label="Search workouts"
            placeholder="Search names or training purpose..."
            value={filters.query}
            onChange={(event) =>
              onFilter({ ...filters, query: event.target.value })
            }
          />
          <div className="duration-filter">
            <label htmlFor="library-duration">Duration</label>
            <select
              id="library-duration"
              value={filters.duration}
              onChange={(event) =>
                onFilter({
                  ...filters,
                  duration: event.target.value as LibraryFilters['duration'],
                })
              }
            >
              <option value="all">Any duration</option>
              <option value="short">Up to 45 min</option>
              <option value="medium">46-60 min</option>
              <option value="long">Over 60 min</option>
            </select>
          </div>
        </div>
      </div>
      <section className="zone-guide" aria-label="Training zone guidance">
        <div>
          <h2>{category?.label ?? 'A ride for the effort you have in mind'}</h2>
          <p>
            {category
              ? category.description
              : 'Browse by the main work in each ride. Easy warm-ups and recoveries are included in every duration.'}
          </p>
        </div>
        {category && filters.category !== 'all' ? (
          <p className="zone-target">
            <strong>{categoryRange(filters.category)}</strong>Work intervals:
            about {category.effort} / 10 effort
          </p>
        ) : (
          <span className="subtle-badge">FTP optional</span>
        )}
      </section>
      <div className="library-results">
        <p role="status">
          {workouts.length} {workouts.length === 1 ? 'workout' : 'workouts'}{' '}
          shown <span>· Shortest first</span>
        </p>
        {(filters.category !== 'all' ||
          filters.collection !== 'all' ||
          filters.query ||
          filters.duration !== 'all') && (
          <button
            className="text-button"
            onClick={() => onFilter(defaultLibraryFilters)}
          >
            Clear filters
          </button>
        )}
      </div>
      <div className="library-grid">
        {workouts.map((workout) => (
          <button
            className="library-card"
            key={workout.id}
            onClick={() => onOpen(workout)}
          >
            <div className="library-card-top">
              <Category workout={workout} />
              <span>{formatMinutes(duration(workout))}</span>
            </div>
            <h2>{workout.name}</h2>
            <WorkoutChart workout={workout} compact />
            <p>{workout.description}</p>
            <span className="library-card-footer">
              Explore workout
              <ArrowUpRight size={17} />
            </span>
          </button>
        ))}
      </div>
      {!workouts.length && (
        <div className="empty-results">
          <BookOpen size={32} />
          <h2>No workouts match.</h2>
          <p>Try another search, duration or training zone.</p>
          <button
            className="button secondary"
            onClick={() => {
              onFilter(defaultLibraryFilters);
            }}
          >
            Show all workouts
          </button>
        </div>
      )}
      <p className="library-disclaimer">
        <ShieldCheck size={15} />
        General training guides. Zone boundaries and FTP estimates vary by
        rider. Build toward demanding sessions gradually and leave easy days
        between them.
      </p>
    </>
  );
}
function ProfileView({ profile }: { profile: Profile }) {
  return (
    <div className="profile-view">
      <section className="rider-overview">
        <div className="large-avatar">
          {profile.name.charAt(0).toUpperCase()}
        </div>
        <h2>{profile.name}</h2>
        <p>
          {profile.experience === 'new'
            ? 'Finding a rhythm'
            : profile.experience === 'regular'
              ? 'Regular rider'
              : 'Experienced rider'}
        </p>
        <div className="rider-goal">
          <Target size={22} />
          <span>
            <small>Riding toward</small>
            <strong>{GOALS[profile.goal].title}</strong>
          </span>
        </div>
        <div className="profile-local">
          <ShieldCheck size={18} />
          <p>
            Your profile lives on this device. No account or cloud connection is
            required.
          </p>
        </div>
      </section>
      <div className="profile-facts">
        <section>
          <h2>Your training preferences</h2>
          <dl className="facts-list">
            <div>
              <dt>
                <Clock3 size={18} />
                Weekly training limit
              </dt>
              <dd>{profile.weeklyHours} hours</dd>
            </div>
            <div>
              <dt>
                <Bike size={18} />
                Experience
              </dt>
              <dd>
                {profile.experience === 'new'
                  ? 'Starting or returning'
                  : profile.experience === 'regular'
                    ? 'Riding regularly'
                    : 'Structured training'}
              </dd>
            </div>
            <div>
              <dt>
                <Target size={18} />
                FTP estimate
              </dt>
              <dd>
                {profile.ftp ? `${profile.ftp} watts` : 'Not set'}
                <small>
                  {profile.ftp
                    ? 'Provided by you'
                    : 'Effort cues are available'}
                </small>
              </dd>
            </div>
          </dl>
        </section>
        <section className="profile-week">
          <h2>A week with room to ride</h2>
          <p>Your available time by day.</p>
          <div className="availability-chart">
            {DAYS.map((day, index) => (
              <div key={day}>
                <span>
                  {profile.availability[index]
                    ? formatMinutes(profile.availability[index])
                    : 'Off'}
                </span>
                <div className="availability-bar-track">
                  <i
                    style={{
                      height: `${(profile.availability[index] / Math.max(...profile.availability)) * 100}%`,
                    }}
                  />
                </div>
                <strong>{day.slice(0, 3)}</strong>
              </div>
            ))}
          </div>
        </section>
        <div className="profile-note">
          <Leaf size={20} />
          <p>
            A sustainable routine leaves room for life. Update your availability
            whenever your week changes.
          </p>
        </div>
      </div>
    </div>
  );
}
function WorkoutDetail({
  workout,
  session,
  profile,
  onBack,
  onSchedule,
  onRemove,
  onStart,
  startDisabled,
  onDuplicate,
  onEdit,
  onFavorite,
  favorite,
  busy,
}: {
  workout: Workout;
  session?: RideSession;
  profile: Profile;
  onBack: () => void;
  onSchedule: () => void;
  onRemove?: () => Promise<void>;
  onStart: () => void;
  startDisabled: boolean;
  onDuplicate: () => void;
  onEdit?: () => void;
  onFavorite: () => Promise<void>;
  favorite: boolean;
  busy: boolean;
}) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="workout-detail">
      <button className="back-button" onClick={onBack}>
        <ArrowLeft size={16} />
        Back
      </button>
      <div className="detail-heading">
        <div>
          <Category workout={workout} />
          <h1>{workout.name}</h1>
          <p>{workout.description}</p>
        </div>
        <div className="integration-actions">
          <button
            className="button primary"
            onClick={onStart}
            disabled={startDisabled}
          >
            <Play size={17} />
            Start workout
          </button>
          <button className="button secondary" onClick={onSchedule}>
            {session ? <Settings2 size={17} /> : <Plus size={17} />}
            {session ? 'Edit scheduled ride' : 'Schedule this ride'}
          </button>
        </div>
      </div>
      <div className="integration-actions">
        <button
          className="button secondary"
          disabled={busy}
          onClick={() => {
            void onFavorite().catch((cause) =>
              setError(
                cause instanceof Error
                  ? cause.message
                  : 'Favorites could not be saved.',
              ),
            );
          }}
          aria-pressed={favorite}
        >
          <Star size={17} />
          {favorite ? 'Remove favorite' : 'Add favorite'}
        </button>
        <button className="button secondary" onClick={onDuplicate}>
          Duplicate workout
        </button>
        {onEdit && (
          <button className="button secondary" onClick={onEdit}>
            Edit personal workout
          </button>
        )}
      </div>
      {startDisabled && (
        <p className="inline-note">
          Finish or cancel the active workout before starting another.
        </p>
      )}
      {error && !confirmRemove && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="workout-meta">
        <span>
          <Clock3 size={18} />
          <strong>{duration(workout)} min</strong>Duration
        </span>
        <span>
          <Target size={18} />
          <strong>{WORKOUT_CATEGORIES[workout.category].effort} / 10</strong>
          Approx. work interval effort
        </span>
        <span>
          <Bike size={18} />
          <strong>Indoor or outdoor</strong>Ride your way
        </span>
      </div>
      <div className="detail-grid">
        <div>
          <section className="structure-panel">
            <div className="section-title">
              <h2>The shape of the ride</h2>
              <span>% FTP</span>
            </div>
            <WorkoutChart workout={workout} ftp={profile.ftp} />
            <div className="detail-chart-legend">
              <Category workout={workout} />
              <span>Easy warm-up & recovery</span>
            </div>
          </section>
          <section className="interval-section">
            <h2 id="interval-heading">One block at a time</h2>
            {accessibleIntervalTableEnabled ? (
              <table
                className="interval-table semantic-interval-table"
                aria-labelledby="interval-heading"
              >
                <thead className="interval-table-head">
                  <tr>
                    <th scope="col">Block</th>
                    <th scope="col">Time</th>
                    <th scope="col">Target</th>
                  </tr>
                </thead>
                <tbody>
                  {workout.blocks.map((block, index) => (
                    <tr className="interval-row" key={index}>
                      <th scope="row">
                        <span className="interval-block">
                          <i
                            className={intensityCategory(block.intensity)}
                            aria-hidden="true"
                          />
                          {block.label}
                        </span>
                      </th>
                      <td>{block.minutes} min</td>
                      <td>
                        <strong>{intervalTarget(block, profile.ftp)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="interval-table">
                <div className="interval-table-head">
                  <span>Block</span>
                  <span>Time</span>
                  <span>Target</span>
                </div>
                {workout.blocks.map((block, index) => (
                  <div className="interval-row" key={index}>
                    <span>
                      <i className={intensityCategory(block.intensity)} />
                      {block.label}
                    </span>
                    <span>{block.minutes} min</span>
                    <strong>{intervalTarget(block, profile.ftp)}</strong>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
        <aside className="detail-aside">
          {session && (
            <section className="scheduled-card">
              <CalendarDays size={21} />
              <h3>On your calendar</h3>
              <strong>{fullDate(session.date)}</strong>
              <p>
                {session.source === 'starter'
                  ? 'From your starter plan'
                  : 'Scheduled by you'}
              </p>
              <span className="subtle-badge">Planned</span>
            </section>
          )}
          <section className="ride-cue">
            <span className="cue-icon">
              <MapPin size={22} />
            </span>
            <h3>Find your rhythm</h3>
            <p>{workout.cue}</p>
            <p>{WORKOUT_CATEGORIES[workout.category].cue}</p>
            <p>
              {categoryRange(workout.category)} during the main work. Warm-ups
              and recoveries stay easier.
            </p>
          </section>
          {session?.notes && (
            <section className="ride-notes">
              <h3>Your ride notes</h3>
              <p>{session.notes}</p>
            </section>
          )}
          <div className="detail-footnote">
            <ShieldCheck size={17} />
            <p>
              A general training guide. Power targets use your FTP estimate; use
              effort cues when riding without a power meter. Adjust the effort
              or stop if you feel unwell. Allow easy days between demanding
              sessions.
            </p>
          </div>
          {onRemove && (
            <button
              className="text-button danger"
              onClick={() => setConfirmRemove(true)}
            >
              <Trash2 size={15} />
              Remove from calendar
            </button>
          )}
        </aside>
      </div>
      {confirmRemove && (
        <Modal
          title="Remove this ride?"
          onClose={() => setConfirmRemove(false)}
        >
          <p className="modal-copy">
            {workout.name} will be removed from{' '}
            {session ? fullDate(session.date) : 'your calendar'}. Its notes will
            also be removed.
          </p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button
              className="button secondary"
              onClick={() => setConfirmRemove(false)}
            >
              Keep ride
            </button>
            <button
              className="button destructive"
              disabled={busy}
              onClick={async () => {
                try {
                  await onRemove?.();
                } catch (cause) {
                  setError(
                    cause instanceof Error
                      ? cause.message
                      : 'Could not remove this ride.',
                  );
                }
              }}
            >
              {busy ? 'Removing...' : 'Remove ride'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
function ScheduleEditor({
  state,
  initial,
  busy,
  onClose,
  onSave,
}: {
  state: RiderState;
  initial: { date: string; session?: RideSession; workoutId?: string };
  busy: boolean;
  onClose: () => void;
  onSave: (ride: RideSession) => Promise<void>;
}) {
  type ScheduleField = 'workoutId' | 'date' | 'notes';
  const scheduleFieldLabels: Record<ScheduleField, string> = {
    workoutId: 'Workout',
    date: 'Ride date',
    notes: 'Notes',
  };
  const scheduleFieldIds: Record<ScheduleField, string> = {
    workoutId: 'schedule-workout',
    date: 'schedule-date',
    notes: 'schedule-notes',
  };
  const [workoutId, setWorkoutId] = useState(
    initial.session?.workoutId ?? initial.workoutId ?? 'endurance-45',
  );
  const [date, setDate] = useState(initial.date);
  const [notes, setNotes] = useState(initial.session?.notes ?? '');
  const [error, setError] = useState('');
  const [scheduleConflictError, setScheduleConflictError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<ScheduleField, string>>
  >({});
  const focusAfterValidation = useRef<ScheduleField | null>(null);
  useEffect(() => {
    const field = focusAfterValidation.current;
    if (field) {
      document.getElementById(scheduleFieldIds[field])?.focus();
      focusAfterValidation.current = null;
    }
  }, [fieldErrors]);
  const samePrescription = initial.session?.workoutId === workoutId;
  const workout = samePrescription
    ? resolveSessionWorkout(initial.session!)
    : workoutById(workoutId, state.personalWorkouts);
  const choices = [...WORKOUTS, ...state.personalWorkouts].map((item) =>
    samePrescription && item.id === workoutId ? workout : item,
  );
  if (!choices.some((item) => item.id === workout.id)) choices.push(workout);
  const revalidateFieldErrors = (
    nextWorkoutId: string,
    nextDate: string,
    nextNotes: string,
  ) => {
    const nextSamePrescription = initial.session?.workoutId === nextWorkoutId;
    const nextWorkout = nextSamePrescription
      ? resolveSessionWorkout(initial.session!)
      : workoutById(nextWorkoutId, state.personalWorkouts);
    const result = sessionSchema.safeParse({
      id: initial.session?.id ?? crypto.randomUUID(),
      workoutId: nextWorkoutId,
      date: nextDate,
      notes: nextNotes,
      source: initial.session?.source ?? 'manual',
      workoutSnapshot: nextSamePrescription
        ? initial.session?.workoutSnapshot
        : snapshotWorkout(nextWorkout),
    });
    if (!result.success) {
      const mapped = mapValidationIssues(
        result.error.issues,
        (issue) => {
          const field = issue.path[0];
          return field === 'workoutId' || field === 'date' || field === 'notes'
            ? field
            : undefined;
        },
        scheduleFieldLabels,
      );
      setFieldErrors(mapped.errors);
      setScheduleConflictError('');
      setError('');
      return;
    }
    const warning = scheduleConflict(state, result.data);
    setFieldErrors({});
    setScheduleConflictError(warning ?? '');
    setError('');
  };
  return (
    <Modal
      title={initial.session ? 'Edit your ride' : 'Make room for a ride'}
      onClose={onClose}
    >
      <form
        className="schedule-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const result = sessionSchema.safeParse({
            id: initial.session?.id ?? crypto.randomUUID(),
            workoutId,
            date,
            notes,
            source: initial.session?.source ?? 'manual',
            workoutSnapshot: samePrescription
              ? initial.session?.workoutSnapshot
              : snapshotWorkout(workout),
          });
          if (!result.success) {
            if (accessibleValidationPilot) {
              const mapped = mapValidationIssues(
                result.error.issues,
                (issue) => {
                  const field = issue.path[0];
                  return field === 'workoutId' ||
                    field === 'date' ||
                    field === 'notes'
                    ? field
                    : undefined;
                },
                scheduleFieldLabels,
              );
              setFieldErrors(mapped.errors);
              setScheduleConflictError('');
              focusAfterValidation.current = mapped.firstField ?? null;
              setError(mapped.firstField ? '' : result.error.issues[0].message);
              return;
            }
            setScheduleConflictError('');
            setError(result.error.issues[0].message);
            return;
          }
          const warning = scheduleConflict(state, result.data);
          if (warning) {
            if (accessibleValidationPilot) {
              setFieldErrors({});
              setScheduleConflictError(warning);
              focusAfterValidation.current = null;
              setError('');
              return;
            }
            setScheduleConflictError('');
            setError(warning);
            return;
          }
          setFieldErrors({});
          setScheduleConflictError('');
          setError('');
          try {
            await onSave(result.data);
          } catch (cause) {
            setError(
              cause instanceof Error
                ? cause.message
                : 'The ride could not be saved. Try again.',
            );
          }
        }}
        noValidate
      >
        <div className="field">
          <label htmlFor={scheduleFieldIds.workoutId}>Workout</label>
          <select
            id={scheduleFieldIds.workoutId}
            aria-label="Workout"
            value={workoutId}
            onChange={(event) => {
              const nextWorkoutId = event.target.value;
              setWorkoutId(nextWorkoutId);
              if (
                accessibleValidationPilot &&
                (Object.keys(fieldErrors).length || scheduleConflictError)
              )
                revalidateFieldErrors(nextWorkoutId, date, notes);
            }}
            aria-invalid={fieldErrors.workoutId ? true : undefined}
            aria-describedby={
              fieldErrors.workoutId ? 'schedule-workout-error' : undefined
            }
          >
            {CATEGORY_IDS.map((category) => (
              <optgroup
                key={category}
                label={WORKOUT_CATEGORIES[category].label}
              >
                {choices
                  .filter((item) => item.category === category)
                  .sort((a, b) => duration(a) - duration(b))
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {formatMinutes(duration(item))} ·{' '}
                      {WORKOUT_CATEGORIES[category].label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          {fieldErrors.workoutId && (
            <span
              id="schedule-workout-error"
              className="form-error field-error"
            >
              {fieldErrors.workoutId}
            </span>
          )}
        </div>
        <div className="editor-workout">
          <Category workout={workout} />
          <WorkoutChart workout={workout} compact />
        </div>
        <div className="field">
          <label htmlFor={scheduleFieldIds.date}>Ride date</label>
          <input
            id={scheduleFieldIds.date}
            type="date"
            value={date}
            onChange={(event) => {
              const nextDate = event.target.value;
              setDate(nextDate);
              if (
                accessibleValidationPilot &&
                (Object.keys(fieldErrors).length || scheduleConflictError)
              )
                revalidateFieldErrors(workoutId, nextDate, notes);
            }}
            required
            aria-invalid={fieldErrors.date ? true : undefined}
            aria-describedby={
              fieldErrors.date ? 'schedule-date-error' : undefined
            }
          />
          {fieldErrors.date && (
            <span id="schedule-date-error" className="form-error field-error">
              {fieldErrors.date}
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor={scheduleFieldIds.notes}>
            Notes <span className="optional">Optional</span>
          </label>
          <textarea
            id={scheduleFieldIds.notes}
            value={notes}
            maxLength={1000}
            onChange={(event) => {
              const nextNotes = event.target.value;
              setNotes(nextNotes);
              if (
                accessibleValidationPilot &&
                (Object.keys(fieldErrors).length || scheduleConflictError)
              )
                revalidateFieldErrors(workoutId, date, nextNotes);
            }}
            placeholder="A favorite route, a reminder, a café stop..."
            rows={3}
            aria-invalid={fieldErrors.notes ? true : undefined}
            aria-describedby={
              fieldErrors.notes ? 'schedule-notes-error' : undefined
            }
          />
          {fieldErrors.notes && (
            <span id="schedule-notes-error" className="form-error field-error">
              {fieldErrors.notes}
            </span>
          )}
        </div>
        <p className="inline-note">
          Rides stay within their saved plan limits and the combined calendar.
          Rides outside a plan use your profile availability.
        </p>
        {scheduleConflictError && (
          <p className="form-error" role="alert">
            {scheduleConflictError}
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy
              ? 'Saving...'
              : initial.session
                ? 'Save ride'
                : 'Add to calendar'}
            <Check size={16} />
          </button>
        </div>
      </form>
    </Modal>
  );
}
