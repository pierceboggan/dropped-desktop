import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/manrope/700.css';
import '../../src/styles.css';
import PlanBuilder from '../../src/PlanBuilder';
import {
  addDays,
  dateKey,
  defaultProfile,
  monday,
  type RideSession,
} from '../../src/domain';
import {
  applyPlan,
  type AppliedPlan,
  type PlanPreview,
} from '../../src/planning';

const today = dateKey(new Date());
const startDate = monday(today) === today ? today : addDays(monday(today), 7);
const original: RideSession = {
  id: 'preserved-manual-ride',
  workoutId: 'endurance-30',
  date: addDays(startDate, 1),
  notes: 'Synthetic manual ride',
  source: 'manual',
};
const key = 'synthetic-plan-builder';
type FixtureState = { sessions: RideSession[]; trainingPlans: AppliedPlan[] };
function Fixture() {
  const [state, setState] = useState<FixtureState>(() => {
    const saved = localStorage.getItem(key);
    return saved
      ? JSON.parse(saved)
      : { sessions: [original], trainingPlans: [] };
  });
  const [visible, setVisible] = useState(true);
  const [failure, setFailure] = useState(false);
  async function apply(preview: PlanPreview) {
    if (failure)
      throw new Error('Synthetic disk failure. Your calendar has been kept.');
    const result = applyPlan(preview, state.sessions);
    const next = {
      sessions: result.sessions,
      trainingPlans: [...state.trainingPlans, result.plan],
    };
    localStorage.setItem(key, JSON.stringify(next));
    setState(next);
    setVisible(false);
  }
  return (
    <>
      {visible ? (
        <PlanBuilder
          profile={{ ...defaultProfile, name: 'Alex' }}
          sessions={state.sessions}
          onApply={apply}
          onCancel={() => setVisible(false)}
        />
      ) : (
        <section className="plan-builder">
          <h1>
            {state.trainingPlans.length ? 'Plan saved' : 'Calendar unchanged'}
          </h1>
          <p>
            {state.sessions.length} scheduled rides;{' '}
            {state.trainingPlans.length} saved plans.
          </p>
          <button onClick={() => setVisible(true)}>Build another plan</button>
        </section>
      )}
      <aside aria-label="Synthetic test controls" style={{ padding: 28 }}>
        <button
          onClick={() =>
            setState((current) => ({
              ...current,
              sessions: current.sessions.map((session) =>
                session.id === original.id
                  ? { ...session, notes: 'Changed while preview was open' }
                  : session,
              ),
            }))
          }
        >
          Simulate calendar change
        </button>
        <button onClick={() => setFailure((current) => !current)}>
          {failure ? 'Restore saving' : 'Simulate save failure'}
        </button>
      </aside>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
