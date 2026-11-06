import {
  DeviceController,
  type BluetoothBridge,
} from '../../src/bluetooth/controller';
import { gattUuid } from '../../src/bluetooth/protocol';

// Injected only into this fixture's DeviceController. No real Bluetooth API is used.
export function simulatedGatt() {
  const writes: number[][] = [];
  let autoRespond = true;
  let connectCount = 0;
  class Characteristic extends EventTarget {
    value = new DataView(new ArrayBuffer(0));
    properties = { notify: true, indicate: true, read: true, write: true };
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
      if (autoRespond) this.packet(0x80, bytes[0], 1);
    }
    packet(...bytes: number[]) {
      this.value = new DataView(Uint8Array.from(bytes).buffer);
      this.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }
  const feature = new Characteristic(gattUuid(0x2acc));
  const range = new Characteristic(gattUuid(0x2ad8));
  const control = new Characteristic(gattUuid(0x2ad9));
  const status = new Characteristic(gattUuid(0x2ada));
  const bike = new Characteristic(gattUuid(0x2ad2));
  feature.packet(2, 0x40, 0, 0, 8, 0, 0, 0);
  range.packet(0, 0, 0xd0, 7, 1, 0);
  class Device extends EventTarget {
    id = 'erg-fixture';
    name = 'Simulated FTMS trainer';
    gatt = {
      connected: false,
      connect: async () => {
        connectCount++;
        this.gatt.connected = true;
        return this.gatt;
      },
      disconnect: () => {
        this.gatt.connected = false;
        this.dispatchEvent(new Event('gattserverdisconnected'));
      },
      getPrimaryServices: async () => [
        {
          uuid: gattUuid(0x1826),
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
  const bluetooth = {
    getAvailability: async () => true,
    requestDevice: async () => device,
  };
  const bridge: BluetoothBridge = {
    begin: async () => 'synthetic-selection',
    choose: async () => true,
    end: async () => true,
    onDevices: () => () => {},
  };
  const devices = new DeviceController(
    bluetooth as unknown as Bluetooth,
    bridge,
  );
  return {
    devices,
    writes,
    connect: () => devices.connect('trainer'),
    disconnect: () => devices.disconnect('trainer'),
    connections: () => connectCount,
    connected: () => device.gatt.connected,
    hold: () => {
      autoRespond = false;
    },
    resumeResponses: () => {
      autoRespond = true;
    },
    telemetry: () => bike.packet(0x45, 0, 160, 0, 100, 0),
    respond: (opcode: number, result = 1) =>
      control.packet(0x80, opcode, result),
    loseControl: () => status.packet(0xff),
  };
}
