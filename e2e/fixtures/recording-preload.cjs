const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld(
  'rideFixture',
  Object.freeze({
    create: (header) => ipcRenderer.invoke('rides:create', header),
    append: (id, events) => ipcRenderer.invoke('rides:append', id, events),
    read: (id) => ipcRenderer.invoke('rides:read', id),
    list: () => ipcRenderer.invoke('rides:list'),
    exportFit: (id) => ipcRenderer.invoke('rides:export-fit', id),
    stravaEnabled: () => ipcRenderer.invoke('rides:strava-enabled'),
    uploadStrava: (id) => ipcRenderer.invoke('rides:upload-strava', id),
  }),
);
