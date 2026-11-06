const { randomUUID } = require('node:crypto');

// Electron 39 gates Bluetooth through select-bluetooth-device, independently
// of the generic permission handlers. Never let its default select-first run.
function createBluetoothChooser(send, timeoutMs = 30_000) {
  let pending;
  function finish(id, deviceId = '') {
    if (!pending || pending.id !== id) return false;
    const request = pending;
    pending = undefined;
    clearTimeout(request.timer);
    request.callback?.(deviceId);
    send({ requestId: id, devices: [], closed: true });
    return true;
  }
  return {
    begin() {
      if (pending) throw new Error('A Bluetooth search is already open.');
      const id = randomUUID();
      pending = {
        id,
        devices: new Set(),
        timer: setTimeout(() => finish(id), timeoutMs),
      };
      return id;
    },
    update(event, devices, callback, trusted) {
      event.preventDefault();
      if (!trusted || !pending) {
        callback('');
        return;
      }
      const list = devices
        .filter(
          (device) =>
            typeof device.deviceId === 'string' &&
            device.deviceId.length > 0 &&
            device.deviceId.length <= 256,
        )
        .slice(0, 60)
        .map((device, index) => ({
          id: device.deviceId,
          name:
            typeof device.deviceName === 'string' && device.deviceName.trim()
              ? device.deviceName
                  .replace(/[\u0000-\u001f\u007f]/g, '')
                  .slice(0, 100)
              : `Unnamed device ${index + 1}`,
        }));
      pending.devices = new Set(list.map((device) => device.id));
      pending.callback = callback;
      send({ requestId: pending.id, devices: list, closed: false });
    },
    choose(id, deviceId) {
      if (
        typeof id !== 'string' ||
        id.length > 64 ||
        !pending ||
        pending.id !== id ||
        (deviceId !== null &&
          (typeof deviceId !== 'string' ||
            !pending.devices.has(deviceId) ||
            !pending.callback))
      )
        throw new Error(
          'Bluetooth selection expired or is invalid. Search again.',
        );
      return finish(id, deviceId ?? '');
    },
    end(id) {
      if (typeof id !== 'string' || id.length > 64)
        throw new Error('Invalid Bluetooth request.');
      return finish(id);
    },
    cancel() {
      if (pending) finish(pending.id);
    },
  };
}

module.exports = { createBluetoothChooser };
