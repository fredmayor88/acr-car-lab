// A recorded drive as a file the player keeps: the page's own columns (telemetry.js `columns()`), with the car
// model, the track and the start, so the page can open it again later. Pure: no DOM, no page state.
//
// Layout: the text ACRDRIVE (bytes 0 to 7); H, an unsigned 32-bit little-endian number (bytes 8 to 11): the
// header's length; H bytes of UTF-8 JSON { version, carModel, track, started (ms since 1970 UTC), n, step,
// columns: [{ name, type: f64 | f32 | i32, per }], setup?, app? }; then every column's values, little endian, in the
// order of `columns`, n x per values each. Nothing after the last column. Not compressed.
//
// `setup` (optional, and only in files saved with a setup): the setup selected on the page when the drive was saved,
// { name, surface, values: { <parameter id>: value }, compound: the tyres' id }. A page that does not know it opens the
// file all the same; a `setup` that is not well formed is read as none. Files saved before the page knew the surface of
// a setup from the save file hold the empty text as `surface` (and the tyres the page picked without one): the page then
// finds the surface (drivesetup.js `driveSetupSurface`: the same-named setup in its list, else the stage in `track`,
// else the first default setup's) and uses that surface's own tyres.
//
// `app` (optional, and only in files saved with it): the version of the companion app that recorded the drive, as the
// text the app reports (such as 0.2.1), 1 to 40 characters. A page that does not know it opens the file all the same;
// an `app` that is not well formed is read as none.

import { FIELDS } from './telemetry.js';

export const DRIVE_FILE_VERSION = 1;
export const DRIVE_FILE_EXT = '.acrdrive';

const MAGIC = 'ACRDRIVE';
const TYPES = { f64: Float64Array, f32: Float32Array, i32: Int32Array };
const NAME_MAX = 100;
// the longest drive a file may hold, in seconds (the app keeps 20 minutes, 15 with app 0.2.0); stops a made-up time span from asking the page for gigabytes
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

/** The companion app's version as a drive file holds it: `v` trimmed when it is a text of 1 to 40 characters once
 *  trimmed, else null. */
export function appVersionText(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length >= 1 && t.length <= 40 ? t : null;
}

/** { cols, carModel, track, started: Date, setup?: { name, surface, values, compound } | null, app?: text } -> Uint8Array.
 *  Without a setup, and without an app version, the header is as it was before either was saved. */
export function encodeDrive({ cols, carModel, track, started, setup, app }) {
  const list = columnList();
  const head = { version: DRIVE_FILE_VERSION, carModel, track, started: started.getTime(), n: cols.n, step: cols.step, columns: list };
  if (setup) head.setup = { name: setup.name, surface: setup.surface, values: setup.values, compound: setup.compound };
  const appText = appVersionText(app);
  if (appText !== null) head.app = appText;
  const header = new TextEncoder().encode(JSON.stringify(head));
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

// the most values a setup in a file may hold (a car has about 45 settings today)
const SETUP_VALUES_MAX = 200;
const plain = v => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
// a text of the setup (its surface, its tyres, an option's id) no longer than the names may be
const shortText = v => typeof v === 'string' && v.length <= NAME_MAX;
// a setup's value on the page: a number for a range, an option's id for a choice (true or false for a switch)
const setupValue = v => shortText(v) || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/**
 * A drive file's setup, checked: { name (cut to 100 characters), surface, values, compound } as new objects, or null
 * when `v` is not a well-formed setup (not a plain object, a field missing or of another type, a surface, tyres id or
 * text value longer than 100 characters, a value that is not a text, a finite number or true/false, more than 200
 * values). Whether a value is legal for the car is drivesetup.js's to decide.
 */
export function readDriveSetup(v) {
  if (!plain(v)) return null;
  const { name, surface, values, compound } = v;
  if (typeof name !== 'string' || !shortText(surface) || !shortText(compound) || !plain(values)) return null;
  if (Object.keys(values).length > SETUP_VALUES_MAX) return null; // counted before any value is read
  const entries = Object.entries(values);
  if (!entries.every(([, x]) => setupValue(x))) return null;
  return { name: name.slice(0, NAME_MAX), surface, values: Object.fromEntries(entries), compound };
}

/** bytes: ArrayBuffer | Uint8Array -> { cols, carModel, track, started: Date, setup: { name, surface, values, compound } | null, app: text | null };
 *  throws DriveFileError. A header whose setup or app version is not well formed still gives the drive, with that one null. */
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
  return { cols, carModel: head.carModel.slice(0, NAME_MAX), track: head.track.slice(0, NAME_MAX), started: new Date(head.started),
    setup: readDriveSetup(head.setup), app: appVersionText(head.app) };
}

/** a name made safe for a file name: the characters Windows does not allow become '-', spaces and dots at both ends go;
 *  anything that is not a string counts as empty */
const cleanName = v => (typeof v === 'string' ? v : '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^[ .]+|[ .]+$/g, '');
// the most characters of the setup's name in the file's name (a saved name can be long; a whole path has a limit)
const FILE_SETUP_MAX = 60;

/** -> the file's name: '<car> - <track> - <setup> <date> <time>', e.g.
 *  'Lancia Stratos HF - Greece Loutraki - Aghii Theodori - Gravel · Balanced 2026-12-07 17-05.acrdrive' (the start in local time).
 *  A car, a track or a setup name that is empty after cleaning (or not given) is left out, with its ' - '; with none, 'drive'.
 *  The setup's name is cut to 60 characters after cleaning, and its ends cleaned again. */
export function driveFileName({ carModel, track, started, setupName }) {
  const setup = cleanName(cleanName(setupName).slice(0, FILE_SETUP_MAX));
  const name = [cleanName(carModel), cleanName(track), setup].filter(Boolean).join(' - ') || 'drive';
  const p = n => String(n).padStart(2, '0');
  return `${name} ${started.getFullYear()}-${p(started.getMonth() + 1)}-${p(started.getDate())} ${p(started.getHours())}-${p(started.getMinutes())}${DRIVE_FILE_EXT}`;
}
