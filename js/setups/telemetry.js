// Recorded driving data, read into columns. The Windows app hands the page a stream of 808-byte
// records: an int64 (little endian) of microseconds on the app's clock, then 800 bytes of the
// game's "physics" memory page, also little endian. Here those bytes become typed arrays, one per
// field, with one value (or a few) per record. Time comes from the packet numbers, not the clock.
// Also here: the app's stretches cut and joined into the drives the page lists, the columns of a
// drive's parts joined into one, the marks for the timeline, and the ground the wheels ran on.

import { levelFrame } from './replay.js';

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

// ------------------------------------------------------------------ the stage names

/** UTF-16 text of a static snapshot (its first 200 bytes). -> { carModel, track } */
export function staticNames(bytes200) {
  const u8 = bytes200 instanceof Uint8Array ? bytes200 : new Uint8Array(bytes200);
  // text of up to `chars` UTF-16 units from byte `at`, ended by a zero
  const text = (at, chars) => {
    let s = '';
    for (let k = 0; k < chars && at + 2 * k + 1 < u8.length; k++) {
      const c = u8[at + 2 * k] | (u8[at + 2 * k + 1] << 8);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  };
  return { carModel: text(68, 33), track: text(134, 33) };
}

// ------------------------------------------------------------------ joining the parts of a drive

/** Columns of a drive's parts, in order, as one columns object: every array joined; `t` runs on
 *  over each join by one step (the pause between two parts is skipped); `step` is the parts'
 *  mean weighted by record count; `clock` and `packetId` are kept as recorded. One part: that
 *  part's columns unchanged. */
export function join(parts) {
  if (parts.length === 1) return parts[0];
  const n = parts.reduce((s, p) => s + p.n, 0);
  const step = n ? parts.reduce((s, p) => s + p.step * p.n, 0) / n : 0;
  const out = { n, step, clock: new Float64Array(n), t: new Float64Array(n) };
  for (const [name, { type, n: per }] of Object.entries(FIELDS)) out[name] = make(type, n * per);
  let at = 0, t0 = 0;
  for (const p of parts) {
    if (!p.n) continue;
    out.clock.set(p.clock, at);
    for (let i = 0; i < p.n; i++) out.t[at + i] = t0 + p.t[i] - p.t[0];
    for (const [name, { n: per }] of Object.entries(FIELDS)) out[name].set(p[name], at * per);
    at += p.n;
    t0 = out.t[at - 1] + step;
  }
  return out;
}

// ------------------------------------------------------------------ drives

const JOIN_M = 5; // a jump of more than this beyond what the speed covers is a cut (m)
const MOVING_KMH = 5, MOVING_S = 5; // a drive is listed with at least MOVING_S seconds above MOVING_KMH

const fromBase64 = s => Uint8Array.from(atob(s || ''), ch => ch.charCodeAt(0));
/** The middle of the four contact points of overview sample k (world, m). */
const middle = (ov, k) => {
  const P = ov.tyreContactPoint, c = [0, 0, 0];
  for (let w = 0; w < 4; w++) for (let q = 0; q < 3; q++) c[q] += P[k * 12 + w * 3 + q] / 4;
  return c;
};
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** stretches: the app's index entries (`id`, `firstTime`, `lastTime`, `records`, `startedAt`,
 *  `static`), oldest first, each with `overview` = columns of its every-100th records (the first
 *  record is always one of them). recording: the index's flag.
 *  now: the app's clock (µs). clockNow: Date.now() at the time of the answer.
 *  -> newest first: [{ parts: [{ stretch: id, from: µs, to: µs }], carModel, track,
 *                      started: Date, seconds, km (number | null), live: boolean }]
 *  `seconds` and `km` are summed over the parts (pauses left out). */
