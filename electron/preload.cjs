const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld(
  'dropped',
  Object.freeze({
    read: () => ipcRenderer.invoke('state:read'),
    write: (data) => ipcRenderer.invoke('state:write', data),
  }),
);
