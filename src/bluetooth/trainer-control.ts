import { readPowerRange, MAX_ERG_WATTS, type FtmsPort } from '../trainer/ftms';
import { gattUuid, UUID } from './protocol';

export const FTMS_DISCOVERY_TIMEOUT_MS = 5000;
const FEATURE = 0x2acc;
const POWER_RANGE = 0x2ad8;
const CONTROL_POINT = 0x2ad9;
const STATUS = 0x2ada;

type Binding = {
  id: object;
  isCurrent(): boolean;
  onInvalidated(listener: () => void): () => void;
  release(): void;
  retire(): void;
};

function copy(value: DataView) {
  return new DataView(
    Uint8Array.from(
      new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
    ).buffer,
  );
}

function deliver<T>(listeners: Set<(value: T) => void>, value: T) {
  for (const listener of listeners) {
    try {
      listener(value);
    } catch (error) {
      console.error('Trainer control listener failed:', error);
    }
  }
}

/** Called only by DeviceController with its already-connected selected trainer. */
export async function openFtmsPort(
  server: BluetoothRemoteGATTServer,
  binding: Binding,
): Promise<FtmsPort> {
  let active = true;
  let writing = false;
  const controlListeners = new Set<(value: DataView) => void>();
  const statusListeners = new Set<(value: DataView) => void>();
  const invalidationListeners = new Set<() => void>();
  const cleanup: (() => void)[] = [];
  let rejectDiscovery!: (error: Error) => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    rejectDiscovery = reject;
  });
  const current = () => active && binding.isCurrent() && server.connected;
  const check = () => {
    if (!current())
      throw new Error(
        'The selected trainer connection changed. Reconnect before using ERG.',
      );
  };
  const close = () => {
    if (!active) return;
    active = false;
    if (writing) binding.retire();
    for (const remove of cleanup.splice(0)) {
      try {
        remove();
      } catch (error) {
        console.error('Trainer control listener cleanup failed:', error);
      }
    }
    deliver(invalidationListeners, undefined);
    binding.release();
    controlListeners.clear();
    statusListeners.clear();
    invalidationListeners.clear();
    rejectDiscovery(new Error('Trainer control discovery was cancelled.'));
  };
  const retire = () => {
    binding.retire();
    close();
  };
  cleanup.push(binding.onInvalidated(close));
  const timer = setTimeout(() => {
    rejectDiscovery(
      new Error(
        'Trainer control discovery timed out. Reconnect before using ERG.',
      ),
    );
    retire();
  }, FTMS_DISCOVERY_TIMEOUT_MS);

  try {
    const discover = async (): Promise<FtmsPort> => {
      check();
      const services = await server.getPrimaryServices();
      check();
      const service = services.find(
        (item) => item.uuid === gattUuid(UUID.fitnessMachine),
      );
      if (!service)
        throw new Error('The selected trainer has no standard FTMS service.');
      const characteristics = await service.getCharacteristics();
      check();
      const find = (uuid: number) =>
        characteristics.find((item) => item.uuid === gattUuid(uuid));
      const feature = find(FEATURE);
      const range = find(POWER_RANGE);
      const control = find(CONTROL_POINT);
      const status = find(STATUS);
      if (
        !find(UUID.indoorBike)?.properties.notify ||
        !feature?.properties.read ||
        !range?.properties.read ||
        !control?.properties.write ||
        !control.properties.indicate ||
        !status?.properties.notify
      )
        throw new Error(
          'ERG requires FTMS Indoor Bike Data, readable feature/power range, a write-with-response and indicating control point, and notifying status.',
        );
      const featureValue = copy(await feature.readValue());
      check();
      const rangeValue = copy(await range.readValue());
      check();
      const limits = readPowerRange(featureValue, rangeValue);
      if (limits.min > 50 || limits.step > 25)
        throw new Error(
          'The selected trainer cannot support the conservative ERG ramp.',
        );

      for (const [characteristic, listeners] of [
        [status, statusListeners],
        [control, controlListeners],
      ] as const) {
        const receive = () => {
          if (!current()) return;
          // Missing values reach the protocol as malformed packets rather than stale data.
          const value = characteristic.value
            ? copy(characteristic.value)
            : new DataView(new ArrayBuffer(0));
          deliver(listeners, value);
        };
        characteristic.addEventListener('characteristicvaluechanged', receive);
        cleanup.push(() =>
          characteristic.removeEventListener(
            'characteristicvaluechanged',
            receive,
          ),
        );
        await characteristic.startNotifications();
        check();
      }

      const subscribe = <T>(
        listeners: Set<(value: T) => void>,
        listener: (value: T) => void,
      ) => {
        check();
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      };
      return {
        id: binding.id,
        get feature() {
          return copy(featureValue);
        },
        get powerRange() {
          return copy(rangeValue);
        },
        isCurrent: current,
        onControl: (listener) => subscribe(controlListeners, listener),
        onStatus: (listener) => subscribe(statusListeners, listener),
        onInvalidated: (listener) => subscribe(invalidationListeners, listener),
        close,
        retire,
        writeControl(value) {
          check();
          if (writing)
            throw new Error('A trainer control write is already pending.');
          if (!controlListeners.size || !statusListeners.size)
            throw new Error(
              'Trainer control requires active response and status listeners.',
            );
          const bytes = Uint8Array.from(value);
          const opcode = bytes[0];
          if (opcode === 0x05 && bytes.length === 3) {
            const watts = new DataView(bytes.buffer).getInt16(1, true);
            if (
              watts < Math.max(1, limits.min) ||
              watts > Math.min(limits.max, MAX_ERG_WATTS) ||
              (watts - limits.min) % limits.step !== 0
            )
              throw new Error(
                'Power command is outside the validated trainer range.',
              );
          } else if (
            bytes.length !== 1 ||
            ![0x00, 0x01, 0x07].includes(opcode)
          ) {
            throw new Error(
              'Only validated ERG control commands are permitted.',
            );
          }
          writing = true;
          try {
            // Submit synchronously; the channel installed response tracking before this call.
            const write = control.writeValueWithResponse(bytes);
            return Promise.resolve(write)
              .then(
                () => {
                  check();
                },
                (error: unknown) => {
                  retire();
                  throw error;
                },
              )
              .finally(() => {
                writing = false;
              });
          } catch (error) {
            writing = false;
            retire();
            throw error;
          }
        },
      };
    };
    return await Promise.race([discover(), cancelled]);
  } catch (error) {
    // Unfinished browser GATT work cannot be cancelled. A new attempt needs reconnect.
    retire();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
