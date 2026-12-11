import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { columns, slice, join, staticNames, drives, driveLine, noDriveText, marks, ground, gearText, playStep, playKey, travel, wheelStates, mapLine, mapAround, zoomSpan, followSpan, panSpan, gAt, ggPoints, ggSpan, ggScale, ggClamp, slideAt, slidePoints, slideScale, slideRing, isSlid, sidewaysScore, driveLengthM, distanceText, slides, slideBlock, mapSlides, keyForReplay, typingIn, mapKinds, mapZoom, mapReach, mapPick, mapPan, dragSpan, wheelTurns, speedStep, MAP_MIN_RADIUS_M,
  ggPieceStarts, travelTimes, travelDotUnit, travelDots, pileOffsets, FIELDS, RECORD_BYTES, PACKET_BYTES, crossCurve } from '../js/setups/telemetry.js';
import { levelFrame } from '../js/setups/replay.js';

const still = () => readFileSync(new URL('./fixtures/replay-still.bin', import.meta.url));
// The records of the still fixture as separate copies, so a test can drop, repeat or change one.
const records = () => {
  const b = still();
  return Array.from({ length: b.length / RECORD_BYTES }, (_, i) => Uint8Array.from(b.subarray(i * RECORD_BYTES, (i + 1) * RECORD_BYTES)));
};
const glue = recs => {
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
  const c = columns(glue(recs));
  assert.equal(c.n, 449);
  assert.ok(Math.abs((c.t[10] - c.t[9]) - 2 * c.step) < 1e-9);
  assert.ok(Math.abs(c.t[19] / c.step - 20) < 1e-9); // record 20 is now at index 19: still 20 packets in, whatever its clock says
  assert.ok(Math.abs(c.clock[19] - columns(still()).clock[20] - 0.0004) < 1e-9); // the late clock is kept as read
});

test('a repeated packet number is dropped', () => {
  const recs = records();
  recs[6] = recs[5]; // record 6 arrives as a second copy of record 5
  const c = columns(glue(recs));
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

// ------------------------------------------------------------------ the stage names

const CAR = 'Lancia Stratos HF', GREECE = 'Greece Loutraki - Aghii Theodori', ALSACE = 'Alsace Obersteigen';
/** The first 200 bytes of a static page: car at byte 68, stage at 134 (UTF-16, ended by a zero), 0x55 elsewhere. */
const staticBytes = (car, track) => {
  const b = new Uint8Array(200).fill(0x55);
  const put = (s, at) => {
    for (let k = 0; k < s.length; k++) { b[at + 2 * k] = s.charCodeAt(k) & 255; b[at + 2 * k + 1] = s.charCodeAt(k) >> 8; }
    b[at + 2 * s.length] = 0; b[at + 2 * s.length + 1] = 0;
  };
  put(car, 68); put(track, 134);
  return b;
};

test('staticNames reads car and stage', () => {
  assert.deepEqual(staticNames(staticBytes(CAR, GREECE)), { carModel: CAR, track: GREECE });
  assert.deepEqual(staticNames(staticBytes(CAR, ALSACE).buffer), { carModel: CAR, track: ALSACE });
});

// ------------------------------------------------------------------ drives

// A stretch as the app's index gives it, with a made-up overview: records 3 ms apart, every 100th
// of them sampled (the first is), the car running along `dir` from `at` at the sampled speed.
const REC_US = 3000, EVERY = 100, SAMPLE_S = EVERY * REC_US / 1e6;
function stretch({ id, records, first, packet = 1000, at = [0, 0, 0], dir = [1, 0, 0], speed = 72, track = GREECE, jump = null }) {
  const n = Math.ceil(records / EVERY);
  const ov = { n, step: SAMPLE_S, t: new Float64Array(n), clock: new Float64Array(n), packetId: new Int32Array(n),
    speedKmh: new Float32Array(n), tyreContactPoint: new Float32Array(n * 12) };
  const p = [...at];
  for (let k = 0; k < n; k++) {
    if (k) for (let q = 0; q < 3; q++) p[q] += dir[q] * ov.speedKmh[k - 1] / 3.6 * SAMPLE_S;
    if (jump && k === jump.at) for (let q = 0; q < 3; q++) p[q] += jump.by[q];
    ov.t[k] = k * SAMPLE_S;
    ov.clock[k] = (first + k * EVERY * REC_US) / 1e6;
    ov.packetId[k] = packet + k * EVERY;
    ov.speedKmh[k] = typeof speed === 'function' ? speed(k) : speed;
    for (let w = 0; w < 4; w++) for (let q = 0; q < 3; q++) ov.tyreContactPoint[k * 12 + w * 3 + q] = p[q];
  }
  return { id, firstTime: first, lastTime: first + (records - 1) * REC_US, records, startedAt: '2026-12-07T13:30:00Z',
    static: Buffer.from(staticBytes(CAR, track)).toString('base64'), overview: ov, dir };
}
/** Where the car of a stretch really is at its last record: its last sample moved on at that sample's speed. */
const endOf = s => {
  const ov = s.overview, k = ov.n - 1, d = ov.speedKmh[k] / 3.6 * (s.lastTime / 1e6 - ov.clock[k]);
  return [0, 1, 2].map(q => ov.tyreContactPoint[k * 12 + q] + s.dir[q] * d);
};
const lastPacket = s => s.overview.packetId[s.overview.n - 1] + (s.records - 1) % EVERY;
const on = (p, m, dir = [1, 0, 0]) => p.map((v, q) => v + dir[q] * m);
const CLOCK_NOW = Date.UTC(2026, 11, 7, 13, 40, 0);
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not ${b}`);
const ids = d => d.parts.map(p => p.stretch);

test('one stretch, one drive: start time, seconds, km', () => {
  const s = stretch({ id: 7, records: 20001, first: 5e6, speed: 72 }); // 60 s at 72 km/h
  const now = s.lastTime + 90e6;
  const list = drives([s], false, now, CLOCK_NOW);
  assert.equal(list.length, 1);
  const d = list[0];
  assert.deepEqual(d.parts, [{ stretch: 7, from: s.firstTime, to: s.lastTime }]);
  assert.equal(d.carModel, CAR);
  assert.equal(d.track, GREECE);
  assert.ok(d.started instanceof Date);
  assert.equal(d.started.getTime(), CLOCK_NOW - (now - s.firstTime) / 1000);
  near(d.seconds, 60, 1e-9, 'seconds');
  near(d.km, 1.2, 1e-6, 'km');
  assert.equal(d.live, false);
});

test('a pause joins: the second stretch starts 11,811 packet numbers later and 0.05 m on', () => {
  const a = stretch({ id: 1, records: 2001, first: 1e6, packet: 100, speed: 60 }); // 6 s
  const b = stretch({ id: 2, records: 3001, first: a.lastTime + 15e6, packet: lastPacket(a) + 11811, at: on(endOf(a), 0.05), speed: 60 }); // 9 s
  const list = drives([a, b], false, b.lastTime, CLOCK_NOW);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].parts, [{ stretch: 1, from: a.firstTime, to: a.lastTime }, { stretch: 2, from: b.firstTime, to: b.lastTime }]);
  near(list[0].seconds, 15, 1e-9, 'seconds');
  near(list[0].km, 0.25, 1e-6, 'km');
  assert.equal(list[0].started.getTime(), CLOCK_NOW - (b.lastTime - a.firstTime) / 1000);
});

test('a pause joins at speed: the first stretch ends 60 records after its last overview sample at 120 km/h', () => {
  const a = stretch({ id: 1, records: 2061, first: 1e6, speed: 120 });
  const b = stretch({ id: 2, records: 3001, first: a.lastTime + 4e6, packet: lastPacket(a) + 3000, at: on(endOf(a), 0.05), speed: 120 });
  const last = a.overview.n - 1;
  near(Math.abs(b.overview.tyreContactPoint[0] - a.overview.tyreContactPoint[last * 12]), 6.05, 1e-3, 'from the last sample'); // more than 5 m
  const list = drives([a, b], false, b.lastTime, CLOCK_NOW);
  assert.equal(list.length, 1);
  assert.deepEqual(ids(list[0]), [1, 2]);
});

test('a restart cuts: the next stretch starts 962 m away at speed 0', () => {
  const a = stretch({ id: 1, records: 3001, first: 1e6, speed: 60 });
  const b = stretch({ id: 2, records: 3001, first: a.lastTime + 2e6, packet: lastPacket(a) + 500, at: on(endOf(a), -962), speed: k => (k ? 40 : 0) });
  const list = drives([a, b], false, b.lastTime, CLOCK_NOW);
  assert.deepEqual(list.map(ids), [[2], [1]]);
});

test('the few packets between a pause and a restart join the drive before them and the restart still cuts', () => {
  const a = stretch({ id: 4, records: 5312, first: 1e6, speed: 50 });
  const b = stretch({ id: 5, records: 11, first: a.lastTime + 20e6, packet: lastPacket(a) + 2400, at: on(endOf(a), 0.03), speed: 50 });
  const c = stretch({ id: 6, records: 15536, first: b.lastTime + 400e3, packet: lastPacket(b) + 100, at: on(endOf(b), -962), speed: k => (k ? 40 : 0) });
  const list = drives([a, b, c], false, c.lastTime, CLOCK_NOW);
  assert.deepEqual(list.map(ids), [[6], [4, 5]]);
});

test('a packet number that starts again is another drive even at the same place', () => {
  const a = stretch({ id: 1, records: 3001, first: 1e6, packet: 500, speed: 60 });
  const b = stretch({ id: 2, records: 3001, first: a.lastTime + 30e6, packet: 1, at: on(endOf(a), 0.05), speed: 60 });
  assert.deepEqual(drives([a, b], false, b.lastTime, CLOCK_NOW).map(ids), [[2], [1]]);
});

test('another stage is another drive even at the same place', () => {
  const a = stretch({ id: 1, records: 3001, first: 1e6, speed: 60 });
  const b = stretch({ id: 2, records: 3001, first: a.lastTime + 30e6, packet: lastPacket(a) + 100, at: on(endOf(a), 0.05), speed: 60, track: ALSACE });
  const list = drives([a, b], false, b.lastTime, CLOCK_NOW);
  assert.deepEqual(list.map(ids), [[2], [1]]);
  assert.deepEqual(list.map(d => d.track), [ALSACE, GREECE]);
});

test('safeguard: inside one stretch the position jumps 300 m between two overview samples 0.3 s apart', () => {
  const s = stretch({ id: 3, records: 20001, first: 1e6, speed: 60, jump: { at: 100, by: [300, 0, 0] } });
  const list = drives([s], false, s.lastTime, CLOCK_NOW);
  const sample = k => s.firstTime + k * EVERY * REC_US;
  assert.deepEqual(list.map(d => d.parts), [
    [{ stretch: 3, from: sample(100), to: s.lastTime }],
    [{ stretch: 3, from: s.firstTime, to: sample(99) }],
  ]);
  near(list[1].seconds, 99 * SAMPLE_S, 1e-9, 'seconds before the jump');
  // while recording, only the piece after the jump is still being driven
  assert.deepEqual(drives([s], true, s.lastTime, CLOCK_NOW).map(d => d.live), [true, false]);
});

test('fast driving does not cut: 14 m between overview samples at 172 km/h', () => {
  const s = stretch({ id: 1, records: 10001, first: 1e6, speed: 172 });
  near(s.overview.tyreContactPoint[12] - s.overview.tyreContactPoint[0], 14.33, 0.01, 'between samples');
  assert.deepEqual(drives([s], false, s.lastTime, CLOCK_NOW).map(ids), [[1]]);
});

test('under 5 s above 5 km/h is not listed; 3 s + 3 s over two joined parts is', () => {
  const short = stretch({ id: 1, records: 1335, first: 1e6, speed: 60 }); // 4 s
  assert.deepEqual(drives([short], false, short.lastTime, CLOCK_NOW), []);
  const slow = stretch({ id: 1, records: 20001, first: 1e6, speed: 4 }); // 60 s at walking pace
  assert.deepEqual(drives([slow], false, slow.lastTime, CLOCK_NOW), []);
  const a = stretch({ id: 1, records: 1001, first: 1e6, speed: 60 }); // 3 s
  const b = stretch({ id: 2, records: 1001, first: a.lastTime + 10e6, packet: lastPacket(a) + 5000, at: on(endOf(a), 0.05), speed: 60 });
  const list = drives([a, b], false, b.lastTime, CLOCK_NOW);
  assert.deepEqual(list.map(ids), [[1, 2]]);
  near(list[0].seconds, 6, 1e-9, 'seconds');
});

test('live: the last part is the newest stretch and recording is true; with recording false it is not', () => {
  const a = stretch({ id: 1, records: 3001, first: 1e6, speed: 60 });
  assert.equal(drives([a], true, a.lastTime, CLOCK_NOW)[0].live, true);
  assert.equal(drives([a], false, a.lastTime, CLOCK_NOW)[0].live, false);
  const b = stretch({ id: 2, records: 3001, first: a.lastTime + 2e6, packet: lastPacket(a) + 500, at: on(endOf(a), -962), speed: k => (k ? 40 : 0) });
  assert.deepEqual(drives([a, b], true, b.lastTime, CLOCK_NOW).map(d => [ids(d), d.live]), [[[2], true], [[1], false]]);
  // a stretch of one record, newest, does not throw and is not listed; the drive before it is not live
  const one = stretch({ id: 3, records: 1, first: b.lastTime + 1e6, packet: 1 });
  assert.deepEqual(drives([a, b, one], true, one.lastTime, CLOCK_NOW).map(d => [ids(d), d.live]), [[[2], false], [[1], false]]);
});

// ------------------------------------------------------------------ joining the columns of parts

const fixture = name => columns(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const air = fixture('replay-air.bin'), bump = fixture('replay-bump.bin');

test('join: two parts of 300 and 200 records give n 500, t rising by one step over the join, every field 500 long', () => {
  const a = slice(columns(still()), 0, 300), b = slice(air, 0, 200);
  const j = join([a, b]);
  assert.equal(j.n, 500);
  near(j.step, (a.step * 300 + b.step * 200) / 500, 1e-15, 'step');
  for (let i = 0; i < 300; i++) assert.equal(j.t[i], a.t[i]);
  near(j.t[300] - j.t[299], j.step, 1e-12, 'over the join');
  for (let i = 1; i < 200; i++) near(j.t[300 + i] - j.t[300], b.t[i], 1e-12, `record ${300 + i}`);
  assert.equal(j.clock.length, 500);
  assert.equal(j.clock[299], a.clock[299]);
  assert.equal(j.clock[300], b.clock[0]);
  assert.equal(j.packetId[300], b.packetId[0]);
  for (const [name, { n: per }] of Object.entries(FIELDS)) {
    assert.equal(j[name].length, 500 * per, name);
    assert.equal(j[name].constructor, a[name].constructor, name);
    assert.equal(j[name][300 * per + per - 1], b[name][per - 1], name);
  }
});

test('join of one part is that part', () => {
  const a = slice(air, 0, 300);
  assert.equal(join([a]), a);
});

// ------------------------------------------------------------------ the list line

test('driveLine', () => {
  const d = { started: new Date(2026, 11, 7, 14, 5, 9), seconds: 82, km: 1.33, live: false };
  assert.equal(driveLine(d, new Date(2026, 11, 7, 14, 11, 30), () => '14:05'), 'started 14:05 (6 min ago) · 1:22 · 1.3 km');
  assert.equal(driveLine({ ...d, live: true }, new Date(2026, 11, 7, 14, 5, 40), () => '14:05'), 'started 14:05 (just now) · still driving · 1.3 km');
  assert.equal(driveLine({ ...d, km: null }, new Date(2026, 11, 7, 15, 30, 9), () => '14:05'), 'started 14:05 (1 h 25 min ago) · 1:22');
});

test('noDriveText: the minutes come from what the app keeps', () => {
  const text = m => `No drive recorded yet. The companion app keeps the last ${m} minutes of driving while the game runs.`;
  const none = 'No drive recorded yet. The companion app keeps the newest driving while the game runs.';
  assert.equal(noDriveText(900), text(15));
  assert.equal(noDriveText(1200), text(20));
  assert.equal(noDriveText(undefined), none);
  assert.equal(noDriveText(0), none);
  assert.equal(noDriveText(-60), none);
  assert.equal(noDriveText('1200'), none);
  assert.equal(noDriveText(NaN), none);
  assert.equal(noDriveText(Infinity), none);
  assert.equal(noDriveText(null), none);
  assert.equal(noDriveText(1230), text(20)); // not a whole number of minutes: rounded down
  assert.equal(noDriveText(119), text(1));
  assert.equal(noDriveText(60), text(1));
  assert.equal(noDriveText(59), none); // never "0 minutes"
});

// ------------------------------------------------------------------ marks

test('marks: a run of exactly 30 ms is an air mark even when the sum of the time steps makes it a hair shorter', () => {
  const n = 300, t = new Float64Array(n);
  for (let i = 1; i < n; i++) t[i] = t[i - 1] + 0.01; // built by adding, so rounding shows
  let at = -1;
  for (let i = 0; i + 3 < n && at < 0; i++) if (t[i + 3] - t[i] < 0.03) at = i;
  assert.ok(at >= 0 && 0.03 - (t[at + 3] - t[at]) < 1e-9, 'made-up time: three steps a hair under 0.03 s');
  const wheelLoad = new Float32Array(n * 4).fill(1);
  for (let r = at; r < at + 3; r++) wheelLoad[r * 4] = 0; // wheel 0 unloaded for records at .. at + 2: from t[at] to t[at + 3]
  const m = marks({ n, t, wheelLoad }, new Float32Array(n * 4), null);
  assert.equal(m.filter(x => x.kind === 'air').length, 1, 'kept');
  assert.equal(m[0].to - m[0].from, t[at + 3] - t[at]);
});

test('marks: a wheel without load for 30 ms or more is an air mark; shorter is none', () => {
  const m = marks(air, new Float32Array(air.n * 4), null);
  assert.ok(m.filter(x => x.kind === 'air').length >= 3);
  assert.ok(m.every(x => x.kind === 'air'));
  for (const x of m) assert.ok(x.to - x.from >= 0.03 - 1e-9, `${x.to - x.from}`);
  // front left: no load from record 162 to 257, load again at 258; 56 to 61 is 18 ms
  assert.ok(m.some(x => x.wheel === 0 && x.from === air.t[162] && x.to === air.t[258]));
  assert.ok(!m.some(x => x.wheel === 0 && x.from === air.t[56]));
  for (let i = 1; i < m.length; i++) assert.ok(m[i].from >= m[i - 1].from, 'in time order');
});

test('marks: travel past the bump stop is a bump mark', () => {
  const travel = new Float32Array(bump.n * 4).fill(0.01);
  for (let i = 50; i < 60; i++) travel[i * 4 + 2] = 0.06; // rear left
  travel[10 * 4 + 0] = 0.045; // front left, short of its stop
  const bumps = b => marks(bump, travel, b).filter(x => x.kind === 'bump');
  assert.deepEqual(bumps({ front: 0.05, rear: 0.05 }), [{ kind: 'bump', wheel: 2, from: bump.t[50], to: bump.t[60] }]);
  assert.deepEqual(bumps({ front: 0.04, rear: null }), [{ kind: 'bump', wheel: 0, from: bump.t[10], to: bump.t[11] }]);
  assert.deepEqual(bumps(null), []);
});

// ------------------------------------------------------------------ the ground

/** The contact point of wheel w at record r, in the level frame of record i. */
const contactIn = (c, i, r, w) => {
  const f = levelFrame(c, i), q = r * 12 + w * 3, P = c.tyreContactPoint;
  const d = [P[q] - f.origin[0], P[q + 1] - f.origin[1], P[q + 2] - f.origin[2]];
  return [d[0] * f.left[0] + d[2] * f.left[2], d[1], d[0] * f.forward[0] + d[2] * f.forward[2]];
};
/** The shortest distance from p to a polyline. */
const toLine = (p, line) => {
  let best = line.length ? Math.hypot(p[0] - line[0][0], p[1] - line[0][1], p[2] - line[0][2]) : Infinity;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1], b = line[k], ab = [0, 1, 2].map(q => b[q] - a[q]), ap = [0, 1, 2].map(q => p[q] - a[q]);
    const ll = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const u = ll ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / ll)) : 0;
    best = Math.min(best, Math.hypot(ap[0] - u * ab[0], ap[1] - u * ab[1], ap[2] - u * ab[2]));
  }
  return best;
};
const flatLength = line => line.reduce((s, p, k) => (k ? s + Math.hypot(p[0] - line[k - 1][0], p[2] - line[k - 1][2]) : 0), 0);

/** The largest distance between two successive points of a line. */
const largestStep = line => line.reduce((m, p, k) => (k ? Math.max(m, Math.hypot(p[0] - line[k - 1][0], p[1] - line[k - 1][1], p[2] - line[k - 1][2])) : m), 0);
/** The index of the line's point nearest to p. */
const nearestIndex = (p, line) => line.reduce((best, q, k) => (Math.hypot(...[0, 1, 2].map(j => q[j] - p[j])) < Math.hypot(...[0, 1, 2].map(j => line[best][j] - p[j])) ? k : best), 0);
const SIDES = [[0, 2], [1, 3]]; // [front, rear] wheel of the left side, then of the right
/**
 * Columns of a car on flat ground, moving `ds` metres per record along the level unit vector
 * `travel`, its heading h (forward [-sin h, 0, cos h]), the speed reported `kmh`; wheelbase 2.2 m,
 * track 1.4 m. Only what ground() and travel() read.
 */
const driven = ({ n = 400, h, travel, ds = 0.05, kmh = 36 }) => {
  const fwd = [-Math.sin(h), 0, Math.cos(h)], left = [Math.cos(h), 0, Math.sin(h)];
  const cols = { n, heading: new Float32Array(n).fill(h), speedKmh: new Float32Array(n).fill(kmh), tyreContactPoint: new Float32Array(n * 12) };
  for (let r = 0; r < n; r++) {
    for (const [w, along, across] of [[0, 1.1, 0.7], [1, 1.1, -0.7], [2, -1.1, 0.7], [3, -1.1, -0.7]]) {
      for (const q of [0, 2]) cols.tyreContactPoint[r * 12 + w * 3 + q] = travel[q] * ds * r + fwd[q] * along + left[q] * across;
    }
  }
  return cols;
};

test('ground: on the air fixture one line per side, under both its wheels, from 3.5 m behind to 3.5 m ahead, unbroken', () => {
  for (const i of [200, 400, 600]) {
    const g = ground(air, i);
    assert.equal(g.wheels, undefined);
    assert.equal(g.lines.length, 2);
    SIDES.forEach(([fw, rw], side) => {
      const line = g.lines[side], front = contactIn(air, i, i, fw), rear = contactIn(air, i, i, rw);
      assert.ok(toLine(front, line) < 0.003 && toLine(rear, line) < 0.003, `record ${i} side ${side}: both contact points`);
      assert.ok(Math.hypot(line[0][0] - rear[0], line[0][2] - rear[2]) > 3.5 && line[0][2] < rear[2], `record ${i} side ${side}: behind`);
      assert.ok(Math.hypot(line.at(-1)[0] - front[0], line.at(-1)[2] - front[2]) > 3.5 && line.at(-1)[2] > front[2], `record ${i} side ${side}: ahead`);
      assert.ok(largestStep(line) <= 0.06, `record ${i} side ${side}: a step of ${largestStep(line)} m`);
    });
  }
});

test('ground: where the rear wheels run in the front wheels\' tracks, the line between the axles is the ground the front wheels ran on', () => {
  // The air fixture's rear wheels run 1 to 25 cm beside the front wheels' tracks all through (the car
  // is never quite straight), so the straight piece is made from it: each rear contact point is its
  // side's front contact point of 40 records (about one wheelbase) earlier. The ground's heights are
  // the recorded ones.
  const K = 40, s = slice(air, K, air.n), P = s.tyreContactPoint;
  for (let r = 0; r < s.n; r++) for (const w of [0, 1]) for (let q = 0; q < 3; q++) P[r * 12 + (w + 2) * 3 + q] = air.tyreContactPoint[r * 12 + w * 3 + q];
  for (const i of [200 - K, 400 - K, 600 - K]) {
    const g = ground(s, i);
    SIDES.forEach(([fw, rw], side) => {
      const earlier = Array.from({ length: i + 1 }, (_, r) => contactIn(s, i, r, fw));
      const front = contactIn(s, i, i, fw), rear = contactIn(s, i, i, rw);
      assert.ok(toLine(rear, earlier) < 0.001, `record ${i} side ${side}: a straight piece`);
      const between = g.lines[side].filter(p => p[2] > rear[2] + 1e-6 && p[2] < front[2] - 1e-6);
      assert.ok(between.length > 30, `record ${i} side ${side}: ${between.length} points between the axles`);
      for (const p of between) assert.ok(toLine(p, earlier) < 0.005, `record ${i} side ${side}: ${toLine(p, earlier)} m off the front wheel's ground`);
    });
  }
});

