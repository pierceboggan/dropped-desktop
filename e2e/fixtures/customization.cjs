const { app, BrowserWindow } = require('electron');
app.setPath('userData', process.env.DROPPED_TEST_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: process.env.DROPPED_BACKGROUND_TESTS !== '1',
    width: 1050,
    height: 850,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  await window.loadURL(process.env.DROPPED_TEST_URL);
});
app.on('window-all-closed', () => app.quit());
