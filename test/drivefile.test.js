import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { columns, FIELDS } from '../js/setups/telemetry.js';
import { DRIVE_FILE_VERSION, DRIVE_FILE_EXT, DriveFileError, encodeDrive, decodeDrive, driveFileName, readDriveSetup, appVersionText } from '../js/setups/drivefile.js';

const cols = () => columns(readFileSync(new URL('./fixtures/replay-drive.bin', import.meta.url)));
const started = new Date(Date.UTC(2026, 11, 7, 17, 5, 9, 123));
const item = c => ({ cols: c, carModel: 'peugeot_208_rally4', track: 'Greece Loutraki - Aghii Theodori', started });

// a file made by hand: header object (or text) and the columns' bytes
const header = (h, body = new Uint8Array(0)) => {
  const text = new TextEncoder().encode(typeof h === 'string' ? h : JSON.stringify(h));
  const out = new Uint8Array(12 + text.length + body.length);
  out.set(new TextEncoder().encode('ACRDRIVE'), 0);
  new DataView(out.buffer).setUint32(8, text.length, true);
  out.set(text, 12);
  out.set(body, 12 + text.length);
  return out;
};
const goodHeader = (extra = {}) => ({ version: 1, carModel: 'c', track: 't', started: 1, n: 1, step: 0.003,
  columns: [{ name: 'clock', type: 'f64', per: 1 }, { name: 't', type: 'f64', per: 1 },
    ...Object.entries(FIELDS).map(([name, { type, n }]) => ({ name, type, per: n }))], ...extra });
const goodBody = () => new Uint8Array(8 + 8 + Object.values(FIELDS).reduce((a, { n }) => a + 4 * n, 0));
const refused = (bytes, code) => assert.throws(() => decodeDrive(bytes), e => e instanceof DriveFileError && e.code === code, code);

test('constants', () => {
  assert.equal(DRIVE_FILE_VERSION, 1);
  assert.equal(DRIVE_FILE_EXT, '.acrdrive');
});

test('the file starts with ACRDRIVE and the header length, then the header with the columns in order', () => {
  const c = cols(), bytes = encodeDrive(item(c));
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 8)), 'ACRDRIVE');
  const H = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + H)));
  assert.equal(head.version, 1);
  assert.equal(head.carModel, 'peugeot_208_rally4');
  assert.equal(head.started, started.getTime());
  assert.equal(head.n, c.n);
  assert.equal(head.step, c.step);
  assert.deepEqual(head.columns.map(x => x.name), ['clock', 't', ...Object.keys(FIELDS)]);
  assert.deepEqual(head.columns.slice(0, 2), [{ name: 'clock', type: 'f64', per: 1 }, { name: 't', type: 'f64', per: 1 }]);
  const gear = head.columns.find(x => x.name === 'gear');
  assert.deepEqual(gear, { name: 'gear', type: 'i32', per: 1 });
  assert.deepEqual(head.columns.find(x => x.name === 'tyreContactPoint'), { name: 'tyreContactPoint', type: 'f32', per: 12 });
  const values = 16 + Object.values(FIELDS).reduce((a, { n }) => a + 4 * n, 0);
  assert.equal(bytes.length, 12 + H + c.n * values, 'nothing after the last column');
});

test('the round trip gives every array back bit for bit, and the start to the millisecond', () => {
  const c = cols(), back = decodeDrive(encodeDrive(item(c)));
  assert.equal(back.carModel, 'peugeot_208_rally4');
  assert.equal(back.track, 'Greece Loutraki - Aghii Theodori');
  assert.ok(back.started instanceof Date);
  assert.equal(back.started.getTime(), started.getTime());
  assert.equal(back.cols.n, c.n);
  assert.equal(back.cols.step, c.step);
  for (const name of ['clock', 't', ...Object.keys(FIELDS)]) {
    const a = c[name], b = back.cols[name];
    assert.equal(b.constructor, a.constructor, name);
    assert.deepEqual(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), new Uint8Array(a.buffer, a.byteOffset, a.byteLength), name);
  }
  assert.deepEqual(Object.keys(back.cols).sort(), ['n', 'step', 'clock', 't', ...Object.keys(FIELDS)].sort());
});

