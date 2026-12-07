// A recorded drive as a file the player keeps: the page's own columns (telemetry.js `columns()`), with the car
// model, the track and the start, so the page can open it again later. Pure: no DOM, no page state.
//
// Layout: the text ACRDRIVE (bytes 0 to 7); H, an unsigned 32-bit little-endian number (bytes 8 to 11): the
// header's length; H bytes of UTF-8 JSON { version, carModel, track, started (ms since 1970 UTC), n, step,
// columns: [{ name, type: f64 | f32 | i32, per }] }; then every column's values, little endian, in the
// order of `columns`, n x per values each. Nothing after the last column. Not compressed.

import { FIELDS } from './telemetry.js';

export const DRIVE_FILE_VERSION = 1;
export const DRIVE_FILE_EXT = '.acrdrive';

const MAGIC = 'ACRDRIVE';
const TYPES = { f64: Float64Array, f32: Float32Array, i32: Int32Array };
const NAME_MAX = 100;
// the longest drive a file may hold, in seconds (the app keeps 15 minutes today); stops a made-up time span from asking the page for gigabytes
const MAX_SPAN_S = 6 * 3600;
const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1; // the machine's own byte order

/** code: 'not-a-drive' (not a drive file, or damaged) | 'newer' (saved by a newer version of the page) */
export class DriveFileError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.name = 'DriveFileError';
    this.code = code;
  }
}

const bad = why => new DriveFileError('not-a-drive', why);

// the columns of a drive, in file order, as { name, type, per }
const columnList = () => [{ name: 'clock', type: 'f64', per: 1 }, { name: 't', type: 'f64', per: 1 },
  ...Object.entries(FIELDS).map(([name, { type, n }]) => ({ name, type, per: n }))];

/** { cols, carModel, track, started: Date } -> Uint8Array */
export function encodeDrive({ cols, carModel, track, started }) {
  const list = columnList();
  const header = new TextEncoder().encode(JSON.stringify({ version: DRIVE_FILE_VERSION, carModel, track,
    started: started.getTime(), n: cols.n, step: cols.step, columns: list }));
  let size = 12 + header.length;
  for (const { type, per } of list) size += cols.n * per * TYPES[type].BYTES_PER_ELEMENT;
  const out = new Uint8Array(size);
  out.set(new TextEncoder().encode(MAGIC), 0);
  new DataView(out.buffer).setUint32(8, header.length, true);
  out.set(header, 12);
  let at = 12 + header.length;
  for (const { name, type, per } of list) {
    const a = cols[name], bytes = cols.n * per * TYPES[type].BYTES_PER_ELEMENT;
    if (LITTLE) out.set(new Uint8Array(a.buffer, a.byteOffset, bytes), at); // the bits as they are, a NaN too
    else {
      const view = new DataView(out.buffer);
      const set = type === 'f64' ? 'setFloat64' : type === 'f32' ? 'setFloat32' : 'setInt32';
      for (let k = 0; k < cols.n * per; k++) view[set](at + k * TYPES[type].BYTES_PER_ELEMENT, a[k], true);
    }
    at += bytes;
  }
  return out;
}

const whole = v => Number.isInteger(v);

