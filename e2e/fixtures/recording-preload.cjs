const { contextBridge, ipcRenderer } = require('electron');
let failNextList = false;
let nextListWorkoutName;
contextBridge.exposeInMainWorld(
  'rideFixture',
  Object.freeze({
    create: (header) => ipcRenderer.invoke('rides:create', header),
    append: (id, events) => ipcRenderer.invoke('rides:append', id, events),
    read: (id) => ipcRenderer.invoke('rides:read', id),
    list: async () => {
      if (failNextList) {
        failNextList = false;
        return Promise.reject(
          new Error('Synthetic ride history refresh failed.'),
        );
      }
      const list = await ipcRenderer.invoke('rides:list');
      if (nextListWorkoutName === undefined) return list;
      const workoutName = nextListWorkoutName;
      nextListWorkoutName = undefined;
      return {
        ...list,
        rides: list.rides.map((ride) => ({
          ...ride,
          prescription: {
            ...ride.prescription,
            workout: { ...ride.prescription.workout, name: workoutName },
          },
        })),
      };
    },
    exportFit: (id) => ipcRenderer.invoke('rides:export-fit', id),
    stravaEnabled: () => ipcRenderer.invoke('rides:strava-enabled'),
    uploadStrava: (id) => ipcRenderer.invoke('rides:upload-strava', id),
    failNextList: () => {
      failNextList = true;
    },
    setNextListWorkoutName: (name) => {
      nextListWorkoutName = name;
    },
  }),
);