test('ground: a slide, the rear wheels 0.75 m beside the front wheels\' tracks: still one unbroken line per side, the two kept apart', () => {
  // driving along world z, the heading turned 20 degrees from it
  const c = driven({ h: 20 * Math.PI / 180, travel: [0, 0, 1] }), i = 200;
  const g = ground(c, i);
  assert.equal(g.lines.length, 2);
  SIDES.forEach(([fw, rw], side) => {
    const line = g.lines[side];
    assert.ok(toLine(contactIn(c, i, i, fw), line) < 0.003 && toLine(contactIn(c, i, i, rw), line) < 0.003, `side ${side}: both contact points`);
    assert.ok(largestStep(line) <= 0.06, `side ${side}: a step of ${largestStep(line)} m`);
  });
  for (const p of g.lines[0]) assert.ok(toLine(p, g.lines[1]) >= 0.3, `${p} is ${toLine(p, g.lines[1])} m from the right line`);
});

test('ground: a standing car (the still fixture) leads with its front wheels at every record: no flicker, no doubling back', () => {
  const still = columns(readFileSync(new URL('./fixtures/replay-still.bin', import.meta.url)));
  const joined = join([still, air]);
  for (const [name, c, records] of [['still', still, [...Array(still.n).keys()]], ['still before the air fixture', joined, [...Array(still.n).keys()]]]) {
    for (const i of records) {
      const g = ground(c, i);
      SIDES.forEach(([fw, rw], side) => {
        const line = g.lines[side], front = contactIn(c, i, i, fw), rear = contactIn(c, i, i, rw);
        assert.ok(line.at(-1)[2] > line[0][2], `${name}, record ${i}, side ${side}: runs from behind to ahead`);
        assert.ok(nearestIndex(rear, line) < nearestIndex(front, line), `${name}, record ${i}, side ${side}: the rear contact point comes first`);
      });
    }
  }
});

test('ground: a car reversing very slowly but steadily (2 cm over the window) counts as backwards', () => {
  const c = driven({ h: 20 * Math.PI / 180, travel: [0, 0, -1], ds: 0.002 }), i = 200;
  const g = ground(c, i);
  SIDES.forEach(([fw, rw], side) => {
    const line = g.lines[side];
    assert.ok(nearestIndex(contactIn(c, i, i, fw), line) < nearestIndex(contactIn(c, i, i, rw), line), `side ${side}: the front contact point comes first`);
  });
  // 8 mm over the window is not enough: still forward
  const slow = driven({ h: 20 * Math.PI / 180, travel: [0, 0, -1], ds: 0.0008 });
  SIDES.forEach(([fw, rw], side) => {
    const line = ground(slow, i).lines[side];
    assert.ok(nearestIndex(contactIn(slow, i, i, rw), line) < nearestIndex(contactIn(slow, i, i, fw), line), `side ${side}: forward under 1 cm`);
  });
});

test('ground: moving backwards the rear wheels lead, so the line never doubles back over the car', () => {
  const c = driven({ h: 20 * Math.PI / 180, travel: [0, 0, -1] }), i = 200;
  const g = ground(c, i);
  SIDES.forEach(([fw, rw], side) => {
    const line = g.lines[side], front = contactIn(c, i, i, fw), rear = contactIn(c, i, i, rw);
    assert.ok(toLine(front, line) < 0.003 && toLine(rear, line) < 0.003, `side ${side}: both contact points`);
    assert.ok(largestStep(line) <= 0.06, `side ${side}: a step of ${largestStep(line)} m`);
    const f = nearestIndex(front, line), r = nearestIndex(rear, line);
    const beyondFront = f < r ? line.slice(0, f) : line.slice(f + 1), beyondRear = f < r ? line.slice(r + 1) : line.slice(0, r);
    assert.ok(beyondFront.length > 20 && beyondRear.length > 20, `side ${side}: a line beyond each wheel`);
    for (const p of beyondFront) assert.ok(p[2] >= front[2] - 0.05, `side ${side}: beyond the front at z ${p[2]}`);
    for (const p of beyondRear) assert.ok(p[2] <= rear[2] + 0.05, `side ${side}: beyond the rear at z ${p[2]}`);
  });
});

test('ground: cross lines every 0.5 m, from behind the car to ahead of it, their ends on the two lines', () => {
  const g = ground(air, 400);
  const mid = ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  for (let k = 0; k < g.cross.length; k++) {
    const [a, b] = g.cross[k];
    assert.ok(toLine(a, g.lines[0]) < 0.01 && toLine(b, g.lines[1]) < 0.01, `cross ${k} ends on the lines`);
    assert.ok(a[0] > b[0], 'left on +x');
    if (k) near(Math.hypot(...[0, 2].map(q => mid(g.cross[k])[q] - mid(g.cross[k - 1])[q])), 0.5, 0.05, `cross ${k} spacing`);
  }
  // all along: behind the rear axle, between the axles and ahead of the front one
  const rearZ = contactIn(air, 400, 400, 2)[2], frontZ = contactIn(air, 400, 400, 0)[2];
  assert.ok(g.cross.some(c => mid(c)[2] < rearZ - 3) && g.cross.some(c => mid(c)[2] > frontZ + 3), 'behind and ahead');
  assert.ok(g.cross.filter(c => mid(c)[2] > rearZ + 0.1 && mid(c)[2] < frontZ - 0.1).length >= 3, 'between the axles');
  const len = (flatLength(g.lines[0]) + flatLength(g.lines[1])) / 2;
  assert.ok(Math.abs(g.cross.length - len / 0.5) <= 1.5, `${g.cross.length} cross lines over ${len} m`);
});

test('ground: the first and last records, one record, no records', () => {
  const first = ground(air, 0), last = ground(air, air.n - 1);
  SIDES.forEach(([fw, rw], side) => {
    near(Math.hypot(...[0, 1, 2].map(q => first.lines[side][0][q] - contactIn(air, 0, 0, rw)[q])), 0, 1e-9, `first record, side ${side}: starts at the rear wheel`);
    assert.ok(first.lines[side].at(-1)[2] > contactIn(air, 0, 0, fw)[2] + 3.5, `first record, side ${side}: ahead`);
    const n = air.n - 1;
    near(Math.hypot(...[0, 1, 2].map(q => last.lines[side].at(-1)[q] - contactIn(air, n, n, fw)[q])), 0, 1e-9, `last record, side ${side}: ends at the front wheel`);
    assert.ok(last.lines[side][0][2] < contactIn(air, n, n, rw)[2] - 3.5, `last record, side ${side}: behind`);
  });
  const c = slice(air, 10, 11), one = ground(c, 0);
  assert.deepEqual(one.lines, SIDES.map(([fw, rw]) => [contactIn(c, 0, 0, rw), contactIn(c, 0, 0, fw)]));
  assert.deepEqual(ground(slice(air, 0, 0), 0), { lines: [[], []], cross: [], kinds: null });
});

// ------------------------------------------------------------------ the ground beside the tracks (drive round 94)

const BESIDE = 0.75, RAD = Math.PI / 180, H20 = 20 * RAD;
const fwdOf = h => [-Math.sin(h), 0, Math.cos(h)], leftOf = h => [Math.cos(h), 0, Math.sin(h)];
/**
 * driven(), going straight along its heading h at ds metres per record (backwards with `back`), with heights and
 * normals: height(x, z) the ground's world height at a contact point, normal(r, w) wheel w's recorded normal at record r.
 */
const drivenOn = ({ n = 400, h = H20, back = false, ds = 0.05, height = () => 0, normal = () => [0, 1, 0] }) => {
  const c = driven({ n, h, ds, travel: fwdOf(h).map(v => (back ? -v : v)) }), P = c.tyreContactPoint;
  c.tyreContactNormal = new Float32Array(n * 12);
  for (let r = 0; r < n; r++) {
    for (let w = 0; w < 4; w++) {
      const q = r * 12 + w * 3;
      P[q + 1] = height(P[q], P[q + 2]);
      c.tyreContactNormal.set(normal(r, w), q);
    }
  }
  return c;
};
/** A level-frame point of record i as a world point. */
const toWorld = (c, i, p) => {
  const f = levelFrame(c, i);
  return [0, 1, 2].map(q => f.origin[q] + p[0] * f.left[q] + p[2] * f.forward[q] + (q === 1 ? p[1] : 0));
};
// a plane banked `deg` degrees down to the car's left (heading H20): its height, and its normal
const bank = deg => {
  const t = Math.tan(deg * Math.PI / 180), L = leftOf(H20), l = Math.hypot(t, 1);
  return { height: (x, z) => -t * (x * L[0] + z * L[2]), normal: () => [t * L[0] / l, 1 / l, t * L[2] / l] };
};
/** Every outer point and every crossOuter end against its own point: [outer point, its line's point, sign] */
const besidePairs = g => [
  ...g.outer.flatMap((o, side) => o.map((p, k) => [p, g.lines[side][k], side ? -1 : 1])),
  ...g.crossOuter.flatMap((ends, k) => ends.map((p, side) => [p, g.cross[k][side], side ? -1 : 1])),
];

test('drive round 94: ground beside the tracks on a level road: each outer point 0.75 m outside its own point, at its height', () => {
  const c = drivenOn({}), i = 200, g = ground(c, i, { beside: BESIDE });
  assert.equal(g.outer.length, 2);
  assert.ok(g.crossOuter.length > 10);
  for (const [p, own, sign] of besidePairs(g)) {
    near(p[0], own[0] + sign * BESIDE, 1e-12, 'x');
    near(p[1], own[1], 1e-12, 'y');
    near(p[2], own[2], 1e-12, 'z');
  }
});

test('drive round 94: ground beside the tracks on a plane banked 10 degrees: every outer point and every crossOuter end lies on the plane', () => {
  const plane = bank(10), c = drivenOn(plane);
  for (const i of [0, 150, 399]) {
    const g = ground(c, i, { beside: BESIDE });
    for (const [p] of besidePairs(g)) {
      const w = toWorld(c, i, p);
      assert.ok(Math.abs(w[1] - plane.height(w[0], w[2])) < 0.001, `record ${i}: ${w[1]} is not on the plane (${plane.height(w[0], w[2])})`);
    }
    // the left side is lower, the right higher: by 0.75 tan 10° each
    near(g.outer[0][0][1] - g.lines[0][0][1], -BESIDE * Math.tan(10 * RAD), 1e-6, 'left');
    near(g.outer[1][0][1] - g.lines[1][0][1], BESIDE * Math.tan(10 * RAD), 1e-6, 'right');
  }
});

test('drive round 94: ground beside the tracks on a crowned road: both outer lines 0.75 tan 5° under their tracks', () => {
  const s = Math.sin(5 * RAD), co = Math.cos(5 * RAD), L = leftOf(H20);
  // also with the records 0.6 m apart, more than the 0.25 m the normals are smoothed over: the records around a point still count
  for (const ds of [0.05, 0.6]) {
    const c = drivenOn({ ds, normal: (r, w) => { const side = w % 2 ? -1 : 1; return [side * s * L[0], co, side * s * L[2]]; } });
    const g = ground(c, 200, { beside: BESIDE });
    for (const [p, own] of besidePairs(g)) near(p[1] - own[1], -BESIDE * Math.tan(5 * RAD), 1e-6, `${ds} m apart: lower by 0.75 tan 5°`);
  }
});

test('drive round 94: between the axles the two wheels\' normals are blended the way the two points are', () => {
  // a level road; the front wheels' normals lean 4 degrees outwards, the rear wheels' are straight up
  // (a second time with every other record of the rear wheels unusable: each wheel's mean is unit before the blend)
  const s = Math.sin(4 * RAD), co = Math.cos(4 * RAD), L = leftOf(H20), i = 200;
  for (const gaps of [false, true]) {
    const c = drivenOn({ normal: (r, w) => { const side = w % 2 ? -1 : 1; return w < 2 ? [side * s * L[0], co, side * s * L[2]] : gaps && r % 2 ? [0, 0, 0] : [0, 1, 0]; } });
    const g = ground(c, i, { beside: BESIDE });
    SIDES.forEach(([fw, rw], side) => {
      const front = contactIn(c, i, i, fw)[2], rear = contactIn(c, i, i, rw)[2];
      let between = 0;
      g.lines[side].forEach((own, k) => {
        const drop = own[1] - g.outer[side][k][1];
        if (own[2] <= rear + 1e-6) near(drop, 0, 1e-9, `side ${side}: behind, the rear wheel's`);
        else if (own[2] >= front - 1e-6) near(drop, BESIDE * Math.tan(4 * RAD), 1e-6, `side ${side}: ahead, the front wheel's`);
        else {
          // P(u) = (1 - u) A + u B with u the share of the way from the rear wheel to the front one
          const u = (own[2] - rear) / (front - rear);
          near(drop, BESIDE * u * s / ((1 - u) + u * co), 1e-6, `gaps ${gaps}, side ${side}: u ${u}`);
          between++;
        }
      });
      assert.ok(between > 30, `side ${side}: ${between} points between the axles`);
    });
  }
});

test('drive round 94: one wild normal among good ones moves the outer line by a fifth of what it would alone; a slope past the limit is the limit', () => {
  // one record's left wheels' normals lean 30 degrees to the left on a level road; unsmoothed the outer point there
  // would be 0.75 tan 30° = 0.43 m low
  const L = leftOf(H20), wild = 300;
  const c = drivenOn({ normal: (r, w) => (r === wild && w % 2 === 0 ? [0.5 * L[0], Math.cos(30 * RAD), 0.5 * L[2]] : [0, 1, 0]) });
  const g = ground(c, 280, { beside: BESIDE });
  const drop = Math.max(...g.outer[0].map((p, k) => g.lines[0][k][1] - p[1]));
  assert.ok(drop > 0.01, `the wild record shows: ${drop} m`);
  assert.ok(drop < 0.2 * BESIDE * Math.tan(30 * RAD), `smoothed: ${drop} m`);
  for (const [p, own] of besidePairs(g).filter(([, , sign]) => sign < 0)) near(p[1], own[1], 1e-12, 'the right side untouched');
  // a plane banked 40 degrees, steeper than 0.6: the slope is held at 0.6 both ways
  const steep = ground(drivenOn(bank(40)), 200, { beside: BESIDE });
  for (const [p, own, sign] of besidePairs(steep)) near(p[1] - own[1], -sign * BESIDE * 0.6, 1e-6, 'the limit');
  // and so is the fallback across the car (no usable normal)
  const flatOut = ground(drivenOn({ ...bank(40), normal: () => [0, 0, 0] }), 200, { beside: BESIDE });
  for (const [p, own, sign] of besidePairs(flatOut)) near(p[1] - own[1], -sign * BESIDE * 0.6, 1e-6, 'the limit, across');
});

test('drive round 94: unusable normals (zero, short, near level, not finite): the outer points continue the slope between the two sides', () => {
  const plane = bank(10);
  for (const [what, bad] of [['zero', [0, 0, 0]], ['shorter than 0.5', [0, 0.45, 0]], ['y under 0.2', [0.99, 0.1, 0]], ['NaN', [NaN, 1, 0]], ['infinite', [0, Infinity, 0]]]) {
    const c = drivenOn({ height: plane.height, normal: () => bad });
    for (const i of [0, 200, 399]) {
      const g = ground(c, i, { beside: BESIDE });
      for (const [p] of besidePairs(g)) {
        const w = toWorld(c, i, p);
        assert.ok(Math.abs(w[1] - plane.height(w[0], w[2])) < 0.001, `${what}, record ${i}: off the plane by ${w[1] - plane.height(w[0], w[2])}`);
      }
    }
  }
  // a short but usable normal (0.66 long) is made unit first: the same as a unit one
  const unit = ground(drivenOn(plane), 200, { beside: BESIDE });
  const short = ground(drivenOn({ height: plane.height, normal: () => plane.normal().map(v => 0.66 * v) }), 200, { beside: BESIDE });
  for (const side of [0, 1]) short.outer[side].forEach((p, k) => near(p[1], unit.outer[side][k][1], 1e-6, 'short normal'));
});

test('drive round 94: without the normals, or with beside 0, the result is what ground gave before: no outer part', () => {
  const c = drivenOn(bank(10)), plain = ground(c, 200);
  assert.ok(!('outer' in plain) && !('crossOuter' in plain));
  for (const opts of [{}, { beside: 0 }]) assert.deepEqual(ground(c, 200, opts), plain);
  const withOuter = ground(c, 200, { beside: BESIDE });
  assert.deepEqual({ lines: withOuter.lines, cross: withOuter.cross, kinds: withOuter.kinds }, plain, 'lines, cross and kinds unchanged by the option');
  const old = { ...c };
  delete old.tyreContactNormal;
  const noCol = ground(old, 200, { beside: BESIDE });
  assert.deepEqual(noCol, plain, 'an older file');
  // on the recorded fixture, with the states too
  const s = wheelStates(air, marks(air, new Float32Array(air.n * 4), null));
  for (const i of [0, 400, air.n - 1]) {
    const before = ground(air, i, { states: s }), after = ground(air, i, { states: s, beside: BESIDE });
    assert.deepEqual({ lines: after.lines, cross: after.cross, kinds: after.kinds }, before);
  }
  // drive round 125: with crossShape too, one per cross line (none here)
  assert.deepEqual(ground(slice(air, 0, 0), 0, { beside: BESIDE }), { lines: [[], []], cross: [], kinds: null, outer: [[], []], crossOuter: [], crossShape: [] });
});

test('drive round 94: outer point for point with lines and crossOuter entry for entry with cross: one record, first and last records, backwards', () => {
  const runs = [
    ['the air fixture', air, [0, 1, 400, air.n - 2, air.n - 1]],
    ['one record', slice(air, 10, 11), [0]],
    ['forwards', drivenOn({}), [0, 200, 399]],
    ['backwards', drivenOn({ back: true }), [0, 200, 399]],
  ];
  for (const [name, c, records] of runs) {
    for (const i of records) {
      const g = ground(c, i, { beside: BESIDE });
      for (const side of [0, 1]) {
        assert.equal(g.outer[side].length, g.lines[side].length, `${name}, record ${i}, side ${side}`);
        for (const p of g.outer[side]) assert.ok(p.every(Number.isFinite), `${name}, record ${i}: finite`);
      }
      assert.equal(g.crossOuter.length, g.cross.length, `${name}, record ${i}: crossOuter`);
      // outwards: the left one 0.75 m further left, the right one further right
      g.outer.forEach((o, side) => o.forEach((p, k) => near(p[0], g.lines[side][k][0] + (side ? -BESIDE : BESIDE), 1e-12, `${name}: x`)));
    }
  }
  // backwards, on the banked plane: still on it
  const plane = bank(10), c = drivenOn({ ...plane, back: true }), g = ground(c, 200, { beside: BESIDE });
  for (const [p] of besidePairs(g)) { const w = toWorld(c, 200, p); assert.ok(Math.abs(w[1] - plane.height(w[0], w[2])) < 0.001, 'backwards on the plane'); }
});

// ------------------------------------------------------------------ the ground across the car (drive round 125)

/** The middle point's height by the rule: the mean of the two ends plus (xLeft − xRight) / 8 × (mRight − mLeft). */
const middleRule = (a, b, mL, mR) => (a[1] + b[1]) / 2 + (a[0] - b[0]) / 8 * (mR - mL);
/** The chord's dy/dx of a cross line [left, right] (x to the left). */
const chordOf = ([a, b]) => (a[1] - b[1]) / (a[0] - b[0]);

test('drive round 125: crossCurve, the cubic across the car: the ends exact, on the chord with the chord\'s slope, a crown lifts the middle and a dish lowers it', () => {
  const a = [0.71, -0.03, 1.2], b = [-0.69, 0.05, 1.27];
  const chord = (a[1] - b[1]) / (a[0] - b[0]);
  for (const [mL, mR] of [[0.1, -0.2], [chord, chord], [-0.3, 0.3], [0, 0]]) {
    assert.deepEqual(crossCurve(a, b, mL, mR, 0), a, `t 0, slopes ${mL} ${mR}`);
    assert.deepEqual(crossCurve(a, b, mL, mR, 1), b, `t 1, slopes ${mL} ${mR}`);
  }
  // slopes equal to the chord: every point on the straight line, x and z evenly
  for (let k = 0; k <= 8; k++) {
    const t = k / 8, p = crossCurve(a, b, chord, chord, t);
    for (let m = 0; m < 3; m++) near(p[m], a[m] + t * (b[m] - a[m]), 1e-12, `on the chord, t ${t}, coordinate ${m}`);
  }
  // x and z go evenly whatever the slopes
  for (let k = 0; k <= 8; k++) {
    const t = k / 8, p = crossCurve(a, b, -0.4, 0.25, t);
    near(p[0], a[0] + t * (b[0] - a[0]), 1e-12, `x at t ${t}`);
    near(p[2], a[2] + t * (b[2] - a[2]), 1e-12, `z at t ${t}`);
  }
  // a crown on a level line 1.4 m wide: the ground falls away outwards both sides by 0.1 (dy/dx -0.1 at the left end,
  // +0.1 at the right): the middle 1.4 / 8 × 0.2 = 35 mm up; a dish the other way 35 mm down
  const l = [0.7, 0, 0], r = [-0.7, 0, 0];
  near(crossCurve(l, r, -0.1, 0.1, 0.5)[1], 0.035, 1e-12, 'a crown');
  near(crossCurve(l, r, 0.1, -0.1, 0.5)[1], -0.035, 1e-12, 'a dish');
  // and on a tilted, uneven cross line, the middle by the rule
  for (const [mL, mR] of [[-0.12, 0.2], [0.3, -0.05], [0.05, 0.05]]) near(crossCurve(a, b, mL, mR, 0.5)[1], middleRule(a, b, mL, mR), 1e-12, `the rule, ${mL} ${mR}`);
});

/**
 * Checks every crossShape entry of ground g (record i of columns c) against the cubic, with the end slopes
 * slopes(cross line) -> [dy/dx left, dy/dx right], within tol: nine points, the ends the cross line's own, x and z even,
 * the middle by the rule. Asserts cross lines ahead of the car, between the axles and behind it.
 */
const checkShape = (c, i, g, slopes, tol, what) => {
  assert.equal(g.crossShape.length, g.cross.length, `${what}: one per cross line`);
  assert.ok(g.cross.length > 10, `${what}: ${g.cross.length} cross lines`);
  const front = contactIn(c, i, i, 0)[2], rear = contactIn(c, i, i, 2)[2];
  const seen = { ahead: 0, between: 0, behind: 0 };
  g.crossShape.forEach((shape, k) => {
    const [a, b] = g.cross[k], [mL, mR] = slopes(g.cross[k]);
    assert.equal(shape.length, 9, `${what}, cross line ${k}: nine points`);
    assert.deepEqual(shape[0], a, `${what}, cross line ${k}: the left end the cross line's own`);
    assert.deepEqual(shape[8], b, `${what}, cross line ${k}: the right end the cross line's own`);
    shape.forEach((p, j) => {
      const t = j / 8, q = crossCurve(a, b, mL, mR, t);
      near(p[0], a[0] + t * (b[0] - a[0]), 1e-12, `${what}, cross line ${k}, point ${j}: x`);
      near(p[2], a[2] + t * (b[2] - a[2]), 1e-12, `${what}, cross line ${k}, point ${j}: z`);
      near(p[1], q[1], tol, `${what}, cross line ${k}, point ${j}: y`);
    });
    near(shape[4][1], middleRule(a, b, mL, mR), tol, `${what}, cross line ${k}: the middle by the rule`);
    const z = (a[2] + b[2]) / 2;
    seen[z > front + 1e-6 ? 'ahead' : z < rear - 1e-6 ? 'behind' : 'between']++;
  });
  for (const [where, count] of Object.entries(seen)) assert.ok(count > 0, `${what}: ${count} cross lines ${where}`);
};

