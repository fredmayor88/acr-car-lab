// Recorded driving data, read into columns. The Windows app hands the page a stream of 808-byte
// records: an int64 (little endian) of microseconds on the app's clock, then 800 bytes of the
// game's "physics" memory page, also little endian. Here those bytes become typed arrays, one per
// field, with one value (or a few) per record. Time comes from the packet numbers, not the clock.

export const RECORD_BYTES = 808, PACKET_BYTES = 800;
const HEAD = RECORD_BYTES - PACKET_BYTES; // the clock, before the packet

// name -> { at: byte offset in the packet, type: 'i32' | 'f32', n: values per record }
// Wheel order in every 4-valued field: front left, front right, rear left, rear right.
const f = (at, n = 1, type = 'f32') => ({ at, type, n });
export const FIELDS = {
  packetId: f(0, 1, 'i32'),
  gas: f(4),
  brake: f(8),
  gear: f(16, 1, 'i32'),
  rpms: f(20, 1, 'i32'),
  steerAngle: f(24),
  speedKmh: f(28),
  velocity: f(32, 3),
  accG: f(44, 3),
  wheelLoad: f(72, 4),
  wheelsPressure: f(88, 4),
  wheelAngularSpeed: f(104, 4),
  suspensionTravel: f(184, 4),
  heading: f(208),
  pitch: f(212),
  roll: f(216),
  localAngularVel: f(296, 3),
  clutch: f(364),
  tyreContactPoint: f(420, 12),
  tyreContactNormal: f(468, 12),
  tyreContactHeading: f(516, 12),
  localVelocity: f(568, 3),
};

const make = (type, length) => (type === 'i32' ? new Int32Array(length) : new Float32Array(length));

/** bytes: ArrayBuffer | Uint8Array of whole 808-byte records in time order.
 *  -> { n, clock: Float64Array (s, app clock), packetId: Int32Array, t: Float64Array (s from the
 *       first record, from packet numbers), step: number (s per packet, measured),
 *       <every FIELDS name>: Int32Array | Float32Array of length n * FIELDS[name].n }
 *  A record whose packet number equals the one before it is dropped. */
export function columns(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.byteLength % RECORD_BYTES !== 0) {
    throw new RangeError(`Length ${u8.byteLength} is not a whole number of ${RECORD_BYTES}-byte records`);
  }
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const total = u8.byteLength / RECORD_BYTES;

  // Which records to keep: the first of each run of equal packet numbers.
  const keep = [];
  let last = null;
  for (let r = 0; r < total; r++) {
    const id = view.getInt32(r * RECORD_BYTES + HEAD, true);
    if (id !== last) keep.push(r);
    last = id;
  }
  const n = keep.length;

  const out = { n, clock: new Float64Array(n), t: new Float64Array(n), step: 0 };
  for (let i = 0; i < n; i++) out.clock[i] = Number(view.getBigInt64(keep[i] * RECORD_BYTES, true)) / 1e6;

  for (const [name, { at, type, n: per }] of Object.entries(FIELDS)) {
    const col = make(type, n * per);
    const read = type === 'i32' ? (o => view.getInt32(o, true)) : (o => view.getFloat32(o, true));
    for (let i = 0; i < n; i++) {
      const base = keep[i] * RECORD_BYTES + HEAD + at;
      for (let k = 0; k < per; k++) col[i * per + k] = read(base + 4 * k);
    }
    out[name] = col;
  }

  // step: least-squares slope of the clock over the packet number.
  const id = out.packetId;
  if (n > 1) {
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { sx += id[i]; sy += out.clock[i]; }
    const mx = sx / n, my = sy / n;
    let sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) { sxy += (id[i] - mx) * (out.clock[i] - my); sxx += (id[i] - mx) ** 2; }
    out.step = sxx > 0 ? sxy / sxx : 0;
  }
  for (let i = 0; i < n; i++) out.t[i] = (id[i] - id[0]) * out.step;
  return out;
}

/** A piece of a columns object, records [from, to): same shape, t starting at 0. */
export function slice(cols, from, to) {
  to = Math.min(to, cols.n);
  const n = Math.max(0, to - from);
  const out = { n, step: cols.step };
  out.clock = cols.clock.slice(from, to);
  out.t = new Float64Array(n);
  const t0 = cols.t[from];
  for (let i = 0; i < n; i++) out.t[i] = cols.t[from + i] - t0;
  for (const [name, { n: per }] of Object.entries(FIELDS)) out[name] = cols[name].slice(from * per, to * per);
  return out;
}
