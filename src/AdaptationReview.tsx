import { useRef, useState } from 'react';
import { duration, formatMinutes } from './domain';
import type { AdaptationReceipt, EffortFeedback } from './adaptationData';
import type {
  AdaptationProposal,
  AdaptationReview as Review,
} from './adaptations';
import { resolveSessionWorkout } from './personal-workouts';
import './adaptations.css';

export default function AdaptationReview({
  review,
  receipts,
  busy = false,
  onAccept,
  onUndo,
  onReportMissed,
}: {
  review: Review;
  receipts: AdaptationReceipt[];
  busy?: boolean;
  onAccept: (proposal: AdaptationProposal) => Promise<void>;
  onUndo: (receiptId: string) => Promise<void>;
  onReportMissed: (feedback: EffortFeedback) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const proposal = review.proposal;
  const unavailable = busy || pending;

  async function act(action: () => Promise<void>, success: string) {
    if (lock.current || busy) return;
    lock.current = true;
    setPending(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Your change could not be saved. Try again.',
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <section
      className="adaptation-panel"
      aria-label="Review training adjustments"
    >
      <h2>Review training adjustments</h2>
      <p className="section-copy">
        Suggestions use saved rides and your effort feedback on this device.
        Your calendar changes only after you accept a proposal.
      </p>
      {review.notices.map((message) => (
        <p key={message}>{message}</p>
      ))}
      {proposal &&
        (() => {
          const before = resolveSessionWorkout(proposal.before);
          const after = resolveSessionWorkout(proposal.after);
          return (
            <article aria-label="Proposed adjustment">
              <h3>
                {proposal.direction === 'reduce'
                  ? 'Try a shorter ride'
                  : 'Consider a small increase'}
              </h3>
              <p>{proposal.reason}</p>
              <p>
                Scheduled date:{' '}
                <time dateTime={proposal.before.date}>
                  {proposal.before.date}
                </time>
              </p>
              <dl className="adaptation-comparison">
                <div>
                  <dt>Current workout</dt>
                  <dd>
                    {before.name}, {formatMinutes(duration(before))}
                  </dd>
                </div>
                <div>
                  <dt>Proposed workout</dt>
                  <dd>
                    {after.name}, {formatMinutes(duration(after))}
                  </dd>
                </div>
              </dl>
              <h4>What supports this</h4>
              {proposal.evidence.map((message) => (
                <p key={message}>{message}</p>
              ))}
              <h4>Limits and uncertainty</h4>
              {proposal.limitations.map((message) => (
                <p key={message}>{message}</p>
              ))}
              <button
                type="button"
                className="button primary"
                disabled={unavailable}
                onClick={() =>
                  void act(
                    () => onAccept(proposal),
                    'Adjustment saved. You can undo it below.',
                  )
                }
              >
                Accept this adjustment
              </button>
              <p className="section-copy">
                Leaving this review keeps your current workout.
              </p>
            </article>
          );
        })()}
      {review.unrecordedSessions.length > 0 && (
        <details>
          <summary>Past sessions with unknown completion</summary>
          <p>
            A missing recording leaves completion unknown. Record a session as
            missed only when you skipped it.
          </p>
          {review.unrecordedSessions.map((session) => (
            <div key={session.id} className="adaptation-history-row">
              <span>
                {session.date}: {resolveSessionWorkout(session).name}
              </span>
              <button
                type="button"
                className="button secondary small"
                disabled={unavailable}
                onClick={() =>
                  void act(
                    () =>
                      onReportMissed({
                        kind: 'missed-session',
                        sessionId: session.id,
                        recordedAt: Date.now(),
                      }),
                    'Missed session recorded. Your calendar is unchanged.',
                  )
                }
              >
                I missed this session
              </button>
            </div>
          ))}
        </details>
      )}
      {receipts.length > 0 && (
        <section aria-label="Accepted adjustments">
          <h3>Accepted adjustments</h3>
          {[...receipts].reverse().map((receipt) => (
            <div key={receipt.id} className="adaptation-history-row">
              <span>
                {receipt.after.date}:{' '}
                {resolveSessionWorkout(receipt.before).name}
                {' to '}
                {resolveSessionWorkout(receipt.after).name}
                {receipt.undoneAt !== null && ' (undone)'}
              </span>
              {receipt.undoneAt === null && (
                <button
                  type="button"
                  className="button secondary small"
                  disabled={unavailable}
                  onClick={() =>
                    void act(
                      () => onUndo(receipt.id),
                      'Adjustment undone. The original workout has been restored.',
                    )
                  }
                >
                  Undo adjustment
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
