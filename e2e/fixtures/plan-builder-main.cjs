const { app, BrowserWindow } = require('electron');

if (!process.env.DROPPED_DATA_DIR || !process.env.PLANNER_FIXTURE_URL)
  throw new Error(
    'The plan-builder fixture requires isolated data and a test URL.',
  );
const url = new URL(process.env.PLANNER_FIXTURE_URL);
if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:')
  throw new Error('The plan-builder fixture is loopback-only.');
app.setPath('userData', process.env.DROPPED_DATA_DIR);
app.whenReady().then(() => {
  const window = new BrowserWindow({
    width: 1200,
    height: 900,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  window.loadURL(url.href);
});
app.on('window-all-closed', () => app.quit());
