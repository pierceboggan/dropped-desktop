const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld(
  'dropped',
  Object.freeze({
    read: () => ipcRenderer.invoke('state:read'),
    write: (data) => ipcRenderer.invoke('state:write', data),
    rides: Object.freeze({
      create: (header) => ipcRenderer.invoke('rides:create', header),
      append: (id, events) => ipcRenderer.invoke('rides:append', id, events),
      list: () => ipcRenderer.invoke('rides:list'),
      read: (id) => ipcRenderer.invoke('rides:read', id),
      exportFit: (id) => ipcRenderer.invoke('rides:export-fit', id),
      stravaEnabled: () => ipcRenderer.invoke('rides:strava-enabled'),
      uploadStrava: (id) => ipcRenderer.invoke('rides:upload-strava', id),
    }),
    bluetooth: Object.freeze({
      begin: () => ipcRenderer.invoke('bluetooth:begin'),
      choose: (id, deviceId) =>
        ipcRenderer.invoke('bluetooth:choose', id, deviceId),
      end: (id) => ipcRenderer.invoke('bluetooth:end', id),
      onDevices: (listener) => {
        const receive = (_event, update) => listener(update);
        ipcRenderer.on('bluetooth:devices', receive);
        return () => ipcRenderer.removeListener('bluetooth:devices', receive);
      },
    }),
  }),
);