test('a NaN stays the same NaN, with its own bits', () => {
  const c = cols();
  const bits = new Uint32Array([0x7fc01234]);
  c.speedKmh[3] = new Float32Array(bits.buffer)[0];
  c.clock[2] = NaN;
  const back = decodeDrive(encodeDrive(item(c))).cols;
  assert.ok(Number.isNaN(back.speedKmh[3]) && Number.isNaN(back.clock[2]));
  assert.equal(new Uint32Array(back.speedKmh.buffer)[3], 0x7fc01234);
});

test('the arrays own their buffers, the file\'s bytes are not kept', () => {
  const bytes = encodeDrive(item(cols()));
  const back = decodeDrive(bytes);
  const before = Array.from(back.cols.gear.slice(0, 5));
  bytes.fill(0xff);
  assert.deepEqual(Array.from(back.cols.gear.slice(0, 5)), before);
  for (const name of ['clock', 't', ...Object.keys(FIELDS)]) {
    const a = back.cols[name];
    assert.equal(a.byteOffset, 0, name);
    assert.equal(a.buffer.byteLength, a.byteLength, name);
    assert.notEqual(a.buffer, bytes.buffer, name);
  }
});

test('decodeDrive takes an ArrayBuffer too', () => {
  const bytes = encodeDrive(item(cols()));
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  assert.equal(decodeDrive(ab).cols.n, cols().n);
});

test('a hand-made minimal file decodes', () => {
  const r = decodeDrive(header(goodHeader(), goodBody()));
  assert.equal(r.cols.n, 1);
  assert.equal(r.carModel, 'c');
});

test('not-a-drive: too short, another text, a header length past the end', () => {
  refused(new Uint8Array(11), 'not-a-drive');
  refused(new Uint8Array(0), 'not-a-drive');
  const bad = header(goodHeader(), goodBody()); bad[0] = 0x58;
  refused(bad, 'not-a-drive');
  const past = header(goodHeader(), goodBody());
  new DataView(past.buffer).setUint32(8, past.length, true);
  refused(past, 'not-a-drive');
});

test('not-a-drive: a header that is not JSON or not an object', () => {
  refused(header('{nope'), 'not-a-drive');
  refused(header('[1,2]'), 'not-a-drive');
  refused(header('null'), 'not-a-drive');
  refused(header('"x"'), 'not-a-drive');
});

test('not-a-drive: each field of the header, wrong', () => {
  const body = goodBody();
  const cases = {
    version: [0, -1, 1.5, '1', null], n: [0, -1, 1.5, '1', null], step: [-0.1, '0.003', null, Infinity],
    started: ['1', null, Infinity], carModel: [1, null], track: [1, null], columns: [null, 'x', {}],
  };
  for (const [key, values] of Object.entries(cases)) {
    for (const v of values) {
      const h = goodHeader();
      h[key] = v;
      refused(header(h, body), 'not-a-drive');
    }
  }
  const missing = goodHeader(); delete missing.n;
  refused(header(missing, body), 'not-a-drive');
});

test('not-a-drive: a column entry without a name, with an unknown type, or a per that is not a positive whole', () => {
  const body = goodBody();
  for (const bad of [{ type: 'f64', per: 1 }, { name: 5, type: 'f64', per: 1 }, { name: 'x', type: 'u8', per: 1 }, { name: 'x', per: 1 },
    { name: 'x', type: 'f32', per: 0 }, { name: 'x', type: 'f32', per: 1.5 }, { name: 'x', type: 'f32', per: -1 }, { name: 'x', type: 'f32' }, null, 3]) {
    const h = goodHeader(); h.columns = [...h.columns, bad];
    refused(header(h, body), 'not-a-drive');
  }
});

