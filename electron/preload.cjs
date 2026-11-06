const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld(
  'dropped',
  Object.freeze({
    read: () => ipcRenderer.invoke('state:read'),
    write: (data) => ipcRenderer.invoke('state:write', data),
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
