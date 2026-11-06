import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import WorkoutCustomization from '../../src/WorkoutCustomization';
import {
  duplicateWorkout,
  findWorkout,
  savePersonalWorkout,
} from '../../src/personal-workouts';
import '../../src/styles.css';

const mode = new URLSearchParams(location.search).get('mode');
const initial =
  mode === 'import' ? null : duplicateWorkout(findWorkout('tempo-45'));
function Fixture() {
  const [open, setOpen] = useState(true);
  const [result, setResult] = useState('');
  return (
    <main>
      <h1>Synthetic editor fixture</h1>
      <button onClick={() => setOpen(true)}>Open editor</button>
      <output aria-label="Saved draft">{result}</output>
      {open && (
        <WorkoutCustomization
          initial={initial}
          busy={false}
          onClose={() => setOpen(false)}
          onSave={async (draft) => {
            if (mode === 'failure')
              throw new Error('Synthetic disk-full error.');
            setResult(JSON.stringify(savePersonalWorkout([], draft)[0]));
            setOpen(false);
          }}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
