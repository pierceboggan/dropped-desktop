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
- A reduction changes duration by 10-20%. An increase adds at most five minutes
  and 10% of the session's duration, with at most 5% additional weekly time.
  Peak target intensity never rises. Weighted target minutes are checked only
  as a prescription comparison; they are not a physiological load measure.
- The engine changes one existing session at a time. It preserves recovery
  spacing and uses the planner's validation for availability and weekly limits.
  It never moves missed hard work into an already scheduled week.

## Approval and undo

Accepting a suggestion rechecks the current plan, its constraints, the target
session, and the supporting ride/feedback evidence. A changed or expired input
requires a fresh review. Repeated acceptance must not apply the same change
twice.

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
