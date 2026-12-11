// CarSetupsDataSaveSlot.sav: read every setup in it, and add one.
//
// The file is a GVAS save. Everything up to the FString "CarSetupsSaveGameData" is a header
// this module copies untouched; it holds no checksum (it is identical in saves with different
// content). After that FString comes a uint32: the number of bytes that follow. Then:
//
//   int32 1, int32 car count, per car: FString car id, int32 setup count, per setup:
//     int32 flags (2 or 18), uint8 255, int32 1         copied as they are
//     FString name, FString author, int64 time (FDateTime ticks)
//     FString game version, FString car id, FString track
//     int32 n + n FString surfaces, int32 n + n FString weathers, int32 n + n FString (always 0)
//     int32 n + n (FString key, FString value)          e.g. Wheels.FrontLeft.Camber = -2.800000
//
// parse(serialize(parse(bytes))) is byte-identical to the input (test/savefile.test.js checks it
// on the local save). Writing only ever *adds* a setup; nothing already in the file changes.

import { tr } from '../i18n.js';

const MARK = 'CarSetupsSaveGameData';

class Reader {
  constructor(buf, o) { this.buf = buf; this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); this.o = o; }
  i32() { const v = this.dv.getInt32(this.o, true); this.o += 4; return v; }
  u8() { return this.buf[this.o++]; }
  i64() { const v = this.dv.getBigInt64(this.o, true); this.o += 8; return v; }
  str() {
    const n = this.i32();
    if (n === 0) return { s: '', wide: false, empty: true };
    if (n < 0) {
      const s = new TextDecoder('utf-16le').decode(this.buf.subarray(this.o, this.o - 2 * n - 2));
      this.o += -2 * n;
      return { s, wide: true };
    }
    const s = new TextDecoder('utf-8').decode(this.buf.subarray(this.o, this.o + n - 1));
    this.o += n;
    return { s, wide: false };
  }
  list() { const n = this.i32(); return Array.from({ length: n }, () => this.str()); }
}

class Writer {
  constructor() { this.parts = []; this.size = 0; }
  bytes(u8) { this.parts.push(u8); this.size += u8.length; }
  i32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); this.bytes(b); }
  u8(v) { this.bytes(Uint8Array.of(v)); }
  i64(v) { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, v, true); this.bytes(b); }
  str(x) {
    const { s, wide, empty } = typeof x === 'string' ? { s: x, wide: /[^\x00-\x7f]/.test(x), empty: x === '' } : x;
    if (empty || s === '') { this.i32(0); return; }
    if (wide) {
      const b = new Uint8Array(2 * s.length + 2);
      for (let i = 0; i < s.length; i++) { b[2 * i] = s.charCodeAt(i) & 255; b[2 * i + 1] = s.charCodeAt(i) >> 8; }
      this.i32(-(s.length + 1));
      this.bytes(b);
    } else {
      const b = new TextEncoder().encode(s);
      this.i32(b.length + 1);
      this.bytes(b);
      this.u8(0);
    }
  }
  list(xs) { this.i32(xs.length); for (const x of xs) this.str(x); }
  out() {
    const u8 = new Uint8Array(this.size);
    let o = 0;
    for (const p of this.parts) { u8.set(p, o); o += p.length; }
    return u8;
  }
}

function markOffset(u8) {
  const needle = new TextEncoder().encode(MARK + '\0');
  outer: for (let i = 0; i + needle.length < u8.length; i++) {
    for (let k = 0; k < needle.length; k++) if (u8[i + k] !== needle[k]) continue outer;
    return i - 4; // the FString's length prefix
  }
  throw new Error(tr('Not an ACR setups save: no CarSetupsSaveGameData'));
}

export function parseSave(u8) {
  const at = markOffset(u8);
  const head = u8.slice(0, at + 4 + MARK.length + 1);
  const r = new Reader(u8, head.length);
  const size = r.dv.getUint32(r.o, true);
  r.o += 4;
  if (r.o + size !== u8.length) throw new Error(tr('Save file size field does not match the file'));
  const version = r.i32();
  const ncars = r.i32();
  const cars = [];
  for (let c = 0; c < ncars; c++) {
    const id = r.str();
    const n = r.i32();
    const setups = [];
    for (let i = 0; i < n; i++) {
      const s = { flags: r.i32(), marker: r.u8(), one: r.i32() };
      s.name = r.str(); s.author = r.str(); s.ticks = r.i64();
      s.version = r.str(); s.car = r.str(); s.track = r.str();
      s.surfaces = r.list(); s.weathers = r.list(); s.extra = r.list();
      const np = r.i32();
      s.params = Array.from({ length: np }, () => [r.str(), r.str()]);
      setups.push(s);
    }
    cars.push({ id, setups });
  }
  if (r.o !== u8.length) throw new Error(tr('Save file has {0} bytes this reader does not understand', u8.length - r.o));
  return { head, version, cars };
}

