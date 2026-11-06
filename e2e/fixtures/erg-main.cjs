const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');

if (!process.env.DROPPED_ERG_FIXTURE_DIR || !process.env.DROPPED_DATA_DIR)
  throw new Error('ERG fixtures require isolated test directories.');
app.setPath('userData', process.env.DROPPED_DATA_DIR);
app.setName('Dropped ERG fixture');
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  const window = new BrowserWindow({
    show: false,
    width: 1100,
    height: 1000,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.loadFile(
    path.join(process.env.DROPPED_ERG_FIXTURE_DIR, 'e2e/fixtures/erg.html'),
  );
});
app.on('window-all-closed', () => app.quit());
