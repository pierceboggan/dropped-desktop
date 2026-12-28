const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  protocol,
  net,
  session,
  nativeImage,
  dialog,
  shell,
} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createBluetoothChooser } = require('./bluetooth.cjs');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'dropped',
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

const developmentURL = process.env.DROPPED_DEV_URL;
if (developmentURL && developmentURL !== 'http://127.0.0.1:5173') {
  throw new Error('DROPPED_DEV_URL must be the local development server.');
}
if (process.env.DROPPED_DATA_DIR)
  app.setPath('userData', path.resolve(process.env.DROPPED_DATA_DIR));
const backgroundTests =
  Boolean(process.env.DROPPED_DATA_DIR) &&
  process.env.DROPPED_BACKGROUND_TESTS === '1';
app.setName('Dropped');
let window;
let createWindow;
let writeQueue = Promise.resolve();

function trustedSender(event) {
  const url = event.senderFrame?.url;
  return (
    event.sender === window?.webContents &&
    event.senderFrame === window?.webContents.mainFrame &&
    (developmentURL
      ? url?.startsWith(`${developmentURL}/`)
      : url?.startsWith('dropped://app/'))
  );
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window) {
      createWindow?.();
      return;
    }
    if (window.isMinimized()) window.restore();
    if (backgroundTests) {
      window.showInactive();
    } else {
      window.show();
      window.focus();
    }
  });

  app.whenReady().then(async () => {
    const iconPath = path.join(
      app.isPackaged
        ? process.resourcesPath
        : path.join(__dirname, '..', 'assets'),
      'icons',
      process.platform === 'win32' ? 'icon.ico' : 'icon.png',
    );
    const icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) throw new Error(`Unable to load app icon: ${iconPath}`);
    if (process.platform === 'darwin' && !app.isPackaged)
      app.dock.setIcon(icon);
    if (process.platform === 'win32')
      app.setAppUserModelId('com.dropped.desktop');

    protocol.handle('dropped', (request) => {
      const url = new URL(request.url);
      if (url.hostname !== 'app')
        return new Response('Not found', { status: 404 });
      const root = path.join(__dirname, '..', 'dist');
      const requested = decodeURIComponent(url.pathname);
      const file = path.resolve(
        root,
        `.${requested === '/' ? '/index.html' : requested}`,
      );
      if (!file.startsWith(`${root}${path.sep}`))
        return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(file).href);
    });
    session.defaultSession.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false),
    );
    session.defaultSession.setPermissionCheckHandler(() => false);

    const bluetooth = createBluetoothChooser((update) => {
      if (window && !window.webContents.isDestroyed())
        window.webContents.send('bluetooth:devices', update);
    });
    for (const [channel, handler] of [
      ['bluetooth:begin', () => bluetooth.begin()],
      ['bluetooth:choose', (id, deviceId) => bluetooth.choose(id, deviceId)],
      ['bluetooth:end', (id) => bluetooth.end(id)],
    ]) {
      ipcMain.handle(channel, (event, ...args) => {
        if (!trustedSender(event)) throw new Error('Untrusted request.');
        return handler(...args);
      });
    }

    const statePath = path.join(app.getPath('userData'), 'rider-state.json');
    ipcMain.handle('state:read', async (event) => {
      if (!trustedSender(event)) throw new Error('Untrusted request.');
      try {
        return await fs.readFile(statePath, 'utf8');
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw new Error(`Unable to read rider data: ${error.message}`);
      }
    });
    ipcMain.handle('state:write', async (event, data) => {
      if (!trustedSender(event)) throw new Error('Untrusted request.');
      if (typeof data !== 'string' || Buffer.byteLength(data) > 2_000_000) {
        throw new Error('Invalid rider data.');
      }
      const parsed = JSON.parse(data);
      if (
        parsed?.version !== 2 ||
        !parsed.profile ||
        ![
          parsed.sessions,
          parsed.personalWorkouts,
          parsed.favoriteWorkoutIds,
          parsed.trainingPlans,
          parsed.effortFeedback,
          parsed.adaptationReceipts,
        ].every(Array.isArray)
      ) {
        throw new Error('Unsupported rider data.');
      }
      const write = writeQueue.then(async () => {
        await fs.mkdir(path.dirname(statePath), {
          recursive: true,
          mode: 0o700,
        });
        const temporary = `${statePath}.tmp`;
        const handle = await fs.open(temporary, 'w', 0o600);
        try {
          await handle.writeFile(data, 'utf8');
          await handle.sync();
        } finally {
          await handle.close();
        }
        await fs.rename(temporary, statePath);
        if (process.platform !== 'win32') {
          const directory = await fs.open(path.dirname(statePath), 'r');
          try {
            await directory.sync();
          } finally {
            await directory.close();
          }
        }
      });
      writeQueue = write.catch((error) =>
        console.error('Rider data write failed:', error.message),
      );
      await write;
    });

    const { registerRideIPC } = await import('./recording/ipc.mjs');
    const { createStravaExport } = await import('./recording/strava.mjs');
    registerRideIPC({
      ipcMain,
      dialog,
      trustedSender,
      getWindow: () => window,
      userData: app.getPath('userData'),
      strava: createStravaExport({
        enabled: process.env.DROPPED_STRAVA_EXPORT === '1',
        clientId: process.env.DROPPED_STRAVA_CLIENT_ID,
        clientSecret: process.env.DROPPED_STRAVA_CLIENT_SECRET,
        tokenPath: path.join(app.getPath('userData'), 'strava-auth.json'),
        openExternal: (url) => shell.openExternal(url),
      }),
    });

    createWindow = () => {
      window = new BrowserWindow({
        show: !backgroundTests,
        width: 1440,
        height: 960,
        minWidth: 900,
        minHeight: 650,
        title: 'Dropped',
        icon,
        backgroundColor: '#f7f8fa',
        titleBarStyle: 'hiddenInset',
        trafficLightPosition: { x: 20, y: 20 },
        webPreferences: {
          preload: path.join(__dirname, 'preload.cjs'),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
        },
      });
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on(
        'select-bluetooth-device',
        (event, devices, callback) =>
          bluetooth.update(
            event,
            devices,
            callback,
            trustedSender({
              sender: window.webContents,
              senderFrame: window.webContents.mainFrame,
            }),
          ),
      );
      window.webContents.on('will-navigate', (event) => {
        bluetooth.cancel();
        event.preventDefault();
      });
      window.webContents.on(
        'did-start-navigation',
        (_event, _url, inPlace, isMainFrame) => {
          if (isMainFrame && !inPlace) bluetooth.cancel();
        },
      );
      window.webContents.on('render-process-gone', () => bluetooth.cancel());
      window.on('close', () => bluetooth.cancel());
      window.loadURL(developmentURL || 'dropped://app/');
      window.on('closed', () => {
        window = undefined;
      });
    };
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
        { role: 'editMenu' },
        {
          label: 'View',
          submenu: [
            { role: 'reload' },
            { role: 'resetZoom' },
            { role: 'zoomIn' },
            { role: 'zoomOut' },
            { role: 'togglefullscreen' },
          ],
        },
        { role: 'windowMenu' },
      ]),
    );
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