test('drive round 125: a flat tilted road, both normals square to it: every cross line\'s nine points on the straight line', () => {
  // heading 0 and a slope of 1/8, so the recorded heights and normals are exact: y = -x / 8, normal [1/8, 1, 0]
  const c = drivenOn({ h: 0, height: x => -0.125 * x, normal: () => [0.125, 1, 0] });
  for (const i of [100, 200, 300]) {
    const g = ground(c, i, { beside: BESIDE });
    checkShape(c, i, g, x => [chordOf(x), chordOf(x)], 1e-9, `record ${i}`);
    g.crossShape.forEach((shape, k) => {
      const [a, b] = g.cross[k];
      near(chordOf(g.cross[k]), -0.125, 1e-9, 'the chord is the road\'s slope');
      shape.forEach((p, j) => { for (let m = 0; m < 3; m++) near(p[m], a[m] + j / 8 * (b[m] - a[m]), 1e-9, `record ${i}, cross line ${k}, point ${j}: straight`); });
    });
  }
  // also on the plane banked 10 degrees at heading 20 degrees (normals rounded to the recording's floats)
  const c2 = drivenOn(bank(10)), g2 = ground(c2, 200, { beside: BESIDE });
  checkShape(c2, 200, g2, () => [-Math.tan(10 * RAD), -Math.tan(10 * RAD)], 1e-6, 'banked 10°');
});

test('drive round 125: a crowned road, the left normals leaning left and the right ones right: the middle above the chord by the rule', () => {
  const s = Math.sin(5 * RAD), co = Math.cos(5 * RAD), L = leftOf(H20), m = Math.tan(5 * RAD);
  const c = drivenOn({ normal: (r, w) => { const side = w % 2 ? -1 : 1; return [side * s * L[0], co, side * s * L[2]]; } });
  for (const i of [100, 200, 300]) {
    const g = ground(c, i, { beside: BESIDE });
    // the ground falls away outwards both sides: dy/dx -tan 5° at the left end, +tan 5° at the right
    checkShape(c, i, g, () => [-m, m], 1e-6, `crown, record ${i}`);
    g.crossShape.forEach((shape, k) => {
      const [a, b] = g.cross[k];
      near(shape[4][1] - (a[1] + b[1]) / 2, (a[0] - b[0]) / 8 * 2 * m, 1e-6, 'up by width / 8 × 2 tan 5°');
      assert.ok(shape[4][1] > (a[1] + b[1]) / 2 + 0.02, 'a crown lifts the middle');
    });
  }
  // a dish the other way round: the middle below
  const dish = drivenOn({ normal: (r, w) => { const side = w % 2 ? 1 : -1; return [side * s * L[0], co, side * s * L[2]]; } });
  const g = ground(dish, 200, { beside: BESIDE });
  checkShape(dish, 200, g, () => [m, -m], 1e-6, 'dish');
  for (const [k, shape] of g.crossShape.entries()) assert.ok(shape[4][1] < (g.cross[k][0][1] + g.cross[k][1][1]) / 2 - 0.02, 'a dish lowers it');
});

test('drive round 125: a slope beyond the limit is held at ±0.15 from the chord', () => {
  const L = leftOf(H20);
  // a level road crowned 20 degrees (tan 20° = 0.36, within the outer ground's 0.6): each end held at 0.15 from the level chord
  const s = Math.sin(20 * RAD), co = Math.cos(20 * RAD);
  const crown = drivenOn({ normal: (r, w) => { const side = w % 2 ? -1 : 1; return [side * s * L[0], co, side * s * L[2]]; } });
  const g = ground(crown, 200, { beside: BESIDE });
  checkShape(crown, 200, g, () => [-0.15, 0.15], 1e-6, 'crowned 20°');
  for (const [k, shape] of g.crossShape.entries()) near(shape[4][1] - (g.cross[k][0][1] + g.cross[k][1][1]) / 2, 1.4 / 8 * 0.3, 1e-3, 'width / 8 × 0.3');
  // the plane banked 10 degrees, the left normals saying 0.5 down outwards, the right ones square to the plane: the
  // left end held at the chord's slope less 0.15 (not at -0.15), the right end the chord's own
  const t = Math.tan(10 * RAD), plane = bank(10);
  const tilted = drivenOn({ height: plane.height, normal: (r, w) => (w % 2 ? plane.normal() : [0.5 * L[0], 1, 0.5 * L[2]]) });
  const g2 = ground(tilted, 200, { beside: BESIDE });
  checkShape(tilted, 200, g2, x => [chordOf(x) - 0.15, chordOf(x)], 1e-6, 'banked, the left end past the limit');
  for (const x of g2.cross) near(chordOf(x), -t, 1e-6, 'the chord, the plane\'s slope');
});

test('drive round 125: a wheel with no usable normal: that end takes the chord\'s slope; none at either end: the straight cross line', () => {
  const s = Math.sin(5 * RAD), co = Math.cos(5 * RAD), L = leftOf(H20), m = Math.tan(5 * RAD);
  // crowned, the right wheels' normals unusable: the left end -tan 5°, the right end the chord's (level: 0)
  const c = drivenOn({ normal: (r, w) => (w % 2 ? [0, 0, 0] : [s * L[0], co, s * L[2]]) });
  const g = ground(c, 200, { beside: BESIDE });
  checkShape(c, 200, g, x => [-m, chordOf(x)], 1e-6, 'right unusable');
  // banked 40 degrees (steeper than the outer ground's 0.6), no usable normal at all: straight, though the outer
  // ground's fallback is held at 0.6
  const plane = bank(40), steep = drivenOn({ height: plane.height, normal: () => [0, 0, 0] });
  const g2 = ground(steep, 200, { beside: BESIDE });
  checkShape(steep, 200, g2, x => [chordOf(x), chordOf(x)], 1e-9, 'no normal');
  g2.crossShape.forEach((shape, k) => {
    const [a, b] = g2.cross[k];
    shape.forEach((p, j) => { for (let q = 0; q < 3; q++) near(p[q], a[q] + j / 8 * (b[q] - a[q]), 1e-9, `cross line ${k}, point ${j}: straight`); });
  });
  // the two ends closer than 0.1 m sideways: the straight line too
  const narrow = drivenOn({ normal: (r, w) => { const side = w % 2 ? -1 : 1; return [side * s * L[0], co, side * s * L[2]]; } });
  const P = narrow.tyreContactPoint, left = leftOf(H20);
  for (let r = 0; r < narrow.n; r++) for (let w = 0; w < 4; w++) for (const q of [0, 2]) P[r * 12 + w * 3 + q] -= left[q] * (w % 2 ? -1 : 1) * 0.66;
  const g3 = ground(narrow, 200, { beside: BESIDE });
  assert.ok(g3.cross.length > 10);
  g3.crossShape.forEach((shape, k) => {
    const [a, b] = g3.cross[k];
    assert.ok(Math.abs(a[0] - b[0]) < 0.1, `cross line ${k}: ${a[0] - b[0]} m wide`);
    assert.deepEqual(shape[0], a);
    assert.deepEqual(shape[8], b);
    shape.forEach((p, j) => { for (let q = 0; q < 3; q++) near(p[q], a[q] + j / 8 * (b[q] - a[q]), 1e-9, `narrow, cross line ${k}, point ${j}`); });
  });
});

test('drive round 125: crossShape entry for entry with cross, nine finite points each: the air fixture, one record, backwards', () => {
  const runs = [
    ['the air fixture', air, [0, 1, 400, air.n - 2, air.n - 1]],
    ['one record', slice(air, 10, 11), [0]],
    ['backwards', drivenOn({ back: true }), [0, 200, 399]],
  ];
  for (const [name, c, records] of runs) {
    for (const i of records) {
      const g = ground(c, i, { beside: BESIDE });
      assert.equal(g.crossShape.length, g.cross.length, `${name}, record ${i}`);
      g.crossShape.forEach((shape, k) => {
        assert.equal(shape.length, 9);
        assert.deepEqual(shape[0], g.cross[k][0]);
        assert.deepEqual(shape[8], g.cross[k][1]);
        for (const p of shape) assert.ok(p.every(Number.isFinite), `${name}, record ${i}: finite`);
        // within the limit: the middle at most width / 8 × 0.3 from the chord
        const [a, b] = g.cross[k];
        assert.ok(Math.abs(shape[4][1] - (a[1] + b[1]) / 2) <= Math.abs(a[0] - b[0]) / 8 * 0.3 + 1e-9, `${name}, record ${i}, cross line ${k}: the middle within the limit`);
      });
    }
  }
  // backwards on a crown: the same shape, the rear wheels leading
  const s = Math.sin(5 * RAD), co = Math.cos(5 * RAD), L = leftOf(H20), m = Math.tan(5 * RAD);
  const back = drivenOn({ back: true, normal: (r, w) => { const side = w % 2 ? -1 : 1; return [side * s * L[0], co, side * s * L[2]]; } });
  const g = ground(back, 200, { beside: BESIDE });
  for (const [k, shape] of g.crossShape.entries()) near(shape[4][1], middleRule(...g.cross[k], -m, m), 1e-6, `backwards, cross line ${k}`);
});

test('drive round 125: without beside, or without the normals, no crossShape and the result exactly what it was before this round', () => {
  // sha-256 (first 16 hex digits) of the JSON of ground() at commit 93cfd0b, on the recorded fixtures with their states:
  // without beside, and with beside 0.75 (here less crossShape)
  const pinned = [
    ['replay-air.bin', 0, '8e2c2471965a7893', '39e676f02c546102'],
    ['replay-air.bin', 400, '149662957c03e5f2', '7a6e9c1656840593'],
    ['replay-air.bin', 799, 'ce919a099340422f', '760f6f9150a0671d'],
    ['replay-bump.bin', 0, '0855fecd718b9e7a', '6e263d9d8f8aabbf'],
    ['replay-bump.bin', 299, '8365e446d589a3ee', 'b4d55eb63c52a125'],
  ];
  const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
  for (const [name, i, plain, beside] of pinned) {
    const c = name === 'replay-air.bin' ? air : bump, s = wheelStates(c, marks(c, new Float32Array(c.n * 4), null));
    const without = ground(c, i, { states: s });
    assert.ok(!('crossShape' in without), `${name}, record ${i}: no crossShape`);
    assert.equal(digest(without), plain, `${name}, record ${i}: without beside, as before`);
    const withIt = ground(c, i, { states: s, beside: BESIDE });
    assert.equal(withIt.crossShape.length, withIt.cross.length);
    const { crossShape, ...rest } = withIt;
    assert.equal(digest(rest), beside, `${name}, record ${i}: with beside, the rest as before`);
  }
  const c = drivenOn(bank(10)), old = { ...c };
  delete old.tyreContactNormal;
  assert.ok(!('crossShape' in ground(old, 200, { beside: BESIDE })), 'without the normals column');
  assert.ok(!('crossShape' in ground(c, 200, { beside: 0 })), 'beside 0');
});

test('gearText: the game counts 0 reverse, 1 neutral, 2 first gear', () => {
  assert.equal(gearText(0), 'R');
  assert.equal(gearText(1), 'N');
  assert.equal(gearText(2), '1');
  assert.equal(gearText(6), '5');
});

test('playKey: Shift turns the direction and plays; Space pauses, or plays in the set direction', () => {
  // [playing, shift, dir] -> { playing, dir }
  const cases = [
    [true, true, 1, true, -1], [true, true, -1, true, 1], [false, true, 1, true, -1], [false, true, -1, true, 1],
    [true, false, 1, false, 1], [true, false, -1, false, -1], [false, false, 1, true, 1], [false, false, -1, true, -1],
  ];
  for (const [playing, shift, dir, p, d] of cases) {
    assert.deepEqual(playKey(playing, shift, dir), { playing: p, dir: d }, `playing ${playing}, shift ${shift}, dir ${dir}`);
  }
});

test('playStep moves the time by seconds x speed x direction, within the run', () => {
  // forward: moves on, playing
  let r = playStep(10, 0.02, 1, 0.25, 0, 100);
  assert.ok(Math.abs(r.time - 10.005) < 1e-12);
  assert.equal(r.playing, true);
  // forward: stops at the end
  r = playStep(99.999, 0.1, 1, 1, 0, 100);
  assert.deepEqual(r, { time: 100, playing: false });
  r = playStep(100, 0.1, 1, 1, 0, 100);
  assert.deepEqual(r, { time: 100, playing: false });
  // backwards: moves down, playing
  r = playStep(10, 0.02, -1, 0.5, 0, 100);
  assert.ok(Math.abs(r.time - 9.99) < 1e-12);
  assert.equal(r.playing, true);
  // backwards: stops at the start
  r = playStep(0.001, 0.1, -1, 1, 0, 100);
  assert.deepEqual(r, { time: 0, playing: false });
  // backwards from the end is not "arrived" at the end
  assert.equal(playStep(100, 0.1, -1, 1, 0, 100).playing, true);
  // forward from the start is not "arrived" at the start
  assert.equal(playStep(0, 0.1, 1, 1, 0, 100).playing, true);
  // never leaves [start, end]
  for (const dir of [1, -1]) for (const t of [0, 3, 100]) {
    const x = playStep(t, 50, dir, 1, 0, 100).time;
    assert.ok(x >= 0 && x <= 100);
  }
});

// ------------------------------------------------------------------ the map

test('mapLine: one point per metre of the front pair\'s path, the first and last records included, cached', () => {
  const c = driven({ h: 0, travel: [0, 0, 1] }); // 400 records 5 cm apart: 19.95 m
  const m = mapLine(c);
  assert.ok(m.x instanceof Float32Array && m.z instanceof Float32Array && m.record instanceof Int32Array);
  assert.equal(m.record.length, 21); // 0 m, 1 m, ... 19 m, and the last record
  assert.equal(m.record[0], 0);
  assert.equal(m.record.at(-1), 399);
  for (let k = 1; k < m.record.length; k++) assert.ok(m.record[k] > m.record[k - 1], 'rising');
  for (let k = 0; k < m.record.length; k++) {
    near(m.x[k], 0, 1e-6, `x ${k}`);
    near(m.z[k], 0.05 * m.record[k], 1e-5, `z ${k}`); // the middle of the four contact points
    if (k && k < m.record.length - 1) near(m.z[k] - m.z[k - 1], 1, 0.051, `metre ${k}`);
  }
  assert.equal(mapLine(c), m);
});

test('mapAround: the line around a moving car in its own frame, nose up, left on the left', () => {
  const c = fixture('replay-drive.bin');
  let i = 500;
  while (c.speedKmh[i] < 20) i++;
  const frame = levelFrame(c, i);
  const radius = 10, reach = 3;
  const { behind, ahead } = mapAround(c, i, frame, { radius, reach });
  assert.deepEqual(behind.at(-1), [0, 0]);
  assert.deepEqual(ahead[0], [0, 0]);
  assert.ok(ahead[1][1] > 0, 'the line ahead goes up');
  assert.ok(behind.at(-2)[1] < 0, 'the line driven comes from below');
  // the front left contact point: forward and on the left (x is metres to the right)
  const P = c.tyreContactPoint, d = [P[i * 12] - frame.origin[0], P[i * 12 + 2] - frame.origin[2]];
  const fl = [-(d[0] * frame.left[0] + d[1] * frame.left[2]), d[0] * frame.forward[0] + d[1] * frame.forward[2]];
  assert.ok(fl[0] < 0 && fl[1] > 0, `front left at ${fl}`);
  // exactly the points of mapLine within reach x radius of the front pair's path before and after
  const path = new Float64Array(c.n);
  for (let r = 1; r < c.n; r++) {
    let s = 0;
    for (const w of [0, 1]) s += Math.hypot(P[r * 12 + w * 3] - P[(r - 1) * 12 + w * 3], P[r * 12 + w * 3 + 2] - P[(r - 1) * 12 + w * 3 + 2]) / 2;
    path[r] = path[r - 1] + s;
  }
  const rec = [...mapLine(c).record];
  const want = (r, on) => Math.abs(path[r] - path[i]) <= reach * radius + 1e-9 && on(r);
  assert.equal(behind.length - 1, rec.filter(r => want(r, x => x < i)).length);
  assert.equal(ahead.length - 1, rec.filter(r => want(r, x => x > i)).length);
  assert.ok(behind.length > 5 && ahead.length > 5);
  for (const p of [...behind, ...ahead]) assert.ok(Math.hypot(p[0], p[1]) <= reach * radius + 1e-6, `${p} is too far`);
  // the default: 80 m, three times that of path each way
  const wide = mapAround(c, i, frame);
  assert.ok(wide.behind.length > behind.length && wide.ahead.length > ahead.length);
  assert.ok([...wide.behind, ...wide.ahead].every(p => Math.hypot(p[0], p[1]) <= 240 + 1e-6));
});

// the map's colours: a car on a straight line, 400 records 10 ms apart (5 cm each), that accelerates at +0.3 g
// for records 0..129, coasts for 130..259 and brakes at -0.5 g from 260 on
const longDrive = (long = i => (i < 130 ? 0.3 : i < 260 ? 0 : -0.5)) => {
  const c = driven({ h: 0, travel: [0, 0, 1] });
  c.t = Float64Array.from({ length: c.n }, (_, i) => i * 0.01);
  c.accG = new Float32Array(c.n * 3);
  for (let i = 0; i < c.n; i++) c.accG[i * 3 + 2] = long(i);
  return c;
};

test('mapKinds: -1 where the car slows down, 1 where it speeds up, 0 between; ±0.1 g counts, ±0.09 does not; cached', () => {
  const c = longDrive(), m = mapLine(c), kinds = mapKinds(c);
  assert.ok(kinds instanceof Int8Array);
  assert.equal(kinds.length, m.record.length);
  m.record.forEach((r, k) => assert.equal(kinds[k], r < 130 ? 1 : r < 260 ? 0 : -1, `point ${k} at record ${r}`));
  assert.ok(new Set(kinds).size === 3);
  assert.equal(mapKinds(c), kinds);
  for (const [g, want] of [[0.1, 1], [-0.1, -1], [0.09, 0], [-0.09, 0]]) {
    const k = mapKinds(longDrive(() => g));
    assert.ok(k.every(v => v === want), `${g}: ${[...k]}`);
  }
});

test('mapAround: a kind per point, the car\'s own point from its record; the points themselves are unchanged', () => {
  const c = longDrive(), i = 240, frame = levelFrame(c, i);
  const { behind, ahead, behindKinds, aheadKinds } = mapAround(c, i, frame, { radius: 80 });
  assert.equal(behindKinds.length, behind.length);
  assert.equal(aheadKinds.length, ahead.length);
  assert.ok(aheadKinds.includes(-1), 'the braking is ahead');
  assert.ok(!behindKinds.includes(-1), 'and not behind');
  assert.ok(behindKinds.includes(1));
  assert.equal(behindKinds.at(-1), 0, 'the car\'s own point: coasting at record 240');
  assert.equal(aheadKinds[0], 0);
  assert.equal(mapAround(longDrive(), 300, levelFrame(c, 300)).aheadKinds[0], -1, 'braking at record 300');
});

// ------------------------------------------------------------------ the timeline's zoom

test('zoomSpan: in around a time that keeps its share, out to the whole drive, never under min, never outside', () => {
  const same = (a, b, what) => { near(a.from, b.from, 1e-9, `${what} from`); near(a.to, b.to, 1e-9, `${what} to`); };
  same(zoomSpan(null, 50, 0.5, 0, 100), { from: 25, to: 75 }, 'the middle halves evenly');
  same(zoomSpan(null, 20, 0.5, 0, 100), { from: 10, to: 60 }, 'a time at a fifth stays at a fifth');
  same(zoomSpan({ from: 10, to: 60 }, 20, 1 / 1.25, 0, 100), { from: 12, to: 52 }, 'zoomed further');
  assert.equal(zoomSpan({ from: 25, to: 75 }, 50, 4, 0, 100), null, 'out past the whole drive');
  assert.equal(zoomSpan({ from: 0, to: 80 }, 40, 1.25, 0, 100), null, 'out to exactly the whole drive');
  same(zoomSpan({ from: 10, to: 12 }, 11, 0.25, 0, 100), { from: 10.5, to: 11.5 }, 'never under min');
  same(zoomSpan({ from: 10, to: 12 }, 11, 0.25, 0, 100, 0.2), { from: 10.75, to: 11.25 }, 'another min');
  same(zoomSpan({ from: 80, to: 100 }, 95, 1.8, 0, 100), { from: 64, to: 100 }, 'kept inside at the end');
  same(zoomSpan({ from: 0, to: 20 }, 5, 1.8, 0, 100), { from: 0, to: 36 }, 'kept inside at the start');
  assert.equal(zoomSpan(null, 0.3, 0.5, 0, 0.6), null, 'a drive shorter than min');
});

test('followSpan: the span moves by the least amount that brings the time in, keeping its width', () => {
  assert.deepEqual(followSpan({ from: 10, to: 20 }, 15), { from: 10, to: 20 });
  assert.deepEqual(followSpan({ from: 10, to: 20 }, 10), { from: 10, to: 20 });
  assert.deepEqual(followSpan({ from: 10, to: 20 }, 25), { from: 15, to: 25 });
  assert.deepEqual(followSpan({ from: 10, to: 20 }, 4), { from: 4, to: 14 });
  assert.equal(followSpan(null, 4), null);
});

test('panSpan: the span moved by some seconds, keeping its width, within the drive', () => {
  assert.deepEqual(panSpan({ from: 10, to: 20 }, 1, 0, 100), { from: 11, to: 21 });
  assert.deepEqual(panSpan({ from: 90, to: 100 }, 5, 0, 100), { from: 90, to: 100 });
  assert.deepEqual(panSpan({ from: 2, to: 12 }, -5, 0, 100), { from: 0, to: 10 });
  assert.equal(panSpan(null, 5, 0, 100), null);
});

// ------------------------------------------------------------------ the direction of travel

test('travel: straight, 20 degrees to the left and to the right of the nose, reversing', () => {
  const at = (h, dir, opts = {}) => {
    const c = driven({ h, travel: dir, ...opts }), i = 200;
    return travel(c, i, levelFrame(c, i));
  };
  const deg = 20 * Math.PI / 180;
  // straight along the heading (h 0.3: forward [-sin 0.3, 0, cos 0.3])
  const straight = at(0.3, [-Math.sin(0.3), 0, Math.cos(0.3)]);
  assert.ok(straight.angle < 0.5, `${straight.angle}`);
  near(Math.hypot(straight.dir[0], straight.dir[1], straight.dir[2] - 1), 0, 0.01, 'dir');
  // heading 0: forward +z, the left wheels on +x, so x is the car's left
  const left = at(0, [Math.sin(deg), 0, Math.cos(deg)]);
  near(left.angle, 20, 0.5, 'to the left');
  assert.ok(left.dir[0] > 0);
  const right = at(0, [-Math.sin(deg), 0, Math.cos(deg)]);
  near(right.angle, 20, 0.5, 'to the right');
  assert.ok(right.dir[0] < 0);
  // reversing straight: measured against the tail, 0 not 180
  const back = at(0.3, [Math.sin(0.3), 0, -Math.cos(0.3)]);
  assert.ok(back.angle < 0.5, `${back.angle}`);
  assert.ok(back.dir[2] < 0);
  for (const r of [straight, left, right, back]) {
    near(Math.hypot(...r.dir), 1, 1e-9, 'unit');
    assert.equal(r.dir[1], 0);
  }
});

test('travel: nothing to show while standing or creeping; the first and last records', () => {
  const c = driven({ h: 0, travel: [0, 0, 1], kmh: 3 });
  assert.equal(travel(c, 200, levelFrame(c, 200)), null, '3 km/h');
  const still = driven({ h: 0, travel: [0, 0, 1], ds: 0, kmh: 10 });
  assert.equal(travel(still, 200, levelFrame(still, 200)), null, 'no displacement');
  const go = driven({ h: 0, travel: [0, 0, 1] });
  for (const i of [0, go.n - 1]) {
    const r = travel(go, i, levelFrame(go, i));
    assert.ok(r && r.angle < 0.5 && r.dir[2] > 0.99, `record ${i}`);
  }
});

