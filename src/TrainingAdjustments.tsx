import { useEffect, useState } from 'react';
import AdaptationReview from './AdaptationReview';
import {
  acceptAdaptation,
  reviewAdaptations,
  saveEffortFeedback,
  undoAdaptation,
  type AdaptationContext,
} from './adaptations';
import { scheduleConflict } from './calendar-context';
import type { RiderState } from './domain';
import type { RideAPI, RideList } from './recording/types';

export type PersistRider = (
  next:
    RiderState | ((current: RiderState) => RiderState | Promise<RiderState>),
  notice: string,
) => Promise<void>;

export function adaptationContext(
  state: RiderState,
  history: RideList,
  planId: string | null,
): AdaptationContext {
  return {
    profile: state.profile,
    sessions: state.sessions,
    plan: state.trainingPlans.find((plan) => plan.id === planId) ?? null,
    rides: history.rides,
    historyComplete: history.errors.length === 0,
    feedback: state.effortFeedback,
    receipts: state.adaptationReceipts,
  };
}

export function requestRideHistory(
  api: Pick<RideAPI, 'list'>,
  onResult: (result: RideList) => void,
  onError: (cause: unknown) => void,
): () => void {
  let active = true;
  api.list().then(
    (result) => {
      if (active) onResult(result);
    },
    (cause) => {
      if (active) onError(cause);
    },
  );
  return () => {
    active = false;
  };
}

export default function TrainingAdjustments({
  state,
  api,
  persist,
  busy,
}: {
  state: RiderState;
  api: RideAPI;
  persist: PersistRider;
  busy: boolean;
}) {
  const [planId, setPlanId] = useState(
    state.trainingPlans.length === 1 ? state.trainingPlans[0].id : '',
  );
  const [history, setHistory] = useState<RideList | null>(null);
  const [loadingEvidence, setLoadingEvidence] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    setLoadingEvidence(true);
    return requestRideHistory(
      api,
      (result) => {
        setHistory(result);
        setError('');
        setLoadingEvidence(false);
      },
      (cause) => {
        setError(
          cause instanceof Error
            ? cause.message
            : 'Ride history could not be read.',
        );
        setLoadingEvidence(false);
      },
    );
  }, [api, state, revision]);
  const review = history
    ? reviewAdaptations(adaptationContext(state, history, planId))
    : null;
  return (
    <section className="training-adjustments">
      <div className="page-heading">
        <div>
          <h1>Training adjustments</h1>
          <p>Review saved evidence before changing your plan.</p>
        </div>
        <button
          className="button secondary"
          onClick={() => setRevision((value) => value + 1)}
        >
          Refresh evidence
        </button>
      </div>
      <label className="field">
        Training plan
        <select
          value={planId}
          onChange={(event) => setPlanId(event.target.value)}
        >
          <option value="">Choose a plan to review</option>
          {state.trainingPlans.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.input.startDate} · {plan.input.weeks} weeks ·{' '}
              {plan.input.style}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {history?.errors.map((item) => (
        <p key={item.id} className="form-error" role="alert">
          {item.message}
        </p>
      ))}
      {!history && !error && <p role="status">Loading ride evidence...</p>}
      {review && (
        <AdaptationReview
          key={planId}
          review={review}
          busy={busy || loadingEvidence || Boolean(error)}
          receipts={state.adaptationReceipts.filter(
            (receipt) => receipt.planId === planId,
          )}
          onAccept={async (proposal) => {
            await persist(async (current) => {
              const context = adaptationContext(
                current,
                await api.list(),
                proposal.planId,
              );
              const changed = acceptAdaptation(context, proposal);
              const next = {
                ...current,
                sessions: changed.sessions,
                adaptationReceipts: changed.receipts,
              };
              const conflict = scheduleConflict(next, proposal.after);
              if (conflict) throw new Error(conflict);
              return next;
            }, 'Training adjustment saved.');
          }}
          onUndo={async (receiptId) => {
            await persist(async (current) => {
              const receipt = current.adaptationReceipts.find(
                (item) => item.id === receiptId,
              );
              if (!receipt)
                throw new Error('This adjustment is no longer available.');
              const changed = undoAdaptation(
                adaptationContext(current, await api.list(), receipt.planId),
                receiptId,
              );
              const next = {
                ...current,
                sessions: changed.sessions,
                adaptationReceipts: changed.receipts,
              };
              const conflict = scheduleConflict(next, receipt.before);
              if (conflict) throw new Error(conflict);
              return next;
            }, 'Original workout restored.');
          }}
          onReportMissed={async (feedback) => {
            await persist(
              async (current) => ({
                ...current,
                effortFeedback: saveEffortFeedback(
                  adaptationContext(current, await api.list(), planId),
                  feedback,
                ),
              }),
              'Missed session recorded.',
            );
          }}
        />
      )}
    </section>
  );
}