test('not-a-drive: the columns\' bytes are not exactly the rest of the file (one short, one over)', () => {
  const ok = header(goodHeader(), goodBody());
  decodeDrive(ok);
  refused(ok.subarray(0, ok.length - 1), 'not-a-drive');
  const over = new Uint8Array(ok.length + 1); over.set(ok);
  refused(over, 'not-a-drive');
});

test('not-a-drive: a column this page needs is missing or has another type or per', () => {
  const body = goodBody();
  for (const name of ['clock', 't', ...Object.keys(FIELDS)]) {
    const h = goodHeader(); h.columns = h.columns.filter(x => x.name !== name);
    refused(header(h, body.subarray(0, body.length - 0)), 'not-a-drive');
  }
  const t = goodHeader(); t.columns.find(x => x.name === 'gear').type = 'f32';
  refused(header(t, body), 'not-a-drive');
  const p = goodHeader(); p.columns.find(x => x.name === 'accG').per = 4;
  refused(header(p, new Uint8Array(body.length + 4)), 'not-a-drive');
  const c = goodHeader(); c.columns.find(x => x.name === 'clock').type = 'f32';
  refused(header(c, new Uint8Array(body.length - 4)), 'not-a-drive');
});

test('newer: a version above ours, checked before the columns', () => {
  refused(header(goodHeader({ version: 2 }), goodBody()), 'newer');
  refused(header({ version: 2 }), 'newer');
  refused(header({ version: 99, columns: 'a different thing' }), 'newer');
  refused(header({ version: 0 }), 'not-a-drive');
});

test('a header that claims 2^40 records is refused without making any array', () => {
  const names = ['Float64Array', 'Float32Array', 'Int32Array', 'Uint8Array', 'ArrayBuffer'];
  const real = Object.fromEntries(names.map(k => [k, globalThis[k]]));
  const made = [];
  for (const k of names) {
    globalThis[k] = new Proxy(real[k], { construct(target, args, nt) { made.push([k, args[0]]); return Reflect.construct(target, args, nt); } });
  }
  try {
    refused(header(goodHeader({ n: 2 ** 40 }), goodBody()), 'not-a-drive');
  } finally {
    for (const k of names) globalThis[k] = real[k];
  }
  assert.ok(!made.some(([, len]) => typeof len === 'number' && len > 1e6), `no big array: ${JSON.stringify(made)}`);
});

test('a column this page does not know is skipped', () => {
  const h = goodHeader(); h.columns = [{ name: 'extra', type: 'f32', per: 2 }, ...h.columns];
  const body = goodBody();
  const out = new Uint8Array(8 + body.length); out.fill(7, 0, 8); out.set(body, 8);
  const r = decodeDrive(header(h, out));
  assert.equal(r.cols.extra, undefined);
  assert.equal(r.cols.n, 1);
});

test('a name or a car model longer than 100 characters is cut to the first 100', () => {
  const long = 'x'.repeat(150);
  const r = decodeDrive(header(goodHeader({ carModel: long, track: long + 'y' }), goodBody()));
  assert.equal(r.carModel, 'x'.repeat(100));
  assert.equal(r.track.length, 100);
});