test('travel: on the recorded drive, a unit direction and an angle from 0 to 90', () => {
  const c = fixture('replay-drive.bin');
  let seen = 0;
  for (let i = 0; i < c.n; i += 7) {
    if (c.speedKmh[i] < 20) continue;
    const r = travel(c, i, levelFrame(c, i));
    assert.ok(r, `record ${i}`);
    near(Math.hypot(...r.dir), 1, 1e-9, `record ${i}: unit`);
    assert.equal(r.dir[1], 0);
    assert.ok(r.angle >= 0 && r.angle <= 90, `record ${i}: ${r.angle}`);
    seen++;
  }
  assert.ok(seen > 50);
});

// ------------------------------------------------------------------ the ground's colours

test('wheelStates: per record and wheel, 1 in the air, 2 on the bump stop, from the marks; the air wins', () => {
  const n = 100, c = { n, t: Float64Array.from({ length: n }, (_, r) => r * 0.003) };
  const t = c.t;
  const s = wheelStates(c, [
    { kind: 'air', wheel: 2, from: t[10], to: t[20] },
    { kind: 'bump', wheel: 2, from: t[15], to: t[30] },
    { kind: 'bump', wheel: 1, from: t[40], to: t[50] },
    { kind: 'air', wheel: 3, from: t[99], to: t[99] }, // a run of the last record alone
  ]);
  assert.equal(s.length, 4);
  for (const a of s) assert.ok(a instanceof Uint8Array && a.length === n);
  const want = [0, 1, 2, 3].map(() => new Uint8Array(n));
  for (let r = 10; r < 20; r++) want[2][r] = 1; // the air mark: from its first record up to the first record after it
  for (let r = 20; r < 30; r++) want[2][r] = 2; // the bump mark, where the air mark does not cover it
  for (let r = 40; r < 50; r++) want[1][r] = 2;
  want[3][99] = 1;
  assert.deepEqual(s, want);
  assert.deepEqual(wheelStates(c, []), [0, 1, 2, 3].map(() => new Uint8Array(n)));
});

test('wheelStates on the air fixture agrees with its air marks within one record per wheel', () => {
  const mk = marks(air, new Float32Array(air.n * 4), null), s = wheelStates(air, mk);
  for (let w = 0; w < 4; w++) {
    const on = s[w].reduce((k, v) => k + (v === 1), 0) * air.step;
    const long = mk.filter(m => m.wheel === w).reduce((k, m) => k + m.to - m.from, 0);
    assert.ok(Math.abs(on - long) <= air.step * 1.01, `wheel ${w}: ${on} s marked, ${long} s of marks`);
  }
});

test('ground with states: ahead the front wheel\'s state, behind the rear wheel\'s, one kind per point', () => {
  const s = wheelStates(air, marks(air, new Float32Array(air.n * 4), null));
  // the front left is in the air from record 162 on; the rear left from 245 to 256
  assert.equal(s[0][161], 0); assert.equal(s[0][162], 1); assert.equal(s[2][244], 0); assert.equal(s[2][250], 1); assert.equal(s[2][256], 0);
  const before = ground(air, 150, { states: s });
  const left = before.lines[0], kinds = before.kinds[0];
  assert.equal(before.kinds.length, 2);
  before.kinds.forEach((k, side) => { assert.ok(k instanceof Uint8Array); assert.equal(k.length, before.lines[side].length); });
  const frontZ = contactIn(air, 150, 150, 0)[2], rearZ = contactIn(air, 150, 150, 2)[2];
  assert.ok(left.some((p, k) => p[2] > frontZ + 0.1 && kinds[k] === 1), 'ahead: the front left will be in the air');
  assert.ok(left.every((p, k) => !(p[2] < rearZ - 0.01) || kinds[k] === 0), 'behind: the rear left was not');
  const after = ground(air, 268, { states: s });
  const rear = contactIn(air, 268, 268, 2), rz = rear[2];
  assert.ok(after.lines[0].some((p, k) => p[2] < rz - 0.1 && after.kinds[0][k] === 1), 'behind: the rear left was in the air');
  assert.equal(after.kinds[0][nearestIndex(rear, after.lines[0])], 0, 'not at the contact point');
  // without states: no kinds, and the same lines and cross lines
  const plain = ground(air, 268);
  assert.equal(plain.kinds, null);
  assert.deepEqual(plain.lines, after.lines);
  assert.deepEqual(plain.cross, after.cross);
});

test('ground with states between the axles: the trailing wheel\'s state for u < 0.5, the leading wheel\'s from 0.5 on', () => {
  const c = driven({ h: 0, travel: [0, 0, 1] }), i = 200, n = c.n; // 5 cm a record, wheelbase 2.2 m
  const none = () => [0, 1, 2, 3].map(() => new Uint8Array(n));
  const between = (states, side, fw, rw) => {
    const g = ground(c, i, { states });
    const zr = contactIn(c, i, i, rw)[2], zf = contactIn(c, i, i, fw)[2];
    return g.lines[side].map((p, k) => [(p[2] - zr) / (zf - zr), g.kinds[side][k]]).filter(([u]) => u > 0.01 && u < 0.99);
  };
  // the rear left in the air from now on: the first half between the axles (its track ahead of it) shows it
  const a = none();
  a[2].fill(1, i);
  const ua = between(a, 0, 0, 2);
  assert.ok(ua.length > 30);
  for (const [u, k] of ua) assert.equal(k, u < 0.5 - 0.02 ? 1 : u >= 0.5 + 0.02 ? 0 : k, `u ${u}`);
  // the front right on its bump stop until now: the second half (its track behind it) shows it
  const b = none();
  b[1].fill(2, 0, i + 1);
  for (const [u, k] of between(b, 1, 1, 3)) assert.equal(k, u < 0.5 - 0.02 ? 0 : u >= 0.5 + 0.02 ? 2 : k, `u ${u}`);
});

// ------------------------------------------------------------------ g values and the g-g chart

/** Columns with n records `dt` apart; long(i), lat(i) give the values (vertical 9, to be ignored). */
const gCols = (n, dt, long, lat = () => 0) => {
  const accG = new Float32Array(n * 3), t = new Float64Array(n);
  for (let i = 0; i < n; i++) { t[i] = i * dt; accG[i * 3] = lat(i); accG[i * 3 + 1] = 9; accG[i * 3 + 2] = long(i); }
  return { n, t, accG };
};

test('gAt: the mean of accG over the records within 0.05 s, longitudinal from k = 2, lateral from k = 0', () => {
  const c = gCols(200, 0.003, () => 0.5, () => -0.25);
  for (const i of [0, 1, 100, 199]) {
    const g = gAt(c, i);
    assert.ok(Math.abs(g.long - 0.5) < 1e-6 && Math.abs(g.lat + 0.25) < 1e-6, `constant at ${i}`);
  }
  // a step: records 0..99 are 1, records 100.. are 0; at record 100 the window is records 84..116 (0.048 s)
  const s = gCols(200, 0.003, i => (i < 100 ? 1 : 0));
  assert.ok(Math.abs(gAt(s, 100).long - 16 / 33) < 1e-6);
  assert.ok(Math.abs(gAt(s, 99).long - 17 / 33) < 1e-6);
  // at the ends only the records there are
  const e = gCols(200, 0.003, i => i);
  assert.ok(Math.abs(gAt(e, 0).long - 8) < 1e-6, 'records 0..16');
  assert.ok(Math.abs(gAt(e, 199).long - 191) < 1e-6, 'records 183..199');
  assert.doesNotThrow(() => gAt(gCols(1, 0.003, () => 1), 0));
  // a window that is not a whole number of records: exactly 0.05 s away is in
  const w = gCols(41, 0.0125, i => i);
  assert.ok(Math.abs(gAt(w, 20).long - 20) < 1e-6);
  // it never walks all the records: a column that throws when read far away
  const far = gCols(100000, 0.003, () => 1);
  const guard = new Proxy(far.accG, { get: (a, k) => (typeof k === 'string' && /^\d+$/.test(k) && Math.abs(Math.floor(k / 3) - 50000) > 20 ? (() => { throw new Error('far'); })() : a[k]) });
  assert.doesNotThrow(() => gAt({ ...far, accG: guard }, 50000));
});