export function drives(stretches, recording, now, clockNow) {
  // Every stretch in pieces: it is cut inside where the position jumps more than JOIN_M beyond
  // what the faster of two successive samples' speeds covers between them. A cut leaves out the
  // records between the two samples, as it is not known where among them the jump was.
  const pieces = [];
  for (const s of stretches) {
    const ov = s.overview, m = ov ? ov.n : 0, names = staticNames(fromBase64(s.static));
    const starts = [0];
    for (let k = 1; k < m; k++) {
      const covered = Math.max(ov.speedKmh[k - 1], ov.speedKmh[k]) / 3.6 * (ov.clock[k] - ov.clock[k - 1]);
      if (apart(middle(ov, k - 1), middle(ov, k)) > JOIN_M + covered) starts.push(k);
    }
    starts.forEach((a, j) => {
      const b = j + 1 < starts.length ? starts[j + 1] - 1 : m - 1; // its last sample (-1: none)
      const from = j ? Math.round(ov.clock[a] * 1e6) : s.firstTime;
      const to = j + 1 < starts.length ? Math.round(ov.clock[b] * 1e6) : s.lastTime;
      // distance and time above MOVING_KMH: each sample's speed held until the next one
      let metres = 0, moving = 0;
      for (let k = a; k <= b; k++) {
        const dt = Math.max(0, (k < b ? ov.clock[k + 1] : to / 1e6) - ov.clock[k]);
        metres += ov.speedKmh[k] / 3.6 * dt;
        if (ov.speedKmh[k] > MOVING_KMH) moving += dt;
      }
      pieces.push({ s, ov, names, first: j === 0, a, b, from, to, km: b >= a ? metres / 1000 : null, moving });
    });
  }

  // Two stretches in a row are one drive when the car and stage are the same, the packet number
  // goes up and the second starts within JOIN_M of where the first ended: its last sample moved on
  // at that sample's speed to the stretch's last record.
  const follows = (p, q) => {
    if (!q.first || p.b < p.a || q.b < q.a) return false;
    if (p.names.carModel !== q.names.carModel || p.names.track !== q.names.track) return false;
    if (!(q.ov.packetId[q.a] > p.ov.packetId[p.b])) return false;
    const after = p.ov.speedKmh[p.b] / 3.6 * Math.max(0, p.to / 1e6 - p.ov.clock[p.b]);
    return apart(middle(p.ov, p.b), middle(q.ov, q.a)) <= JOIN_M + after;
  };
  const groups = [];
  pieces.forEach((q, k) => {
    if (k && follows(pieces[k - 1], q)) groups.at(-1).push(q);
    else groups.push([q]);
  });

  const out = [];
  for (const g of groups) {
    if (g.reduce((t, p) => t + p.moving, 0) < MOVING_S) continue;
    const parts = g.map(p => ({ stretch: p.s.id, from: p.from, to: p.to }));
    out.push({
      parts,
      carModel: g[0].names.carModel,
      track: g[0].names.track,
      started: new Date(clockNow - (now - parts[0].from) / 1000),
      seconds: g.reduce((t, p) => t + (p.to - p.from) / 1e6, 0),
      km: g.some(p => p.km === null) ? null : g.reduce((t, p) => t + p.km, 0),
      live: Boolean(recording) && g.at(-1) === pieces.at(-1), // the newest stretch's last piece
    });
  }
  return out.reverse();
}

/** One line of the list, without the stage name. started: Date, nowDate: Date.
 *  -> 'started 14:05 (6 min ago) · 1:22 · 1.3 km' | 'started 14:05 (6 min ago) · still driving · 1.3 km' */
export function driveLine(drive, nowDate, timeText = d => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) {
  const min = Math.floor((nowDate - drive.started) / 60000);
  const ago = min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`;
  const s = Math.round(drive.seconds);
  const out = [`started ${timeText(drive.started)} (${ago})`,
    drive.live ? 'still driving' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`];
  if (drive.km != null) out.push(`${drive.km.toFixed(1)} km`);
  return out.join(' · ');
}

// ------------------------------------------------------------------ marks

const AIR_S = 0.03; // a wheel without load this long or longer is an air mark (s)

/** Marks for the timeline. bumpTravel: { front, rear } wheel travel where the bump stop is first touched (m), or null.
 *  travel: Float32Array n*4 of wheel travel (from the replay). -> [{ kind: 'air' | 'bump', wheel: 0..3, from: s, to: s }]
 *  A mark runs from the first record of its run to the first record after it (or the last record),
 *  in time order. */
export function marks(cols, travel, bumpTravel) {
  const out = [], n = cols.n, T = cols.t;
  const runs = (kind, wheel, on, long) => {
    for (let i = 0; i < n;) {
      if (!on(i)) { i++; continue; }
      let j = i;
      while (j < n && on(j)) j++;
      const from = T[i], to = T[Math.min(j, n - 1)];
      if (long(to - from)) out.push({ kind, wheel, from, to });
      i = j;
    }
  };
  for (let w = 0; w < 4; w++) {
    runs('air', w, i => cols.wheelLoad[i * 4 + w] <= 0, d => d >= AIR_S - 1e-9); // 1e-9: rounding of t
    const stop = bumpTravel?.[w < 2 ? 'front' : 'rear'];
    if (stop != null) runs('bump', w, i => travel[i * 4 + w] >= stop, () => true);
  }
  return out.sort((a, b) => a.from - b.from || a.wheel - b.wheel);
}

// ------------------------------------------------------------------ the ground

const POINT_M = 0.05; // a ground line keeps one point per this much path (m)
const PATHS = new WeakMap(); // cols -> { wheel: [4 running path lengths], front: their front pair's mean }