export function serializeSave(save) {
  const w = new Writer();
  w.i32(save.version);
  w.i32(save.cars.length);
  for (const car of save.cars) {
    w.str(car.id);
    w.i32(car.setups.length);
    for (const s of car.setups) {
      w.i32(s.flags); w.u8(s.marker); w.i32(s.one);
      w.str(s.name); w.str(s.author); w.i64(s.ticks);
      w.str(s.version); w.str(s.car); w.str(s.track);
      w.list(s.surfaces); w.list(s.weathers); w.list(s.extra);
      w.i32(s.params.length);
      for (const [k, v] of s.params) { w.str(k); w.str(v); }
    }
  }
  const body = w.out();
  const out = new Uint8Array(save.head.length + 4 + body.length);
  out.set(save.head, 0);
  new DataView(out.buffer).setUint32(save.head.length, body.length, true);
  out.set(body, save.head.length + 4);
  return out;
}

const text = x => (typeof x === 'string' ? x : x.s);

/** Every setup as plain data: { name, author, time (Date), version, car, track, surface, values }. */
export function listSetups(save) {
  return save.cars.flatMap(car => car.setups.map((s, index) => ({
    index, name: text(s.name), author: text(s.author), car: text(s.car), track: text(s.track),
    version: text(s.version), time: ticksToDate(s.ticks),
    surface: s.surfaces.map(text)[0] ?? null, weathers: s.weathers.map(text),
    raw: Object.fromEntries(s.params.map(([k, v]) => [text(k), text(v)])),
  })));
}

/**
 * The surface a saved setup is for: the one its save names; else the first surface of its stage in the game's data
 * (`stages`: [{ id, surfaces }]); else none. The game often writes a setup with no surface at all. Read only: the save
 * keeps its own (empty) list.
 */
export function setupSurface({ surface, track }, stages) {
  return surface ?? (stages ?? []).find(st => st.id === track)?.surfaces?.[0] ?? null;
}

const EPOCH_TICKS = 621355968000000000n; // 0001-01-01 to 1970-01-01, in 100 ns ticks
export const ticksToDate = t => new Date(Number((t - EPOCH_TICKS) / 10000n));
export const dateToTicks = d => BigInt(d.getTime()) * 10000n + EPOCH_TICKS;

// ---------------------------------------------------------------- values <-> save strings

/** A save value string -> the raw value the page uses. */
export function fromSave(p, s) {
  if (s === undefined) return undefined;
  const m = /^\(([^:]*):(.*)\)$/.exec(s);
  if (m) return m[2];
  if (p.kind === 'option') return s;
  const n = Number(s);
  return Number.isFinite(n) ? Number(n.toFixed(6)) : undefined;
}

/** The raw value -> the string the game writes. */
export function toSave(p, v) {
  if (p.kind === 'option') return `(${p.wrap}:${v})`;
  if (p.kind === 'int' || p.kind === 'bool') return String(Math.round(Number(v)));
  return Number(v).toFixed(6);
}

/** The page's values (one per axle) for a save setup (one per corner). */
export function valuesFromSave(params, raw) {
  const out = {};
  for (const p of params) {
    const v = fromSave(p, raw[p.corners[0]]);
    if (v !== undefined) out[p.id] = v;
  }
  return out;
}

// Keys the game writes that the page does not edit, and what a new setup gets when the file
// has no setup of this car to copy them from.
const UNEDITED = {
  'Wheels.Steering.FFBPlayerMultiplier': '1.000000', 'Other.Electronic.ABS': '0',
  'Other.Electronic.TCS': '0', 'Other.Lights.AdditionalLights': '0',
};

/**
 * Add a setup. `values` is one value per axle (param ids), `meta` = { name, track, surface,
 * carId, version, author?, template?, unedited? }. `unedited`: this car's own settings the game
 * writes and the page does not edit ({ key: value }), on top of the ones every car has. The template is a save setup of the same car whose key
 * order and unedited keys are copied (the newest one when not given). Returns a new save; the
 * input is not modified.
 */
export function addSetup(save, params, values, meta, now = new Date()) {
  const next = { head: save.head, version: save.version, cars: save.cars.map(c => ({ ...c, setups: [...c.setups] })) };
  let car = next.cars.find(c => text(c.id) === meta.carId);
  if (!car) {
    car = { id: meta.carId, setups: [] };
    next.cars.push(car);
  }
  const template = meta.template ?? [...car.setups].sort((a, b) => (a.ticks < b.ticks ? 1 : -1))[0];
  const written = new Map();
  for (const p of params) for (const k of p.corners) written.set(k, toSave(p, values[p.id]));
  const keys = template ? template.params.map(([k]) => text(k)) : [];
  const unedited = { ...UNEDITED, ...meta.unedited };
  for (const k of [...written.keys(), ...Object.keys(unedited)]) if (!keys.includes(k)) keys.push(k);
  const kept = template ? Object.fromEntries(template.params.map(([k, v]) => [text(k), v])) : {};
  const pairs = keys.map(k => [k, written.get(k) ?? kept[k] ?? unedited[k]]).filter(([, v]) => v !== undefined);
  car.setups.push({
    flags: 2, marker: 255, one: 1,
    name: meta.name, author: meta.author ?? (template ? template.author : ''), ticks: dateToTicks(now),
    version: meta.version, car: meta.carId, track: meta.track,
    surfaces: meta.surface ? [meta.surface] : [], weathers: [], extra: [],
    params: pairs,
  });
  return next;
}
