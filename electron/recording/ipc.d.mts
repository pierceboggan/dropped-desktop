import type {
  BrowserWindow,
  Dialog,
  IpcMain,
  IpcMainInvokeEvent,
} from 'electron';
import type { RideStore } from './store.mjs';
export function registerRideIPC(options: {
  ipcMain: IpcMain;
  dialog: Dialog;
  trustedSender: (event: IpcMainInvokeEvent) => boolean;
  getWindow: () => BrowserWindow;
  userData: string;
  strava: {
    enabled: boolean;
    upload: (
      fit: Uint8Array,
      name: string,
    ) => Promise<{ id: number; status: string }>;
  };
}): RideStore;
