import { useEffect, useState, useSyncExternalStore } from 'react';
import { PlayerController } from './controller';

// Keep this hook in App so page changes never own the execution lifetime.
export function usePlayer() {
  const [controller] = useState(() => new PlayerController());
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  useEffect(() => {
    const timer = window.setInterval(controller.tick, 250);
    window.addEventListener('focus', controller.tick);
    document.addEventListener('visibilitychange', controller.tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', controller.tick);
      document.removeEventListener('visibilitychange', controller.tick);
    };
  }, [controller]);
  return { controller, state };
}