test('driveFileName', () => {
  const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 5);
  const T = 'Greece Loutraki - Aghii Theodori';
  assert.equal(driveFileName({ carModel: 'Lancia Stratos HF', track: T, started: at(2026, 12, 7, 16, 20) }),
    'Lancia Stratos HF - Greece Loutraki - Aghii Theodori 2026-12-07 16-20.acrdrive');
  // no car: the name is as before
  assert.equal(driveFileName({ track: T, started: at(2026, 12, 7, 17, 5) }), 'Greece Loutraki - Aghii Theodori 2026-12-07 17-05.acrdrive');
  assert.equal(driveFileName({ carModel: '', track: T, started: at(2026, 12, 7, 17, 5) }), 'Greece Loutraki - Aghii Theodori 2026-12-07 17-05.acrdrive');
  assert.equal(driveFileName({ carModel: null, track: T, started: at(2026, 12, 7, 17, 5) }), 'Greece Loutraki - Aghii Theodori 2026-12-07 17-05.acrdrive');
  assert.equal(driveFileName({ carModel: 7, track: T, started: at(2026, 12, 7, 17, 5) }), 'Greece Loutraki - Aghii Theodori 2026-12-07 17-05.acrdrive');
  assert.equal(driveFileName({ carModel: ' .. ', track: T, started: at(2026, 12, 7, 17, 5) }), 'Greece Loutraki - Aghii Theodori 2026-12-07 17-05.acrdrive');
  // the car is cleaned like the track
  assert.equal(driveFileName({ carModel: ' . A/B:C . ', track: 'T', started: at(2026, 1, 2, 3, 4) }), 'A-B-C - T 2026-01-02 03-04.acrdrive');
  // a car, no track
  assert.equal(driveFileName({ carModel: 'Lancia Stratos HF', track: '', started: at(2026, 12, 7, 17, 5) }), 'Lancia Stratos HF 2026-12-07 17-05.acrdrive');
  assert.equal(driveFileName({ carModel: 'Lancia Stratos HF', started: at(2026, 12, 7, 17, 5) }), 'Lancia Stratos HF 2026-12-07 17-05.acrdrive');
  // neither
  assert.equal(driveFileName({ track: '', started: at(2026, 12, 7, 17, 5) }), 'drive 2026-12-07 17-05.acrdrive');
  assert.equal(driveFileName({ carModel: '', track: '', started: at(2026, 12, 7, 17, 5) }), 'drive 2026-12-07 17-05.acrdrive');
  assert.equal(driveFileName({ started: at(2026, 12, 7, 17, 5) }), 'drive 2026-12-07 17-05.acrdrive');
  // the track's cleaning
  assert.equal(driveFileName({ track: 'a\\b/c:d*e?f"g<h>i|j\u0001k', started: at(2026, 12, 7, 17, 5) }), 'a-b-c-d-e-f-g-h-i-j-k 2026-12-07 17-05.acrdrive');
  assert.equal(driveFileName({ track: ' . x . ', started: at(2026, 1, 2, 3, 4) }), 'x 2026-01-02 03-04.acrdrive');
  assert.equal(driveFileName({ track: ' .. ', started: at(2026, 1, 2, 3, 4) }), 'drive 2026-01-02 03-04.acrdrive');
  assert.equal(driveFileName({ track: 'T', started: at(2026, 9, 3, 0, 0) }), 'T 2026-09-03 00-00.acrdrive');
});

test('not-a-drive: a column named twice', () => {
  const h = goodHeader(); h.columns = [...h.columns, { name: 'gear', type: 'i32', per: 1 }];
  refused(header(h, new Uint8Array(goodBody().length + 4)), 'not-a-drive');
});

test('not-a-drive: a column type that is not a string, even one that turns into a good name', () => {
  for (const type of [{ toString: 1 }, ['f64'], 5, null, true]) {
    const h = goodHeader(); h.columns = [...h.columns, { name: 'x', type, per: 1 }];
    refused(header(h, new Uint8Array(goodBody().length + 8)), 'not-a-drive');
  }
  const own = goodHeader(); own.columns[0] = { name: 'clock', type: ['f64'], per: 1 };
  refused(header(own, goodBody()), 'not-a-drive');
});

// a file of two records whose time column is t0, t1
const withTimes = (t0, t1) => {
  const h = goodHeader({ n: 2 });
  const per = Object.values(FIELDS).reduce((a, { n }) => a + 4 * n, 0);
  const body = new Uint8Array(2 * (16 + per));
  const dv = new DataView(body.buffer);
  dv.setFloat64(16, t0, true); // the clock column is 16 bytes (2 x f64), then t
  dv.setFloat64(24, t1, true);
  return header(h, body);
};

