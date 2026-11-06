import { useEffect, useState, useSyncExternalStore } from 'react';
import type { DeviceController } from '../bluetooth/controller';
import { getRideAPI } from '../recording/api';
import { RecordingController } from '../recording/controller';
import type { PlayerController } from './controller';

const emptySubscribe = () => () => {};
const emptySnapshot = () => null;

export function useRideRecording(
  player: PlayerController,
  devices: DeviceController,
) {
  const [api] = useState(getRideAPI);
  const [controller] = useState(() =>
    api ? new RecordingController(player, api, devices.getSnapshot) : null,
  );
  const status = useSyncExternalStore(
    controller?.subscribe ?? emptySubscribe,
    controller?.getSnapshot ?? emptySnapshot,
  );
  useEffect(() => {
    controller?.connect();
    return () => controller?.dispose();
  }, [controller]);
  return { api, controller, status };
}
