import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useSyncExternalStore,
  type Ref,
} from 'react';
import type { DeviceController } from '../bluetooth/controller';
import type { PlayerController } from '../player/controller';
import { ErgControls } from './ErgControls';
import { PlayerTrainerBinding } from './player-binding';

export interface TrainerControlHandle {
  disengage(reason?: string): void;
}

export function TrainerControl({
  player,
  devices,
  ref,
}: {
  player: PlayerController;
  devices: DeviceController;
  ref?: Ref<TrainerControlHandle>;
}) {
  const binding = useMemo(
    () => new PlayerTrainerBinding(player, devices),
    [player, devices],
  );
  const state = useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  useImperativeHandle(ref, () => ({ disengage: binding.disengage }), [binding]);
  useEffect(() => {
    binding.start();
    return () => binding.stop();
  }, [binding]);

  return (
    <section aria-label="Trainer control">
      <p role="status">{state.message}</p>
      <div className="erg-actions">
        <button
          type="button"
          className="button secondary"
          disabled={state.preparing}
          onClick={() => void binding.prepare()}
        >
          {state.controller ? 'Prepare ERG again' : 'Prepare ERG'}
        </button>
        {state.preparing && (
          <button
            type="button"
            className="erg-disengage"
            onClick={() => binding.disengage()}
          >
            Cancel ERG preparation
          </button>
        )}
      </div>
      {state.controller && (
        <ErgControls
          key={state.session}
          controller={state.controller}
          trainerName={state.trainerName}
        />
      )}
    </section>
  );
}