test('the time column: finite, never going back, equal neighbours allowed, at most 6 hours', () => {
  assert.equal(decodeDrive(withTimes(0, 1)).cols.t[1], 1);
  assert.equal(decodeDrive(withTimes(5, 5)).cols.t[1], 5);
  assert.equal(decodeDrive(withTimes(0, 21600)).cols.t[1], 21600);
  refused(withTimes(0, 21600.001), 'not-a-drive');
  refused(withTimes(0, 1e9), 'not-a-drive');
  refused(withTimes(1, 0), 'not-a-drive');
  refused(withTimes(0, NaN), 'not-a-drive');
  refused(withTimes(NaN, 1), 'not-a-drive');
  refused(withTimes(0, Infinity), 'not-a-drive');
  refused(withTimes(-Infinity, 0), 'not-a-drive');
});

// ------------------------------------------------------------------ round 61: the setup selected when the drive was saved

const setup = () => ({ name: 'Gravel · Balanced', surface: 'Gravel', compound: 'GravelSoft',
  values: { 'Suspensions.Front.SpringStiffness': 52000, 'Gearbox.GearboxMain.GearsSet': 'GearsSet_2', 'Wheels.Front.Camber': -1.5 } });
const headOf = bytes => {
  const H = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
  return { H, text: new TextDecoder().decode(bytes.subarray(12, 12 + H)) };
};

test('round 61: a setup goes into the header with its four fields, and comes back', () => {
  const c = cols(), bytes = encodeDrive({ ...item(c), setup: { ...setup(), extra: 'not saved' } });
  const head = JSON.parse(headOf(bytes).text);
  assert.deepEqual(head.setup, setup());
  assert.deepEqual(Object.keys(head.setup), ['name', 'surface', 'values', 'compound']);
  assert.equal(head.version, 1, 'the version stays 1: the field is optional');
  const back = decodeDrive(bytes);
  assert.deepEqual(back.setup, setup());
  assert.equal(back.cols.n, c.n);
  assert.equal(back.track, 'Greece Loutraki - Aghii Theodori');
});

test('round 61: without a setup the header is the same as before, byte for byte, and setup is null', () => {
  const c = cols();
  // the header as the page wrote it before setups were saved
  const before = JSON.stringify({ version: 1, carModel: 'peugeot_208_rally4', track: 'Greece Loutraki - Aghii Theodori',
    started: started.getTime(), n: c.n, step: c.step, columns: [{ name: 'clock', type: 'f64', per: 1 }, { name: 't', type: 'f64', per: 1 },
      ...Object.entries(FIELDS).map(([name, { type, n }]) => ({ name, type, per: n }))] });
  const plain = encodeDrive(item(c));
  assert.equal(headOf(plain).text, before);
  for (const none of [null, undefined]) assert.deepEqual(encodeDrive({ ...item(c), setup: none }), plain);
  assert.equal(decodeDrive(plain).setup, null);
});

test('round 61: the setup\'s name is cut to 100 characters, like the other names', () => {
  const r = decodeDrive(header(goodHeader({ setup: { ...setup(), name: 'n'.repeat(150) } }), goodBody()));
  assert.equal(r.setup.name, 'n'.repeat(100));
});

