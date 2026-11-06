// Installed by Playwright before renderer startup. Never imported by the app.
export function installSyntheticBluetooth() {
  const uuid = (id: number) =>
    `0000${id.toString(16)}-0000-1000-8000-00805f9b34fb`;
  const writes: string[] = [];
  class Characteristic extends EventTarget {
    value?: DataView;
    properties = { notify: true };
    constructor(readonly uuid: string) {
      super();
    }
    async startNotifications() {
      return this;
    }
    async stopNotifications() {
      return this;
    }
    async writeValue() {
      writes.push(this.uuid);
      throw new Error('Control write forbidden in simulation');
    }
    async writeValueWithResponse() {
      return this.writeValue();
    }
    async writeValueWithoutResponse() {
      return this.writeValue();
    }
    send(bytes: number[]) {
      this.value = new DataView(Uint8Array.from(bytes).buffer);
      this.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }
  class Device extends EventTarget {
    gatt = {
      connected: false,
      connect: async () => {
        if (window.testBluetooth.mode === 'busy')
          throw new DOMException('', 'NetworkError');
        this.gatt.connected = true;
        return this.gatt;
      },
      disconnect: () => {
        this.gatt.connected = false;
        this.dispatchEvent(new Event('gattserverdisconnected'));
      },
      getPrimaryServices: async () =>
        window.testBluetooth.mode === 'unsupported' ? [] : this.services,
    };
    constructor(
      readonly id: string,
      readonly name: string,
      readonly services: {
        uuid: string;
        getCharacteristics(): Promise<Characteristic[]>;
      }[],
    ) {
      super();
    }
  }
  const cp = new Characteristic(uuid(0x2a63));
  const csc = new Characteristic(uuid(0x2a5b));
  const hr = new Characteristic(uuid(0x2a37));
  const watch = new Characteristic(uuid(0x2a37));
  const ftms = new Characteristic(uuid(0x2ad2));
  const service = (id: number, characteristic: Characteristic) => ({
    uuid: uuid(id),
    getCharacteristics: async () => [characteristic],
  });
  const devices = [
    new Device('trainer', 'Simulated KICKR', [
      service(0x1818, cp),
      service(0x1816, csc),
    ]),
    new Device('strap', 'Simulated Garmin HRM', [service(0x180d, hr)]),
    new Device('watch', 'Simulated Fenix 7S', [service(0x180d, watch)]),
    new Device('ftms', 'Simulated FTMS trainer', [service(0x1826, ftms)]),
  ];
  const channels = { cp, csc, hr, watch, ftms };
  window.testBluetooth = {
    mode: 'normal',
    available: true,
    writes,
    send: (channel, bytes) => channels[channel].send(bytes),
    drop: (id) => devices.find((device) => device.id === id)!.gatt.disconnect(),
    connected: () =>
      devices
        .filter((device) => device.gatt.connected)
        .map((device) => device.id),
  };
  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: {
      getAvailability: async () => window.testBluetooth.available,
      requestDevice: async (options: RequestDeviceOptions) => {
        if (window.testBluetooth.mode === 'denied')
          throw new DOMException('', 'NotAllowedError');
        const isHR =
          'filters' in options &&
          options.filters?.some((filter) => filter.services?.includes(0x180d));
        const list =
          window.testBluetooth.mode === 'empty'
            ? []
            : devices.filter((device) =>
                isHR
                  ? ['strap', 'watch'].includes(device.id)
                  : ['trainer', 'ftms'].includes(device.id),
              );
        const id = await window.testRequestBluetooth(
          list.map((device) => ({
            deviceId: device.id,
            deviceName: device.name,
          })),
        );
        const device = list.find((item) => item.id === id);
        if (!device) throw new DOMException('', 'NotFoundError');
        return device;
      },
    },
  });
}
declare global {
  interface Window {
    testRequestBluetooth(
      devices: { deviceId: string; deviceName: string }[],
    ): Promise<string>;
    testBluetooth: {
      mode: 'normal' | 'denied' | 'busy' | 'empty' | 'unsupported';
      available: boolean;
      writes: string[];
      send(
        channel: 'cp' | 'csc' | 'hr' | 'watch' | 'ftms',
        bytes: number[],
      ): void;
      drop(id: string): void;
      connected(): string[];
    };
  }
}
