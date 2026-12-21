const { contextBridge, ipcRenderer } = require('electron');
let failNextList = false;
contextBridge.exposeInMainWorld(
  'rideFixture',
  Object.freeze({
    create: (header) => ipcRenderer.invoke('rides:create', header),
    append: (id, events) => ipcRenderer.invoke('rides:append', id, events),
    read: (id) => ipcRenderer.invoke('rides:read', id),
    list: () => {
      if (failNextList) {
        failNextList = false;
        return Promise.reject(
          new Error('Synthetic ride history refresh failed.'),
        );
      }
      return ipcRenderer.invoke('rides:list');
    },
    exportFit: (id) => ipcRenderer.invoke('rides:export-fit', id),
    failNextList: () => {
      failNextList = true;
    },
  }),
);
