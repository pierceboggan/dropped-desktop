const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const path = require('node:path');

if (!process.env.DROPPED_DATA_DIR || !process.env.DROPPED_RECORDING_FIXTURE_URL)
  throw new Error(
    'Recording fixtures require isolated data and a loopback URL.',
  );
const url = new URL(process.env.DROPPED_RECORDING_FIXTURE_URL);
if (url.hostname !== '127.0.0.1')
  throw new Error('Recording fixtures only load from loopback.');
app.setPath('userData', path.resolve(process.env.DROPPED_DATA_DIR));
app.whenReady().then(async () => {
  const { registerRideIPC } = await import('../../electron/recording/ipc.mjs');
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 960,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'recording-preload.cjs'),
    },
  });
  session.defaultSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  registerRideIPC({
    ipcMain,
    dialog,
    getWindow: () => window,
    userData: app.getPath('userData'),
    strava: {
      enabled: false,
      upload: async () => {
        throw new Error('Strava export is disabled in this fixture.');
      },
    },
    trustedSender: (event) =>
      event.sender === window.webContents &&
      event.senderFrame === window.webContents.mainFrame &&
      event.senderFrame.url.startsWith(url.origin),
  });
  await window.loadURL(url.href);
});
app.on('window-all-closed', () => app.quit());