test('round 61: a setup that is not well formed is read as none, and the drive still opens', () => {
  const bad = [
    null, 'Gravel', 5, true, [setup()], [],
    ...['name', 'surface', 'values', 'compound'].map(k => { const s = setup(); delete s[k]; return s; }),
    { ...setup(), name: 5 }, { ...setup(), name: null }, { ...setup(), surface: 1 }, { ...setup(), surface: null },
    { ...setup(), compound: ['GravelSoft'] }, { ...setup(), compound: null },
    { ...setup(), values: null }, { ...setup(), values: [1, 2] }, { ...setup(), values: 'a' },
    { ...setup(), values: { a: null } }, { ...setup(), values: { a: { b: 1 } } }, { ...setup(), values: { a: [1] } },
    { ...setup(), values: { a: 1, b: null } },
    { ...setup(), values: Object.fromEntries(Array.from({ length: 201 }, (_, k) => [`p${k}`, k])) },
  ];
  for (const s of bad) {
    const r = decodeDrive(header(goodHeader({ setup: s }), goodBody()));
    assert.equal(r.setup, null, JSON.stringify(s)?.slice(0, 80));
    assert.equal(r.cols.n, 1);
    assert.equal(r.carModel, 'c');
  }
  // a number that JSON cannot hold (written as null) is a value of a wrong type too
  const inf = decodeDrive(encodeDrive({ ...item(cols()), setup: { ...setup(), values: { a: Infinity } } }));
  assert.equal(inf.setup, null);
  // the edges that are fine: 200 values, an empty set of values, true/false, empty texts
  const many = Object.fromEntries(Array.from({ length: 200 }, (_, k) => [`p${k}`, k]));
  assert.equal(Object.keys(decodeDrive(header(goodHeader({ setup: { ...setup(), values: many } }), goodBody())).setup.values).length, 200);
  for (const s of [{ ...setup(), values: {} }, { ...setup(), values: { a: true, b: false, c: '', d: 0 } }, { name: '', surface: '', values: {}, compound: '' }]) {
    assert.deepEqual(decodeDrive(header(goodHeader({ setup: s }), goodBody())).setup, s);
  }
  // fields the page does not know are left out
  assert.deepEqual(decodeDrive(header(goodHeader({ setup: { ...setup(), author: 'x' } }), goodBody())).setup, setup());
});

test('round 61: the file\'s name holds the setup\'s name after the track, cleaned like the others', () => {
  const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 5);
  const base = { carModel: 'Lancia Stratos HF', track: 'Greece Loutraki - Aghii Theodori', started: at(2026, 12, 7, 23, 35) };
  assert.equal(driveFileName({ ...base, setupName: 'Gravel · Balanced' }),
    'Lancia Stratos HF - Greece Loutraki - Aghii Theodori - Gravel · Balanced 2026-12-07 23-35.acrdrive');
  // cleaned: the characters Windows does not allow, spaces and dots at the ends
  assert.equal(driveFileName({ ...base, setupName: ' . Loose: 2/3 "wet"? . ' }),
    'Lancia Stratos HF - Greece Loutraki - Aghii Theodori - Loose- 2-3 -wet-- 2026-12-07 23-35.acrdrive');
  // empty after cleaning, or not given: the name as before
  const plain = 'Lancia Stratos HF - Greece Loutraki - Aghii Theodori 2026-12-07 23-35.acrdrive';
  for (const setupName of ['', ' .. ', undefined, null, 7]) assert.equal(driveFileName({ ...base, setupName }), plain, String(setupName));
  assert.equal(driveFileName(base), plain);
  // with no car or no track, the setup still joins what is there
  assert.equal(driveFileName({ track: 'T', started: at(2026, 1, 2, 3, 4), setupName: 'S' }), 'T - S 2026-01-02 03-04.acrdrive');
  assert.equal(driveFileName({ carModel: 'C', started: at(2026, 1, 2, 3, 4), setupName: 'S' }), 'C - S 2026-01-02 03-04.acrdrive');
  assert.equal(driveFileName({ started: at(2026, 1, 2, 3, 4), setupName: 'S' }), 'S 2026-01-02 03-04.acrdrive');
});

test('started must give a valid date', () => {
  for (const s of [1e300, 8.64e15 + 1, -8.64e15 - 1]) {
    refused(header(goodHeader({ started: s }), goodBody()), 'not-a-drive');
  }
  assert.equal(decodeDrive(header(goodHeader({ started: 8.64e15 }), goodBody())).started.getTime(), 8.64e15);
});

// ------------------------------------------------------------------ round 61, fix 1: the limits

test('round 61 fix 1: a surface, a tyres id or a text value longer than 100 characters makes the setup malformed; 100 is fine', () => {
  const s = setup(), long = 'x'.repeat(101), max = 'x'.repeat(100);
  for (const bad of [{ ...s, surface: long }, { ...s, compound: long }, { ...s, values: { ...s.values, a: long } }]) {
    const r = decodeDrive(header(goodHeader({ setup: bad }), goodBody()));
    assert.equal(r.setup, null);
    assert.equal(r.cols.n, 1);
  }
  const ok = { ...s, surface: max, compound: max, values: { ...s.values, a: max } };
  assert.deepEqual(decodeDrive(header(goodHeader({ setup: ok }), goodBody())).setup, ok);
});

