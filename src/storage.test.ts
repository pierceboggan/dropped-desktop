import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  capacityWarning,
  defaultProfile,
  generatePlan,
  riderStateV2Schema,
  sessionSchema,
  stateSchema,
  weekMinutes,
  workoutById,
  type RiderState,
} from './domain';
import { duplicateWorkout, snapshotWorkout } from './personal-workouts';
import { loadState, saveState } from './storage';

const profile = { ...defaultProfile, name: 'Synthetic rider', ftp: 220 };
const base = () => generatePlan(profile, '2026-11-09');
afterEach(() => {
  vi.unstubAllGlobals();
});

function bridge(initial: string | null) {
  let raw = initial;
  const write = vi.fn(async (value: string) => {
    raw = value;
  });
  vi.stubGlobal('window', {
    dropped: {
      read: vi.fn(async () => raw),
      write,
    },
  });
  return { write, raw: () => raw };
}
describe('canonical rider-state persistence', () => {
  it('migrates v1 in memory without touching original bytes and writes v2 only on save', async () => {
    const generated = base();
    const legacy = {
      version: 1,
      profile: generated.profile,
      sessions: generated.sessions,
      planStart: generated.planStart,
    };
    const original = JSON.stringify(legacy, null, 2);
    const io = bridge(original);
    const loaded = await loadState();
    expect(loaded).toMatchObject({
      version: 2,
      sessions: legacy.sessions,
      profile: legacy.profile,
      planStart: legacy.planStart,
    });
    expect(loaded?.personalWorkouts).toEqual([]);
    expect(io.raw()).toBe(original);
    expect(io.write).not.toHaveBeenCalled();
    await saveState(loaded!);
    expect(JSON.parse(io.raw()!)).toEqual(loaded);
    expect(io.write).toHaveBeenCalledTimes(1);
  });
  it('atomically round-trips plans, roles, immutable prescriptions and undo receipts', async () => {
    const state = base();
    const personal = duplicateWorkout(workoutById('endurance-60'));
    personal.shorteningRoles = ['preparation', 'work', 'cooldown'];
    const before = {
      id: 'synthetic-scheduled',
      date: '2026-11-10',
      notes: 'Keep this note',
      source: 'manual' as const,
      workoutId: personal.id,
      workoutSnapshot: snapshotWorkout(personal),
    };
    const after = {
      ...before,
      workoutId: 'endurance-45',
      workoutSnapshot: snapshotWorkout(workoutById('endurance-45')),
    };
    const complete: RiderState = {
      ...state,
      sessions: [after],
      personalWorkouts: [personal],
      favoriteWorkoutIds: [personal.id, 'endurance-60'],
      trainingPlans: [
        {
          version: 1,
          id: 'synthetic-plan',
          createdAt: '2026-11-05T12:00:00Z',
          input: {
            startDate: '2026-11-09',
            weeks: 4,
            goal: 'endurance',
            experience: 'regular',
            weeklyHours: 6,
            recentWeeklyHours: 4,
            availability: [...profile.availability],
            style: 'mostly-easy',
          },
          sessionIds: [after.id],
          weeks: [
            { startDate: '2026-11-09', phase: 'recovery', targetMinutes: 45 },
          ],
        },
      ],
      effortFeedback: [
        {
          kind: 'ride',
          rideId: 'synthetic-ride',
          rideRevision: 7,
          effort: 'too-hard',
          recordedAt: 1793880000000,
        },
      ],
      adaptationReceipts: [
        {
          id: 'synthetic-receipt',
          proposalKey: 'synthetic-proposal',
          planId: 'synthetic-plan',
          direction: 'reduce',
          before,
          after,
          acceptedAt: 1793880000000,
          undoneAt: null,
        },
      ],
    };
    const io = bridge(null);
    await saveState(complete);
    expect(io.write).toHaveBeenCalledTimes(1);
    const loaded = await loadState();
    expect(loaded).toEqual(complete);
    expect(loaded?.adaptationReceipts[0].before.workoutSnapshot).toEqual(
      before.workoutSnapshot,
    );
    expect(loaded?.adaptationReceipts[0].after).toEqual(loaded?.sessions[0]);
    const restored = riderStateV2Schema.parse({
      ...loaded,
      sessions: [loaded!.adaptationReceipts[0].before],
    });
    expect(restored.sessions[0].workoutSnapshot).toEqual(
      before.workoutSnapshot,
    );
  });
  it('preserves personal snapshots after source deletion and uses them for capacity', () => {
    const personal = duplicateWorkout(workoutById('endurance-60'));
    const session = {
      id: 'saved-personal',
      workoutId: personal.id,
      workoutSnapshot: snapshotWorkout(personal),
      date: '2026-11-10',
      notes: '',
      source: 'manual' as const,
    };
    const state = stateSchema.parse({ ...base(), sessions: [session] });
    expect(state.personalWorkouts).toEqual([]);
    expect(weekMinutes(state.sessions, '2026-11-09')).toBe(60);
    expect(capacityWarning(profile, [], state.sessions[0])).toBeNull();
    expect(
      sessionSchema.safeParse({ ...session, workoutSnapshot: undefined })
        .success,
    ).toBe(false);
    expect(
      sessionSchema.safeParse({
        ...session,
        workoutSnapshot: snapshotWorkout(workoutById('endurance-45')),
      }).success,
    ).toBe(false);
  });
  it('rejects duplicate collection keys and dangling favorites', () => {
    const feedback = {
      kind: 'missed-session' as const,
      sessionId: 'synthetic-session',
      recordedAt: 1793880000000,
    };
    expect(
      stateSchema.safeParse({ ...base(), effortFeedback: [feedback, feedback] })
        .success,
    ).toBe(false);
    const personal = duplicateWorkout(workoutById('endurance-60'));
    expect(
      stateSchema.safeParse({ ...base(), favoriteWorkoutIds: [personal.id] })
        .success,
    ).toBe(false);
    expect(stateSchema.safeParse({ ...base(), version: 3 }).success).toBe(
      false,
    );
  });
  it.each([
    '{"version":1,"profile":"corrupt"}',
    '{"version":3}',
    '{"version":1',
  ])('keeps malformed or unsupported data unchanged: %s', async (raw) => {
    const io = bridge(raw);
    await expect(loadState()).rejects.toThrow();
    expect(io.raw()).toBe(raw);
    expect(io.write).not.toHaveBeenCalled();
  });
  it('surfaces write failures while retaining the existing document', async () => {
    const original = JSON.stringify(base());
    const io = bridge(original);
    io.write.mockRejectedValueOnce(new Error('Synthetic permission denied'));
    await expect(
      saveState({ ...base(), profile: { ...profile, ftp: 240 } }),
    ).rejects.toThrow('permission denied');
    expect(io.raw()).toBe(original);
  });
});
