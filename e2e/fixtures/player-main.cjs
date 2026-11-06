const { app, BrowserWindow } = require('electron');
const path = require('node:path');

if (!process.env.DROPPED_DATA_DIR || !process.env.DROPPED_PLAYER_FIXTURE_URL)
  throw new Error(
    'The player fixture requires an isolated data directory and URL.',
  );
const url = new URL(process.env.DROPPED_PLAYER_FIXTURE_URL);
if (url.hostname !== '127.0.0.1')
  throw new Error('Player fixtures only load from loopback.');
app.setPath('userData', path.resolve(process.env.DROPPED_DATA_DIR));
app.whenReady().then(() => {
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 960,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  window.loadURL(url.href);
});
app.on('window-all-closed', () => app.quit());