/** bytes: ArrayBuffer | Uint8Array -> { cols, carModel, track, started: Date }; throws DriveFileError */
export function decodeDrive(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.length < 12) throw bad('too short');
  if (new TextDecoder().decode(u8.subarray(0, 8)) !== MAGIC) throw bad('not a drive file');
  const H = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(8, true);
  if (12 + H > u8.length) throw bad('the header reaches past the end');
  let head;
  try { head = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(12, 12 + H))); } catch { throw bad('the header is not JSON'); }
  if (!head || typeof head !== 'object' || Array.isArray(head)) throw bad('the header is not an object');
  if (!whole(head.version) || head.version < 1) throw bad('no version');
  if (head.version > DRIVE_FILE_VERSION) throw new DriveFileError('newer', 'saved by a newer version');
  if (!whole(head.n) || head.n < 1) throw bad('n');
  if (typeof head.step !== 'number' || !Number.isFinite(head.step) || head.step < 0) throw bad('step');
  if (typeof head.started !== 'number' || !Number.isFinite(new Date(head.started).getTime())) throw bad('started');
  if (typeof head.carModel !== 'string' || typeof head.track !== 'string') throw bad('names');
  if (!Array.isArray(head.columns)) throw bad('columns');
  // the sizes against the real length, before any array is made
  const rest = u8.length - 12 - H;
  let total = 0;
  const seen = new Map();
  for (const c of head.columns) {
    if (!c || typeof c.name !== 'string' || typeof c.type !== 'string' || !Object.hasOwn(TYPES, c.type) || !whole(c.per) || c.per < 1) throw bad('a column');
    if (seen.has(c.name)) throw bad('a column twice');
    total += head.n * c.per * TYPES[c.type].BYTES_PER_ELEMENT;
    if (!Number.isFinite(total) || total > rest) throw bad('the columns are longer than the file');
    seen.set(c.name, c);
  }
  if (total !== rest) throw bad('the columns are shorter than the file');
  for (const need of columnList()) {
    const c = seen.get(need.name);
    if (!c || c.type !== need.type || c.per !== need.per) throw bad(`the column ${need.name}`);
  }
  const cols = { n: head.n, step: head.step };
  let at = 12 + H;
  for (const c of head.columns) {
    const T = TYPES[c.type], bytes = head.n * c.per * T.BYTES_PER_ELEMENT;
    if (seen.get(c.name) === c && (c.name === 'clock' || c.name === 't' || Object.hasOwn(FIELDS, c.name))) {
      const a = new T(head.n * c.per); // its own buffer
      if (LITTLE) new Uint8Array(a.buffer).set(u8.subarray(at, at + bytes));
      else {
        const view = new DataView(u8.buffer, u8.byteOffset + at, bytes);
        const get = c.type === 'f64' ? 'getFloat64' : c.type === 'f32' ? 'getFloat32' : 'getInt32';
        for (let k = 0; k < a.length; k++) a[k] = view[get](k * T.BYTES_PER_ELEMENT, true);
      }
      cols[c.name] = a;
    }
    at += bytes;
  }
  // the time: finite, never going back, and not longer than a drive can be
  const t = cols.t;
  for (let k = 0; k < t.length; k++) if (!Number.isFinite(t[k]) || (k > 0 && t[k] < t[k - 1])) throw bad('the time');
  if (t[t.length - 1] - t[0] > MAX_SPAN_S) throw bad('the time is too long');
  return { cols, carModel: head.carModel.slice(0, NAME_MAX), track: head.track.slice(0, NAME_MAX), started: new Date(head.started) };
}

/** a name made safe for a file name: the characters Windows does not allow become '-', spaces and dots at both ends go;
 *  anything that is not a string counts as empty */
const cleanName = v => (typeof v === 'string' ? v : '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^[ .]+|[ .]+$/g, '');

/** -> the file's name: '<car> - <track> <date> <time>', e.g. 'Lancia Stratos HF - Greece Loutraki - Aghii Theodori 2026-12-07 17-05.acrdrive'
 *  (the start in local time). A car or a track that is empty after cleaning is left out, with its ' - '; with neither, 'drive'. */
export function driveFileName({ carModel, track, started }) {
  const car = cleanName(carModel), trk = cleanName(track);
  const name = car && trk ? `${car} - ${trk}` : car || trk || 'drive';
  const p = n => String(n).padStart(2, '0');
  return `${name} ${started.getFullYear()}-${p(started.getMonth() + 1)}-${p(started.getDate())} ${p(started.getHours())}-${p(started.getMinutes())}${DRIVE_FILE_EXT}`;
}
