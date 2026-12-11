import { describe, expect, it } from 'vitest';
import {
  defaultProfile,
  generatePlan,
  type RideSession,
  type RiderState,
} from './domain';
import {
  scheduleConflict,
  sessionConflict,
  weekBudget,
} from './calendar-context';
import { duplicateWorkout, snapshotWorkout } from './personal-workouts';
import { workoutById } from './domain';

function fixture(): RiderState {
  const state = generatePlan(
    {
      ...defaultProfile,
      weeklyHours: 2,
      availability: [30, 30, 30, 30, 30, 30, 30],
    },
    '2026-11-09',
  );
  state.sessions = [
    {
      id: 'plan-member',
      date: '2026-11-09',
      workoutId: 'endurance-60',
      notes: '',
      source: 'manual',
    },
  ];
  state.trainingPlans = [
    {
      version: 1,
      id: 'plan',
      createdAt: '2026-11-09T00:00:00.000Z',
      sessionIds: ['plan-member'],
      input: {
        startDate: '2026-11-09',
        weeks: 4,
        goal: 'endurance',
        experience: 'regular',
        weeklyHours: 4,
        recentWeeklyHours: 4,
        availability: [90, 90, 90, 90, 90, 90, 90],
        style: 'mostly-easy',
      },
      weeks: [{ startDate: '2026-11-09', phase: 'build', targetMinutes: 120 }],
    },
  ];
  return state;
}

describe('plan-aware calendar integration', () => {
  it('uses the saved plan context for member edits without overwriting profile preferences', () => {
    const state = fixture();
    expect(sessionConflict(state, state.sessions[0])).toBeNull();
    expect(
      scheduleConflict(state, {
        ...state.sessions[0],
        workoutId: 'endurance-75',
      }),
    ).toBeNull();
    expect(state.profile.availability[0]).toBe(30);
    expect(weekBudget(state, '2026-11-09')).toBe(120);
    expect(
      scheduleConflict(state, { ...state.sessions[0], date: '2026-12-14' }),
    ).toMatch(/outside/);
  });

  it('uses the profile weekly-hours budget when no saved plan week matches', () => {
    const state = fixture();
    state.profile.weeklyHours = 3;

    expect(weekBudget(state, '2026-11-16')).toBe(180);
  });

  it('checks manual additions against the whole calendar and the saved plan week budget', () => {
    const state = fixture();
    state.profile = {
      ...defaultProfile,
      weeklyHours: 8,
      availability: [240, 240, 240, 240, 240, 240, 240],
    };
    const addition: RideSession = {
      id: 'new',
      date: '2026-11-10',
      workoutId: 'endurance-75',
      notes: '',
      source: 'manual',
    };
    expect(scheduleConflict(state, addition)).toMatch(/plan limit/);
    expect(
      scheduleConflict(state, { ...addition, workoutId: 'endurance-30' }),
    ).toBeNull();
    expect(
      scheduleConflict(state, {
        ...addition,
        date: '2026-11-09',
        workoutId: 'endurance-45',
      }),
    ).toMatch(/available riding time/);
  });

  it('measures saved personal prescriptions rather than later source edits', () => {
    const state = fixture();
    const personal = duplicateWorkout(workoutById('endurance-60'));
    state.personalWorkouts = [personal];
    state.sessions[0] = {
      ...state.sessions[0],
      workoutId: personal.id,
      workoutSnapshot: snapshotWorkout(personal),
    };
    personal.blocks[1].minutes = 90;
    expect(sessionConflict(state, state.sessions[0])).toBeNull();
    expect(
      scheduleConflict(state, {
        ...state.sessions[0],
        notes: 'Keep original workout',
      }),
    ).toBeNull();
  });

  it('protects prior recovery weeks when a second plan or manual ride adds intensity', () => {
    const state = fixture();
    state.profile = {
      ...defaultProfile,
      weeklyHours: 8,
      availability: [240, 240, 240, 240, 240, 240, 240],
    };
    state.trainingPlans[0].weeks[0].phase = 'recovery';
    const addition: RideSession = {
      id: 'new-plan-member',
      date: '2026-11-12',
      workoutId: 'tempo-45',
      notes: '',
      source: 'manual',
    };
    state.sessions.push(addition);
    state.trainingPlans.push({
      ...structuredClone(state.trainingPlans[0]),
      id: 'new-plan',
      sessionIds: [addition.id],
      weeks: [{ startDate: '2026-11-09', phase: 'build', targetMinutes: 240 }],
    });
    expect(scheduleConflict(state, addition)).toMatch(/Recovery and taper/);
  });

  it('uses the applied block limits for preserved manual rides in a mixed calendar', () => {
    const state = fixture();
    state.sessions.push({
      id: 'preserved',
      date: '2026-11-10',
      workoutId: 'endurance-30',
      notes: 'Existing manual ride',
      source: 'manual',
    });
    expect(sessionConflict(state, state.sessions[1])).toBeNull();
    expect(
      scheduleConflict(state, {
        ...state.sessions[1],
        workoutId: 'endurance-45',
      }),
    ).toBeNull();
    expect(
      scheduleConflict(state, {
        ...state.sessions[1],
        workoutId: 'endurance-75',
      }),
    ).toMatch(/plan limit/);
  });

  it('protects preserved manual rides from demanding additions just outside a plan week', () => {
    const state = fixture();
    state.profile = {
      ...defaultProfile,
      weeklyHours: 8,
      availability: [240, 240, 240, 240, 240, 240, 240],
    };
    state.sessions[0].date = '2026-11-13';
    const manual: RideSession = {
      id: 'preserved',
      date: '2026-11-09',
      workoutId: 'tempo-45',
      notes: 'Keep recovery before this ride',
      source: 'manual',
    };
    state.sessions.push(manual);
    expect(sessionConflict(state, manual)).toBeNull();
    const addition = { ...manual, id: 'outside', date: '2026-11-08' };
    expect(scheduleConflict(state, addition)).toMatch(
      /two clear calendar days/,
    );
    expect(
      scheduleConflict(state, { ...addition, date: '2026-11-06' }),
    ).toBeNull();
  });
});
