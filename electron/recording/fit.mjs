import { FitBaseType, FitEncoder } from 'fit-file-parser/encoder';

const field = (number, baseType, size, value) => ({
  number,
  baseType,
  size,
  value,
});
const u32 = (number, value) =>
  field(number, FitBaseType.Uint32, 4, Math.round(value));
const u16 = (number, value) =>
  field(number, FitBaseType.Uint16, 2, Math.round(value));
const u8 = (number, value) =>
  field(number, FitBaseType.Uint8, 1, Math.round(value));
const enumeration = (number, value) =>
  field(number, FitBaseType.Enum, 1, value);
const timestamp = (number, at) =>
  u32(number, FitEncoder.toFitTimestamp(new Date(at)));

// Field IDs/scales follow fit-file-parser's MIT interoperability profile:
// file_id=0, session=18, lap=19, record=20, event=21, activity=34.
export async function encodeRideFit(store, id) {
  const first = await store.read(id);
  const encoder = new FitEncoder({
    protocolVersion: 0x20,
    profileVersion: 2180,
  });
  encoder.writeMessage(
    0,
    [enumeration(0, 4), u16(1, 255), u16(2, 1), timestamp(4, first.startedAt)],
    0,
  );
  function timer(at, type) {
    encoder.writeMessage(
      21,
      [timestamp(253, at), enumeration(0, 0), enumeration(1, type)],
      1,
    );
  }
  timer(first.startedAt, 0);
  let running = true;
  let records = 0;
  let lapCount = 0;
  function lap(interval, end) {
    const start = interval.startedAt ?? first.startedAt;
    const fields = [
      u16(254, lapCount),
      timestamp(253, end),
      timestamp(2, start),
      enumeration(0, 9),
      enumeration(1, 1),
      u32(7, end - start),
      u32(8, interval.activeMs),
      enumeration(25, 2),
      enumeration(39, 6),
    ];
    if (interval.power.mean !== null) fields.push(u16(19, interval.power.mean));
    encoder.writeMessage(19, fields, 3);
    lapCount++;
  }
  const summary = await store.visit(id, (event, previous, next) => {
    if (event.type === 'sample') {
      const fields = [timestamp(253, event.at)];
      if (event.power.status === 'fresh')
        fields.push(u16(7, event.power.value));
      if (event.cadence.status === 'fresh')
        fields.push(u8(4, event.cadence.value));
      if (event.heartRate.status === 'fresh')
        fields.push(u8(3, event.heartRate.value));
      encoder.writeMessage(20, fields, 2);
      records++;
    } else if (event.type === 'pause') {
      timer(event.at, 1);
      running = false;
    } else if (event.type === 'resume' || event.type === 'recover') {
      if (event.type === 'recover' && running)
        timer(previous.lastRecordedAt, 1);
      timer(event.at, 0);
      running = true;
    } else if (event.type === 'interval-end') {
      lap(next.intervals[event.index], event.at);
    } else if (event.type === 'finish' && running) {
      timer(event.at, 4);
      running = false;
    }
  });
  if (running) timer(summary.lastRecordedAt, 4);
  if (!records)
    encoder.writeMessage(20, [timestamp(253, summary.startedAt)], 2);
  const partial = summary.intervals[summary.intervalIndex];
  if (partial?.activeMs > 0) lap(partial, summary.lastRecordedAt);
  if (!lapCount) lap(summary.intervals[0], summary.lastRecordedAt);

  const session = [
    u16(254, 0),
    timestamp(253, summary.lastRecordedAt),
    timestamp(2, summary.startedAt),
    enumeration(0, 8),
    enumeration(1, 1),
    enumeration(5, 2),
    enumeration(6, 6),
    u32(7, summary.lastRecordedAt - summary.startedAt),
    u32(8, summary.activeMs),
    u16(25, 0),
    u16(26, lapCount),
  ];
  if (summary.power.mean !== null) session.push(u16(20, summary.power.mean));
  if (summary.cadence.mean !== null) session.push(u8(18, summary.cadence.mean));
  if (summary.heartRate.mean !== null)
    session.push(u8(16, summary.heartRate.mean));
  encoder.writeMessage(18, session, 4);
  encoder.writeMessage(
    34,
    [
      timestamp(253, summary.lastRecordedAt),
      u32(0, summary.activeMs),
      u16(1, 1),
      enumeration(2, 0),
      enumeration(3, 26),
      enumeration(4, 1),
    ],
    5,
  );
  return encoder.close();
}