test('round 61 fix 1: the number of values is counted before any value is read', () => {
  const keys = Array.from({ length: 201 }, (_, k) => `p${k}`);
  let reads = 0;
  const values = new Proxy(Object.fromEntries(keys.map(k => [k, 1])), { get(t, k, r) { reads++; return Reflect.get(t, k, r); } });
  assert.equal(readDriveSetup({ ...setup(), values }), null);
  assert.equal(reads, 0, 'no value read for a setup with too many');
});

test('round 61 fix 1: the setup\'s part of the file\'s name is at most 60 characters, its ends cleaned again', () => {
  const at = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(driveFileName({ track: 'T', started: at, setupName: 'a'.repeat(60) }), `T - ${'a'.repeat(60)} 2026-01-02 03-04.acrdrive`);
  assert.equal(driveFileName({ track: 'T', started: at, setupName: 'b'.repeat(61) }), `T - ${'b'.repeat(60)} 2026-01-02 03-04.acrdrive`);
  // cut after cleaning: the leading dots are gone first, then the cut, then a space or dot at the new end goes
  assert.equal(driveFileName({ track: 'T', started: at, setupName: ` ..${'c'.repeat(58)} .d${'e'.repeat(30)}` }), `T - ${'c'.repeat(58)} 2026-01-02 03-04.acrdrive`);
  // the car and the track are not cut
  assert.equal(driveFileName({ track: 't'.repeat(90), started: at }), `${'t'.repeat(90)} 2026-01-02 03-04.acrdrive`);
});

test('drive round 137: appVersionText keeps a text of 1 to 40 characters, trimmed, and nothing else', () => {
  assert.equal(appVersionText('0.2.1'), '0.2.1');
  assert.equal(appVersionText(' 0.2.1 '), '0.2.1');
  assert.equal(appVersionText('dev'), 'dev');
  assert.equal(appVersionText('x'.repeat(40)), 'x'.repeat(40));
  assert.equal(appVersionText(` ${'x'.repeat(40)} `), 'x'.repeat(40));
  for (const v of ['', '   ', 'x'.repeat(41), 1, null, undefined, {}]) assert.equal(appVersionText(v), null, String(v));
});

test('drive round 137: a drive without an app version is written as before, byte for byte; with one, the header holds it and it comes back', () => {
  const c = cols(), plain = encodeDrive(item(c));
  assert.equal(Object.hasOwn(JSON.parse(headOf(plain).text), 'app'), false);
  for (const none of [null, undefined, '', '   ', 7, 'x'.repeat(41)]) assert.deepEqual(encodeDrive({ ...item(c), app: none }), plain, String(none));
  assert.equal(decodeDrive(plain).app, null);
  const bytes = encodeDrive({ ...item(c), app: ' 0.2.1 ' });
  assert.ok(headOf(bytes).text.includes('"app":"0.2.1"'));
  assert.equal(JSON.parse(headOf(bytes).text).version, 1);
  const back = decodeDrive(bytes);
  assert.equal(back.app, '0.2.1');
  assert.equal(back.cols.n, c.n);
  assert.deepEqual(back.cols.t, c.t);
});

test('drive round 137: an app version that is not well formed reads as none, and the file opens', () => {
  for (const app of [7, 'x'.repeat(41), '', {}, null]) {
    const back = decodeDrive(header(goodHeader({ app }), goodBody()));
    assert.equal(back.app, null, JSON.stringify(app));
    assert.equal(back.cols.n, 1);
  }
  assert.equal(decodeDrive(header(goodHeader(), goodBody())).app, null);
  assert.equal(decodeDrive(header(goodHeader({ app: '0.2.1' }), goodBody())).app, '0.2.1');
});
