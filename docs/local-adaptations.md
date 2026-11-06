# Local training adaptations

## Evidence and limits

Effort feedback can help a rider decide how much training to attempt next. Saw,
Main and Gastin reviewed 56 studies and found subjective measures responsive to
changes in training load ([BJSM, 2016](https://pmc.ncbi.nlm.nih.gov/articles/PMC4789708/)).
Their review supports asking the rider about their experience. It does not
validate an automatic prescription or a particular percentage adjustment.

The rules below are conservative product policies. Their numerical thresholds
have not been established as safe or optimal for each rider. Completion describes
the recorded workout; it cannot establish improved fitness or readiness.
Missing power, heart rate, or effort feedback remains missing evidence.

Suggestions run on the device. Ride data and effort responses stay in the
existing local rider store and must stay out of telemetry and logs. The app makes
no diagnosis. Persistent symptoms affecting health or training warrant qualified
assessment.

## Decision policy

Every proposed edit must show the recorded evidence, the original and proposed
workout, and the rule that produced it. The rider can leave the plan unchanged.
Saving feedback does not approve an edit.

- A recent report that a workout was too hard can support shortening the next
  comparable ride. The target must retain its date and training purpose.
- A stopped workout alone cannot establish that its intensity was too high.
  Feedback supplies the context for a reduction.
- A past scheduled workout with no linked completed ride has unknown completion.
  It must never be treated as evidence of failure or a reason to add catch-up
  work. Confirmed missed work stays in the past.
- An increase requires repeated completed rides with explicit manageable effort
  reports, enough recent history, and remaining capacity. Increases are confined
  to easy endurance duration. Recovery workouts, protected recovery weeks, and
  demanding intervals cannot receive an increase.
- The evidence window is 28 days. Increases need at least three completed
  endurance rides on different days spanning seven days. Every prescribed
  interval must be completed and recorded active duration must reach 90% of the
  prescription. Each recent ride must have current feedback and a final outcome.
  An unresolved recording, a too-hard report, unknown completion of planned
  work, or a recent explicit missed-session report blocks increases.
- A reduction changes duration by 10-20%. An increase adds at most five minutes
  and 10% of the session's duration, with at most 5% additional weekly time.
  Peak target intensity never rises. Weighted target minutes are checked only
  as a prescription comparison; they are not a physiological load measure.
- The engine changes one existing session at a time. It preserves recovery
  spacing and uses the planner's validation for availability and weekly limits.
  It never moves missed hard work into an already scheduled week.

A too-hard report from a finalized ride within seven days can support a
reduction even when that ride ended early. An early stop with manageable effort
does not explain why the ride stopped and supplies no reason to shorten work.
Suggestions target a plan-generated session on a future date within seven days.
Manual additions and sessions with recordings are protected.
Recorded rides prescribed as demanding also protect the planner's two clear
calendar days of recovery, including rides outside the plan. This conservative
check uses the saved prescription and does not infer achieved intensity from
missing sensors.

The engine chooses the smallest qualifying catalogue replacement. When none
fits, it leaves the plan unchanged and explains that limit. The current version
does not create new interval prescriptions or resize personal workouts.

At most one increase can be accepted for a calendar week. Undo preserves that
limit. A ride's finalized revision can support at most one reduction, including
after a feedback re-save or undo, so repeated clicks cannot compound a cut.

## Approval and undo

Accepting a suggestion rechecks the current plan, its constraints, the target
session, and the supporting ride/feedback evidence. A changed or expired input
requires a fresh review. Repeated acceptance must not apply the same change
twice.
Canonical comparison tolerates object-key ordering changes during disk reloads
while retaining snapshot, interval-outcome and feedback checks. A later plan
cannot reuse a finalized ride revision to compound the same reduction.

The accepted edit and its before/after receipt must persist together. Undo checks
that the target still matches the accepted edit, restores only that edit, and
preserves unrelated rider data. A later manual edit must cause a visible conflict
instead of being overwritten. Current capacity and recovery constraints also
apply to undo.

## Integration boundary

The recording/history feature owns completed-ride records and local persistence.
The planner owns the plan contract and constraint validation. The workout player
owns application routing. The adaptation engine consumes those contracts and
owns its proposal and receipt format; it does not generate a competing plan or
infer completed rides from the calendar.

## Verification

Run focused logic and persistence checks with
`npm test -- --run src/adaptationBounds.test.ts src/adaptationData.test.ts src/adaptations.test.ts src/storage.test.ts`.
They exercise missing and unfinished rides, exact percentage boundaries,
recovery and capacity constraints, evidence reuse across plans, immutable
personal prescriptions, stale inputs, and undo after canonical schema reloads.

Build the production app with `npm run build`, then run
`DROPPED_BACKGROUND_TESTS=1 npx playwright test e2e/adaptations.spec.ts`.
These tests use synthetic v2 files in temporary data folders and completed
recordings written through the actual Electron bridge. They cover optional
History feedback without automatic approval, explicit missed-session reporting,
acceptance, offline restart and undo, failed writes with retry, and rejection of
a newer on-disk calendar edit. Accessibility scans cover feedback and review;
the feedback test also checks the 900x650 layout.

Set `DROPPED_EVIDENCE_DIR` to a private absolute folder to retain synthetic
screenshots. Use the supported Node version from package.json. These checks
establish software behavior; training effectiveness and individual safety
require separate evaluation. Real sensor use and manual screen-reader testing
remain outside these fixtures.
