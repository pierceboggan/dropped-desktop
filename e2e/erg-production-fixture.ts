// Installed before the production renderer loads; never imported by application code.
export function installSyntheticErg() {
  const uuid = (id: number) =>
    `0000${id.toString(16)}-0000-1000-8000-00805f9b34fb`;
  const writes: number[][] = [];
  let held: number | null = null;
  let connections = 0;
  let cadence = 80;
  let telemetry = true;
  class Characteristic extends EventTarget {
    value = new DataView(new ArrayBuffer(0));
    properties = { read: true, notify: true, write: true, indicate: true };
    constructor(readonly uuid: string) {
      super();
    }
    async readValue() {
      return this.value;
    }
    async startNotifications() {
      return this;
    }
    async writeValueWithResponse(bytes: Uint8Array) {
      writes.push([...bytes]);
      if (held !== bytes[0]) this.packet(0x80, bytes[0], 1);
    }
    packet(...bytes: number[]) {
      this.value = new DataView(Uint8Array.from(bytes).buffer);
      this.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }
  const feature = new Characteristic(uuid(0x2acc));
  const range = new Characteristic(uuid(0x2ad8));
  const control = new Characteristic(uuid(0x2ad9));
  const status = new Characteristic(uuid(0x2ada));
  const bike = new Characteristic(uuid(0x2ad2));
  feature.packet(2, 0x40, 0, 0, 8, 0, 0, 0);
  range.packet(0, 0, 0xd0, 7, 1, 0);
  class Device extends EventTarget {
    id = 'erg-synthetic';
    name = 'Simulated FTMS KICKR';
    gatt = {
      connected: false,
      connect: async () => {
        connections++;
        this.gatt.connected = true;
        return this.gatt;
      },
      disconnect: () => {
        this.gatt.connected = false;
        this.dispatchEvent(new Event('gattserverdisconnected'));
      },
      getPrimaryServices: async () => [
        {
          uuid: uuid(0x1826),
          getCharacteristics: async () => [
            feature,
            range,
            control,
            status,
            bike,
          ],
        },
      ],
    };
  }
  const device = new Device();
  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: {
      getAvailability: async () => true,
      requestDevice: async () => {
        const selected = await window.testRequestBluetooth([
          { deviceId: device.id, deviceName: device.name },
        ]);
        if (selected !== device.id)
          throw new DOMException('Cancelled', 'NotFoundError');
        return device;
      },
    },
  });
  window.ergGatt = {
    writes,
    connections: () => connections,
    hold: (opcode) => {
      held = opcode;
    },
    drop: () => device.gatt.disconnect(),
    respond: (opcode, result) => control.packet(0x80, opcode, result),
    cadence: (value) => {
      cadence = value;
    },
    freeze: () => {
      telemetry = false;
    },
  };
  setInterval(() => {
    if (device.gatt.connected && telemetry)
      bike.packet(0x45, 0, (cadence * 2) & 0xff, (cadence * 2) >> 8, 100, 0);
  }, 250);
}

declare global {
  interface Window {
    ergGatt: {
      writes: number[][];
      connections(): number;
      hold(opcode: number | null): void;
      drop(): void;
      respond(opcode: number, result: number): void;
      cadence(value: number): void;
      freeze(): void;
    };
  }
}
