import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { columns, slice, FIELDS, RECORD_BYTES, PACKET_BYTES } from '../js/setups/telemetry.js';

const still = () => readFileSync(new URL('./fixtures/replay-still.bin', import.meta.url));
// The records of the still fixture as separate copies, so a test can drop, repeat or change one.
const records = () => {
  const b = still();
  return Array.from({ length: b.length / RECORD_BYTES }, (_, i) => Uint8Array.from(b.subarray(i * RECORD_BYTES, (i + 1) * RECORD_BYTES)));
};
const join = recs => {
  const out = new Uint8Array(recs.length * RECORD_BYTES);
  recs.forEach((r, i) => out.set(r, i * RECORD_BYTES));
  return out;
};

test('columns reads the still fixture', () => {
  const c = columns(readFileSync(new URL('./fixtures/replay-still.bin', import.meta.url)));
  assert.equal(c.n, 450);
  assert.equal(c.packetId[1] - c.packetId[0], 1);
  assert.ok(Math.abs(c.step - 0.003) < 0.0002);
  assert.equal(c.t[0], 0);
  assert.ok(Math.abs(c.t[449] - 449 * c.step) < 1e-9);
  assert.ok(c.speedKmh[0] < 0.5);
  assert.equal(c.suspensionTravel.length, 1800);
  for (let w = 0; w < 4; w++) assert.ok(c.suspensionTravel[w] > 0.07 && c.suspensionTravel[w] < 0.1); // 80 to 94 mm at rest
  assert.ok(Math.abs(c.wheelLoad[0] + c.wheelLoad[1] + c.wheelLoad[2] + c.wheelLoad[3] - 10545) < 150); // about 1,075 kg
  assert.ok(Math.abs(c.wheelsPressure[0] - 28) < 0.5);
});

test('time comes from packet numbers: a lost packet leaves a gap, a late clock does not move t', () => {
  const recs = records();
  // Add 0.4 ms to the clock (int64 microseconds) of record 20.
  const dv = new DataView(recs[20].buffer);
  dv.setBigInt64(0, dv.getBigInt64(0, true) + 400n, true);
  recs.splice(10, 1);
  const c = columns(join(recs));
  assert.equal(c.n, 449);
  assert.ok(Math.abs((c.t[10] - c.t[9]) - 2 * c.step) < 1e-9);
  assert.ok(Math.abs(c.t[19] / c.step - 20) < 1e-9); // record 20 is now at index 19: still 20 packets in, whatever its clock says
  assert.ok(Math.abs(c.clock[19] - columns(still()).clock[20] - 0.0004) < 1e-9); // the late clock is kept as read
});

test('a repeated packet number is dropped', () => {
  const recs = records();
  recs[6] = recs[5]; // record 6 arrives as a second copy of record 5
  const c = columns(join(recs));
  assert.equal(c.n, 449);
  assert.equal(c.packetId[5] - c.packetId[4], 1);
  assert.equal(c.packetId[6] - c.packetId[5], 2); // the number 6 never arrived
});

test('a length that is not whole records throws RangeError', () => {
  assert.throws(() => columns(new Uint8Array(RECORD_BYTES + 1)), RangeError);
  assert.throws(() => columns(new ArrayBuffer(RECORD_BYTES - 8)), RangeError);
});

test('slice keeps the shape and restarts t at 0', () => {
  const c = columns(still());
  const s = slice(c, 100, 150);
  assert.equal(s.n, 50);
  assert.equal(s.t[0], 0);
  assert.ok(Math.abs(s.t[49] - 49 * c.step) < 1e-9);
  assert.equal(s.step, c.step);
  assert.equal(s.packetId[0], c.packetId[100]);
  assert.equal(s.clock[0], c.clock[100]);
  assert.equal(s.suspensionTravel.length, 200);
  assert.equal(s.suspensionTravel[0], c.suspensionTravel[400]);
  assert.equal(s.tyreContactPoint.length, 600);
  assert.equal(s.tyreContactPoint[0], c.tyreContactPoint[1200]);
  assert.ok(s.speedKmh instanceof Float32Array && s.gear instanceof Int32Array);
});

test('FIELDS is the spec table', () => {
  assert.equal(RECORD_BYTES, 808);
  assert.equal(PACKET_BYTES, 800);
  const at = (n, off, cnt = 1, type = 'f32') => assert.deepEqual(FIELDS[n], { at: off, type, n: cnt }, n);
  at('packetId', 0, 1, 'i32');
  at('gas', 4); at('brake', 8);
  at('gear', 16, 1, 'i32'); at('rpms', 20, 1, 'i32');
  at('steerAngle', 24); at('speedKmh', 28);
  at('velocity', 32, 3); at('accG', 44, 3);
  at('wheelLoad', 72, 4); at('wheelsPressure', 88, 4); at('wheelAngularSpeed', 104, 4);
  at('suspensionTravel', 184, 4);
  at('heading', 208); at('pitch', 212); at('roll', 216);
  at('localAngularVel', 296, 3); at('clutch', 364);
  at('tyreContactPoint', 420, 12); at('tyreContactNormal', 468, 12); at('tyreContactHeading', 516, 12);
  at('localVelocity', 568, 3);
  assert.equal(Object.keys(FIELDS).length, 22);
});