/** Path distance: the running horizontal length of each wheel's contact points, per record. */
function paths(cols) {
  let p = PATHS.get(cols);
  if (p) return p;
  const n = cols.n, P = cols.tyreContactPoint;
  const wheel = [0, 1, 2, 3].map(() => new Float64Array(n));
  for (let w = 0; w < 4; w++) {
    for (let i = 1; i < n; i++) {
      const q = i * 12 + w * 3, r = q - 12;
      wheel[w][i] = wheel[w][i - 1] + Math.hypot(P[q] - P[r], P[q + 2] - P[r + 2]);
    }
  }
  const front = new Float64Array(n);
  for (let i = 0; i < n; i++) front[i] = (wheel[0][i] + wheel[1][i]) / 2;
  PATHS.set(cols, p = { wheel, front });
  return p;
}
/** The largest index in [lo, hi] of a rising array whose value is at most v; lo - 1 if none. */
function lastAtMost(A, v, lo, hi) {
  while (lo <= hi) { const m = (lo + hi) >> 1; if (A[m] <= v) lo = m + 1; else hi = m - 1; }
  return hi;
}
/** The smallest index in [lo, hi] of a rising array whose value is at least v; hi + 1 if none. */
function firstAtLeast(A, v, lo, hi) {
  while (lo <= hi) { const m = (lo + hi) >> 1; if (A[m] >= v) hi = m - 1; else lo = m + 1; }
  return lo;
}

/** The ground lines at record i, in the level frame of that record.
 *  -> { wheels: [4 polylines of [x, y, z]], cross: [segments [a, b]] }
 *  Each wheel's line runs through its own contact points from `behind` to `ahead` metres of its
 *  path, one point per 5 cm (record i's always one of them). Cross lines join the two front lines
 *  every `crossEvery` metres of the front wheels' mean path. */
export function ground(cols, i, { behind = 4, ahead = 4, crossEvery = 0.5 } = {}) {
  const n = cols.n;
  if (!n) return { wheels: [[], [], [], []], cross: [] };
  i = Math.max(0, Math.min(n - 1, i));
  const f = levelFrame(cols, i), P = cols.tyreContactPoint;
  const point = (r, w) => {
    const q = r * 12 + w * 3, d = [P[q] - f.origin[0], P[q + 1] - f.origin[1], P[q + 2] - f.origin[2]];
    return [d[0] * f.left[0] + d[2] * f.left[2], d[1], d[0] * f.forward[0] + d[2] * f.forward[2]];
  };
  const { wheel, front } = paths(cols);

  // the records each line goes through
  const kept = wheel.map(S => {
    const back = [], on = [];
    for (let r = i; ;) {
      r = lastAtMost(S, S[r] - POINT_M, 0, r - 1);
      if (r < 0 || S[r] < S[i] - behind) break;
      back.push(r);
    }
    for (let r = i; ;) {
      r = firstAtLeast(S, S[r] + POINT_M, r + 1, n - 1);
      if (r >= n || S[r] > S[i] + ahead) break;
      on.push(r);
    }
    return [...back.reverse(), i, ...on];
  });
  const wheels = kept.map((rs, w) => rs.map(r => point(r, w)));

  // cross lines only where both front lines are
  const cross = [];
  if (crossEvery > 0) {
    const lo = front[Math.max(kept[0][0], kept[1][0])], hi = front[Math.min(kept[0].at(-1), kept[1].at(-1))];
    const last = Math.floor(hi / crossEvery);
    for (let k = Math.ceil(lo / crossEvery); k <= last; k++) {
      const d = k * crossEvery, r = lastAtMost(front, d, 0, n - 1);
      const u = front[r] < d ? (d - front[r]) / (front[r + 1] - front[r]) : 0;
      const at = w => {
        const a = point(r, w);
        if (!u) return a;
        const b = point(r + 1, w);
        return a.map((v, q) => v + (b[q] - v) * u);
      };
      cross.push([at(0), at(1)]);
    }
  }
  return { wheels, cross };
}

// ------------------------------------------------------------------ playing

/** The gear as shown: the game counts 0 reverse, 1 neutral, 2 first gear, 3 second, and so on. */
export function gearText(gear) {
  return gear === 0 ? 'R' : gear === 1 ? 'N' : String(gear - 1);
}

/** The time after `seconds` of playing at `speed`, forward (dir 1) or backwards (dir -1), kept within
 *  [start, end]. -> { time, playing }; playing is false on arriving at end going forward, or at start going backwards. */
export function playStep(time, seconds, dir, speed, start, end) {
  const t = Math.max(start, Math.min(end, time + seconds * speed * dir));
  return { time: t, playing: dir > 0 ? t < end : t > start };
}
