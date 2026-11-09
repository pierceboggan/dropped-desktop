import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  capacityWarning,
  defaultProfile,
  generatePlan,
  weekMinutes,
  WORKOUTS,
  workoutById,
} from './domain';
import {
  duplicateWorkout,
  resolveSessionWorkout,
  savePersonalWorkout,
  snapshotWorkout,
  toggleFavorite,
} from './personal-workouts';
import { loadState, saveState } from './storage';
import { parseZwo } from './zwo-import';

afterEach(() => vi.unstubAllGlobals());

describe.each(['desktop', 'browser'] as const)(
  'personal persistence over %s storage',
  (host) => {
    it('keeps scheduled revisions and original calendars when sources are edited and reloaded', async () => {
      const profile = { ...defaultProfile, name: 'Synthetic rider', ftp: 220 };
      const generated = generatePlan(profile, '2026-11-09');
      let raw = JSON.stringify({
        version: 1,
        profile,
        sessions: generated.sessions,
        planStart: generated.planStart,
      });
      const original = raw;
      const read = () => raw;
      const write = (value: string) => {
        raw = value;
      };
      vi.stubGlobal(
        'window',
        host === 'desktop'
          ? {
              dropped: {
                read: async () => read(),
                write: async (value: string) => write(value),
              },
            }
          : {},
      );
      vi.stubGlobal('localStorage', {
        getItem: vi.fn((key: string) => {
          expect(key).toBe('dropped.rider.v1');
          return read();
        }),
        setItem: vi.fn((key: string, value: string) => {
          expect(key).toBe('dropped.rider.v1');
          write(value);
        }),
      });
      const legacy = await loadState();
      expect(raw).toBe(original);
      expect(legacy?.sessions).toEqual(generated.sessions);
      const catalogueBefore = JSON.stringify(WORKOUTS);
      const duplicate = duplicateWorkout(workoutById('tempo-45'));
      const imported =
        parseZwo(`<workout_file><name>Synthetic exact ZWO</name><sportType>bike</sportType>
      <workout><Warmup Duration="300" PowerLow=".45" PowerHigh=".45"/>
      <IntervalsT Repeat="2" OnDuration="360" OffDuration="180" OnPower=".82" OffPower=".45"/>
      <Cooldown Duration="300" PowerLow=".4" PowerHigh=".4"/></workout></workout_file>`).workout;
      const scheduled = {
        id: 'synthetic-personal-ride',
        workoutId: duplicate.id,
        workoutSnapshot: snapshotWorkout(duplicate),
        date: '2026-12-08',
        source: 'manual' as const,
        notes: '<img src=x onerror=alert(1)> is plain text',
      };
      const personalWorkouts = savePersonalWorkout(
        savePersonalWorkout([], duplicate),
        imported,
      );
      await saveState({
        ...legacy!,
        sessions: [...legacy!.sessions, scheduled],
        personalWorkouts,
        favoriteWorkoutIds: toggleFavorite(
          ['endurance-60'],
          duplicate.id,
          personalWorkouts,
        ),
      });
      const beforeEdit = await loadState();
      expect(beforeEdit?.personalWorkouts[1].blocks).toEqual(imported.blocks);
      expect(beforeEdit?.personalWorkouts[1].shorteningRoles).toEqual(
        imported.shorteningRoles,
      );
      const edited = {
        ...beforeEdit!.personalWorkouts[0],
        name: 'Renamed and longer',
        blocks: beforeEdit!.personalWorkouts[0].blocks.map((block, index) =>
          index === 1 ? { ...block, minutes: 25, intensity: 87 } : block,
        ),
      };
      await saveState({
        ...beforeEdit!,
        personalWorkouts: savePersonalWorkout(
          beforeEdit!.personalWorkouts,
          edited,
        ),
      });
      const reloaded = (await loadState())!;
      expect(reloaded.version).toBe(2);
      expect(reloaded.personalWorkouts[0].revision).toBe(2);
      expect(reloaded.favoriteWorkoutIds).toEqual([
        'endurance-60',
        duplicate.id,
      ]);
      expect(reloaded.sessions.slice(0, -1)).toEqual(generated.sessions);
      expect(reloaded.sessions.at(-1)).toEqual(scheduled);
      expect(resolveSessionWorkout(reloaded.sessions.at(-1)!)).toEqual(
        snapshotWorkout(duplicate),
      );
      expect(weekMinutes(reloaded.sessions, '2026-12-07')).toBe(45);
      expect(
        capacityWarning(profile, [], reloaded.sessions.at(-1)!),
      ).toBeNull();
      expect(
        capacityWarning(profile, [], {
          ...scheduled,
          workoutSnapshot: snapshotWorkout(reloaded.personalWorkouts[0]),
        }),
      ).toContain('60 minutes available');
      expect(JSON.stringify(WORKOUTS)).toBe(catalogueBefore);
      expect(workoutById(duplicate.id, reloaded.personalWorkouts).name).toBe(
        'Renamed and longer',
      );
      expect(JSON.parse(raw).sessions.at(-1).workoutSnapshot.revision).toBe(1);
    });
  },
);