test('ggPoints: one point per 0.05 s of the drive, the mean of its records, cached per columns', () => {
  const c = gCols(334, 0.003, i => (i < 167 ? 1 : -1), i => (i < 167 ? 0.5 : -0.5)); // 0.999 s: 20 pieces
  const g = ggPoints(c);
  assert.equal(g.step, 0.05);
  assert.equal(g.long.length, Math.ceil(c.t[333] / 0.05 - 1e-9));
  assert.equal(g.lat.length, g.long.length);
  assert.ok(g.long instanceof Float32Array && g.lat instanceof Float32Array);
  assert.ok(Math.abs(g.long[0] - 1) < 1e-6 && Math.abs(g.lat[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(g.long.at(-1) + 1) < 1e-6 && Math.abs(g.lat.at(-1) + 0.5) < 1e-6);
  assert.strictEqual(ggPoints(c), g);
  // a piece holds the records from its time to the next one's: records 0..16 (0 to 0.048 s) are piece 0
  const r = gCols(100, 0.003, i => i);
  const m = ggPoints(r);
  assert.ok(Math.abs(m.long[0] - 8) < 1e-6);
  assert.ok(Math.abs(m.long[1] - 25) < 1e-6, 'records 17..33');
  // a piece with no records repeats the one before
  const gap = gCols(3, 0.3, i => [1, 2, 3][i]);
  const p = ggPoints(gap);
  assert.equal(p.long.length, 12);
  assert.deepEqual(Array.from(p.long.slice(0, 7)), [1, 1, 1, 1, 1, 1, 2]);
});

test('ggSpan: the pieces between two times when close, only the new one after a seek, kept inside the drive', () => {
  const args = (a, b, n = 100, most) => ggSpan(a, b, 10, 0.05, n, most);
  assert.deepEqual(args(10.02, 10.17), [0, 3]);
  assert.deepEqual(args(10.17, 10.02), [0, 3], 'backwards');
  assert.deepEqual(args(10.1, 10.1), [2, 2]);
  assert.deepEqual(args(10.0, 10.25), [0, 5], 'exactly most apart: all between');
  assert.deepEqual(args(10.0, 10.5), [10, 10], 'further: the piece at tTo only');
  assert.deepEqual(args(10.5, 10.02), [0, 0], 'a seek backwards');
  assert.deepEqual(args(9.0, 9.1), [0, 0], 'before the start');
  assert.deepEqual(args(100, 200, 100), [99, 99], 'past the end');
  assert.deepEqual(args(14.9, 15.0, 100), [98, 99], 'clamped at the end');
  assert.deepEqual(args(10, 12, 100, 5), [0, 40], 'another most');
});

test('ggScale: the 99% level of the distance from the middle, rounded up to the next 0.5, from 1 to 4', () => {
  // n pieces: `many` at distance d1 along lat, then `few` at distance d2 along long
  const mix = (many, d1, few, d2) => ({ step: 0.05, lat: Float32Array.from([...Array(many).fill(d1), ...Array(few).fill(0)]),
    long: Float32Array.from([...Array(many).fill(0), ...Array(few).fill(d2)]) });
  assert.equal(ggScale(mix(1000, 0.9, 3, 1.9)), 1, 'three peaks are ignored');
  assert.equal(ggScale(mix(1000, 0.9, 10, 1.9)), 1, 'ten of 1010 is under 1%: ignored');
  assert.equal(ggScale(mix(1000, 0.9, 20, 1.9)), 2, 'more than 1% is not ignored');
  assert.equal(ggScale(mix(1000, 1.2, 0, 0)), 1.5);
  assert.equal(ggScale(mix(1000, 0.3, 0, 0)), 1);
  assert.equal(ggScale(mix(1000, 6, 0, 0)), 4);
  assert.equal(ggScale({ step: 0.05, lat: new Float32Array(0), long: new Float32Array(0) }), 1, 'no pieces');
  const diag = { step: 0.05, lat: new Float32Array(1000).fill(0.8), long: new Float32Array(1000).fill(0.8) };
  assert.equal(ggScale(diag), 1.5, '0.8 and 0.8 is a distance of 1.13');
  // a piece that is not a number is left out
  const good = mix(1000, 0.9, 10, 1.9), bad = { step: 0.05, lat: Float32Array.from([...good.lat, NaN]), long: Float32Array.from([...good.long, 0]) };
  assert.equal(ggScale(bad), ggScale(good));
  const allBad = { step: 0.05, lat: Float32Array.from([NaN]), long: Float32Array.from([0]) };
  assert.equal(ggScale(allBad), 1);
  assert.equal(ggScale(mix(1000, 0.5, 0, 0)), 1, 'exactly 0.5 rounds to 0.5, held to the least edge 1');
  assert.equal(ggScale(mix(1000, 1.5, 0, 0)), 1.5, 'exactly on a step stays');
});

// ------------------------------------------------------------------ the sideways chart

/** driven() with a time column: `dt` seconds between records. */
const slideDriven = ({ dt = 0.05, ...opts }) => {
  const c = driven(opts);
  c.t = Float64Array.from({ length: c.n }, (_, i) => i * dt);
  return c;
};
const DEG = Math.PI / 180;

test('slideAt: straight driving has no side, a slide to the left or right has the side of its angle, backwards has a negative ahead', () => {
  const at = (dir, h = 0, kmh = 36) => { const c = slideDriven({ h, travel: dir, kmh }); return slideAt(c, 200); };
  const straight = at([0, 0, 1]);
  near(straight.side, 0, 1e-6, 'side');
  near(straight.ahead, 36, 1e-6, 'ahead');
  const left = at([Math.sin(30 * DEG), 0, Math.cos(30 * DEG)]);
  near(left.side, 18, 1e-3, 'left: 36 sin 30');
  near(left.ahead, 36 * Math.cos(30 * DEG), 1e-3, 'left: ahead');
  const right = at([-Math.sin(30 * DEG), 0, Math.cos(30 * DEG)]);
  near(right.side, -18, 1e-3, 'right');
  near(right.ahead, 36 * Math.cos(30 * DEG), 1e-3, 'right: ahead');
  const back = at([0, 0, -1]);
  near(back.side, 0, 1e-6, 'backwards: side');
  near(back.ahead, -36, 1e-6, 'backwards: ahead');
  // the heading turns the car, not the direction: 20 degrees of heading against a path along z
  const turned = at([0, 0, 1], 20 * DEG);
  near(Math.abs(turned.side), 36 * Math.sin(20 * DEG), 1e-3, 'a nose turned from the path');
});

test('slideAt: standing or creeping, and a speed that is not a number, are 0 and 0', () => {
  const slow = slideDriven({ h: 0, travel: [0, 0, 1], kmh: 3 });
  assert.deepEqual(slideAt(slow, 200), { side: 0, ahead: 0 });
  const still = slideDriven({ h: 0, travel: [0, 0, 1], ds: 0, kmh: 10 });
  assert.deepEqual(slideAt(still, 200), { side: 0, ahead: 0 });
  const nan = slideDriven({ h: 0, travel: [0, 0, 1] });
  nan.speedKmh[200] = NaN;
  assert.deepEqual(slideAt(nan, 200), { side: 0, ahead: 0 });
});

test('slidePoints: the same pieces as ggPoints, the mean of slideAt, a piece without records repeats, cached', () => {
  const c = slideDriven({ h: 0, travel: [Math.sin(30 * DEG), 0, Math.cos(30 * DEG)], dt: 0.003, n: 334 });
  const s = slidePoints(c), g = ggPoints({ ...c, accG: new Float32Array(c.n * 3) });
  assert.equal(s.step, 0.05);
  assert.equal(s.side.length, g.lat.length);
  assert.equal(s.ahead.length, s.side.length);
  assert.ok(s.side instanceof Float32Array && s.ahead instanceof Float32Array);
  near(s.side[3], 18, 1e-3, 'side');
  near(s.ahead[3], 36 * Math.cos(30 * DEG), 1e-3, 'ahead');
  assert.strictEqual(slidePoints(c), s);
  // the mean of the records of a piece: record 100 of 5 m/s then 36 km/h
  const m = slideDriven({ h: 0, travel: [Math.sin(30 * DEG), 0, Math.cos(30 * DEG)], dt: 0.003, n: 334 });
  for (let i = 0; i < 17; i++) m.speedKmh[i] = i < 8 ? 40 : 20; // records 0..16 are piece 0
  const first = slidePoints(m).side[0], expect = (8 * 40 + 9 * 20) / 17 * Math.sin(30 * DEG);
  near(first, expect, 0.05, 'the mean over piece 0');
  // a piece with no records repeats the one before: records 0.3 s apart
  const gap = slideDriven({ h: 0, travel: [0, 0, 1], dt: 0.3, n: 3 });
  gap.speedKmh.set([10, 20, 30]);
  const p = slidePoints(gap);
  assert.equal(p.ahead.length, 12);
  near(p.ahead[0], 10, 1e-4);
  near(p.ahead[5], 10, 1e-4, 'repeats');
  near(p.ahead[6], 20, 1e-4);
});

test('slideScale: the largest sideways speed, up to the next ring, at least 20; rings every 10 up to 50, else every 20', () => {
  const pts = (side, ahead = side.map(() => 0)) => ({ step: 0.05, side: Float32Array.from(side), ahead: Float32Array.from(ahead) });
  assert.equal(slideScale(pts([5])), 20, 'the floor');
  assert.equal(slideScale(pts([])), 20, 'no pieces');
  assert.equal(slideScale(pts([20])), 20, 'exactly on a ring stays');
  assert.equal(slideScale(pts([20.5])), 30);
  assert.equal(slideScale(pts([33.5])), 40, 'the real drive: 33.5 km/h, rings 10, 20, 30, 40');
  assert.equal(slideScale(pts([-33.5, 12])), 40, 'left or right');
  assert.equal(slideScale(pts([50])), 50);
  assert.equal(slideScale(pts([50.5])), 60, 'over 50 the rings are 20 apart');
  assert.equal(slideScale(pts([61])), 80);
  assert.equal(slideScale(pts([0, 1], [147, 1])), 20, 'straight and fast is no sideways speed');
  assert.equal(slideScale(pts([NaN, 33])), 40, 'a point that is not a number is left out');
  assert.equal(slideRing(20), 10);
  assert.equal(slideRing(50), 10);
  assert.equal(slideRing(60), 20);
  assert.equal(slideRing(100), 20);
});

test('drive round 52: slideScale with the chart\'s aspect grows the edge until no moment going forwards is pinned at a side border', () => {
  const pts = (side, ahead) => ({ step: 0.05, side: Float32Array.from(side), ahead: Float32Array.from(ahead) });
  const r60 = Math.PI / 3;
  // the largest |side| is 30 (straight sideways at 80 km/h ahead); one moment at 60 degrees with |side| 28
  const drive = pts([30, 5, -28, 0], [80, 50, 28 / Math.tan(r60), 100]);
  const ring = v => { const step = slideRing(v); return Math.max(20, Math.ceil(v / step - 1e-9) * step); };
  // without an aspect (0, negative, not a number, left out): as today
  for (const a of [undefined, 0, -1.4, NaN]) assert.equal(slideScale(drive, a), 30, `aspect ${a}`);
  // the two sizes: [W, H] of the canvas, the fan 106 px up and 73 px to each side (small), 256 and 148 (big)
  for (const [W, H, want] of [[150, 128, 40], [300, 278, 50]]) {
    const cx = W / 2, cy = H - 14, aspect = (cy - 8) / (W / 2 - 2);
    const edge = slideScale(drive, aspect);
    assert.equal(edge, ring(28 * Math.sin(r60) * aspect), `${W}: the next ring at or above 28 sin 60 x aspect`);
    assert.equal(edge, want, `${W}`);
    // with that edge every moment's sideways part fits inside the picture: none is clamped in x
    for (let p = 0; p < drive.side.length; p++) {
      const s = drive.side[p], f = drive.ahead[p], h = Math.hypot(s, f), ux = h ? s / h * Math.abs(s) : 0;
      assert.ok(Math.abs(ux) * (cy - 8) / edge <= W / 2 - 2 + 1e-9, `${W}: moment ${p} inside`);
      assert.ok(cx + Math.abs(ux) * (cy - 8) / edge <= W - 2 + 1e-9);
    }
  }
  // a moment going backwards (ahead under 0) does not raise the edge: it stays pinned on the base line
  const back = pts([30, -28], [80, -28 / Math.tan(r60)]);
  assert.equal(slideScale(back, 256 / 148), 30);
  // a point that is not a number is left out of the new part too
  assert.equal(slideScale(pts([30, NaN], [80, 1]), 256 / 148), 30);
  // the ring step follows the result: over 50 the rings are 20 apart
  const big = pts([45], [45 / Math.tan(70 * Math.PI / 180)]);
  const v = Math.abs(big.side[0]) / Math.hypot(big.side[0], big.ahead[0]) * Math.abs(big.side[0]) * (256 / 148);
  assert.ok(v > 60 && v < 80, `${v}`);
  assert.equal(slideScale(big, 256 / 148), 80);
  assert.equal(slideScale(big), 50, 'without the aspect: 45 up to 50');
  // when |side| itself is larger than its part times the aspect, |side| decides
  assert.equal(slideScale(pts([33.5], [0]), 0.5), 40);
});

test('sidewaysScore: the sum of the slides\' scores, a total; the angle and the speed count', () => {
  const dir = deg => [Math.sin(deg * DEG), 0, Math.cos(deg * DEG)];
  // 1201 records of 0.05 s: 60 s, the whole drive one slide at a constant angle (smooth 1):
  // its sideways metres times the angle / 10
  const score = opts => sidewaysScore(slideDriven({ h: 0, n: 1201, kmh: 60, ...opts }));
  const s0 = score({ travel: [0, 0, 1] });
  near(s0.distance, 1000, 1e-6, 'distance: 60 s at 60 km/h');
  assert.equal(s0.total, 0);
  assert.equal(s0.score, 0, 'straight');
  assert.ok(!('seconds' in s0), 'no time is worked out any more');
  assert.ok(!('sideways' in s0), 'no sideways metres any more');
  assert.equal(score({ travel: dir(5) }).score, 0, 'exactly 5 degrees do not count');
  assert.equal(score({ travel: dir(5) }).total, 0);
  assert.equal(score({ travel: dir(-5) }).total, 0, 'to the right either');
  near(score({ travel: dir(5.1) }).total, 60 / 3.6 * Math.sin(5.1 * DEG) * 60 * 0.51, 0.01, '5.1 degrees count');
  assert.equal(score({ travel: dir(4) }).score, 0, '4 degrees do not count');
  assert.equal(score({ travel: dir(4) }).total, 0);
  const s30 = score({ travel: dir(30) });
  assert.equal(s30.score, 1500, '30 km/h sideways for 60 s is 500 m, times 30 / 10');
  near(s30.total, 1500, 0.01);
  assert.equal(score({ travel: dir(30), n: 2401 }).score, 3000, 'twice the time, twice the score: a total, not a rate');
  assert.equal(score({ travel: dir(30), kmh: 120 }).score, 3000, 'twice the speed, twice the score');
  assert.equal(score({ travel: dir(30), kmh: 30 }).score, 750);
  assert.equal(score({ travel: dir(-30) }).score, 1500, 'to the right');
  near(score({ travel: dir(6) }).score, 60 / 3.6 * Math.sin(6 * DEG) * 60 * 0.6, 1, '6 degrees count');
  assert.equal(score({ travel: [0, 0, -1] }).score, 0, 'backwards, nose first');
  assert.equal(score({ travel: [0, 0, 1], n: 40 }), null, 'under 100 m');
  assert.equal(score({ travel: [0, 0, 1], kmh: 3 }), null, 'creeping: 50 m');
  // standing time changes nothing: the first half of the records is at 3 km/h (the standing is at the start: a slide
  // that ends with the car stopped scores nothing since round 80, so the moving half is the end)
  const stand = slideDriven({ h: 0, travel: dir(30), kmh: 60, n: 1201 });
  for (let i = 0; i < 600; i++) stand.speedKmh[i] = 3;
  const sr = sidewaysScore(stand);
  assert.ok(sr.distance > 100);
  assert.equal(sr.score, 750, 'as the moving half alone');
  assert.equal(sr.score, sidewaysScore(slideDriven({ h: 0, travel: dir(30), kmh: 60, n: 601 })).score, 'the same as a drive of only that half');
  // cached
  const c = slideDriven({ h: 0, travel: [0, 0, 1], kmh: 60, n: 1201 });
  assert.strictEqual(sidewaysScore(c), sidewaysScore(c));
  // the distance: a hole of 0.5 s in the time, the record after it is left out
  const hole = slideDriven({ h: 0, travel: dir(30), kmh: 60, n: 1201 });
  for (let i = 600; i < hole.n; i++) hole.t[i] += 0.5;
  const h = sidewaysScore(hole);
  near(h.distance, 1000 - 60 / 3.6 * 0.05, 1e-6);
  // a time that goes back is left out too, and the step after it (1.1 s)
  const back = slideDriven({ h: 0, travel: dir(30), kmh: 60, n: 1201 });
  back.t[600] = back.t[599] - 1;
  near(sidewaysScore(back).distance, 1000 - 2 * 60 / 3.6 * 0.05, 1e-6, 'the step back and the step after it are both out');
  // a speed that is not a number is left out too
  const bad = slideDriven({ h: 0, travel: [0, 0, 1], kmh: 60, n: 1201 });
  bad.speedKmh[600] = NaN;
  near(sidewaysScore(bad).distance, 1000 - 60 / 3.6 * 0.05, 1e-6);
  // a speed but no displacement: no direction, so nothing slid: a score of 0, not null
  const none = slideDriven({ h: 0, travel: [0, 0, 1], ds: 0, kmh: 60, n: 1201 });
  assert.equal(sidewaysScore(none).score, 0);
});

test('slidePoints and sidewaysScore on the recorded drive: finite pieces, an edge of at least 20, a whole-metre score', () => {
  const c = fixture('replay-drive.bin');
  const s = slidePoints(c);
  for (let p = 0; p < s.side.length; p++) assert.ok(Number.isFinite(s.side[p]) && Number.isFinite(s.ahead[p]), `piece ${p}`);
  assert.ok(slideScale(s) >= 20);
  const r = sidewaysScore(c);
  assert.ok(r, 'the fixture is a drive of more than 100 m');
  assert.ok(Number.isInteger(r.score) && r.score >= 0, `${r.score}`);
  assert.equal(r.score, Math.round(r.total));
  assert.ok(!('seconds' in r) && !('sideways' in r));
});

test('ggClamp: a point beyond the edge goes on the edge in the same direction; NaN to the middle', () => {
  assert.deepEqual(ggClamp(0.3, -0.4, 1), [0.3, -0.4]);
  const c = ggClamp(3, 4, 2);
  assert.ok(Math.abs(c[0] - 1.2) < 1e-12 && Math.abs(c[1] - 1.6) < 1e-12);
  assert.deepEqual(ggClamp(0.6, 0.8, 1), [0.6, 0.8], 'exactly on the edge');
  assert.deepEqual(ggClamp(0, 0, 1), [0, 0]);
  assert.deepEqual(ggClamp(NaN, 1, 1), [0, 0]);
  assert.deepEqual(ggClamp(1, Infinity, 1), [0, 0]);
});

test('zoomSpan: eight notches in and eight out is the whole drive again, not a hair under it', () => {
  let span = null;
  for (let k = 0; k < 8; k++) span = zoomSpan(span, 37.3, 0.8, 0, 100);
  assert.ok(span && span.to - span.from < 20);
  for (let k = 0; k < 8; k++) span = zoomSpan(span, 37.3, 1.25, 0, 100);
  assert.equal(span, null);
});

test('keyForReplay: the replay takes the key unless the key clearly belongs to something else', () => {
  const k = o => keyForReplay({ tag: 'BODY', type: '', editable: false, inPlayer: false, inDialog: false, byKeyboard: false, ctrl: false, alt: false, meta: false, ...o });
  assert.equal(k({}), true, 'body');
  assert.equal(k({ tag: 'HTML' }), true);
  assert.equal(k({ tag: 'BUTTON' }), true, 'a button clicked with the mouse');
  assert.equal(k({ tag: 'BUTTON', byKeyboard: true }), false, 'a button reached with Tab');
  assert.equal(k({ tag: 'INPUT', type: 'checkbox' }), true, 'a checkbox clicked with the mouse');
  assert.equal(k({ tag: 'INPUT', type: 'checkbox', byKeyboard: true }), false, 'a checkbox reached with Tab');
  for (const type of ['radio', 'button', 'submit', 'reset']) assert.equal(k({ tag: 'INPUT', type }), true, type);
  for (const type of ['number', 'text', 'search', '']) {
    assert.equal(k({ tag: 'INPUT', type }), false, type);
    assert.equal(k({ tag: 'INPUT', type, inPlayer: true }), false, `${type} in the player`);
  }
  assert.equal(k({ tag: 'SELECT', inPlayer: true }), false);
  assert.equal(k({ tag: 'SELECT' }), false);
  assert.equal(k({ tag: 'TEXTAREA' }), false);
  assert.equal(k({ tag: 'DIV', editable: true }), false);
  assert.equal(k({ tag: 'BUTTON', inPlayer: true, byKeyboard: true }), true, 'a button of the player with the keyboard focus');
  assert.equal(k({ tag: 'A', byKeyboard: true }), false, 'a link reached with Tab');
  assert.equal(k({ inDialog: true }), false);
  for (const m of ['ctrl', 'alt', 'meta']) assert.equal(k({ [m]: true }), false, m);
});

test('drive round 63: keyForReplay takes Ctrl+arrow only with the skip fact, by the same rule as the other keys', () => {
  const k = o => keyForReplay({ tag: 'BODY', type: '', editable: false, inPlayer: false, inDialog: false, byKeyboard: false, ctrl: true, alt: false, meta: false, skip: true, ...o });
  assert.equal(k({}), true, 'on the body');
  assert.equal(k({ inPlayer: true, tag: 'BUTTON' }), true, 'inside the player');
  assert.equal(k({ tag: 'BUTTON' }), true, 'a button clicked with the mouse');
  assert.equal(k({ tag: 'BUTTON', inPlayer: true, byKeyboard: true }), true, 'a button of the player with the keyboard focus');
  assert.equal(k({ tag: 'INPUT', type: 'text' }), false, 'a text input');
  assert.equal(k({ tag: 'INPUT', type: 'number', inPlayer: true }), false, 'a number input in the player');
  assert.equal(k({ tag: 'SELECT', inPlayer: true }), false, 'a select');
  assert.equal(k({ tag: 'TEXTAREA' }), false);
  assert.equal(k({ tag: 'DIV', editable: true }), false);
  assert.equal(k({ inDialog: true }), false, 'a dialog');
  assert.equal(k({ tag: 'A', byKeyboard: true }), false, 'a control outside the player reached with Tab');
  assert.equal(k({ alt: true }), false, 'Alt');
  assert.equal(k({ meta: true }), false, 'Meta');
  // Ctrl without the skip fact (Space, plain steps, - and +, Ctrl+Shift+arrow) is still refused
  assert.equal(k({ skip: false }), false, 'Ctrl without the fact');
  assert.equal(keyForReplay({ tag: 'BODY', type: '', editable: false, inPlayer: false, inDialog: false, byKeyboard: false, ctrl: true, alt: false, meta: false }), false, 'no fact at all');
  // the skip fact does not take a key that has no Ctrl, and does not change the old keys
  assert.equal(k({ ctrl: false, skip: false }), true);
  assert.equal(k({ ctrl: false, skip: true }), true, 'the page decides the fact; without Ctrl the old rule holds');
  assert.equal(k({ ctrl: false, skip: false, tag: 'INPUT', type: 'text' }), false);
});

test('drive round 62: typingIn, the rule of a field the player types or picks in, shared by the replay\'s keys and the camera keys', () => {
  const t = o => typingIn({ tag: 'BODY', type: '', editable: false, ...o });
  assert.equal(t({}), false, 'body');
  assert.equal(t({ tag: 'HTML' }), false);
  assert.equal(t({ tag: 'BUTTON' }), false);
  assert.equal(t({ tag: 'A' }), false);
  for (const type of ['checkbox', 'radio', 'button', 'submit', 'reset']) assert.equal(t({ tag: 'INPUT', type }), false, type);
  for (const type of ['number', 'text', 'search', '']) assert.equal(t({ tag: 'INPUT', type }), true, type);
  assert.equal(t({ tag: 'TEXTAREA' }), true);
  assert.equal(t({ tag: 'SELECT' }), true);
  assert.equal(t({ tag: 'DIV', editable: true }), true);
  // keyForReplay asks it, and the rule is written once
  const src = readFileSync(new URL('../js/setups/telemetry.js', import.meta.url), 'utf8');
  const kfr = src.slice(src.indexOf('export function keyForReplay('), src.indexOf('\n}\n', src.indexOf('export function keyForReplay(')));
  assert.match(kfr, /typingIn\(\{ tag, type, editable \}\)/);
  assert.equal(src.split("'TEXTAREA'").length, 2, 'TEXTAREA once in the file');
  assert.equal(src.split("'checkbox', 'radio', 'button', 'submit', 'reset'").length, 2);
});

test('mapZoom: a wheel notch changes the map radius by 1.25, kept within 5 m (drive round 118; 25 m before) and 400 m', () => {
  const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
  close(mapZoom(80, -100), 64, 'in');
  close(mapZoom(80, 100), 100, 'out');
  assert.equal(mapZoom(80, 0), 80);
  assert.equal(mapZoom(80, NaN), 80);
  assert.equal(mapZoom(6, -100), 5);
  assert.equal(mapZoom(5, -100), 5);
  assert.equal(mapZoom(390, 100), 400);
  assert.equal(mapZoom(400, 100), 400);
  close(mapZoom(NaN, 100), 100, 'not a number counts as 80');
  close(mapZoom(-5, -100), 64, 'negative counts as 80');
  let r = 80;
  // four notches each way; eight in from 80 is 80 / 1.25^8, 13 m (round 118: no longer the 25 m limit)
  for (let k = 0; k < 4; k++) r = mapZoom(r, -100);
  for (let k = 0; k < 4; k++) r = mapZoom(r, 100);
  close(r, 80, 'four in, four out');
  close(mapZoom(mapZoom(mapZoom(mapZoom(mapZoom(mapZoom(mapZoom(mapZoom(80, -100), -100), -100), -100), -100), -100), -100), -100), 80 / 1.25 ** 8, 'eight in');
});

test('mapZoom: the zoom follows how far the wheel was turned, one notch at most per event (drive round 118: pixels count four times)', () => {
  const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
  close(mapZoom(80, -12.5), 80 / 1.25 ** 0.5, 'an eighth of a notch of pixels is half a step');
  close(mapZoom(80, 10), 80 * 1.25 ** 0.4, 'a tenth out counts four times');
  close(mapZoom(80, -25), 64, '25 px is a full notch (50 px before round 118)');
  close(mapZoom(80, -24), 80 / 1.25 ** 0.96, '24 px does not quite');
  close(mapZoom(80, -240), 64, 'never more than one notch');
  close(mapZoom(80, 1000), 100, 'never more than one notch, out');
  close(mapZoom(80, 3, 1), 100, 'three lines');
  close(mapZoom(80, -3, 1), 64, 'three lines in');
  close(mapZoom(80, 1, 1), 80 * 1.25 ** (1 / 3), 'one line');
  close(mapZoom(80, 1, 2), 100, 'a page');
  close(mapZoom(80, -100, 7), 64, 'an unknown mode counts as pixels');
  let r = 80;
  for (let k = 0; k < 25; k++) r = mapZoom(r, -4);
  close(r, 80 / 1.25 ** 4, 'a slow trackpad scroll of 100 px is 4 notches (2 before round 118)');
});

test('drive round 118: a 10 px pixel-mode turn zooms by 1.25^0.4 (1.25^0.2 before): a trackpad zooms the map twice as fast; lines, pages and a full notch as before', () => {
  const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
  close(mapZoom(80, -10), 80 / 1.25 ** 0.4, 'in');
  close(mapZoom(80, 10), 80 * 1.25 ** 0.4, 'out');
  close(mapZoom(80, -100), 64, 'a mouse notch: one step');
  close(mapZoom(80, -1000), 64, 'never more than one notch an event');
  close(mapZoom(80, -1, 1), 80 / 1.25 ** (1 / 3), 'a line as before');
  close(mapZoom(80, 1, 2), 100, 'a page as before');
  const src = readFileSync(new URL('../js/setups/telemetry.js', import.meta.url), 'utf8');
  assert.ok(src.includes('const MAP_PIXEL_BOOST = 4;'));
});

test('drive round 118: mapZoom zooms in to MAP_MIN_RADIUS_M, 5 m, and stops there; a kept 5 m stays, a smaller radius is raised to it', () => {
  const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
  assert.equal(MAP_MIN_RADIUS_M, 5);
  // from 25 m (the old limit) a few notches in: 20, 16, 12.8, 10.24, 8.19, 6.55, 5.24, then 5
  let r = 25;
  for (let k = 1; k <= 7; k++) { r = mapZoom(r, -100); close(r, 25 / 1.25 ** k, `notch ${k}`); }
  r = mapZoom(r, -100);
  assert.equal(r, 5, 'the eighth stops at 5 m');
  assert.equal(mapZoom(r, -100), 5, 'and stays there');
  assert.equal(mapZoom(5, -3, 1), 5, 'lines too');
  close(mapZoom(5, 100), 6.25, 'out again from 5 m');
  // a kept radius (storedMapRadius: no turn, the page's upper limit)
  assert.equal(mapZoom(5, 0, 0, 1e6), 5, 'a kept 5 m stays');
  assert.equal(mapZoom(12, 0, 0, 1e6), 12, 'between the old and the new limit: kept as it is');
  for (const v of [4.99, 3, 0.5]) assert.equal(mapZoom(v, 0, 0, 1e6), 5, `${v} m raised to 5 m`);
  // with a drive's limit (useReplay)
  assert.equal(mapZoom(5, 0, 0, 400), 5);
  // the doc comment states it
  const src = readFileSync(new URL('../js/setups/telemetry.js', import.meta.url), 'utf8');
  const doc = src.slice(src.lastIndexOf('/**', src.indexOf('export function mapZoom(')), src.indexOf('export function mapZoom('));
  assert.match(doc, /MAP_MIN_RADIUS_M/);
  assert.doesNotMatch(doc, /25 m/);
});

// ------------------------------------------------------------------ the wheels' angles

const spinCols = (t, speeds) => ({ n: t.length, t: Float64Array.from(t), wheelAngularSpeed: Float32Array.from(speeds.flat()) });

test('wheelTurns: the angle each wheel has turned since the first record, from its own recorded speed', () => {
  const near1 = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
  // one wheel at 2 rad/s, 0.5 s apart
  let w = wheelTurns(spinCols([0, 0.5, 1, 1.5], [[2, 0, 0, 0], [2, 0, 0, 0], [2, 0, 0, 0], [2, 0, 0, 0]]));
  assert.ok(w instanceof Float32Array && w.length === 16);
  [0, 1, 2, 3].forEach(i => { near1(w[i * 4], i, 1e-5, `front left at ${i}`); for (let k = 1; k < 4; k++) near1(w[i * 4 + k], 0, 1e-5, `wheel ${k}`); });
  // each wheel its own
  w = wheelTurns(spinCols([0, 1], [[1, 2, 3, 4], [1, 2, 3, 4]]));
  [0, 1, 2, 3].forEach(k => { assert.equal(w[k], 0); near1(w[4 + k], k + 1, 1e-5, `wheel ${k}`); });
  // the mean of the two records
  w = wheelTurns(spinCols([0, 1], [[0, 0, 0, 0], [4, 0, 0, 0]]));
  near1(w[4], 2, 1e-5, 'mean');
  // kept within 0 .. 2 pi
  w = wheelTurns(spinCols([0, 0.25, 0.5], [[4 * Math.PI, 0, 0, 0], [4 * Math.PI, 0, 0, 0], [4 * Math.PI, 0, 0, 0]]));
  near1(w[4], Math.PI, 1e-5, 'half a turn');
  near1(Math.sin(w[8]), 0, 1e-4, 'sine of a whole turn');
  near1(Math.cos(w[8]), 1, 1e-4, 'cosine of a whole turn');
  for (const v of w) assert.ok(v >= 0 && v <= 2 * Math.PI + 1e-6);
  // backwards
  w = wheelTurns(spinCols([0, 0.5], [[-2, 0, 0, 0], [-2, 0, 0, 0]]));
  near1(w[4], 2 * Math.PI - 1, 1e-5, 'back');
  // a speed that is not a number counts as 0
  w = wheelTurns(spinCols([0, 1, 2, 3], [[1, 0, 0, 0], [NaN, 0, 0, 0], [1, 0, 0, 0], [1, 0, 0, 0]]));
  assert.ok([...w].every(Number.isFinite));
  near1(w[3 * 4], 0.5 + 0.5 + 1, 1e-5, 'the NaN record counts as 0');
  // empty, and cached
  assert.equal(wheelTurns(spinCols([], [])).length, 0);
  const c = spinCols([0, 1], [[1, 1, 1, 1], [1, 1, 1, 1]]);
  assert.strictEqual(wheelTurns(c), wheelTurns(c));
  // a long drive keeps its precision
  const n = 300000, t = Float64Array.from({ length: n }, (_, i) => i * 0.003);
  const sp = new Float32Array(n * 4).fill(130);
  const long = wheelTurns({ n, t, wheelAngularSpeed: sp });
  const want = (130 * 0.003 * (n - 1)) % (2 * Math.PI);
  near1(long[(n - 1) * 4], want, 1e-3, 'a long drive');
});

test('speedStep: one place slower or faster in the list, staying at the ends', () => {
  const S = [0.02, 0.05, 0.1, 0.25, 0.5, 1];
  assert.equal(speedStep(S, 0.25, 1), 0.5);
  assert.equal(speedStep(S, 0.25, -1), 0.1);
  assert.equal(speedStep(S, 1, 1), 1);
  assert.equal(speedStep(S, 0.02, -1), 0.02);
  let v = 0.02;
  for (let k = 0; k < 6; k++) v = speedStep(S, v, 1);
  assert.equal(v, 1);
  for (let k = 0; k < 6; k++) v = speedStep(S, v, -1);
  assert.equal(v, 0.02);
  assert.equal(speedStep(S, 0.3, 1), 0.5, '0.3 counts as 0.25');
  assert.equal(speedStep(S, 0.3, -1), 0.1);
  assert.ok(S.includes(speedStep(S, NaN, 1)), 'not a number: a speed of the list');
  assert.equal(speedStep(S, NaN, -1), 0.02, 'NaN counts as the slowest');
});

test('mapAround: the record of each point, the car\'s own point is record i', () => {
  const c = longDrive(), i = 240, frame = levelFrame(c, i);
  const { behind, ahead, behindRecords, aheadRecords } = mapAround(c, i, frame, { radius: 80 });
  assert.equal(behindRecords.length, behind.length);
  assert.equal(aheadRecords.length, ahead.length);
  assert.equal(behindRecords.at(-1), i);
  assert.equal(aheadRecords[0], i);
  for (let k = 1; k < behindRecords.length; k++) assert.ok(behindRecords[k] > behindRecords[k - 1], 'rising along behind');
  for (let k = 1; k < aheadRecords.length; k++) assert.ok(aheadRecords[k] > aheadRecords[k - 1], 'and along ahead');
  assert.ok(behindRecords.length > 2 && aheadRecords.length > 2);
});

test('mapPick: the nearest place on the line within reach, with the drive\'s time there', () => {
  const t = new Float64Array(50);
  for (let k = 0; k < 50; k++) t[k] = k / 10;
  const cols = { t, n: 50 };
  const map = { behind: [[0, -20], [0, -10], [0, 0]], behindRecords: [0, 10, 20],
    ahead: [[0, 0], [0, 10], [10, 10]], aheadRecords: [20, 30, 40] };
  const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} vs ${b}`);
  const is = (got, x, y, time, m) => { assert.ok(got, m); near(got.x, x, `${m} x`); near(got.y, y, `${m} y`); near(got.time, time, `${m} time`); };
  is(mapPick(cols, map, 1, 5, 3), 0, 5, 2.5, 'half way along the first segment ahead');
  is(mapPick(cols, map, 1, -15, 3), 0, -15, 0.5, 'behind');
  is(mapPick(cols, map, 4, 12, 3), 4, 10, 3.4, 'the second segment ahead');
  assert.equal(mapPick(cols, map, 5, 5, 3), null, 'too far');
  // two segments 5 m away: the one nearer in time to record 20 (time 2) wins, (0, 5) at 2.5 rather than (5, 10) at 3.5
  is(mapPick(cols, map, 5, 5, 6), 0, 5, 2.5, 'a tie');
  is(mapPick(cols, map, 12, 12, 3), 10, 10, 4, 'past the end');
  is(mapPick(cols, map, 0.5, 0, 3), 0, 0, 2, 'the car\'s own point');
  is(mapPick(cols, map, 0, 5, 0), 0, 5, 2.5, 'reach 0, exactly on the line');
  assert.equal(mapPick(cols, { behind: [[0, 0]], behindRecords: [5], ahead: [[0, 0]], aheadRecords: [5] }, 0, 0, 3), null, 'no segment');
  assert.equal(mapPick(cols, map, NaN, 5, 3), null);
  assert.equal(mapPick(cols, map, 1, Infinity, 3), null);
  assert.equal(mapPick(cols, map, 1, 5, NaN), null);
});

test('dragSpan: the picture follows the pointer, within the drive', () => {
  const d = (s, dx, w) => dragSpan(s, dx, w, 0, 100);
  assert.deepEqual(d({ from: 10, to: 20 }, 50, 500), { from: 9, to: 19 });
  assert.deepEqual(d({ from: 10, to: 20 }, -50, 500), { from: 11, to: 21 });
  assert.deepEqual(d({ from: 2, to: 12 }, 250, 500), { from: 0, to: 10 });
  assert.deepEqual(d({ from: 85, to: 95 }, -500, 500), { from: 90, to: 100 });
  assert.equal(d(null, 50, 500), null);
  const s = { from: 10, to: 20 };
  for (const w of [0, NaN, -5]) assert.deepEqual(d(s, 50, w), s);
  assert.deepEqual(d(s, NaN, 500), s);
  assert.deepEqual(d({ from: 40, to: 50 }, -500, 500), { from: 50, to: 60 });
});

test('mapPan: the picture follows the pointer, the car stays within the radius', () => {
  const O = { x: 0, y: 0 };
  assert.deepEqual(mapPan(O, 30, 0, 2, 80), { x: -15, y: 0 });
  assert.deepEqual(mapPan(O, 0, 30, 2, 80), { x: 0, y: 15 });
  assert.deepEqual(mapPan({ x: 10, y: -5 }, -20, 10, 2, 80), { x: 20, y: 0 });
  assert.deepEqual(mapPan(O, -400, 0, 2, 80), { x: 80, y: 0 });
  assert.deepEqual(mapPan(O, 0, -400, 2, 80), { x: 0, y: -80 });
  assert.deepEqual(mapPan({ x: 60, y: -70 }, 0, 0, 1, 25), { x: 25, y: -25 });
  assert.deepEqual(mapPan(null, 30, 0, 2, 80), { x: -15, y: 0 });
  assert.deepEqual(mapPan({ x: NaN, y: 3 }, 0, 0, 2, 80), O);
  const p = { x: 10, y: 20 };
  for (const s of [0, NaN, -2]) assert.deepEqual(mapPan(p, 30, 30, s, 80), p, `scale ${s}`);
  assert.deepEqual(mapPan(p, NaN, 30, 2, 80), p);
  assert.deepEqual(mapPan(p, 30, NaN, 2, 80), p);
  for (const r of [0, NaN, -5]) assert.deepEqual(mapPan(p, 1, 1, 2, r), O, `radius ${r}`);
  const out = mapPan(p, 0, 0, 2, 80);
  assert.notEqual(out, p);
  assert.deepEqual(p, { x: 10, y: 20 });
});

// ------------------------------------------------------------------ the drive's best slides

/** A drive of 36 km/h (the speed column is `kmh`, which sets the scores: the path is the same), heading 0, 20 records per piece of 0.05 s (dt 0.0025), one angle in degrees per piece
 *  (to the left, 0 = straight on): the path turns with the angle, the nose does not. */
const slideDrive = (angles, exact = false, kmh = 36) => {
  const n = angles.length * 20, cols = { n, heading: new Float32Array(n), speedKmh: new Float32Array(n).fill(kmh),
    tyreContactPoint: new (exact ? Float64Array : Float32Array)(n * 12), accG: new Float32Array(n * 3), t: Float64Array.from({ length: n }, (_, i) => i * 0.0025) };
  let x = 0, z = 0;
  for (let r = 0; r < n; r++) {
    const a = angles[Math.floor(r / 20)] * DEG;
    for (const [w, along, across] of [[0, 1.1, 0.7], [1, 1.1, -0.7], [2, -1.1, 0.7], [3, -1.1, -0.7]]) {
      cols.tyreContactPoint[r * 12 + w * 3] = x + across;
      cols.tyreContactPoint[r * 12 + w * 3 + 2] = z + along;
    }
    if (exact) { x += a ? 0.015625 : 0; z += a ? 0.0234375 : 0.03125; } // sums of powers of two, so equal runs score exactly equal
    else { x += Math.sin(a) * 0.025; z += Math.cos(a) * 0.025; }
  }
  return cols;
};
/** pieces: [straight pieces, slide pieces, angle] runs, then straight pieces. */
const slideRuns = (...runs) => runs.flatMap(([gap, len, deg]) => [...Array(gap).fill(0), ...Array(len).fill(deg)]).concat(Array(10).fill(0));

test('slides: straight driving has none, nothing driven has none', () => {
  assert.deepEqual(slides(slideDrive(Array(60).fill(0))), []);
  assert.deepEqual(slides(slideDrive([])), []);
});

test('slides: one slide has the first record of its first piece, the last of its last, its score, its peak angle and its smoothness', () => {
  const c = slideDrive(slideRuns([10, 20, 30])); // pieces 10 to 29 at 30 degrees
  const r = slides(c);
  assert.equal(r.length, 1);
  assert.equal(r[0].from, 200, 'the first record of piece 10');
  assert.equal(r[0].to, 599, 'the last record of piece 29');
  near(r[0].score, 20 * 0.25 * 3, 1.2, '20 pieces x 18 km/h / 3.6 x 0.05 s = 5 m, x 30 / 10');
  near(r[0].peak, 30, 0.5, 'peak');
  assert.equal(r[0].smooth, 1, 'a constant angle');
  const sp = slidePoints(c);
  let sum = 0;
  for (let p = 10; p < 30; p++) sum += Math.abs(sp.side[p]) / 3.6 * sp.step * Math.atan2(Math.abs(sp.side[p]), Math.abs(sp.ahead[p])) / DEG / 10;
  near(r[0].score, sum, 1e-6, 'the sum over its pieces');
  assert.deepEqual(slides(c), r, 'the same again');
});

/** slideDrive with the speed column at 360 km/h: every slide scores ten times more, so none is under the 1 point floor. */
const fastDrive = angles => slideDrive(angles, false, 360);

test('slides: 5 pieces (0.25 s) are not a slide, 6 (0.3 s) are; 4 degrees are not, 6 are (over 5 degrees, as the score counts)', () => {
  assert.equal(slides(fastDrive(slideRuns([10, 5, 30]))).length, 0);
  assert.equal(slides(fastDrive(slideRuns([10, 6, 30]))).length, 1);
  assert.equal(slides(fastDrive(slideRuns([10, 20, 4]))).length, 0);
  assert.equal(slides(fastDrive(slideRuns([10, 20, 6]))).length, 1);
  assert.equal(slides(fastDrive(slideRuns([10, 20, 5]))).length, 0, 'exactly 5 degrees is not a slide');
  assert.equal(slides(fastDrive(slideRuns([10, 20, -5]))).length, 0, 'to the right either');
  assert.equal(slides(fastDrive(slideRuns([10, 20, 5.1]))).length, 1, '5.1 degrees are');
  // a run that dips to exactly 5 degrees in the middle is two runs
  assert.equal(slides(fastDrive(slideRuns([10, 8, 30], [0, 3, 5], [0, 8, 30]))).length, 2);
  // isSlid: the one rule of both
  assert.equal(isSlid(0, 50), false);
  assert.equal(isSlid(50 * Math.tan(5 * DEG), 50), false, 'exactly 5 degrees, with the float margin');
  assert.equal(isSlid(-50 * Math.tan(5 * DEG), -50), false, 'either side, backwards too');
  assert.equal(isSlid(50 * Math.tan(5.1 * DEG), 50), true);
  assert.equal(isSlid(-50 * Math.tan(5.1 * DEG), -50), true);
  assert.equal(isSlid(10, 0), true, 'going straight sideways');
  assert.equal(isSlid(0, 0), false);
  assert.equal(isSlid(NaN, 5), false);
  assert.equal(slides(fastDrive(slideRuns([10, 20, 9]))).length, 1, '9 degrees are a slide');
});

test('slides: a slide in the drive\'s first piece, one in its last piece, a hole in the time inside a run', () => {
  // the first piece: no straight pieces before it
  const first = slides(slideDrive(slideRuns([0, 20, 30])));
  assert.equal(first.length, 1);
  assert.equal(first[0].from, 0, 'from the first record');
  assert.equal(first[0].to, 399);
  // the last piece: the drive ends inside the slide (30 pieces: 10 straight, then 20 at 30 degrees)
  const tail = slideDrive([...Array(10).fill(0), ...Array(20).fill(30)]);
  const last = slides(tail);
  assert.equal(last.length, 1);
  assert.equal(last[0].from, 200);
  assert.equal(last[0].to, tail.n - 1, 'to the last record');
  // a hole of 1 s inside a run: the pieces of the hole hold no record and repeat the one before, so it is one slide, from the first record before to the last after
  const c = slideDrive(slideRuns([10, 20, 30]));
  for (let i = 400; i < c.n; i++) c.t[i] += 1;
  const r = slides(c);
  assert.equal(r.length, 1, 'one slide across the hole');
  assert.equal(r[0].from, 200);
  assert.equal(r[0].to, 599);
});

test('slides: a hole of 0.5 s in the recording inside a slide adds nothing to its score; the slide still runs across it', () => {
  const whole = slideDrive(slideRuns([10, 20, 30]));
  const holed = slideDrive(slideRuns([10, 20, 30]));
  for (let i = 400; i < holed.n; i++) holed.t[i] += 0.5; // the pieces of the hole hold no record and repeat the one before
  const [a] = slides(whole), [b] = slides(holed);
  assert.equal(b.from, 200);
  assert.equal(b.to, 599, 'across the hole');
  near(b.score, a.score, 0.03 * a.score, 'the score of its 20 pieces with records, not of the 30 pieces of its length');
  assert.equal(b.peak, a.peak, 'peak as before');
  assert.equal(b.smooth, a.smooth);
});

test('slides: a slide to the right counts the same, backwards driving is not a slide, a piece of 0 and 0 breaks a run', () => {
  assert.equal(slides(slideDrive(slideRuns([10, 20, -30]))).length, 1);
  const c = slideDrive(slideRuns([10, 20, 30]));
  c.speedKmh.fill(2); // creeping: no direction of travel, side and ahead 0
  assert.equal(slides(c).length, 0);
});

test('slides: nine slides give the best seven, the largest score first, and `most` cuts it shorter', () => {
  // lengths in pieces, in drive order: 8, 14, 7, 20, 11, 16, 17, 12, 25 (25 is the best)
  const lens = [8, 14, 7, 20, 11, 16, 17, 12, 25];
  const c = slideDrive(slideRuns(...lens.map(len => [12, len, 30])));
  const seven = slides(c);
  assert.equal(seven.length, 7, 'the default is 7');
  assert.deepEqual(seven.map(s => Math.round((s.to - s.from + 1) / 20)), [25, 20, 17, 16, 14, 12, 11], 'the two weakest (8 and 7) are left out');
  for (let k = 1; k < seven.length; k++) assert.ok(seven[k - 1].score > seven[k].score);
  assert.deepEqual(slides(c, 3).map(s => s.from), seven.slice(0, 3).map(s => s.from));
  assert.equal(slides(c, 20).length, 9);
});

test('slides: equal scores, the earlier one first', () => {
  const r = slides(slideDrive(slideRuns([10, 10, 30], [10, 10, 30]), true));
  assert.equal(r.length, 2);
  assert.equal(r[0].score, r[1].score, 'the same score');
  assert.ok(r[0].from < r[1].from);
});

test('mapSlides: 1 for the points of the line inside the only slide, 0 for the others; one per point; cached', () => {
  const c = slideDrive(slideRuns([10, 20, 30]));
  const m = mapLine(c), k = mapSlides(c), [s] = slides(c);
  assert.ok(k instanceof Float32Array);
  assert.equal(k.length, m.record.length);
  m.record.forEach((r, j) => assert.equal(k[j], r >= s.from && r <= s.to ? 1 : 0, `point ${j} at record ${r}`));
  assert.ok(k.includes(1) && k.includes(0));
  assert.strictEqual(mapSlides(c), k);
  assert.ok(mapSlides(slideDrive(Array(40).fill(0))).every(v => v === 0));
});

test('slides: the 7 best whatever their share of the best; a slide scoring under 1 point is left out, one over it stays', () => {
  // one very good slide and eight small ones of at least 1 point: the list has 7
  const c = slideDrive(slideRuns([12, 40, 30], ...Array(8).fill([12, 6, 30])));
  const all = slides(c, 20);
  assert.equal(all.length, 9, 'the small ones are listed, though far under a quarter of the best');
  assert.ok(all[8].score >= 1 && all[8].score < all[0].score / 4, 'they are under a quarter of the best');
  assert.equal(slides(c).length, 7);
  // a slide under 1 point is left out, a drive with only such slides lists none
  assert.equal(slides(slideDrive(slideRuns([12, 6, 6]))).length, 0, '6 pieces at 6 degrees score under 1');
  assert.equal(slides(slideDrive(slideRuns([12, 40, 30], [12, 6, 6]))).length, 1, 'beside a good one too');
  // the floor is 1 point: a slide of 1.0001 points stays, one of 0.9999 goes
  const make = want => {
    const s = slides(slideDrive(slideRuns([12, 6, 30])))[0].score; // at 36 km/h; the score is in proportion to the speed
    return slideDrive(slideRuns([12, 6, 30]), false, 36 * want / s);
  };
  assert.equal(slides(make(1.0001)).length, 1, '1.0001 points stay');
  assert.equal(slides(make(0.9999)).length, 0, '0.9999 points go');
  // many equal slides: still 7 at most
  assert.equal(slides(slideDrive(slideRuns(...Array(9).fill([12, 10, 30])))).length, 7);
});

// round 50: the score weighs the sideways metres by the angle and by how smooth the slide is
/** The slide angle of every piece of slidePoints(c), in degrees. */
const pieceAngles = c => { const sp = slidePoints(c); return [...sp.side].map((s, p) => Math.atan2(Math.abs(s), Math.abs(sp.ahead[p])) / DEG); };
/** The pieces of a slide of slideDrive (20 records a piece): [its first piece, the piece after its last]. */
const slidePieces = s => [Math.round(s.from / 20), Math.round((s.to + 1) / 20)];
/** A slide's sideways metres: the sum over its pieces of |side| / 3.6 x step. */
const metresOf = (c, s) => {
  const sp = slidePoints(c), [a, b] = slidePieces(s);
  let m = 0;
  for (let p = a; p < b; p++) m += Math.abs(sp.side[p]) / 3.6 * sp.step;
  return m;
};
/** A slide's score before its smoothness: the sum over its pieces of |side| / 3.6 x step x angle / 10. */
const rawOf = (c, s) => {
  const sp = slidePoints(c), ang = pieceAngles(c), [a, b] = slidePieces(s);
  let m = 0;
  for (let p = a; p < b; p++) m += Math.abs(sp.side[p]) / 3.6 * sp.step * ang[p] / 10;
  return m;
};
const straight = Array(10).fill(0);

test('round 50: slides: the angle weighs the sideways metres, at 10 degrees once, at 20 degrees twice', () => {
  const c10 = slideDrive(slideRuns([10, 20, 10])), c20 = slideDrive(slideRuns([10, 20, 20]));
  const [s10] = slides(c10), [s20] = slides(c20);
  assert.equal(s10.smooth, 1, 'a constant angle');
  assert.equal(s20.smooth, 1);
  const m10 = metresOf(c10, s10), m20 = metresOf(c20, s20);
  near(s10.score, m10, 0.01 * m10, 'at 10 degrees the score is the sideways metres');
  near(s20.score, 2 * m20, 0.01 * 2 * m20, 'at 20 degrees twice the sideways metres');
  near(s20.score / s10.score, (2 * m20) / m10, 0.03, 'the two relate as the metres x 1 and x 2');
  near(s10.score, rawOf(c10, s10), 1e-9, 'the sum over its pieces');
  near(s20.score, rawOf(c20, s20), 1e-9);
});

test('round 50: slides: an angle that rises piece by piece to its peak and falls again is smooth (1)', () => {
  const c = slideDrive([...straight, 6, 9, 12, 15, 18, 21, 24, 27, 30, 27, 24, 21, 18, 15, 12, 9, 6, ...straight]);
  const r = slides(c);
  assert.equal(r.length, 1);
  const [s] = r, ang = pieceAngles(c), [a, b] = slidePieces(s);
  const top = ang.indexOf(Math.max(...ang.slice(a, b)));
  for (let p = a + 1; p <= top; p++) assert.ok(ang[p] > ang[p - 1], `rises at piece ${p}`);
  for (let p = top + 1; p < b; p++) assert.ok(ang[p] < ang[p - 1], `falls at piece ${p}`);
  near(s.peak, ang[top], 1e-9, 'peak');
  assert.equal(s.smooth, 1);
  near(s.score, rawOf(c, s), 1e-9, 'the score is the weighed metres in full');
});

test('round 50: slides: an angle going 5 -> 20 -> 10 -> 20 -> 5 has a smoothness of 30 / 50, and its score is the weighed metres times it', () => {
  const c = slideDrive([...straight, 5.5, 8, 11, 14, 17, 20, 20, 17, 14, 11, 10, 10, 11, 14, 17, 20, 20, 17, 14, 11, 8, 5.5, ...straight]);
  const r = slides(c);
  assert.equal(r.length, 1);
  const [s] = r, ang = pieceAngles(c), [a, b] = slidePieces(s);
  assert.equal(b - a, 22, 'every piece of it');
  const peak = Math.max(...ang.slice(a, b));
  let moved = 0;
  for (let p = a + 1; p < b; p++) moved += Math.abs(ang[p] - ang[p - 1]);
  near(s.peak, peak, 1e-9);
  near(s.smooth, 2 * (peak - 5) / moved, 1e-9, 'needed / moved');
  near(s.smooth, 30 / 50, 0.03, 'about 0.6');
  assert.ok(s.smooth < 1);
  near(s.score, rawOf(c, s) * s.smooth, 1e-9, 'score = raw x smooth');
});

test('round 50: slides: a short slide at a high angle beats a longer, shallower one that moved more metres sideways', () => {
  const c = slideDrive(slideRuns([10, 30, 10], [10, 10, 30]));
  const r = slides(c);
  assert.equal(r.length, 2);
  assert.ok(r[0].from > r[1].from, 'the later, short one first');
  assert.equal(Math.round((r[0].to - r[0].from + 1) / 20), 10);
  assert.ok(metresOf(c, r[1]) > metresOf(c, r[0]), 'the longer one moved more metres sideways');
  assert.ok(r[0].score > r[1].score);
});

test('round 50: sidewaysScore: the total of every slide, those under 1 point and beyond the seventh too; a run under 0.3 s adds nothing', () => {
  // one big slide and eight small ones under 1 point: the list has one, the total all nine
  const c = slideDrive(slideRuns([30, 40, 30], ...Array(8).fill([30, 6, 6])));
  assert.equal(slides(c, 20).length, 1, 'the small ones are under 1 point');
  const big = slides(slideDrive(slideRuns([30, 40, 30])))[0].score;
  const smallDrive = slideDrive(slideRuns([30, 6, 6]));
  assert.equal(slides(smallDrive, 20).length, 0);
  const small = sidewaysScore(slideDrive(slideRuns([300, 6, 6]))).total;
  assert.ok(small > 0 && small < 1, 'a slide under 1 point still counts in the total');
  const r = sidewaysScore(c);
  assert.ok(r.total > big + 1e-3, 'more than the one listed slide');
  near(r.total, big + 8 * small, 1e-3, 'all nine');
  assert.equal(r.score, Math.round(r.total));
  assert.ok(!('sideways' in r));
  // a drive whose every slide is under 1 point: an empty list, the total still counts them
  const low = slideDrive(slideRuns([300, 6, 6], [30, 6, 6]));
  assert.equal(slides(low, 20).length, 0);
  assert.ok(sidewaysScore(low).total > small, 'both counted');
  // nine equal slides: the list has seven, the total all nine
  const c9 = slideDrive(slideRuns(...Array(9).fill([20, 10, 30])));
  assert.equal(slides(c9).length, 7);
  const nine = slides(c9, 20);
  assert.equal(nine.length, 9);
  near(sidewaysScore(c9).total, nine.reduce((t, s) => t + s.score, 0), 1e-6, 'beyond the seventh');
  // a run over 5 degrees of 5 pieces (0.25 s) is no slide and adds nothing
  const short = sidewaysScore(slideDrive(slideRuns([200, 5, 30])));
  assert.ok(short.distance > 100);
  assert.equal(short.total, 0);
  assert.equal(short.score, 0);
  const both = slideDrive(slideRuns([200, 20, 30], [10, 5, 30]));
  near(sidewaysScore(both).total, slides(both)[0].score, 1e-9, 'the short run beside a slide adds nothing');
  assert.ok(sidewaysScore(slideDrive(slideRuns([200, 6, 30]))).total > 0, '6 pieces are a slide');
  // under 100 m: still null
  assert.equal(sidewaysScore(slideDrive(slideRuns([10, 20, 30]))), null);
});

test('slideBlock: a slide block on the timeline, across from its first record time to its last, at least 3 px wide around its middle, none outside the span', () => {
  // the whole drive, 0 to 100 s, 1000 px: 10 px a second
  assert.deepEqual(slideBlock(20, 30, 0, 100, 1000), { x: 200, w: 100 });
  // zoomed to 20 .. 40 s: 50 px a second, from the span's own start
  assert.deepEqual(slideBlock(25, 30, 20, 40, 1000), { x: 250, w: 250 });
  // partly outside: the block is not cut, the canvas clips it
  const a = slideBlock(10, 30, 20, 40, 1000);
  assert.equal(a.x, -500);
  assert.equal(a.w, 1000);
  // narrower than 3 px: 3 px, around its middle
  const n = slideBlock(50, 50.1, 0, 100, 1000); // 1 px, the middle at 500.5
  near(n.w, 3, 1e-9);
  near(n.x, 499, 1e-9, 'around the middle');
  assert.equal(slideBlock(50, 50, 0, 100, 1000).w, 3, 'a slide of one record');
  assert.equal(slideBlock(50, 50.3, 0, 100, 1000).w, 3, 'exactly 3 px is 3 px');
  near(slideBlock(50, 50.4, 0, 100, 1000).w, 4, 1e-9, 'over 3 px stays as it is');
  // outside the visible span: none (touching the edge is inside)
  assert.equal(slideBlock(0, 19.9, 20, 40, 1000), null, 'before');
  assert.equal(slideBlock(40.1, 50, 20, 40, 1000), null, 'after');
  assert.notEqual(slideBlock(0, 20, 20, 40, 1000), null, 'touches the start of the span');
  assert.notEqual(slideBlock(40, 50, 20, 40, 1000), null, 'touches the end of the span');
  assert.ok(Number.isFinite(slideBlock(10, 10, 10, 10, 1000).x), 'a span of 0 s does not divide by 0');
});

test('mapSlides: inside a marked slide its score divided by the best score (1 for the best), 0 elsewhere, also for the slides under 1 point', () => {
  const c = slideDrive(slideRuns([12, 30, 30], [12, 20, 30], [12, 12, 30], [12, 6, 6])); // the last one scores under 1 point
  const list = slides(c), k = mapSlides(c), m = mapLine(c);
  assert.equal(list.length, 3, 'the one under 1 point is left out');
  const best = list[0].score;
  const want = r => { for (const s of list) if (r >= s.from && r <= s.to) return s.score / best; return 0; };
  m.record.forEach((r, j) => near(k[j], want(r), 1e-6, `point ${j} at record ${r}`));
  assert.ok(k.includes(1) && [...k].some(v => v > 0.25 && v < 1) );
  const mid = Math.floor((list[1].from + list[1].to) / 2);
  const a = mapAround(c, mid, levelFrame(c, mid), { radius: 80 });
  near(a.behindSlides.at(-1), list[1].score / best, 1e-6, 'the car in the second slide');
  near(a.aheadSlides[0], list[1].score / best, 1e-6);
  assert.ok(a.aheadSlides.includes(1) || a.behindSlides.includes(1));
});

test('mapAround: a slide mark per point, the own point of the car from its record', () => {
  const c = slideDrive(slideRuns([30, 40, 30])), [s] = slides(c);
  const inside = Math.floor((s.from + s.to) / 2), outside = 100;
  const a = mapAround(c, inside, levelFrame(c, inside), { radius: 80 });
  assert.equal(a.behindSlides.length, a.behind.length);
  assert.equal(a.aheadSlides.length, a.ahead.length);
  assert.equal(a.behindSlides.at(-1), 1, 'the car is in the slide');
  assert.equal(a.aheadSlides[0], 1);
  a.aheadRecords.forEach((r, j) => j && assert.equal(a.aheadSlides[j], r >= s.from && r <= s.to ? 1 : 0, `ahead ${j}`));
  a.behindRecords.forEach((r, j) => j < a.behindRecords.length - 1 && assert.equal(a.behindSlides[j], r >= s.from && r <= s.to ? 1 : 0, `behind ${j}`));
  for (const [i, want] of [[s.from - 1, 0], [s.from, 1], [s.to, 1], [s.to + 1, 0]]) {
    assert.equal(mapAround(c, i, levelFrame(c, i), { radius: 80 }).aheadSlides[0], want, `the car at record ${i}`);
  }
  const b = mapAround(c, outside, levelFrame(c, outside), { radius: 80 });
  assert.equal(b.behindSlides.at(-1), 0, 'the car is not');
  assert.ok(b.aheadSlides.includes(1), 'the slide is ahead');
});

// ------------------------------------------------------------------ the map zooms out to the whole drive

/** A drive along the given points (x, z in metres), one record each, 1 s apart; the nose does not turn.
 *  `long(i)`: the longitudinal g of record i. */
const trackDrive = (xs, zs, long = () => 0) => {
  const n = xs.length, c = { n, heading: new Float32Array(n), speedKmh: new Float32Array(n).fill(36), accG: new Float32Array(n * 3),
    tyreContactPoint: new Float32Array(n * 12), t: Float64Array.from({ length: n }, (_, i) => i) };
  for (let r = 0; r < n; r++) {
    for (const [w, along, across] of [[0, 1.1, 0.7], [1, 1.1, -0.7], [2, -1.1, 0.7], [3, -1.1, -0.7]]) {
      c.tyreContactPoint[r * 12 + w * 3] = xs[r] + across;
      c.tyreContactPoint[r * 12 + w * 3 + 2] = zs[r] + along;
    }
    c.accG[r * 3 + 2] = long(r);
  }
  return c;
};
const line = (n, dx, dz) => [Array.from({ length: n }, (_, i) => i * dx), Array.from({ length: n }, (_, i) => i * dz)];

test('mapReach: the drive\'s own size times 1.05, up to the next 10 m, never under 400; once per drive', () => {
  assert.equal(mapReach(trackDrive(...line(100, 1, 0))), 400, 'a short one: the floor');
  assert.equal(mapReach(trackDrive(...line(2001, 1, 0))), 2100, 'a straight 2000 m');
  const lShape = trackDrive([...Array(1001).keys(), ...Array(1000).fill(1000)], [...Array(1001).fill(0), ...Array.from({ length: 1000 }, (_, i) => i + 1)]);
  const reach = mapReach(lShape); // the farthest two points are 1414 m apart; the bounding box's diagonal is that too
  assert.ok(reach >= 1414.2 * 1.05 && reach <= 1414.3 * 1.05 * 1.5 && reach % 10 === 0, `L-shaped: ${reach}`);
  assert.equal(reach, 1490);
  assert.equal(mapReach(trackDrive(...line(2001, 0, 1))), 2100, 'along z too');
});

test('mapReach: a line of 300 000 points works (no spread of every point into a call)', () => {
  const n = 300000, xs = new Float64Array(n), zs = new Float64Array(n);
  for (let i = 0; i < n; i++) xs[i] = i;
  const c = trackDrive(xs, zs);
  assert.equal(mapReach(c), 315000);
});

test('mapZoom: the upper limit is `most`; under 400 or not a number counts as 400; the old limit stays without it', () => {
  assert.equal(mapZoom(400, 100), 400);
  assert.equal(mapZoom(400, 100, 0, 1000), 500);
  assert.equal(mapZoom(900, 100, 0, 1000), 1000, 'stops at it');
  assert.equal(mapZoom(1000, 100, 0, 1000), 1000);
  assert.equal(mapZoom(5000, 0, 0, 1000), 1000, 'a kept radius above it comes down to it');
  for (const most of [300, 399.9, NaN, Infinity, undefined, -1, '1000', null]) assert.equal(mapZoom(390, 100, 0, most), 400, `most ${most}`);
  assert.equal(mapZoom(6, -100, 0, 1000), 5, 'the lower limit is unchanged by most (round 118: 5 m)');
  assert.ok(Math.abs(mapZoom(80, 100, 0, 1000) - 100) < 1e-9, 'the step is unchanged');
});

test('mapAround: at half of mapReach or more the whole line is handed over, from any record; below it the 3 x radius of path', () => {
  const c = trackDrive(...line(2001, 1, 0)), reach = mapReach(c);
  const mid = mapAround(c, 1000, levelFrame(c, 1000), { radius: reach / 2, box: 1e9 });
  const recs = [...mid.behindRecords, ...mid.aheadRecords.slice(1)];
  assert.equal(recs[0], 0, 'the first point');
  assert.equal(recs.at(-1), 2000, 'the last point');
  assert.equal(recs.length, mapLine(c).record.length, 'all of them');
  const start = mapAround(c, 0, levelFrame(c, 0), { radius: reach / 2, box: 1e9 });
  assert.equal(start.aheadRecords.at(-1), 2000);
  const near = mapAround(c, 1000, levelFrame(c, 1000), { radius: 100, box: 1e9 });
  assert.equal(near.aheadRecords.at(-1), 1300, '3 x 100 m ahead');
  assert.equal(near.behindRecords[0], 700);
});

test('mapAround: a line that winds inside the box is handed over whole, however much path it is; one that leaves the box is cut where it does', () => {
  // 30 circles of 30 m radius: 5650 m of path in a box of 60 m
  const n = 5700, xs = Array.from({ length: n }, (_, k) => 30 * Math.sin(k / 30)), zs = Array.from({ length: n }, (_, k) => 30 * (1 - Math.cos(k / 30)));
  const c = trackDrive(xs, zs), i = 10;
  const w = mapAround(c, i, levelFrame(c, i), { radius: 100 });
  assert.equal(w.aheadRecords.at(-1), n - 1, 'the last record, 5600 m of path away');
  const b = mapAround(c, n - 10, levelFrame(c, n - 10), { radius: 100 });
  assert.equal(b.behindRecords[0], 0, 'and behind');
  // a straight line: the part stops one point after it leaves the box (2 x 80 + 10 m), not at the end of the drive
  const l = trackDrive(...line(3001, 1, 0)), j = 1500, a = mapAround(l, j, levelFrame(l, j), { radius: 80, reach: 1 });
  assert.equal(a.aheadRecords.at(-1), j + 171, 'the window of 1 x 80 m is widened to the box: 170 m and the next point');
  const far = mapAround(l, j, levelFrame(l, j), { radius: 80 });
  assert.equal(far.aheadRecords.at(-1), j + 240, 'the window of 3 x 80 m: the box (170 m) is inside it');
});

test('mapAround: thinned to about one point per pixel; the car, the ends, every change of colour and every slide\'s ends stay', () => {
  const pieces = slideRuns(...[40, 60, 80, 100, 120].map((gap, k) => [gap, 12 + 4 * k, 30]), [150, 8, 30]);
  const c = slideDrive(Array.from({ length: 6 * 200 }, (_, k) => pieces[k] ?? 0)); // 0.5 m of path per piece
  for (let r = 0; r < c.n; r++) c.accG[r * 3 + 2] = Math.floor(r / 20 / 37) % 3 === 1 ? -0.5 : Math.floor(r / 20 / 37) % 3 === 2 ? 0.4 : 0;
  const i = Math.floor(c.n / 2), frame = levelFrame(c, i);
  assert.ok(slides(c).length >= 5);
  const full = mapAround(c, i, frame, { radius: 1000, box: 1e9 });
  const thin = mapAround(c, i, frame, { radius: 1000 }); // 150 px: 13 m of path a point
  const walk = m => [[m.behind, m.behindKinds, m.behindSlides, m.behindRecords], [m.ahead, m.aheadKinds, m.aheadSlides, m.aheadRecords]];
  assert.ok(full.behind.length + full.ahead.length > 600, 'a long line');
  assert.ok(thin.behind.length + thin.ahead.length < (full.behind.length + full.ahead.length) / 3, `far fewer points: ${thin.behind.length + thin.ahead.length}`);
  const nThin = thin.behind.length + thin.ahead.length - 2, path = full.behind.length + full.ahead.length - 2; // path: metres, a point each
  assert.ok(nThin >= path / 13.4 * 0.9, `about one point per pixel (13.3 m): ${nThin} of ${path}`);
  assert.deepEqual(thin.behind.at(-1), [0, 0]);
  assert.deepEqual(thin.ahead[0], [0, 0]);
  assert.equal(thin.behindRecords.at(-1), i);
  assert.equal(thin.aheadRecords[0], i);
  walk(full).forEach(([pts, kinds, sl, recs], part) => {
    const [tp, tk, ts, tr] = walk(thin)[part];
    assert.equal(tr.length, tp.length);
    assert.equal(tr[0], recs[0], 'the far end stays');
    assert.equal(tr.at(-1), recs.at(-1));
    assert.ok(tr.every(r => recs.includes(r)), 'only points of the line');
    const kept = new Set(tr);
    const q = recs.map((r, j) => [r, j]);
    for (const [r, j] of q) {
      const changes = (j > 0 && (kinds[j] !== kinds[j - 1] || sl[j] !== sl[j - 1])) || (j + 1 < recs.length && (kinds[j + 1] !== kinds[j] || sl[j + 1] !== sl[j]));
      if (changes) assert.ok(kept.has(r), `part ${part}: record ${r} (a change) stays`);
    }
    tr.forEach((r, k) => { assert.equal(tk[k], kinds[recs.indexOf(r)]); assert.equal(ts[k], sl[recs.indexOf(r)]); });
  });
  assert.ok(new Set([...thin.aheadSlides, ...thin.behindSlides]).size >= 3, 'the slides are still there');
});

test('mapAround: with no change of colour a part has one point a pixel: 2000 m at 13.3 m a pixel is about 150 points, the ends included', () => {
  const c = trackDrive(...line(2001, 1, 0)), i = 0, a = mapAround(c, i, levelFrame(c, i), { radius: 1000 });
  assert.ok(a.ahead.length >= 140 && a.ahead.length <= 152, `${a.ahead.length}`);
  assert.equal(a.aheadRecords.at(-1), 2000);
});

test('drive round 118: at a 5 m radius the line crosses the box where no point of it lies inside, and a click on that segment picks it', () => {
  // the car on a straight leg (x = 0, northwards, a point a metre); the drive comes back on a parallel leg 4 m to the car's
  // left, much later, and its records there are 12 m apart, from 6 m ahead of the car to 6 m behind it: no point of the
  // returning leg lies inside the box (10 m wide), its segment goes right through it
  const xs = [], zs = [];
  for (let z = 0; z <= 100; z++) { xs.push(0); zs.push(z); }
  for (let x = 1; x <= 4; x++) { xs.push(x); zs.push(100); }
  for (let z = 99; z >= 26; z--) { xs.push(4); zs.push(z); }
  for (let z = 14; z >= -60; z--) { xs.push(4); zs.push(z); } // 26 to 14: one step of 12 m
  const c = trackDrive(xs, zs), i = 20, radius = 5, frame = levelFrame(c, i);
  const map = mapAround(c, i, frame, { radius });
  assert.deepEqual(map, mapAround(c, i, frame, { radius, box: 1e9 }), 'not thinned at 5 m (0.07 m a pixel)');
  // the returning leg (its x is 4 m to the car's left: -4 on the map) is handed over, far as it is along the path (158 m)
  const leg = map.ahead.map((p, k) => [p, k]).filter(([p]) => Math.abs(p[0] + 4) < 1e-6);
  const inBox = leg.filter(([p]) => Math.abs(p[1]) <= radius);
  assert.equal(inBox.length, 0, 'no point of it inside the box');
  const k = map.ahead.findIndex((p, q) => q > 0 && Math.abs(p[0] + 4) < 1e-6 && Math.abs(p[1] + 6) < 1e-6 && Math.abs(map.ahead[q - 1][1] - 6) < 1e-6);
  assert.ok(k > 0, 'the segment from 6 m ahead to 6 m behind is there, its two points next to each other');
  assert.deepEqual(map.ahead[k - 1].map(v => Math.round(v * 1e6) / 1e6), [-4, 6]);
  // a click on it (the page's 12 px at 15 px a metre in the 150 px box: 0.8 m) picks it, between its two records
  const reach = 12 / (150 / 2 / radius);
  const on = mapPick(c, map, -3.6, 0, reach);
  assert.ok(on, 'picked');
  assert.ok(Math.abs(on.x + 4) < 1e-6 && Math.abs(on.y) < 1e-6, `on the segment: ${on.x}, ${on.y}`);
  const [r0, r1] = [map.aheadRecords[k - 1], map.aheadRecords[k]];
  assert.ok(Math.abs(on.time - (c.t[r0] + c.t[r1]) / 2) < 1e-6, 'its time halfway between the two records');
  // a click 2 m off the line (and off the car's own leg) picks nothing
  assert.equal(mapPick(c, map, -2, 3, reach), null);
});

test('mapAround: a radius that shows few metres a pixel is not thinned', () => {
  const c = trackDrive(...line(400, 1, 0)), i = 200;
  const a = mapAround(c, i, levelFrame(c, i), { radius: 80 }), b = mapAround(c, i, levelFrame(c, i), { radius: 80, box: 1e9 });
  assert.deepEqual(a, b);
});

test('mapPick: on a thinned line the time is within one metre of path of the answer on the whole line', () => {
  // a circle of 300 m radius, one record per metre
  const n = 1800, R = 300, xs = Array.from({ length: n }, (_, k) => R * Math.sin(k / R)), zs = Array.from({ length: n }, (_, k) => R * (1 - Math.cos(k / R)));
  const c = trackDrive(xs, zs), i = 900, frame = levelFrame(c, i);
  const full = mapAround(c, i, frame, { radius: 1000, box: 1e9 }), thin = mapAround(c, i, frame, { radius: 1000 });
  assert.ok(thin.ahead.length < full.ahead.length / 3);
  for (const k of [10, 77, 140, 301, 555]) {
    const [x, y] = full.ahead[k];
    const f = mapPick(c, full, x, y, 1), t = mapPick(c, thin, x, y, 1);
    assert.ok(f && t, `point ${k} found`);
    assert.ok(Math.abs(f.time - t.time) <= 1, `point ${k}: ${f.time} vs ${t.time}`);
  }
});

// Drive round 77: a drive of another car in the list points to that car's page
import { otherCarLine } from '../js/setups/telemetry.js';
const flat = line => line.map(p => p.text).join('');
const OLD = m => `${m}: replay is not available for this car yet.`;

test('otherCarLine: one page that takes the carModel gives the line with one link', () => {
  const index = { 'Audi Quattro Gr4': [{ slug: 'audi-quattro-gr4-1981', name: 'Audi Quattro Gr4 1981' }] };
  const line = otherCarLine('Audi Quattro Gr4', index, 'skoda-fabia-rs-rally2-2022');
  assert.equal(flat(line), "Audi Quattro Gr4: open this drive on that car's page");
  assert.deepEqual(line, [
    { text: 'Audi Quattro Gr4: open this drive on ' },
    { text: "that car's page", slug: 'audi-quattro-gr4-1981' },
  ]);
});

test('otherCarLine: two pages share the carModel: each name is a link, the words stay plain', () => {
  const index = { 'Lancia Delta S4': [
    { slug: 'lancia-delta-s4-1986', name: 'Lancia Delta S4 1986' },
    { slug: 'lancia-delta-s4-evo2-italtecnica-2021', name: 'Lancia Delta S4 Evo2 Italtecnica 2021' },
  ] };
  const line = otherCarLine('Lancia Delta S4', index, 'audi-quattro-gr4-1981');
  assert.equal(flat(line), "Lancia Delta S4: open this drive on that car's page: Lancia Delta S4 1986 or Lancia Delta S4 Evo2 Italtecnica 2021");
  assert.deepEqual(line.filter(p => p.slug).map(p => [p.text, p.slug]), [
    ['Lancia Delta S4 1986', 'lancia-delta-s4-1986'],
    ['Lancia Delta S4 Evo2 Italtecnica 2021', 'lancia-delta-s4-evo2-italtecnica-2021'],
  ]);
});

test('otherCarLine: three pages are joined by ", " and a last " or "', () => {
  const index = { X: [{ slug: 'a', name: 'A' }, { slug: 'b', name: 'B' }, { slug: 'c', name: 'C' }] };
  assert.equal(flat(otherCarLine('X', index, 'z')), "X: open this drive on that car's page: A, B or C");
});

test('otherCarLine: an unknown carModel or a missing index gives the old line, unlinked', () => {
  const index = { 'Audi Quattro Gr4': [{ slug: 'audi-quattro-gr4-1981', name: 'Audi Quattro Gr4 1981' }] };
  for (const idx of [index, {}, undefined, null]) {
    const line = otherCarLine('Unknown Car', idx, 'z');
    assert.deepEqual(line, [{ text: OLD('Unknown Car') }]);
  }
  assert.deepEqual(otherCarLine('Audi Quattro Gr4', undefined, 'z'), [{ text: OLD('Audi Quattro Gr4') }]);
  assert.deepEqual(otherCarLine('Audi Quattro Gr4', { 'Audi Quattro Gr4': [] }, 'z'), [{ text: OLD('Audi Quattro Gr4') }]);
});

test('otherCarLine: this page is never linked', () => {
  const index = { 'Lancia Delta S4': [
    { slug: 'lancia-delta-s4-1986', name: 'Lancia Delta S4 1986' },
    { slug: 'lancia-delta-s4-evo2-italtecnica-2021', name: 'Lancia Delta S4 Evo2 Italtecnica 2021' },
  ] };
  const line = otherCarLine('Lancia Delta S4', index, 'lancia-delta-s4-1986');
  assert.ok(!line.some(p => p.slug === 'lancia-delta-s4-1986'));
  assert.equal(flat(line), "Lancia Delta S4: open this drive on that car's page");
  assert.deepEqual(line.filter(p => p.slug).map(p => p.slug), ['lancia-delta-s4-evo2-italtecnica-2021']);
  // only itself: nothing to point to
  const own = { A: [{ slug: 'me', name: 'Me' }] };
  assert.deepEqual(otherCarLine('A', own, 'me'), [{ text: OLD('A') }]);
});

// ------------------------------------------------------------------ drive round 80: a slide that ends with the car stopped scores nothing

/** fastDrive of the runs, then 3 s (60 pieces) of straight driving; speed 0 from record `from` on, NaN from `nan` to `from`. */
const stopDrive = (runs, { stop = Infinity, nan = Infinity } = {}) => {
  const c = fastDrive([...slideRuns(...runs), ...Array(60).fill(0)]);
  for (let i = nan; i < Math.min(stop, c.n); i++) c.speedKmh[i] = NaN;
  for (let i = stop; i < c.n; i++) c.speedKmh[i] = 0;
  return c;
};
const ONE = [[10, 20, 30]]; // pieces 10 to 29: records 200 to 599, 400 records of 0.0025 s
const REC_S = 400; // records in one second

test('round 80: a slide followed at once by a standstill is failed: not listed, not in the score', () => {
  const c = stopDrive(ONE, { stop: 600 });
  assert.deepEqual(slides(c), []);
  assert.equal(sidewaysScore(c).score, 0);
  assert.equal(sidewaysScore(c).total, 0);
  const at = stopDrive(ONE);
  at.speedKmh[599] = 2; // the slide's own last record counts
  assert.deepEqual(slides(at), []);
});

test('round 80: the stop 0.9 s after the slide fails it, 1.1 s after it does not', () => {
  const none = slides(stopDrive(ONE))[0], total = sidewaysScore(stopDrive(ONE)).total;
  assert.ok(none.score > 1);
  assert.equal(none.failed, false);
  assert.deepEqual(slides(stopDrive(ONE, { stop: 599 + 360 })), [], '0.9 s');
  const late = stopDrive(ONE, { stop: 599 + 440 });
  assert.equal(slides(late)[0].score, none.score, '1.1 s: scored as before');
  assert.equal(slides(late)[0].failed, false);
  assert.equal(sidewaysScore(late).total, total);
  assert.equal(slides(stopDrive(ONE, { stop: 599 + REC_S }))[0], undefined, 'exactly 1 s still counts');
});

test('round 80: a slide that starts from a standstill and ends moving is scored; only its end counts', () => {
  const c = stopDrive(ONE);
  for (let i = 0; i < 200; i++) c.speedKmh[i] = 0;
  assert.equal(slides(c).length, 1);
  assert.equal(slides(c)[0].score, slides(stopDrive(ONE))[0].score);
});

test('round 80: a hole after the slide, the end of the recording, a speed that is not a number: no stop shown, scored', () => {
  const base = slides(stopDrive(ONE))[0].score;
  const hole = stopDrive(ONE, { stop: 600 });
  for (let i = 600; i < hole.n; i++) hole.t[i] += 1.5; // the stop is 1.5 s later in time
  assert.equal(slides(hole)[0].score, base, 'a hole');
  const end = fastDrive([...Array(10).fill(0), ...Array(20).fill(30)]); // the recording ends with the slide
  assert.equal(slides(end).length, 1);
  assert.equal(slides(end)[0].failed, false);
  const nan = stopDrive(ONE, { nan: 600, stop: 599 + 440 });
  assert.equal(slides(nan)[0].score, base, 'a speed that is not a number');
});

test('round 80: two slides, the second failed: the first keeps its score and its share is 1; the drive scores the first alone', () => {
  const c = stopDrive([[10, 20, 30], [20, 20, 30]]); // second: pieces 50 to 69, records 1000 to 1399
  const first = slides(stopDrive([[10, 20, 30]]))[0];
  for (let i = 1400; i < c.n; i++) c.speedKmh[i] = 0;
  const r = slides(c);
  assert.equal(r.length, 1);
  assert.equal(r[0].from, 200);
  assert.equal(r[0].score, first.score);
  assert.equal(sidewaysScore(c).total, first.score);
  const share = mapSlides(c);
  assert.equal(Math.max(...share), 1);
  assert.ok([...share].every(v => v === 0 || v === 1));
});

test('round 80: a drive whose only slide failed lists none and scores 0, not null; the map has no slide', () => {
  const c = stopDrive(ONE, { stop: 600 });
  const sc = sidewaysScore(c);
  assert.ok(sc && sc.distance >= 100, 'metres were driven');
  assert.equal(sc.score, 0);
  assert.deepEqual(slides(c), []);
  const m = mapSlides(c);
  assert.ok(m.length > 0 && [...m].every(v => v === 0));
});

// ------------------------------------------------------------------ the length of a drive

const lengthCols = (t, speedKmh) => ({ n: t.length, t: Float64Array.from(t), speedKmh: Float64Array.from(speedKmh) });

test('driveLengthM: a straight drive at 36 km/h for 100 s at 0.05 s steps is 1000 m', () => {
  const t = Array.from({ length: 2001 }, (_, i) => i * 0.05);
  assert.ok(Math.abs(driveLengthM(lengthCols(t, t.map(() => 36))) - 1000) < 1e-6);
});

test('driveLengthM: no distance is counted across a hole, a backwards step or a value that is not a number', () => {
  // records at 0, 0.05, 0.10, then a hole of 5 s, then 5.10, 5.15; all at 36 km/h (10 m/s)
  const t = [0, 0.05, 0.10, 5.10, 5.15];
  assert.ok(Math.abs(driveLengthM(lengthCols(t, [36, 36, 36, 36, 36])) - 0.5 * 3) < 1e-9); // 0.05 s x 3 steps; the 5 s hole is out
  assert.ok(Math.abs(driveLengthM(lengthCols([0, 0.05, 0.10], [36, NaN, 36])) - 0.5) < 1e-9);
  assert.ok(Math.abs(driveLengthM(lengthCols([0, 0.05, 0.04, 0.09], [36, 36, 36, 36])) - 1.0) < 1e-9); // the step back is out, the one after it is not
});

test('driveLengthM: an empty drive and a single record are 0', () => {
  assert.equal(driveLengthM(lengthCols([], [])), 0);
  assert.equal(driveLengthM(lengthCols([1], [50])), 0);
});

test('sidewaysScore reports the distance driveLengthM gives', () => {
  const cols = slideDriven({ h: 0, n: 1201, kmh: 60, travel: [0, 0, 1] });
  assert.equal(sidewaysScore(cols).distance, driveLengthM(cols));
});

test('distanceText: kilometres with one decimal, a space and km; nothing for a value that is not a number', () => {
  assert.equal(distanceText(0), '0.0 km');
  assert.equal(distanceText(12449), '12.4 km');
  assert.equal(distanceText(12450.0001), '12.5 km');
  for (const bad of [NaN, Infinity, undefined, null, 'x']) assert.equal(distanceText(bad), '', String(bad));
});

// ------------------------------------------------------------------ round 99: the suspension chart

/** Round 99: a made-up drive for the suspension chart: the records' times, speeds (km/h) and the four wheels' travels
 *  per record (m), as buildReplay's `travel` holds them. -> { cols, travel } */
const suspDrive = (t, kmh, wheels) => ({ cols: { n: t.length, t: Float64Array.from(t), speedKmh: Float32Array.from(kmh) },
  travel: Float32Array.from(t.flatMap((_, i) => wheels.map(w => w[i]))) });
const nearly = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} is not ${b}`);
const nearRows = (got, want, msg) => { assert.equal(got.length, want.length, msg); want.forEach((v, r) => nearly(got[r], v, `${msg}, row ${r}`)); };

test('round 99: ggPieceStarts: the records of each of ggPoints\' pieces, by the same rule', () => {
  // records at 0, 0.01, 0.06, 0.07, 0.2, 0.21: pieces of 0.05 s, the third (0.1 to 0.15) without a record
  const c = gCols(6, 1, i => i);
  c.t = Float64Array.from([0, 0.01, 0.06, 0.07, 0.2, 0.21]);
  const { step, starts } = ggPieceStarts(c);
  assert.equal(step, 0.05);
  assert.ok(starts instanceof Uint32Array);
  assert.deepEqual(Array.from(starts), [0, 2, 4, 4, 4, 6], 'piece 4 (0.2 to 0.25) holds the last two; the drive ends at 0.21, so 5 pieces');
  assert.equal(starts.length - 1, ggPoints(c).long.length, 'as many pieces as ggPoints');
  // on a drive of 0.003 s records: each piece's records are the ones ggPoints averages (long = the record's index)
  const r = gCols(400, 0.003, i => i), g = ggPoints(r), s = ggPieceStarts(r).starts;
  assert.equal(s.length - 1, g.long.length);
  assert.equal(s.at(-1), 400);
  for (let p = 0; p < g.long.length; p++) {
    assert.ok(s[p + 1] > s[p], `piece ${p} has records`);
    nearly(g.long[p], (s[p] + s[p + 1] - 1) / 2, `piece ${p}`);
  }
  assert.strictEqual(ggPieceStarts(r), ggPieceStarts(r), 'once per cols');
  assert.deepEqual(Array.from(ggPieceStarts({ n: 0, t: new Float64Array(0) }).starts), [0], 'no records, no pieces');
});

test('round 99: travelTimes: the time each wheel spends in each row of its bar, by hand', () => {
  // 4 rows; wheels 0, 1 and 3 from 0 to 0.4 m (0.1 m a row), wheel 2 from -0.1 to 0.1 (0.05 m a row)
  const ends = [{ lo: 0, hi: 0.4 }, { lo: 0, hi: 0.4 }, { lo: -0.1, hi: 0.1 }, { lo: 0, hi: 0.4 }];
  const { cols, travel } = suspDrive(
    [0, 0.01, 0.03, 0.06, 0.26, 0.27, 0.28],
    [50, 50, 50, 50, 50, 3, 50],
    [[0.05, 0.15, -0.2, 0.9, 0.35, 0.25, 0.25], // below lo: row 0; beyond hi: row 3
      [NaN, Infinity, 0.15, 0.15, 0.15, 0.15, 0.15], // not a number: nothing
      [0.01, 0.01, 0.1, 0.06, -0.06, 0, 0], // 0.1 is the top end exactly: row 3
      [0.4, 0, 0.2, 0.3, 0.1, 0.1, 0.1]]);
  const out = travelTimes(cols, travel, ends, 4);
  assert.equal(out.length, 4);
  assert.ok(out.every(a => a instanceof Float64Array && a.length === 4));
  // record 0 counts 0.01 s, 1 0.02, 2 0.03; 3 nothing (0.2 s to the next: a gap); 4 0.01; 5 nothing (3 km/h); 6 nothing (the last)
  nearRows(out[0], [0.01 + 0.03, 0.02, 0, 0.01], 'wheel 0');
  nearRows(out[1], [0, 0.03 + 0.01, 0, 0], 'wheel 1');
  nearRows(out[2], [0.01, 0, 0.01 + 0.02, 0.03], 'wheel 2');
  nearRows(out[3], [0.02, 0.01, 0.03, 0.01], 'wheel 3');
  // exactly 0.1 s to the next record still counts; a step back counts nothing
  const edge = suspDrive([0, 0.1, 0.05, 0.06], [50, 50, 50, 50], Array(4).fill([0.05, 0.05, 0.05, 0.05]));
  nearRows(travelTimes(edge.cols, edge.travel, ends, 4)[0], [0.1 + 0.01, 0, 0, 0], 'the 0.1 s step counts, the step back does not');
  // exactly 5 km/h counts; a speed that is not a number does not
  const slow = suspDrive([0, 0.01, 0.02, 0.03], [5, NaN, 4.99, 5], Array(4).fill([0.05, 0.05, 0.05, 0.05]));
  nearRows(travelTimes(slow.cols, slow.travel, ends, 4)[0], [0.01, 0, 0, 0], 'at 5 km/h only');
  // a span of records only, added to what is given
  const part = travelTimes(cols, travel, ends, 4, 1, 2);
  nearRows(part[0], [0.03, 0.02, 0, 0], 'records 1 and 2');
  assert.strictEqual(travelTimes(cols, travel, ends, 4, 4, 4, part), part, 'added to the arrays given');
  nearRows(part[0], [0.03, 0.02, 0, 0.01], 'and record 4');
  nearRows(travelTimes(cols, travel, ends, 4, 6, 6)[0], [0, 0, 0, 0], 'the last record alone');
  assert.deepEqual(travelTimes({ n: 0, t: new Float64Array(0), speedKmh: new Float32Array(0) }, new Float32Array(0), ends, 3).map(a => Array.from(a)),
    [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], 'an empty drive');
});

test('round 99: travelTimes: the played part added piece by piece, in any order, is the whole drive', () => {
  // 3 s of records at about 333 a second, irregular, with a gap of 0.3 s and a stop in the middle
  const t = [], kmh = [], wheels = [[], [], [], []];
  for (let i = 0, at = 0; i < 1000; i++) {
    t.push(at);
    at += i === 400 ? 0.3 : 0.002 + (i % 3) * 0.001;
    kmh.push(i > 600 && i < 650 ? 0 : 40);
    for (let k = 0; k < 4; k++) wheels[k].push(0.05 * Math.sin(i / (30 + k * 7)) + (k < 2 ? 0 : 0.01));
  }
  const { cols, travel } = suspDrive(t, kmh, wheels);
  const ends = [0, 1, 2, 3].map(k => ({ lo: -0.04 - k * 0.005, hi: 0.045 }));
  const whole = travelTimes(cols, travel, ends, 12);
  const { starts } = ggPieceStarts(cols), pieces = starts.length - 1;
  const order = Array.from({ length: pieces }, (_, p) => p).sort((a, b) => ((a * 7919) % pieces) - ((b * 7919) % pieces));
  const played = Array.from({ length: 4 }, () => new Float64Array(12));
  for (const p of order) travelTimes(cols, travel, ends, 12, starts[p], starts[p + 1] - 1, played);
  for (let k = 0; k < 4; k++) nearRows(played[k], Array.from(whole[k]), `wheel ${k}`);
  // and the whole is the drive's moving time less the gap: every record but the gap's, the stop's and the last
  let moving = 0;
  for (let i = 0; i < 999; i++) if (i !== 400 && kmh[i] >= 5) moving += t[i + 1] - t[i];
  for (let k = 0; k < 4; k++) nearly(whole[k].reduce((a, b) => a + b, 0), moving, `wheel ${k}: all of its time`);
});

test('round 99: the dots: one unit for the four bars, rounded, at least one, never more than fit, piled symmetric', () => {
  // the unit: the busiest row of the four bars over the dots across a bar
  const times = [Float64Array.from([0, 2, 1]), Float64Array.from([6, 0, 0]), Float64Array.from([0, 0, 0]), Float64Array.from([3, 3, 0.001])];
  assert.equal(travelDotUnit(times, 3), 2);
  assert.equal(travelDotUnit(times, 6), 1);
  assert.equal(travelDotUnit([new Float64Array(3), new Float64Array(3), new Float64Array(3), new Float64Array(3)], 5), 0, 'no time anywhere');
  // a row's dots with that unit (2): the busiest fills its bar; rounded; any time at all is one dot; capped
  const dots = v => travelDots(v, 2, 3);
  assert.deepEqual([6, 2, 1, 3, 0.001].map(dots), [3, 1, 1, 2, 1], '6/2, 2/2, 1/2 = 0.5 rounds up, 3/2 = 1.5 rounds up, a short hit: 1');
  assert.equal(dots(2.9), 1, '1.45 rounds down');
  assert.equal(dots(0), 0, 'no time: no dot');
  assert.equal(dots(100), 3, 'never more than fit');
  for (const bad of [NaN, -1, undefined]) assert.equal(dots(bad), 0, String(bad));
  assert.equal(travelDots(5, 0, 3), 0, 'no unit: no dots');
  // drive round 98 fix 1: each layer its own unit, from its own rows: a part played of half the time in every row has
  // half the unit, so the same dots as the whole
  const unit = travelDotUnit(times, 3), half = times.map(a => a.map(v => v / 2));
  assert.equal(travelDotUnit(half, 3), unit / 2);
  for (const k of [0, 1, 3]) for (let r = 0; r < 3; r++) assert.equal(travelDots(half[k][r], unit / 2, 3), travelDots(times[k][r], unit, 3));
  // piled outward from the middle line, alternating sides
  assert.deepEqual(pileOffsets(0), []);
  assert.deepEqual(pileOffsets(1), [0]);
  assert.deepEqual(pileOffsets(2), [0.5, -0.5]);
  assert.deepEqual(pileOffsets(3), [0, 1, -1]);
  assert.deepEqual(pileOffsets(4), [0.5, -0.5, 1.5, -1.5]);
  for (let c = 1; c <= 33; c++) {
    const o = pileOffsets(c), sorted = [...o].sort((a, b) => a - b);
    assert.equal(o.length, c);
    assert.deepEqual(sorted, sorted.map(v => -v).reverse().map(v => v + 0), `${c}: symmetric`);
    sorted.slice(1).forEach((v, j) => assert.equal(v - sorted[j], 1, `${c}: one dot apart`));
    o.slice(1).forEach((v, j) => assert.ok(Math.abs(v) >= Math.abs(o[j]), `${c}: outward`));
  }
});

test('round 100: weightPoints: per piece of ggPoints, the front and left shares the weight dot has at the piece\'s middle record; none in the air or without a record', async () => {
  const { weightPoints } = await import('../js/setups/telemetry.js');
  const { WEIGHT_WINDOW_S, frontShareAround, leftShareAround } = await import('../js/setups/derived.js');
  // a made-up drive of 1.5 s, records 3 ms apart: four loads that move apart, and all four in the air from 0.3 to 1.2 s
  const n = 500, t = new Float64Array(n), wheelLoad = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    t[i] = i * 0.003;
    for (let k = 0; k < 4; k++) wheelLoad[i * 4 + k] = i >= 100 && i < 400 ? 0 : 2000 + 700 * Math.sin(i / (20 + 7 * k) + k);
  }
  const cols = { n, t, wheelLoad };
  const w = weightPoints(cols, WEIGHT_WINDOW_S), { starts } = ggPieceStarts(cols);
  assert.equal(w.step, 0.05);
  assert.ok(w.front instanceof Float64Array && w.left instanceof Float64Array);
  assert.equal(w.front.length, starts.length - 1, 'one per piece');
  assert.equal(w.left.length, starts.length - 1);
  let none = 0, some = 0;
  for (let p = 0; p < starts.length - 1; p++) {
    // the middle record: of an even number, the earlier of the two in the middle
    const mid = (starts[p] + starts[p + 1] - 1) >> 1;
    const f = frontShareAround(t, wheelLoad, mid, WEIGHT_WINDOW_S), l = leftShareAround(t, wheelLoad, mid, WEIGHT_WINDOW_S);
    if (f === null) { assert.ok(Number.isNaN(w.front[p]), `piece ${p}: no front share`); none++; } else { assert.equal(w.front[p], f, `piece ${p}`); some++; }
    if (l === null) assert.ok(Number.isNaN(w.left[p]), `piece ${p}: no left share`); else assert.equal(w.left[p], l, `piece ${p}`);
  }
  assert.ok(none >= 5 && some >= 10, `${none} pieces in the air, ${some} on the ground`);
  // piece 15 (0.75 to 0.8 s), in the middle of the jump: no point
  assert.ok(Number.isNaN(w.front[15]) && Number.isNaN(w.left[15]), 'in the air');
  assert.ok(Number.isFinite(w.front[0]) && Number.isFinite(w.left[0]) && w.front[0] !== w.left[0]);
  // a piece without a record has no point; the window 0: each middle record's own shares
  const g = { n: 4, t: Float64Array.from([0, 0.01, 0.2, 0.21]), wheelLoad: Float32Array.from([3000, 1000, 1000, 1000, 1000, 3000, 1000, 1000,
    1000, 1000, 3000, 1000, 1000, 1000, 1000, 3000]) };
  const v = weightPoints(g, 0);
  assert.deepEqual(Array.from(v.front, x => (Number.isNaN(x) ? null : x)), [4 / 6, null, null, null, 2 / 6]);
  assert.deepEqual(Array.from(v.left, x => (Number.isNaN(x) ? null : x)), [4 / 6, null, null, null, 4 / 6]);
  assert.deepEqual(weightPoints({ n: 0, t: new Float64Array(0), wheelLoad: new Float32Array(0) }, 0.5).front.length, 0, 'no records, no pieces');
});

// ------------------------------------------------------------------ round 103: each wheel's spin and lock

/**
 * Round 103: a made-up drive for wheelSlip: n records `dt` s apart; per record i and wheel k the contact point's
 * velocity ground(i, k) (m/s, x y z: the point moves by it from record i - 1 to record i), the heading heading(i, k), the
 * wheel's speed omega(i, k) (rad/s) and its load load(i, k) (N). By default: the ground moving forward (+z) at 20 m/s, the
 * heading to the rear, the wheels rolling on it with a radius of 0.3 m, loaded.
 */
function slipCols(n, { ground: g = () => [0, 0, 20], heading = () => [0, 0, -1], omega = () => 20 / 0.3, load = () => 3000, dt = 0.005 } = {}) {
  const t = new Float64Array(n), P = new Float32Array(n * 12), H = new Float32Array(n * 12), W = new Float32Array(n * 4), L = new Float32Array(n * 4);
  const at = [0, 1, 2, 3].map(k => [k, 0, 0]);
  for (let i = 0; i < n; i++) {
    t[i] = i * dt;
    for (let k = 0; k < 4; k++) {
      if (i > 0) g(i, k).forEach((v, d) => { at[k][d] += v * dt; });
      at[k].forEach((v, d) => { P[i * 12 + 3 * k + d] = v; });
      heading(i, k).forEach((v, d) => { H[i * 12 + 3 * k + d] = v; });
      W[i * 4 + k] = omega(i, k);
      L[i * 4 + k] = load(i, k);
    }
  }
  return { n, t, tyreContactPoint: P, tyreContactHeading: H, wheelAngularSpeed: W, wheelLoad: L };
}
const R03 = [0.3, 0.3, 0.3, 0.3];

test('round 103: wheelSlip: rolling 0, locked -1, twice the ground\'s speed +1; a spin below 20 km/h a share of 20 km/h, a lock below 3 km/h of 3 km/h; backwards and opposite ways by the larger speed', async () => {
  const tele = await import('../js/setups/telemetry.js'), { wheelSlip, SLIP_SPAN_S, SLIP_SPIN_FLOOR_MS, SLIP_LOCK_FLOOR_MS } = tele;
  assert.equal(SLIP_SPAN_S, 0.025);
  assert.equal(SLIP_SPIN_FLOOR_MS, 20 / 3.6);
  assert.equal(SLIP_LOCK_FLOOR_MS, 3 / 3.6);
  assert.ok(!('SLIP_FLOOR_MS' in tele), 'one floor per side (A6)');
  const near = (a, b, what, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);
  const at = (cols, i = 20, k = 0) => wheelSlip(cols, R03)[i * 4 + k];
  // ω for a rim speed of u m/s
  const w = u => u / 0.3;
  const out = wheelSlip(slipCols(40), R03);
  assert.ok(out instanceof Float32Array && out.length === 160);
  for (let k = 0; k < 4; k++) near(at(slipCols(40), 20, k), 0, `rolling straight, wheel ${k}`);
  near(at(slipCols(40, { omega: () => 0 })), -1, 'locked');
  near(at(slipCols(40, { omega: () => w(40) })), 1, 'twice the ground\'s speed');
  near(at(slipCols(40, { omega: () => w(10) })), -0.5, 'half the ground\'s speed');
  // a spin below 20 km/h: a share of 20 km/h; a wheel at 10 km/h on ground standing still is +0.5; a standing car 0
  near(at(slipCols(40, { ground: () => [0, 0, 0], omega: () => w(10 / 3.6) })), 0.5, "the spin's floor");
  near(at(slipCols(40, { ground: () => [0, 0, 0], omega: () => 0 })), 0, 'standing');
  near(at(slipCols(40, { ground: () => [0, 0, 1 / 3.6], omega: () => w(5 / 3.6) })), 4 / 20, 'a spin at 1 km/h: a share of 20 km/h');
  // A6: a lock below 3 km/h only is a share of 3 km/h: a locked wheel reads -1 at 30, 10 and 3 km/h, -0.5 at 1.5 km/h
  for (const kmh of [30, 10, 3]) near(at(slipCols(40, { ground: () => [0, 0, kmh / 3.6], omega: () => 0 })), -1, `locked at ${kmh} km/h`);
  near(at(slipCols(40, { ground: () => [0, 0, 1.5 / 3.6], omega: () => 0 })), -0.5, 'locked at 1.5 km/h');
  near(at(slipCols(40, { ground: () => [0, 0, 10 / 3.6], omega: () => w(5 / 3.6) })), -0.5, "half the ground's speed at 10 km/h: -0.5, not -0.25");
  // the two sides meet at 0 where |u| = |v|, either way round
  near(at(slipCols(40, { ground: () => [0, 0, 1], omega: () => w(1) })), 0, '|u| = |v|');
  near(at(slipCols(40, { ground: () => [0, 0, 1], omega: () => w(1.0001) })), 0, 'just over', 1e-3);
  near(at(slipCols(40, { ground: () => [0, 0, 1], omega: () => w(0.9999) })), 0, 'just under', 1e-3);
  // driving backwards (ground and wheel both backwards), the wheels spinning: positive
  near(at(slipCols(40, { ground: () => [0, 0, -8], omega: () => w(-16) })), 1, 'backwards, spinning');
  near(at(slipCols(40, { ground: () => [0, 0, -10], omega: () => w(-5) })), -0.5, 'backwards, braking');
  // opposite ways (A1): the larger speed decides, the size is the sum
  near(at(slipCols(40, { ground: () => [0, 0, 10], omega: () => w(-15) })), 2.5, 'the wheel faster: spin, the sum');
  near(at(slipCols(40, { ground: () => [0, 0, -2], omega: () => w(15) })), 17 / SLIP_SPIN_FLOOR_MS, 'rolling back slowly, the wheel spinning forward: spin');
  near(at(slipCols(40, { ground: () => [0, 0, 10], omega: () => w(-2) })), -1.2, 'the wheel slower: lock, the sum');
  // a locked wheel whose speed rocks around 0 record by record stays a lock, within 1% of -100%
  const rock = wheelSlip(slipCols(200, { ground: () => [0, 0, 12], omega: i => (i % 2 ? 0.1 : -0.1) }), R03);
  for (let i = 0; i < 200; i++) assert.ok(Math.abs(rock[i * 4] + 1) <= 0.01, `record ${i}: ${rock[i * 4]}`);
});

test('round 103: wheelSlip: the ground\'s speed along the wheel from the contact point over ±0.025 s, the heading to the rear; one-sided at the ends; none in the air', async () => {
  const { wheelSlip, SLIP_LOCK_FLOOR_MS } = await import('../js/setups/telemetry.js');
  const near = (a, b, what, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);
  const w = u => u / 0.3;
  // the heading's sign: the heading points to the wheel's rear, so the ground's speed is minus the projection; turned
  // round, the ground seems to move backwards and the wheel's forward speed is against it
  const spin = slipCols(40, { omega: () => w(30) }), turned = slipCols(40, { omega: () => w(30), heading: () => [0, 0, 1] });
  near(wheelSlip(spin, R03)[80], 0.5, 'spin');
  near(wheelSlip(turned, R03)[80], 2.5, 'the heading turned round: (30 + 20) / 20');
  near(wheelSlip(slipCols(40, { omega: () => w(10), heading: () => [0, 0, 1] }), R03)[80], -1.5, 'and a slower wheel: (10 + 20) / 20, a lock');
  // a steered wheel: the ground's speed along the wheel, not along the car
  const a = 30 * Math.PI / 180, steer = { heading: () => [-Math.sin(a), 0, -Math.cos(a)] };
  near(wheelSlip(slipCols(40, { ...steer, omega: () => w(20 * Math.cos(a)) }), R03)[80], 0, 'rolling along the wheel');
  near(wheelSlip(slipCols(40, { ...steer, omega: () => w(20) }), R03)[80], 1 / Math.cos(a) - 1, 'the car\'s speed is faster than the wheel\'s ground');
  // the span: at least 0.025 s each way (records 5 ms apart: 5 records); near the ends what there is, one-sided. With
  // the ground speeding up (record i reached at 4 i m/s) and the wheel locked under 3 km/h, -slip × 3 km/h is the speed
  const acc = slipCols(30, { ground: i => [0, 0, 4 * i * 0.005], omega: () => 0 }), S = wheelSlip(acc, R03), z = i => acc.tyreContactPoint[i * 12 + 2];
  const v = (i, from, to) => (z(to) - z(from)) / (acc.t[to] - acc.t[from]);
  near(-S[0] * SLIP_LOCK_FLOOR_MS, v(0, 0, 5), 'the first record: it and the one 0.025 s after', 1e-3);
  near(-S[2 * 4] * SLIP_LOCK_FLOOR_MS, v(2, 0, 7), 'the third: from the first', 1e-3);
  near(-S[10 * 4] * SLIP_LOCK_FLOOR_MS, v(10, 5, 15), 'the middle: 0.025 s each way', 1e-3);
  near(-S[29 * 4] * SLIP_LOCK_FLOOR_MS, v(29, 24, 29), 'the last: it and the one 0.025 s before', 1e-3);
  assert.ok(Number.isNaN(wheelSlip(slipCols(1), R03)[0]), 'one record: no span');
  near(wheelSlip(slipCols(2), R03)[0], 0, 'two records: one span');
  // a wheel in the air at records 18 to 22: no value there, nor at a record whose span starts or ends there (13 to 27),
  // the other wheels kept
  const air = wheelSlip(slipCols(40, { load: (i, k) => (i >= 18 && i <= 22 && k === 0 ? 0 : 3000) }), R03);
  for (let i = 0; i < 40; i++) {
    assert.equal(Number.isNaN(air[i * 4]), i >= 13 && i <= 27, `record ${i}`);
    assert.ok(Number.isFinite(air[i * 4 + 1]), `the other wheel at ${i}`);
  }
  // a number that is not finite: none
  assert.ok(Number.isNaN(wheelSlip(slipCols(40, { omega: i => (i === 20 ? Number.NaN : w(20)) }), R03)[80]));
  // the radius: each wheel its own
  const radii = wheelSlip(slipCols(40), [0.3, 0.15, 0.6, 0.3]);
  near(radii[80], 0, 'r 0.3'); near(radii[81], -0.5, 'r 0.15'); near(radii[82], 1, 'r 0.6');
});

test('round 103: wheelSlip is worked out once per drive and radii', async () => {
  const { wheelSlip } = await import('../js/setups/telemetry.js');
  const cols = slipCols(40), first = wheelSlip(cols, R03);
  assert.strictEqual(wheelSlip(cols, [0.3, 0.3, 0.3, 0.3]), first, 'the same radii: the same array');
  const other = wheelSlip(cols, [0.3, 0.3, 0.3, 0.31]);
  assert.notStrictEqual(other, first, 'other radii: another');
  assert.ok(other[83] > 0.03 && Math.abs(first[83]) < 1e-4);
  assert.notStrictEqual(wheelSlip(slipCols(40), R03), first, 'another drive: another');
});

// drive round 136 addendum 2: a double-click must be quick, and puts the replay back as it was
import { clickUndo, CLICK_UNDO_MS, fastDoubleClick, DOUBLE_CLICK_MS } from '../js/setups/telemetry.js';

test('drive round 136: fastDoubleClick is true when the last two presses are at most 300 ms apart', () => {
  assert.equal(DOUBLE_CLICK_MS, 300);
  assert.equal(fastDoubleClick([]), false);
  assert.equal(fastDoubleClick([100]), false);
  assert.equal(fastDoubleClick([100, 250]), true);
  assert.equal(fastDoubleClick([100, 400]), true, 'exactly 300');
  assert.equal(fastDoubleClick([100, 401]), false);
  assert.equal(fastDoubleClick([0, 100, 500]), false, 'the last two count');
  assert.equal(fastDoubleClick([0, 400, 500]), true);
  assert.equal(fastDoubleClick([500, 100]), false);
  assert.equal(fastDoubleClick([100, 250], 100), false, 'a limit of its own');
});

test('drive round 136: clickUndo gives the oldest note within 600 ms, or null', () => {
  const note = (ago, tag) => ({ at: 10000 - ago, playing: false, dir: 1, time: tag });
  assert.equal(CLICK_UNDO_MS, 600);
  assert.equal(clickUndo([], 10000), null);
  const a = note(200, 'a');
  assert.equal(clickUndo([a], 10000), a);
  const [old, young] = [note(300, 'old'), note(150, 'young')];
  assert.equal(clickUndo([old, young], 10000), old);
  assert.equal(clickUndo([note(900, 'stale'), young], 10000), young);
  assert.equal(clickUndo([note(900, 'x'), note(601, 'y')], 10000), null);
  const edge = note(600, 'edge');
  assert.equal(clickUndo([edge], 10000), edge, 'exactly 600 ms old is taken');
  assert.equal(clickUndo([{ ...a, at: 10001 }], 10000), null, 'a note from after now is not');
  assert.equal(clickUndo([note(500, 'w')], 10000, 400), null, 'a window of its own');
});
