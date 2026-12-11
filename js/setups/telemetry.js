// Recorded driving data, read into columns. The Windows app hands the page a stream of 808-byte
// records: an int64 (little endian) of microseconds on the app's clock, then 800 bytes of the
// game's "physics" memory page, also little endian. Here those bytes become typed arrays, one per
// field, with one value (or a few) per record. Time comes from the packet numbers, not the clock.
// Also here: the app's stretches cut and joined into the drives the page lists, the columns of a
// drive's parts joined into one, the marks for the timeline, the ground the wheels ran on, the
// line driven for the map, and the timeline's zoom.

import { dateLocale, sentences, withNodes, tr } from '../i18n.js';
import { levelFrame } from './replay.js';
import { frontShareAround, leftShareAround } from './derived.js';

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

/** The sentence under the Replay button when the app has no drive. keepSeconds: what the app says it keeps
 *  (`keepSeconds` of its answer to GET /v1/telemetry: 1200 in the app after 0.2.0, 900 in 0.2.0). Whole minutes, rounded
 *  down; without a usable number (not a finite number of at least 60), the sentence names no length. */
export function noDriveText(keepSeconds) {
  const minutes = typeof keepSeconds === 'number' && Number.isFinite(keepSeconds) ? Math.floor(keepSeconds / 60) : 0;
  return sentences(tr('No drive recorded yet.'), minutes >= 1
    ? tr('The companion app keeps the last {0} minutes of driving while the game runs.', minutes)
    : tr('The companion app keeps the newest driving while the game runs.'));
}

/** The line after a drive of another car in the list. index: setups-data/replay-cars.json (carModel -> the pages
 *  that take it, [{ slug, name }]), or nothing while it is not there; ownSlug: this page, never linked.
 *  -> parts to show in a row: { text } plain, { text, slug } a link to that car's Setups page. One page that takes the
 *  carModel: "<carModel>: open this drive on <that car's page>"; two or more: "<carModel>: open this drive on that car's
 *  page: <name> or <name>" (names joined by ", ", the last by " or "). No page to point to: the old sentence.
 *  Each shape is a key of its own, with the links put in where its {n} are (withNodes): one page, two, and three or
 *  more. Past three, the names before the last two are joined the way that key joins its first two. */
export function otherCarLine(carModel, index, ownSlug) {
  const pages = (Array.isArray(index?.[carModel]) ? index[carModel] : []).filter(c => c.slug !== ownSlug);
  if (!pages.length) return [{ text: tr('{0}: replay is not available for this car yet.', carModel) }];
  const links = pages.map(c => ({ text: c.name, slug: c.slug }));
  let line;
  if (links.length === 1) {
    line = withNodes(tr('{0}: open this drive on {1}'), carModel, { text: tr("that car's page"), slug: pages[0].slug });
  } else if (links.length === 2) {
    line = withNodes(tr("{0}: open this drive on that car's page: {1} or {2}"), carModel, ...links);
  } else {
    // {1} is every name but the last two, joined by what the translation puts between {1} and {2}
    const text = tr("{0}: open this drive on that car's page: {1}, {2} or {3}");
    const [one, two] = [text.indexOf('{1}'), text.indexOf('{2}')];
    const comma = one >= 0 && two > one ? text.slice(one + 3, two) : ', ';
    const head = links.slice(0, -2).flatMap((l, i) => (i ? [comma, l] : [l]));
    line = withNodes(text, carModel, head, ...links.slice(-2));
  }
  return line.flat().filter(p => p !== '').map(p => (typeof p === 'string' ? { text: p } : p));
}

/** One line of the list, without the stage name. started: Date, nowDate: Date.
 *  -> 'started 14:05 (6 min ago) · 1:22 · 1.3 km' | 'started 14:05 (6 min ago) · still driving · 1.3 km' */
export function driveLine(drive, nowDate, timeText = d => d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })) {
  const min = Math.floor((nowDate - drive.started) / 60000);
  const ago = min < 1 ? tr('just now') : min < 60 ? tr('{0} min ago', min) : tr('{0} h {1} min ago', Math.floor(min / 60), min % 60);
  const s = Math.round(drive.seconds);
  const out = [tr('started {0} ({1})', timeText(drive.started), ago),
    drive.live ? tr('still driving') : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`];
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

// ------------------------------------------------------------------ what ground() and travel() share

const TRAVEL_SPAN = 5; // records each way the direction of travel is taken over (also: ground's backwards)
const TRAVEL_KMH = 5, TRAVEL_M = 0.01; // slower, or moved less: no direction to show (backwards: less than this is forward)

// ------------------------------------------------------------------ the ground

const POINT_M = 0.05; // a ground line has one point per this much path (m)
// the ground beside the tracks: a wheel's normal is smoothed over this much of its path each way (m), over at
// most this many records each way (a standing car's path does not grow); its slope is kept within ± this
const BESIDE_SMOOTH_M = 0.25, BESIDE_SMOOTH_RECORDS = 16, BESIDE_SLOPE = 0.6;
const BESIDE_ACROSS_M = 0.1; // the fallback across the car needs its two points at least this far apart sideways (m)
// the ground across the car (drive round 125): each cross line drawn through this many points, on crossCurve with the
// slope under each tyre at its ends. Each end's dy/dx is held within the chord's (the straight line between the two
// ends) ± CROSS_BEND: on a recorded drive 90% of the moments bend the middle by under 11 mm and 99% by under 51 mm, but
// a single bad normal gives 0.4 m; with the limit the middle is at most (width / 8) × 0.3 from the chord, about 55 mm on
// a 1.5 m track
const CROSS_POINTS = 9, CROSS_BEND = 0.15;
const lerp3 = (a, b, t) => [(1 - t) * a[0] + t * b[0], (1 - t) * a[1] + t * b[1], (1 - t) * a[2] + t * b[2]];
const PATHS = new WeakMap(); // cols -> { wheel: [4 running path lengths], front, rear: each pair's mean }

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
  const front = new Float64Array(n), rear = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    front[i] = (wheel[0][i] + wheel[1][i]) / 2;
    rear[i] = (wheel[2][i] + wheel[3][i]) / 2;
  }
  PATHS.set(cols, p = { wheel, front, rear });
  return p;
}
/** The largest index in [lo, hi] of a rising array whose value is at most v; lo - 1 if none. */
function lastAtMost(A, v, lo, hi) {
  while (lo <= hi) { const m = (lo + hi) >> 1; if (A[m] <= v) lo = m + 1; else hi = m - 1; }
  return hi;
}
/**
 * The ground lines at record i, in the level frame of that record.
 *  -> { lines: [left, right], cross: [segments [a, b]], kinds } (with `beside`: also outer, crossOuter, crossShape)
 * One line per side of the car (left: wheels 0 and 2, right: 1 and 3), a polyline of [x, y, z]
 * from its far end behind to its far end ahead, under both wheels of its side:
 *  - behind the car, the trailing wheel's own track, from `behind` metres of its path before now
 *    up to its contact point now;
 *  - between the two wheels, a blend of the two tracks: with L the level distance between the
 *    side's two contact points now and u from 0 (trailing wheel) to 1 (leading wheel),
 *    P(u) = (1 - u) A(u) + u B(u), A(u) the trailing wheel's track u L metres of its path after now,
 *    B(u) the leading wheel's track (1 - u) L metres before now. Where the two tracks agree this is
 *    the ground between the axles; where the car slides it goes smoothly from one wheel to the other;
 *  - ahead of the car, the leading wheel's own track up to `ahead` metres of its path after now.
 * The front wheels lead, or the rear ones while the car moves backwards (the frame's origin moving
 * against forward from record i - 1 to i + 1), so the line never doubles back over the car. A track
 * that ends (the run's first or last records) stands in with its last point. One point per 5 cm of
 * path, both contact points always included.
 * Cross lines every `crossEvery` metres of the leading pair's mean path: ahead between the two
 * leading tracks, between the axles between the two blends, behind between the two trailing tracks.
 * With `states` (wheelStates): `kinds`, one Uint8Array per line, the state of each point: that of
 * the wheel whose track it comes from, at the point's record (behind the trailing wheel, ahead the
 * leading one, between the axles the trailing wheel's at A(u) for u < 0.5, else the leading
 * wheel's at B(u)). Without: `kinds` null.
 * With `beside` > 0 (metres) and a `tyreContactNormal` column, the ground beside the tracks as well:
 *  - `outer: [left, right]`, one polyline per side, point for point with `lines` (same length and order): each
 *    point its line's point moved `beside` metres outwards, level and square to the car's long axis (x + on the
 *    left, − on the right), and raised by `beside` × the ground's slope in that direction there. The slope a
 *    normal n gives along a level unit direction d is -(n·d) / n.y. The normal is that of the wheel whose track
 *    the point comes from, at the point's record; between the axles the two wheels' normals are blended as the
 *    two points are, (1 - u) at A(u) and u at B(u). A wheel's normal at a record (with a fraction) is the
 *    weighted mean of the normals of its records within 0.25 m of its path each way (16 records each way at
 *    most; where two records are further apart than that, as far as the next record), each made unit first,
 *    the weight falling from 1 at the point's own path to 0 at that distance: this interpolates between
 *    records and keeps one noisy record from making the edge jagged. A record's normal
 *    with a length under 0.5, a y under 0.2 once unit, or no finite length is left out of the mean; with none
 *    left (or, between the axles, for either wheel) the slope is that of the ground across the car at that
 *    place instead: the point against the same place on the other side (the other wheel of its axle at the
 *    same record or records, blended alike), so the strip continues flat across. The slope is kept within
 *    ±0.6 (about 31 degrees);
 *  - `crossOuter`: per entry of `cross`, its two outer ends [left, right], worked out the same way from the
 *    cross line's own two points (the fallback: one end against the other);
 *  - `crossShape` (drive round 125): per entry of `cross`, the ground across the car between its two ends, a
 *    polyline of CROSS_POINTS (9) points from the left end to the right end (both ends the cross line's own points),
 *    on crossCurve: x and z evenly, y the cubic through the two ends' heights with the slope sideways at each end
 *    that `crossOuter` uses there (same wheels, records and blend), as dy/dx with x to the left (at the left end the
 *    slope outwards, at the right end minus it), each held within the chord's dy/dx ± CROSS_BEND (0.15). An end
 *    without a usable normal takes the chord's slope (so with none at either end the points lie on the straight
 *    cross line), and so do both when the two ends are closer than 0.1 m sideways. The middle point is at the mean
 *    of the two ends' heights plus (xLeft − xRight) / 8 × (dy/dx right − dy/dx left): a crown lifts it, a dish
 *    lowers it.
 * Without the column, or with `beside` 0 (the default): no `outer`, no `crossOuter` and no `crossShape` in the
 * result, which is then exactly what it was before the option.
 */
export function ground(cols, i, { behind = 4, ahead = 4, crossEvery = 0.5, states = null, beside = 0 } = {}) {
  const n = cols.n, N = beside > 0 ? cols.tyreContactNormal : null;
  if (!n) {
    const none = { lines: [[], []], cross: [], kinds: states ? [new Uint8Array(0), new Uint8Array(0)] : null };
    return N ? { ...none, outer: [[], []], crossOuter: [], crossShape: [] } : none;
  }
  i = Math.max(0, Math.min(n - 1, i));
  const f = levelFrame(cols, i), P = cols.tyreContactPoint;
  const { wheel, front, rear } = paths(cols);
  // the record (with a fraction towards the next) where the rising array A reaches s, within the run
  const recordAt = (A, s) => {
    const r = lastAtMost(A, s, 0, n - 1);
    if (r < 0) return 0;
    if (r >= n - 1) return n - 1;
    return r + (s - A[r]) / (A[r + 1] - A[r]);
  };
  // wheel w's contact point at record x (with a fraction), in the level frame of record i
  const point = (x, w) => {
    const r = Math.floor(x), u = x - r, q = r * 12 + w * 3, d = [0, 0, 0];
    for (let k = 0; k < 3; k++) d[k] = (u ? P[q + k] + (P[q + 12 + k] - P[q + k]) * u : P[q + k]) - f.origin[k];
    return [d[0] * f.left[0] + d[2] * f.left[2], d[1], d[0] * f.forward[0] + d[2] * f.forward[2]];
  };
  // the state of wheel w at record x (with a fraction): that of the record the point is in
  const state = (x, w) => (states ? states[w][Math.floor(x)] : 0);
  const meanAt = (M, x) => { const r = Math.floor(x), u = x - r; return u ? M[r] + (M[r + 1] - M[r]) * u : M[r]; };

  // the ground beside the tracks (with `beside` and the normals only)
  const nA = new Float64Array(3), nB = new Float64Array(3);
  // wheel w's normal at record x (with a fraction), smoothed over its path, into out: false when none is usable
  const normalAt = (x, w, out) => {
    const S = wheel[w], s = meanAt(S, x), r0 = Math.floor(x);
    // records further apart than that: as far as the next record (then the two around x are blended linearly)
    const reach = r0 + 1 < n ? Math.max(BESIDE_SMOOTH_M, S[r0 + 1] - S[r0]) : BESIDE_SMOOTH_M;
    let sx = 0, sy = 0, sz = 0;
    for (let dir = -1; dir <= 1; dir += 2) {
      for (let k = 0, r = dir < 0 ? r0 : r0 + 1; k < BESIDE_SMOOTH_RECORDS && r >= 0 && r < n; k++, r += dir) {
        const wt = 1 - Math.abs(S[r] - s) / reach;
        if (wt <= 0) break;
        const q = r * 12 + w * 3, l = Math.hypot(N[q], N[q + 1], N[q + 2]);
        if (!(Number.isFinite(l) && l >= 0.5 && N[q + 1] / l >= 0.2)) continue;
        sx += wt * N[q] / l; sy += wt * N[q + 1] / l; sz += wt * N[q + 2] / l;
      }
    }
    if (!(sy > 0)) return false;
    out[0] = sx; out[1] = sy; out[2] = sz; // its length does not matter to the slope
    return true;
  };
  const limit = v => Math.max(-BESIDE_SLOPE, Math.min(BESIDE_SLOPE, v));
  // the slope outwards (sign 1: to the left, -1: to the right) from wheel wa's normal at xa, weight 1 - u, and
  // wheel wb's at xb, weight u (u 0: wa's alone); null when they cannot be used
  const normalSlope = (sign, xa, wa, xb, wb, u) => {
    if (!normalAt(xa, wa, nA)) return null;
    if (u > 0 && !normalAt(xb, wb, nB)) return null;
    const la = Math.hypot(nA[0], nA[1], nA[2]), lb = u > 0 ? Math.hypot(nB[0], nB[1], nB[2]) : 1;
    const nx = (1 - u) * nA[0] / la + (u > 0 ? u * nB[0] / lb : 0), ny = (1 - u) * nA[1] / la + (u > 0 ? u * nB[1] / lb : 0);
    const nz = (1 - u) * nA[2] / la + (u > 0 ? u * nB[2] / lb : 0);
    return limit(-sign * (nx * f.left[0] + nz * f.left[2]) / ny);
  };
  // the fallback: the slope outwards from p (level frame) of the ground across the car, p against q on the other side
  const acrossSlope = (sign, p, q) => {
    const dx = p[0] - q[0];
    return Math.abs(dx) < BESIDE_ACROSS_M ? 0 : limit(sign * (p[1] - q[1]) / dx);
  };
  const outerPoint = (sign, p, slope) => [p[0] + sign * beside, p[1] + beside * slope, p[2]];

  // backwards: the level displacement of the frame's origin from record i - 5 to i + 5 (within the run)
  // points against forward by more than 1 cm; a standing car's noise never counts
  const a = Math.max(0, i - TRAVEL_SPAN) * 12, b = Math.min(n - 1, i + TRAVEL_SPAN) * 12;
  let along = 0;
  for (let w = 0; w < 4; w++) along += ((P[b + w * 3] - P[a + w * 3]) * f.forward[0] + (P[b + w * 3 + 2] - P[a + w * 3 + 2]) * f.forward[2]) / 4;
  const back = along < -TRAVEL_M;

  const steps = m => Math.floor(m / POINT_M + 1e-9); // whole 5 cm steps in m metres
  const sides = [[0, 2], [1, 3]].map(([fw, rw], side) => {
    const lead = back ? rw : fw, trail = back ? fw : rw, SA = wheel[trail], SB = wheel[lead], sign = side ? -1 : 1;
    const q = i * 12, L = Math.hypot(P[q + lead * 3] - P[q + trail * 3], P[q + lead * 3 + 2] - P[q + trail * 3 + 2]);
    // P(u), the state of the point (the trailing wheel's at A(u) for u < 0.5, else the leading one's at B(u)),
    // and the two records it is blended from
    const blendAt = u => {
      const xa = recordAt(SA, SA[i] + u * L), xb = recordAt(SB, SB[i] - (1 - u) * L);
      const A = point(xa, trail), B = point(xb, lead);
      return [[0, 1, 2].map(k => (1 - u) * A[k] + u * B[k]), u < 0.5 ? state(xa, trail) : state(xb, lead), xa, xb];
    };
    // the ground beside P(u), outwards: the two wheels' normals blended, else across to the other side's blend
    const besideBlend = (p, u, xa, xb) => {
      let slope = normalSlope(sign, xa, trail, xb, lead, u);
      if (slope === null) {
        const A = point(xa, trail ^ 1), B = point(xb, lead ^ 1);
        slope = acrossSlope(sign, p, [(1 - u) * A[0] + u * B[0], (1 - u) * A[1] + u * B[1]]);
      }
      return outerPoint(sign, p, slope);
    };
    // the ground beside wheel w's own track at record x, outwards: its normal, else across to the other wheel of its axle
    const besideOwn = (p, x, w) => {
      let slope = normalSlope(sign, x, w, x, w, 0);
      if (slope === null) slope = acrossSlope(sign, p, point(x, w ^ 1));
      return outerPoint(sign, p, slope);
    };
    const far = Math.min(behind, SA[i] - SA[0]), end = Math.min(ahead, SB[n - 1] - SB[i]); // what the run has
    const line = [], kind = [], outer = N ? [] : null;
    const add = (p, k) => { line.push(p); kind.push(k); };
    const on = (w, x) => { // wheel w's own track, at record x
      const p = point(x, w);
      add(p, state(x, w));
      if (outer) outer.push(besideOwn(p, x, w));
    };
    const between = u => {
      const [p, k, xa, xb] = blendAt(u);
      add(p, k);
      if (outer) outer.push(besideBlend(p, u, xa, xb));
    };
    if (n === 1) {
      on(trail, 0);
      on(lead, 0);
    } else {
      if (far > steps(far) * POINT_M + 1e-6) on(trail, recordAt(SA, SA[i] - far));
      for (let k = steps(far); k > 0; k--) on(trail, recordAt(SA, SA[i] - k * POINT_M));
      on(trail, i);
      for (let k = 1; k * POINT_M < L - 1e-6; k++) between(k * POINT_M / L);
      on(lead, i);
      for (let k = 1; k <= steps(end); k++) on(lead, recordAt(SB, SB[i] + k * POINT_M));
      if (end > steps(end) * POINT_M + 1e-6) on(lead, recordAt(SB, SB[i] + end));
    }
    return { lead, trail, sign, L, far, end, blendAt, line, kind, outer };
  });

  // the ground across the car between a cross line's ends [left, right], from the slopes outwards its two ends' normals
  // give (null: none usable): CROSS_POINTS points on crossCurve, each end's dy/dx held within the chord's ± CROSS_BEND
  const bend = ([a, b], own) => {
    const dx = a[0] - b[0];
    if (Math.abs(dx) < BESIDE_ACROSS_M) return Array.from({ length: CROSS_POINTS }, (_, j) => (j === 0 ? a : j === CROSS_POINTS - 1 ? b : lerp3(a, b, j / (CROSS_POINTS - 1))));
    const chord = (a[1] - b[1]) / dx;
    const held = m => (m === null ? chord : Math.max(chord - CROSS_BEND, Math.min(chord + CROSS_BEND, m)));
    const mA = held(own[0]), mB = held(own[1] === null ? null : -own[1]);
    return Array.from({ length: CROSS_POINTS }, (_, j) => (j === 0 ? a : j === CROSS_POINTS - 1 ? b : crossCurve(a, b, mA, mB, j / (CROSS_POINTS - 1))));
  };

  // cross lines only where both lines are
  const cross = [], crossOuter = N ? [] : null, crossShape = N ? [] : null;
  if (crossEvery > 0) {
    const leadMean = back ? rear : front, trailMean = back ? front : rear;
    const Lm = (sides[0].L + sides[1].L) / 2;
    const ends = Math.min(...sides.map(s => recordAt(wheel[s.lead], wheel[s.lead][i] + s.end)));
    const starts = Math.max(...sides.map(s => recordAt(wheel[s.trail], wheel[s.trail][i] - s.far)));
    const hi = meanAt(leadMean, ends), lo = leadMean[i] - Lm - (trailMean[i] - meanAt(trailMean, starts));
    for (let k = Math.ceil(lo / crossEvery - 1e-9), last = Math.floor(hi / crossEvery + 1e-9); k <= last; k++) {
      const d = k * crossEvery, delta = leadMean[i] - d; // how far behind the leading pair now
      // per side: the end, and the wheels and records its normal comes from [point, xa, wa, xb, wb, u]
      let at;
      if (delta <= 0) {
        const x = recordAt(leadMean, d);
        at = sides.map(s => [point(x, s.lead), x, s.lead, x, s.lead, 0]);
      } else if (delta < Lm) {
        const u = 1 - delta / Lm;
        at = sides.map(s => { const [p, , xa, xb] = s.blendAt(u); return [p, xa, s.trail, xb, s.lead, u]; });
      } else {
        const x = recordAt(trailMean, trailMean[i] - (delta - Lm));
        at = sides.map(s => [point(x, s.trail), x, s.trail, x, s.trail, 0]);
      }
      cross.push([at[0][0], at[1][0]]);
      if (crossOuter) {
        // each end's slope outwards from its normals (null: none usable), shared by crossOuter and crossShape
        const own = sides.map((s, side) => { const [, xa, wa, xb, wb, u] = at[side]; return normalSlope(s.sign, xa, wa, xb, wb, u); });
        crossOuter.push(sides.map((s, side) => {
          const p = at[side][0];
          return outerPoint(s.sign, p, own[side] ?? acrossSlope(s.sign, p, at[1 - side][0]));
        }));
        crossShape.push(bend(cross.at(-1), own));
      }
    }
  }
  const out = { lines: sides.map(s => s.line), cross, kinds: states ? sides.map(s => Uint8Array.from(s.kind)) : null };
  if (N) { out.outer = sides.map(s => s.outer); out.crossOuter = crossOuter; out.crossShape = crossShape; }
  return out;
}

/**
 * The ground across the car between a cross line's two ends: a cubic Hermite curve. a (left) and b (right) are
 * [x, y, z] in the level frame (x to the left), mA and mB the ground's dy/dx at each (x to the left: at the left end
 * its slope outwards, at the right end minus its slope outwards), t from 0 at a to 1 at b -> [x, y, z]. x and z go
 * evenly from a to b; y passes through both ends' heights with those slopes. t 0 gives a and t 1 gives b exactly; with
 * both slopes the chord's the curve is the straight line. The middle (t 0.5) is at the mean of the two heights plus
 * (xa − xb) / 8 × (mB − mA): a crown (the ground falling away outwards both sides, mA < 0 < mB) lifts it, a dish lowers
 * it. Pure: ends and slopes in, a point out.
 */
export function crossCurve(a, b, mA, mB, t) {
  const t2 = t * t, t3 = t2 * t, dx = b[0] - a[0];
  const h00 = 2 * t3 - 3 * t2 + 1, h01 = 3 * t2 - 2 * t3, h10 = t3 - 2 * t2 + t, h11 = t3 - t2;
  return [(1 - t) * a[0] + t * b[0], h00 * a[1] + h01 * b[1] + dx * (h10 * mA + h11 * mB), (1 - t) * a[2] + t * b[2]];
}

/** Per record and wheel, what the timeline's marks say: -> [4 Uint8Array(n)], 0 nothing, 1 in the air,
 *  2 on the bump stop (1 where both are). A mark covers the records from its first (time `from`) up
 *  to, not including, the record at its `to`, as marks() counts its run; a mark with `to` equal to
 *  `from` (a run of the run's last record alone) covers that record. */
export function wheelStates(cols, marks) {
  const n = cols.n, T = cols.t, out = [0, 1, 2, 3].map(() => new Uint8Array(n));
  for (const m of marks) {
    const s = out[m.wheel], v = m.kind === 'air' ? 1 : 2;
    let lo = 0, hi = n;
    while (lo < hi) { const k = (lo + hi) >> 1; if (T[k] < m.from) lo = k + 1; else hi = k; }
    for (let r = lo; r < n && (T[r] < m.to || (r === lo && m.to === m.from)); r++) if (s[r] !== 1) s[r] = v;
  }
  return out;
}

// ------------------------------------------------------------------ the direction of travel

/** Where the car is really going at record i (frame: levelFrame(cols, i)): the level displacement
 *  of the frame's origin (the mean of the four contact points) from record i - 5 to i + 5, within
 *  the run. -> { dir: [x, 0, z] (unit, level frame: x to the car's left, z forward), angle } | null.
 *  angle: the slide angle in degrees, 0 to 90, between the direction of travel and the car's long
 *  axis (moving backwards, against the tail). null under 5 km/h or a displacement under 1 cm. */
export function travel(cols, i, frame) {
  const n = cols.n, P = cols.tyreContactPoint;
  if (!(cols.speedKmh[i] >= TRAVEL_KMH)) return null;
  const a = Math.max(0, i - TRAVEL_SPAN) * 12, b = Math.min(n - 1, i + TRAVEL_SPAN) * 12;
  let dx = 0, dz = 0;
  for (let w = 0; w < 4; w++) { dx += (P[b + w * 3] - P[a + w * 3]) / 4; dz += (P[b + w * 3 + 2] - P[a + w * 3 + 2]) / 4; }
  if (Math.hypot(dx, dz) < TRAVEL_M) return null;
  const x = dx * frame.left[0] + dz * frame.left[2], z = dx * frame.forward[0] + dz * frame.forward[2], l = Math.hypot(x, z);
  return { dir: [x / l, 0, z / l], angle: Math.atan2(Math.abs(x), Math.abs(z)) * 180 / Math.PI };
}

// ------------------------------------------------------------------ the map

const MAP_STEP_M = 1; // the map's line keeps one point per this much of the front pair's path (m)
const MAP_LINES = new WeakMap(); // cols -> mapLine

/** The line the car drove, for the map: the world position (the mean of the four contact points,
 *  x and z) at one record per metre of the front pair's path, the first and the last record always
 *  included. -> { x: Float32Array, z: Float32Array, record: Int32Array (rising) }. Worked out once per cols. */
export function mapLine(cols) {
  let m = MAP_LINES.get(cols);
  if (m) return m;
  const n = cols.n, P = cols.tyreContactPoint, { front } = paths(cols);
  const kept = [];
  for (let i = 0, next = 0; i < n; i++) {
    if (front[i] >= next || i === n - 1) {
      kept.push(i);
      next = (Math.floor(front[i] / MAP_STEP_M) + 1) * MAP_STEP_M;
    }
  }
  m = { x: new Float32Array(kept.length), z: new Float32Array(kept.length), record: Int32Array.from(kept) };
  kept.forEach((r, k) => {
    for (let w = 0; w < 4; w++) { m.x[k] += P[r * 12 + w * 3] / 4; m.z[k] += P[r * 12 + w * 3 + 2] / 4; }
  });
  MAP_LINES.set(cols, m);
  return m;
}

const MAP_KINDS = new WeakMap(); // cols -> mapKinds
const KIND_G = 0.1; // the longitudinal g (smoothed over a piece) from which the map's line is coloured

/** The map's colour at record i: -1 slowing down, 1 speeding up, 0 between, from the longitudinal g of
 *  the ggPoints piece the record falls in. (pts: ggPoints(cols)) */
function kindAt(cols, pts, i) {
  const p = Math.max(0, Math.min(pts.long.length - 1, Math.floor((cols.t[i] - cols.t[0]) / pts.step + 1e-9)));
  const g = pts.long[p];
  return g <= -KIND_G + 1e-6 ? -1 : g >= KIND_G - 1e-6 ? 1 : 0;
}

/** Where a slide's block goes on a timeline of `width` px showing the times from … to (s): the slide runs
 *  from its first record's time t0 to its last one's t1. { x, w } in px: x from the left edge (negative or
 *  beyond the width when the slide reaches past the span, the canvas clips it), w at least `minWidth`
 *  (a narrower block is widened around its middle). null when the slide lies wholly outside the span. */
export function slideBlock(t0, t1, from, to, width, minWidth = 3) {
  if (t1 < from || t0 > to) return null;
  const span = (to - from) || 1, a = (t0 - from) / span * width, b = (t1 - from) / span * width;
  const w = Math.max(minWidth, b - a);
  return { x: (a + b) / 2 - w / 2, w };
}

/** One value per point of mapLine(cols): -1 where the car slows down (the smoothed longitudinal g is
 *  at most -0.1), 1 where it speeds up (at least 0.1), else 0. -> Int8Array. Worked out once per cols. */
export function mapKinds(cols) {
  let k = MAP_KINDS.get(cols);
  if (k) return k;
  const rec = mapLine(cols).record, pts = ggPoints(cols);
  k = new Int8Array(rec.length);
  if (pts.long.length) for (let j = 0; j < rec.length; j++) k[j] = kindAt(cols, pts, rec[j]);
  MAP_KINDS.set(cols, k);
  return k;
}

// Small pixel turns (a trackpad) count four times (drive round 118: twice as fast as before), so 25 px or more is
// already a full notch. A full mouse notch (100 px) is still exactly one step, because one event never turns more
// than one notch.
const MAP_PIXEL_BOOST = 4;
/** The place shown in the middle of the map's box, in metres in the car's frame (x right, y forward; the car is
 *  0, 0), after a drag of dx, dy pixels (right and down positive) that started at `pan`: the picture follows the
 *  pointer. Each value stays within -radius and radius. A pan that is null or not finite counts as 0, 0; a scale
 *  that is not a positive finite number, or a dx or dy that is not finite, leaves the pan as it is; a radius
 *  that is not a positive finite number gives 0, 0. -> a new { x, y }. */
export function mapPan(pan, dx, dy, scale, radius) {
  if (!(radius > 0) || !Number.isFinite(radius)) return { x: 0, y: 0 };
  const from = pan && Number.isFinite(pan.x) && Number.isFinite(pan.y) ? pan : { x: 0, y: 0 };
  const move = scale > 0 && Number.isFinite(scale) && Number.isFinite(dx) && Number.isFinite(dy);
  const keep = v => Math.max(-radius, Math.min(radius, v)) + 0;
  return { x: keep(move ? from.x - dx / scale : from.x), y: keep(move ? from.y + dy / scale : from.y) };
}

export const MAP_MIN_RADIUS_M = 5; // the map zooms in to this radius at most (m; drive round 118, 25 m before)
/** The map's radius after a wheel event: zoomed by 1.25 for a full notch (deltaY 100 pixels, 3 lines, or
 *  1 page, towards the reader: out; away: in), by a part of that for a smaller turn (a trackpad sends
 *  many small ones), never by more than one notch an event. deltaMode: 0 pixels, 1 lines, 2 pages (any
 *  other counts as 0). Unchanged for deltaY 0 or not a number; kept within MAP_MIN_RADIUS_M (5 m) and
 *  `most` (a drive's mapReach; a `most` that is not a finite number, or is under 400, counts as 400). A
 *  radius that is not a finite positive number counts as 80. */
export function mapZoom(radius, deltaY, deltaMode = 0, most = 400) {
  const r = Number.isFinite(radius) && radius > 0 ? radius : 80;
  const turn = Number.isFinite(deltaY) ? Math.max(-1, Math.min(1, deltaMode === 1 ? deltaY / 3 : deltaMode === 2 ? deltaY : deltaY / 100 * MAP_PIXEL_BOOST)) : 0;
  const top = typeof most === 'number' && Number.isFinite(most) && most >= 400 ? most : 400;
  return Math.max(MAP_MIN_RADIUS_M, Math.min(top, r * 1.25 ** turn));
}

const MAP_REACHES = new WeakMap(); // cols -> mapReach
const MAP_FLOOR_M = 400; // the map's radius can always grow to this much
const MAP_BOX_SLACK_M = 10; // mapAround: more than a point's distance to the next, so a segment out of the box is kept
const MAP_THIN_PX = 150; // the map's box, in pixels, when mapAround is not told

/** The largest radius the map zooms out to for this drive, in metres: the diagonal of the bounding box of
 *  mapLine(cols) (an upper bound of the largest distance between two points of it, at most 1.41 times too
 *  large), times 1.05, up to the next 10 m, never under 400. With the car anywhere on the line and the map
 *  not moved, a radius of this shows every point of the drive inside the box. Worked out once per cols. */
export function mapReach(cols) {
  let r = MAP_REACHES.get(cols);
  if (r !== undefined) return r;
  const m = mapLine(cols);
  let diag = 0;
  if (m.x.length) {
    let x0 = m.x[0], x1 = x0, z0 = m.z[0], z1 = z0; // a plain loop: a spread of every point overflows the stack on a long line
    for (let k = 1; k < m.x.length; k++) {
      const x = m.x[k], z = m.z[k];
      if (x < x0) x0 = x; else if (x > x1) x1 = x;
      if (z < z0) z0 = z; else if (z > z1) z1 = z;
    }
    diag = Math.hypot(x1 - x0, z1 - z0);
  }
  r = Math.max(MAP_FLOOR_M, Math.ceil(diag * 1.05 / 10 - 1e-9) * 10);
  MAP_REACHES.set(cols, r);
  return r;
}

/** The map's line around record i, in the car's frame of that record (frame: levelFrame(cols, i)):
 *  [x, y] with x metres to the car's right and y metres forward. The points of mapLine within
 *  reach x radius metres of the front pair's path before record i (`behind`, ending with the car's
 *  own point [0, 0]) and after it (`ahead`, starting with it), and farther out as far as the line comes into
 *  the box again: the part reaches out to the farthest point still within 2 x radius + 10 m of the car in
 *  both directions (the box, moved by up to a radius), with the one point after it. So no part of the line
 *  that can be inside the box is missing, however the line winds; at a radius of half of mapReach(cols), the
 *  whole line is handed over. `behindKinds` and `aheadKinds`: the
 *  mapKinds value of each of those points (the car's own point: that of record i). `behindSlides` and
 *  `aheadSlides`: the mapSlides value of each of those points (the car's own point: the value of the slide record i lies within, else 0). `behindRecords` and
 *  `aheadRecords`: the record each point belongs to (the car's own point: record i).
 *  Thinned: where a pixel of the box (`box` pixels wide, 150 at first) is 2 m of the map or more, a point
 *  is kept only when it is a pixel's path after the one kept before it, except that the car's own point,
 *  the last point of each part and every point next to a change of the colour value or the slide value
 *  stay, so the colours and the slides are exactly where they were. */
export function mapAround(cols, i, frame, { radius = 80, reach = 3, box = MAP_THIN_PX } = {}) {
  const m = mapLine(cols), { front } = paths(cols), R = m.record;
  const far = reach * radius, pixelM = 2 * radius / box, bound = 2 * radius + MAP_BOX_SLACK_M;
  const at = k => {
    const dx = m.x[k] - frame.origin[0], dz = m.z[k] - frame.origin[2];
    return [-(dx * frame.left[0] + dz * frame.left[2]), dx * frame.forward[0] + dz * frame.forward[2]];
  };
  const k = lastAtMost(R, i, 0, R.length - 1); // the last point at or before record i
  const kinds = mapKinds(cols), own = ggPoints(cols).long.length ? kindAt(cols, ggPoints(cols), i) : 0;
  const sl = mapSlides(cols), ownSlide = slideShare(slides(cols), i);
  // one part, walking out from the car: [{ j (the point of mapLine, -1 the car's), pos (path), kind, slide }], thinned
  const walk = (from, dir) => {
    const all = [{ j: -1, pos: front[i], kind: own, slide: ownSlide }];
    let end = from; // the last point of the part
    while (end >= 0 && end < R.length && Math.abs(front[R[end]] - front[i]) <= far) end += dir;
    end -= dir;
    for (let j = dir > 0 ? R.length - 1 : 0; dir > 0 ? j > end : j < end; j -= dir) { // beyond the path window: as far as a point is in the box
      const [x, y] = at(j);
      if (Math.abs(x) <= bound && Math.abs(y) <= bound) { end = Math.max(0, Math.min(R.length - 1, j + dir)); break; }
    }
    for (let j = from; dir > 0 ? j <= end : j >= end; j += dir) all.push({ j, pos: front[R[j]], kind: kinds[j], slide: sl[j] });
    if (pixelM < 2 * MAP_STEP_M) return all;
    const differs = (a, b) => a.kind !== b.kind || a.slide !== b.slide;
    const out = [];
    let last = all[0].pos;
    all.forEach((p, q) => {
      const edge = q === 0 || q === all.length - 1, change = (q > 0 && differs(p, all[q - 1])) || (q + 1 < all.length && differs(p, all[q + 1]));
      if (edge || change || Math.abs(p.pos - last) >= pixelM) { out.push(p); last = p.pos; }
    });
    return out;
  };
  const part = (from, dir) => {
    const w = walk(from, dir);
    return { pts: w.map(p => (p.j < 0 ? [0, 0] : at(p.j))), kinds: w.map(p => p.kind), slides: w.map(p => p.slide), records: w.map(p => (p.j < 0 ? i : R[p.j])) };
  };
  const b = part(R[k] === i ? k - 1 : k, -1), a = part(k + 1, 1);
  return { behind: b.pts.reverse(), ahead: a.pts, behindKinds: b.kinds.reverse(), aheadKinds: a.kinds, behindSlides: b.slides.reverse(), aheadSlides: a.slides,
    behindRecords: b.records.reverse(), aheadRecords: a.records };
}

/** The place on the map's line nearest to (x, y), in the map's metres (mapAround's result `map`), when it
 *  is at most `reach` metres away. The line is the segments between neighbouring points of `behind` and
 *  of `ahead`, so the place may lie between two points. -> { x, y, time } with the drive's time there
 *  (cols.t of the segment's two records, by how far along the segment the place is), or null: the line
 *  farther away, no segment, or a value that is not finite. Of two places equally near, the one nearer
 *  in time to the car's own point. */
export function mapPick(cols, map, x, y, reach) {
  if (![x, y, reach].every(Number.isFinite) || reach < 0) return null;
  const own = map.behindRecords.at(-1), tOwn = cols.t[own];
  let best = null;
  for (const [pts, recs] of [[map.behind, map.behindRecords], [map.ahead, map.aheadRecords]]) {
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], dx = pts[k][0] - ax, dy = pts[k][1] - ay, len2 = dx * dx + dy * dy;
      if (!(len2 > 0)) continue;
      const f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
      const px = ax + f * dx, py = ay + f * dy, d = Math.hypot(x - px, y - py);
      if (d > reach) continue;
      const t0 = cols.t[recs[k - 1]], time = t0 + f * (cols.t[recs[k]] - t0), away = Math.abs(time - tOwn);
      if (!best || d < best.d - 1e-9 || (d <= best.d + 1e-9 && away < best.away)) best = { x: px, y: py, time, d, away };
    }
  }
  return best && { x: best.x, y: best.y, time: best.time };
}

// ------------------------------------------------------------------ g values

const G_WINDOW_S = 0.05; // gAt: records this close in time to record i, each way
const GG_STEP_S = 0.05; // ggPoints: one point per this much of the drive's time
const GG_PIECES = new WeakMap(); // cols -> ggPoints

/** The g the car feels at record i: the mean of accG over the records within 0.05 s of its time
 *  (about 33 of them; fewer at the run's ends), found by walking out from i. accG holds three
 *  values per record: k = 0 lateral (positive: the path bends to the left), k = 1 vertical (not
 *  used), k = 2 longitudinal (positive: accelerating). -> { long, lat } in g; lat positive = left. */
export function gAt(cols, i) {
  const T = cols.t, A = cols.accG, n = cols.n, t = T[i], eps = 1e-9;
  let a = i, b = i;
  while (a > 0 && t - T[a - 1] <= G_WINDOW_S + eps) a--;
  while (b < n - 1 && T[b + 1] - t <= G_WINDOW_S + eps) b++;
  let long = 0, lat = 0;
  for (let j = a; j <= b; j++) { lat += A[j * 3]; long += A[j * 3 + 2]; }
  const m = b - a + 1;
  return { long: long / m, lat: lat / m };
}

/** The drive cut into pieces of 0.05 s of its time, one point per piece: the mean of accG over the
 *  piece's records (a piece with none repeats the one before). Worked out once per cols.
 *  -> { step, lat: Float32Array, long: Float32Array } */
export function ggPoints(cols) {
  let g = GG_PIECES.get(cols);
  if (g) return g;
  const n = cols.n, T = cols.t, A = cols.accG;
  const count = n ? Math.max(1, Math.ceil((T[n - 1] - T[0]) / GG_STEP_S - 1e-9)) : 0;
  const lat = new Float32Array(count), long = new Float32Array(count), seen = new Uint32Array(count);
  const sl = new Float64Array(count), sg = new Float64Array(count);
  for (let i = 0; i < n; i++) {
    const p = Math.min(count - 1, Math.floor((T[i] - T[0]) / GG_STEP_S + 1e-9));
    sl[p] += A[i * 3]; sg[p] += A[i * 3 + 2]; seen[p]++;
  }
  for (let p = 0; p < count; p++) {
    lat[p] = seen[p] ? sl[p] / seen[p] : p ? lat[p - 1] : 0;
    long[p] = seen[p] ? sg[p] / seen[p] : p ? long[p - 1] : 0;
  }
  GG_PIECES.set(cols, g = { step: GG_STEP_S, lat, long });
  return g;
}

/** The pieces of ggPoints to mark as shown when the time went from tFrom to tTo (either order):
 *  all between them when they are at most `most` seconds apart (playing, a step), only the piece at
 *  tTo when further apart (a seek). t0: the drive's first time, step: the piece length, n: the
 *  number of pieces. -> [first, last], within 0 … n - 1. */
export function ggSpan(tFrom, tTo, t0, step, n, most = 0.25) {
  const at = t => Math.max(0, Math.min(n - 1, Math.floor((t - t0) / step + 1e-9)));
  const to = at(tTo);
  if (Math.abs(tTo - tFrom) > most + 1e-9) return [to, to];
  const from = at(tFrom);
  return [Math.min(from, to), Math.max(from, to)];
}

/** The chart's edge in g, on both axes: the distance from the middle that 99% of the drive's
 *  points are within (so a few single peaks are ignored), rounded up to the next 0.5, from 1 to 4.
 *  A point that is not a number is left out; none left: 1. */
export function ggScale(points) {
  const d = [];
  for (let k = 0; k < points.lat.length; k++) {
    const r = Math.hypot(points.lat[k], points.long[k]);
    if (Number.isFinite(r)) d.push(r);
  }
  if (!d.length) return 1;
  d.sort((a, b) => a - b);
  const top = d[Math.max(0, Math.min(d.length - 1, Math.ceil(0.99 * d.length) - 1))];
  return Math.min(4, Math.max(1, Math.ceil(top / 0.5 - 1e-9) * 0.5));
}

/** A point of the chart kept within the edge: unchanged inside it, on the edge in the same direction
 *  beyond it, [0, 0] for values that are not numbers. -> [lat, long] */
export function ggClamp(lat, long, edge) {
  if (!Number.isFinite(lat) || !Number.isFinite(long)) return [0, 0];
  const d = Math.hypot(lat, long);
  return d > edge ? [lat * edge / d, long * edge / d] : [lat, long];
}

/** Round 101: the inverse of the page's ggXY: the g values of the place (x, y) on a G chart of W x H px with the edge
 *  `edge`, for the tooltip. The middle is 0 g, a place on the left a left turn (lat above 0), a place up speeding up
 *  (long above 0). Only inside the chart's square (min(W, H) wide, about the middle), else null; between the edge's ring
 *  and the square's corners the values go on past the edge (ggXY holds such a value on the ring). -> { lat, long } */
export function ggPlace(x, y, W, H, edge) {
  const half = Math.min(W, H) / 2;
  if (!(half > 0) || !(edge > 0) || !(Math.abs(x - W / 2) <= half) || !(Math.abs(y - H / 2) <= half)) return null;
  const k = half / edge;
  return { lat: (W / 2 - x) / k, long: (H / 2 - y) / k };
}

// ------------------------------------------------------------------ round 99: the suspension chart

const GG_STARTS = new WeakMap(); // cols -> ggPieceStarts
const TRAVEL_GAP_S = 0.1; // travelTimes: a record further than this from the next counts nothing (a gap in the recording)

/** Round 99: the records of each of ggPoints' pieces (0.05 s of the drive's time, by the same rule): piece p holds the
 *  records starts[p] … starts[p + 1] - 1 (none when the two are equal), and the last entry is the drive's record count.
 *  Worked out once per cols. -> { step, starts: Uint32Array, one more than the pieces } */
export function ggPieceStarts(cols) {
  let s = GG_STARTS.get(cols);
  if (s) return s;
  const n = cols.n, T = cols.t;
  const count = n ? Math.max(1, Math.ceil((T[n - 1] - T[0]) / GG_STEP_S - 1e-9)) : 0;
  const starts = new Uint32Array(count + 1);
  for (let i = 0; i < n; i++) starts[Math.min(count - 1, Math.floor((T[i] - T[0]) / GG_STEP_S + 1e-9)) + 1]++;
  for (let p = 0; p < count; p++) starts[p + 1] += starts[p];
  GG_STARTS.set(cols, s = { step: GG_STEP_S, starts });
  return s;
}

/**
 * Round 100: where the weight dot of the graphical panel stands at each of ggPoints' pieces (ggPieceStarts' records): the
 * front share and the left share by the dot's own rule (frontShareAround, leftShareAround over `windowS` seconds, from the
 * recorded loads) at the piece's middle record, of an even number the earlier of the two in the middle. A share that is
 * null (the car in the air), or a piece without a record, is NaN. Nothing is kept: the page keeps it once per drive.
 * -> { step, front: Float64Array, left: Float64Array }, one value per piece
 */
export function weightPoints(cols, windowS) {
  const { step, starts } = ggPieceStarts(cols), count = starts.length - 1;
  const front = new Float64Array(count).fill(Number.NaN), left = new Float64Array(count).fill(Number.NaN);
  for (let p = 0; p < count; p++) {
    if (starts[p + 1] === starts[p]) continue;
    const mid = (starts[p] + starts[p + 1] - 1) >> 1;
    front[p] = frontShareAround(cols.t, cols.wheelLoad, mid, windowS) ?? Number.NaN;
    left[p] = leftShareAround(cols.t, cols.wheelLoad, mid, windowS) ?? Number.NaN;
  }
  return { step, front, left };
}

/**
 * Round 99: the suspension chart's count: per wheel (WHEELS' order, as buildReplay's `travel`, 4 values a record, m), the
 * time spent in each of `rows` equal rows of its bar, from ends[k].lo (row 0) to ends[k].hi (row rows - 1); a travel
 * beyond an end in that end's row. The records from … to (both included) count, each by the time to the next record,
 * t[i + 1] - t[i]: the drive's last record counts nothing, and neither does one more than 0.1 s before the next (a gap
 * in the recording) or after it (a step back), one with the car slower than TRAVEL_KMH (standing), or a travel that is
 * not a number. Added to `out` (4 Float64Arrays of `rows` s), made when not given, so the part played is counted piece
 * by piece into the same arrays. -> out
 */
export function travelTimes(cols, travel, ends, rows, from = 0, to = cols.n - 1, out = Array.from({ length: 4 }, () => new Float64Array(rows))) {
  const T = cols.t, V = cols.speedKmh, last = Math.min(to, cols.n - 2);
  for (let i = Math.max(0, from); i <= last; i++) {
    const dt = T[i + 1] - T[i];
    if (!(dt > 0) || dt > TRAVEL_GAP_S + 1e-9 || !(V[i] >= TRAVEL_KMH)) continue;
    for (let k = 0; k < 4; k++) {
      const v = travel[i * 4 + k];
      if (!Number.isFinite(v)) continue;
      const { lo, hi } = ends[k];
      out[k][Math.max(0, Math.min(rows - 1, Math.floor((v - lo) / (hi - lo) * rows)))] += dt;
    }
  }
  return out;
}

/** Round 99: the time one dot stands for in a layer, the same in its four bars: the layer's busiest row (times:
 *  travelTimes', the four wheels; the whole drive's or the part played's) over `most`, the dots that fit across a bar,
 *  so that row just fills its bar. 0 when no row has any time. */
export function travelDotUnit(times, most) {
  let top = 0;
  for (const rows of times) for (const v of rows) if (v > top) top = v;
  return top / most;
}

/** Round 99: a row's dots: its time over the unit, rounded, but at least one for any time above 0 (so one short hit on
 *  a stop shows), and never more than `most`. No time, or no unit: none. */
export function travelDots(time, unit, most) {
  if (!(time > 0) || !(unit > 0)) return 0;
  return Math.min(most, Math.max(1, Math.round(time / unit)));
}

/** Round 99: where a row's c dots stand across its bar, in dots from the bar's middle line: piled outward from it,
 *  alternating sides (on the line first for an odd count, half a dot right of it for an even one), so the pile is
 *  symmetric. -> c offsets, nearest first */
export function pileOffsets(c) {
  const odd = c % 2 === 1;
  return Array.from({ length: c }, (_, j) => {
    if (odd) return j ? (j % 2 ? 1 : -1) * Math.ceil(j / 2) : 0;
    return (j % 2 ? -1 : 1) * (Math.floor(j / 2) + 0.5);
  });
}

// ------------------------------------------------------------------ the sideways chart

const SLIDE_PIECES = new WeakMap(); // cols -> slidePoints
const SLIDE_SCORES = new WeakMap(); // cols -> sidewaysScore
const SLIDE_HOLE_S = 0.1; // sidewaysScore's distance: a gap in the recording longer than this is left out
const SLIDE_COUNT_DEG = 5; // sidewaysScore and slides: only a slide angle over this counts (degrees)
const SLIDE_COUNT_MARGIN_DEG = 0.001; // isSlid: float rounding of the recorded positions is about 0.0001 degrees

/** Is the car sliding at this moment: the angle between its direction of travel and its long axis,
 *  atan2(|side|, |ahead|), is more than 5 degrees (by a margin, so that exactly 5 is reliably not).
 *  The one rule of sidewaysScore and slides. Values that are not numbers: false. */
export function isSlid(side, ahead) {
  return Math.atan2(Math.abs(side), Math.abs(ahead)) * 180 / Math.PI > SLIDE_COUNT_DEG + SLIDE_COUNT_MARGIN_DEG;
}
const SLIDE_MIN_M = 100; // sidewaysScore: a drive shorter than this has no score

/** The speed at record i split along the direction the car really goes (see travel), in km/h:
 *  side positive when the car goes to its left, ahead negative when it goes backwards. Where there
 *  is no direction of travel (under 5 km/h) both are 0, and so is a value that is not a number.
 *  -> { side, ahead } */
export function slideAt(cols, i) {
  const move = travel(cols, i, levelFrame(cols, i)), speed = cols.speedKmh[i];
  if (!move || !Number.isFinite(speed)) return { side: 0, ahead: 0 };
  const side = speed * move.dir[0], ahead = speed * move.dir[2];
  return { side: Number.isFinite(side) ? side : 0, ahead: Number.isFinite(ahead) ? ahead : 0 };
}

/** The drive cut into the same pieces as ggPoints (0.05 s of its time), one point per piece: the
 *  mean of slideAt over the piece's records (a piece with none repeats the one before). Worked out
 *  once per cols. -> { step, side: Float32Array, ahead: Float32Array } */
export function slidePoints(cols) {
  let s = SLIDE_PIECES.get(cols);
  if (s) return s;
  const n = cols.n, T = cols.t;
  const count = n ? Math.max(1, Math.ceil((T[n - 1] - T[0]) / GG_STEP_S - 1e-9)) : 0;
  const side = new Float32Array(count), ahead = new Float32Array(count), seen = new Uint32Array(count);
  const ss = new Float64Array(count), sa = new Float64Array(count);
  for (let i = 0; i < n; i++) {
    const p = Math.min(count - 1, Math.floor((T[i] - T[0]) / GG_STEP_S + 1e-9)), v = slideAt(cols, i);
    ss[p] += v.side; sa[p] += v.ahead; seen[p]++;
  }
  for (let p = 0; p < count; p++) {
    side[p] = seen[p] ? ss[p] / seen[p] : p ? side[p - 1] : 0;
    ahead[p] = seen[p] ? sa[p] / seen[p] : p ? ahead[p - 1] : 0;
  }
  SLIDE_PIECES.set(cols, s = { step: GG_STEP_S, side, ahead });
  return s;
}

/** The sideways chart's rings: every 10 km/h up to an edge of 50, every 20 above it. */
export function slideRing(edge) {
  return edge <= 50 ? 10 : 20;
}

/** The sideways chart's edge in km/h of sideways speed: the largest |side| of the points, rounded
 *  up to the next ring (see slideRing), at least 20. A point that is not a number is left out.
 *  aspect: the fan's height divided by the half width the picture offers ((cy - 8) / (W / 2 - 2) in
 *  the page's slideXY). With an aspect above 0 the edge is also at least the largest |ux| x aspect over
 *  the points going forwards (ahead 0 or more), ux = side / hypot(side, ahead) x |side| being the
 *  moment's sideways part on the chart: then no such moment reaches a side border. The rounding to a
 *  ring applies to the larger of the two. A point going backwards stays out of it (the chart pins it
 *  on its base line). */
export function slideScale(points, aspect = 0) {
  let top = 0;
  const wide = aspect > 0; // false for 0, a negative value and one that is not a number
  for (let k = 0; k < points.side.length; k++) {
    const s = points.side[k], r = Math.abs(s);
    if (Number.isFinite(r) && r > top) top = r;
    const f = points.ahead[k];
    if (!wide || !(f >= 0)) continue;
    const h = Math.hypot(s, f), across = h > 0 ? r / h * r * aspect : 0;
    if (Number.isFinite(across) && across > top) top = across; // a side that is not a number gives none
  }
  const step = slideRing(top);
  return Math.max(20, Math.ceil(top / step - 1e-9) * step);
}

/** Round 101: the inverse of the page's slideXY: what the place (x, y) on a sideways chart of W x H px with the edge
 *  `edge` stands for, for the tooltip. The car is at (W / 2, H - 14); angle: the place's angle from the car's middle line
 *  in degrees, below 0 on the left (a slide in a left turn), above 0 on the right; speed: the sideways speed its
 *  distance from the car stands for, in km/h. Under the base line (behind the car) or beyond the edge's ring: null.
 *  -> { angle, speed } */
export function slidePlace(x, y, W, H, edge) {
  const cx = W / 2, cy = H - 14, k = (cy - 8) / edge, dx = x - cx, dy = cy - y;
  if (!(k > 0) || !(dy >= 0)) return null;
  const speed = Math.hypot(dx, dy) / k;
  if (!(speed <= edge)) return null;
  return { angle: Math.atan2(dx, dy) * 180 / Math.PI, speed };
}

/** The distance the car drove, in metres: over the records after the first, with dt from 0 to 0.1 s
 *  (a larger one is a hole in the recording, a negative one is out too) and a speed that is a number,
 *  the sum of speed / 3.6 * dt. Nothing is counted across a hole. The one distance of sidewaysScore
 *  and of the length the player shows. */
export function driveLengthM(cols) {
  let distance = 0;
  for (let i = 1; i < cols.n; i++) {
    const dt = cols.t[i] - cols.t[i - 1], speed = cols.speedKmh[i];
    if (!(dt >= 0 && dt <= SLIDE_HOLE_S) || !Number.isFinite(speed)) continue;
    distance += speed / 3.6 * dt;
  }
  return distance;
}

/** A length in metres as the player shows it: kilometres, one decimal, then km ('12.4 km').
 *  A value that is not a finite number gives '' (no length is shown). */
export function distanceText(metres) {
  return typeof metres === 'number' && Number.isFinite(metres) ? `${(metres / 1000).toFixed(1)} km` : '';
}

/** One number for the whole drive: the sum of the scores of every slide of the drive (see slides: all
 *  of them, also those the list leaves out; a slide that ends with the car stopped scores 0), so a bigger angle, a higher speed and a longer slide score
 *  more, and a slide whose angle goes up and down more than once scores less. A moment over 5 degrees
 *  that is not part of a slide (a run under 0.3 s) adds nothing. `total` is that sum, `score` the total
 *  rounded. `distance`: over the records after the first, with dt from 0 to 0.1 s (a larger one is a
 *  hole in the recording, a negative one is out too) and a speed that is a number, the sum of speed /
 *  3.6 * dt. null when under 100 m were driven. Worked out once per cols. -> { score, total, distance (m) } | null */
export function sidewaysScore(cols) {
  if (SLIDE_SCORES.has(cols)) return SLIDE_SCORES.get(cols);
  const distance = driveLengthM(cols);
  let r = null;
  if (distance >= SLIDE_MIN_M) {
    let total = 0;
    for (const s of allSlides(cols)) total += s.score;
    r = { score: Math.round(total), total, distance };
  }
  SLIDE_SCORES.set(cols, r);
  return r;
}

const SLIDE_ALL = new WeakMap(); // cols -> every slide of the drive, in drive order
const SLIDE_LISTS = new WeakMap(); // cols -> the slides scoring at least SLIDE_MIN_SCORE, best first
const MAP_SLIDES = new WeakMap(); // cols -> mapSlides
const SLIDE_MIN_PIECES = 6; // slides: at least this many neighbouring pieces (0.3 s)
const SLIDE_MIN_SCORE = 1; // slides: a slide scoring under this many points is left out of the list (sidewaysScore still counts it)
const SLIDE_STOP_S = 1; // allSlides: seconds of the drive's time after a slide's last record in which a speed under TRAVEL_KMH (the car standing) makes the slide failed
const SLIDE_WEIGHT_DEG = 10; // slides: a piece at this angle counts its sideways metres once, at twice it twice (degrees)

/** Does the car stand at the end of the slide: some record from `to` (included) to SLIDE_STOP_S (1 s) of the
 *  drive's time after it has a speed under TRAVEL_KMH (5 km/h). Only records that exist count (a hole or the
 *  end of the recording shows no stop), and a speed that is not a number shows none. */
function standsAfter(cols, to) {
  const T = cols.t, end = T[to] + SLIDE_STOP_S;
  for (let j = to; j < cols.n && T[j] <= end; j++) if (cols.speedKmh[j] < TRAVEL_KMH) return true;
  return false;
}

/** Every slide of the drive, in drive order: [{ from, to, score, peak, smooth, failed }] (see slides).
 *  A failed slide (failed: true, see standsAfter: the car stands within 1 s of its end) has score 0, the rest of
 *  its entry stays. Worked out once per cols; slides and sidewaysScore both read it. */
function allSlides(cols) {
  let all = SLIDE_ALL.get(cols);
  if (all) return all;
  all = [];
  const sp = slidePoints(cols), count = sp.side.length, T = cols.t;
  const first = new Int32Array(count).fill(-1), last = new Int32Array(count).fill(-1);
  for (let i = 0; i < cols.n; i++) {
    const p = Math.min(count - 1, Math.floor((T[i] - T[0]) / GG_STEP_S + 1e-9));
    if (first[p] < 0) first[p] = i;
    last[p] = i;
  }
  const angle = p => Math.atan2(Math.abs(sp.side[p]), Math.abs(sp.ahead[p])) * 180 / Math.PI;
  for (let a = 0; a < count;) {
    if (!isSlid(sp.side[a], sp.ahead[a])) { a++; continue; }
    let b = a, raw = 0, peak = 0, moved = 0, from = -1, to = -1;
    for (; b < count && isSlid(sp.side[b], sp.ahead[b]); b++) {
      const deg = angle(b);
      if (first[b] >= 0) raw += Math.abs(sp.side[b]) / 3.6 * sp.step * deg / SLIDE_WEIGHT_DEG; // a piece with no record (a hole) adds no score
      peak = Math.max(peak, deg);
      if (b > a) moved += Math.abs(deg - angle(b - 1));
      if (first[b] >= 0) { if (from < 0) from = first[b]; to = last[b]; }
    }
    if (b - a >= SLIDE_MIN_PIECES && from >= 0) {
      const needed = 2 * (peak - SLIDE_COUNT_DEG), smooth = moved > needed ? needed / moved : 1;
      const failed = standsAfter(cols, to);
      all.push({ from, to, score: failed ? 0 : raw * smooth, peak, smooth, failed });
    }
    a = b;
  }
  SLIDE_ALL.set(cols, all);
  return all;
}

/** The parts of the drive where the car slid the most, best first, at most `most`:
 *  [{ from, to, score, peak, smooth, failed }]. A slide is a run of neighbouring pieces of slidePoints whose slide angle
 *  atan2(|side|, |ahead|) is over 5 degrees (SLIDE_COUNT_DEG), at least 6 pieces (0.3 s) long. from: the first record
 *  of its first piece, to: the last record of its last piece (a record belongs to the piece slidePoints
 *  puts it in; a run whose pieces hold no record is no slide). peak: its largest angle in degrees.
 *  smooth: how smooth the slide is, above 0 to 1: the angle has to go from 5 degrees up to the peak and
 *  back, 2 x (peak - 5) degrees; if the sum of the angle's changes from piece to piece is larger than
 *  that, smooth is that need divided by the sum, else 1 (one rise and one fall, or a constant angle).
 *  score: the sum over its pieces of |side| / 3.6 * step * angle / 10 (the sideways metres, counted once
 *  at 10 degrees and twice at 20), times smooth. Equal scores: the earlier one first. Only slides with
 *  failed: the car stands at its end (some record from `to` to 1 s of the drive's time after it, SLIDE_STOP_S, has a
 *  speed under 5 km/h, TRAVEL_KMH): a failed slide scores 0, so it is not listed (and adds nothing to sidewaysScore).
 *  Only slides with at least 1 point (SLIDE_MIN_SCORE) are listed, however small their share of the best one's score,
 *  so a drive without real slides lists none. Worked out once per cols. */
export function slides(cols, most = 7) {
  let best = SLIDE_LISTS.get(cols);
  if (!best) {
    best = allSlides(cols).slice().sort((x, y) => y.score - x.score || x.from - y.from);
    best = best.filter(s => s.score >= SLIDE_MIN_SCORE);
    SLIDE_LISTS.set(cols, best);
  }
  return best.slice(0, most).map(s => ({ ...s }));
}

/** One value per point of mapLine(cols): 0 outside the slides(cols); inside one, that slide's score divided
 *  by the best slide's score (1 for the best). -> Float32Array. Worked out once per cols. */
export function mapSlides(cols) {
  let k = MAP_SLIDES.get(cols);
  if (k) return k;
  const rec = mapLine(cols).record, list = slides(cols);
  k = new Float32Array(rec.length);
  for (let j = 0; j < rec.length; j++) k[j] = slideShare(list, rec[j]);
  MAP_SLIDES.set(cols, k);
  return k;
}

/** The share of the best score held by the slide of the list that record i lies within (from … to), else 0. */
function slideShare(list, i) {
  const s = list.find(s => i >= s.from && i <= s.to);
  return s ? s.score / list[0].score : 0;
}

// ------------------------------------------------------------------ playing

/** The gear as shown: the game counts 0 reverse, 1 neutral, 2 first gear, 3 second, and so on. */
export function gearText(gear) {
  return gear === 0 ? 'R' : gear === 1 ? 'N' : String(gear - 1);
}

/** What Space (shift false) or Shift+Space (shift true) does, with the direction set now (dir: 1
 *  forward, -1 backwards). -> { playing, dir } as they are to be after the key: Shift turns the
 *  direction around and plays; Space pauses while playing, else plays in the direction set. */
export function playKey(playing, shift, dir) {
  return shift ? { playing: true, dir: -dir } : { playing: !playing, dir };
}

/** The most a double-click's two presses on the 3D view may be apart for it to count (ms): quicker than the browser's own 500. */
export const DOUBLE_CLICK_MS = 300;

/** Whether the latest two presses make a double-click that counts. `downs`: the times (ms) of the latest presses, oldest
 *  first. True with at least two, and the last at most maxMs after the one before it. */
export function fastDoubleClick(downs, maxMs = DOUBLE_CLICK_MS) {
  if (downs.length < 2) return false;
  const gap = downs[downs.length - 1] - downs[downs.length - 2];
  return gap >= 0 && gap <= maxMs;
}

/** How long before a double-click a click's noted state is still one to put back (ms). */
export const CLICK_UNDO_MS = 600;

/** The state to put back after a double-click on the 3D view. `clicks`: the states noted before the latest clicks, oldest
 *  first, each { at (ms), playing, dir, time }. -> the oldest of them within windowMs before now (`at <= now` and
 *  `now - at <= windowMs`), or null when there is none. */
export function clickUndo(clicks, now, windowMs = CLICK_UNDO_MS) {
  return clicks.find(c => c.at <= now && now - c.at <= windowMs) ?? null;
}

/** Whether a key pressed with this target goes into a field the player types or picks in: an INPUT that
 *  takes text or numbers (not a checkbox, radio or button), a TEXTAREA, a SELECT, or anything content-editable.
 *  Facts: tag (upper case), type (of an INPUT), editable. The replay's keys and the 3D view's keys both ask it. */
export function typingIn({ tag, type, editable }) {
  if (editable || tag === 'SELECT' || tag === 'TEXTAREA') return true;
  return tag === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
}

/** Whether the replay takes a key (Space, Left, Right) pressed with this target. Facts: tag (upper
 *  case), type (of an INPUT), editable (content-editable), inPlayer (inside the player's controls),
 *  inDialog (inside an open dialog), byKeyboard (the focus was last moved with Tab, not with a pointer),
 *  ctrl, alt, meta, skip (the key is an arrow with Ctrl and without Shift: the 1 s skip). Yes, unless a
 *  browser shortcut (Ctrl is one, except for the skip), a dialog, a field one types or picks in, or a
 *  control outside the player that the keyboard focused (a reader who tabbed there keeps Space). */
export function keyForReplay({ tag, type, editable, inPlayer, inDialog, byKeyboard, ctrl, alt, meta, skip }) {
  if ((ctrl && !skip) || alt || meta || inDialog || typingIn({ tag, type, editable })) return false;
  if (!inPlayer && byKeyboard && tag !== 'BODY' && tag !== 'HTML') return false;
  return true;
}

/** The time after `seconds` of playing at `speed`, forward (dir 1) or backwards (dir -1), kept within
 *  [start, end]. -> { time, playing }; playing is false on arriving at end going forward, or at start going backwards. */
export function playStep(time, seconds, dir, speed, start, end) {
  const t = Math.max(start, Math.min(end, time + seconds * speed * dir));
  return { time: t, playing: dir > 0 ? t < end : t > start };
}

// ------------------------------------------------------------------ the wheels' angles

const WHEEL_TURNS = new WeakMap(); // cols -> wheelTurns

/** How far each wheel has turned since the first record, per record and wheel (the field's order: front
 *  left, front right, rear left, rear right), in rad within 0 to 2 pi. Each step adds the mean of the two
 *  records' speeds times the time between them, summed in a double so the error does not grow over a long
 *  drive; a speed that is not a number counts as 0; a negative speed turns the wheel back.
 *  -> Float32Array(4 n). Worked out once per cols. */
export function wheelTurns(cols) {
  let out = WHEEL_TURNS.get(cols);
  if (out) return out;
  const n = cols.n, T = cols.t, V = cols.wheelAngularSpeed, TAU = 2 * Math.PI;
  out = new Float32Array(4 * n);
  const sum = [0, 0, 0, 0];
  const speed = (i, k) => (Number.isFinite(V[i * 4 + k]) ? V[i * 4 + k] : 0);
  for (let i = 1; i < n; i++) {
    const dt = T[i] - T[i - 1];
    for (let k = 0; k < 4; k++) {
      sum[k] += (speed(i - 1, k) + speed(i, k)) / 2 * dt;
      out[i * 4 + k] = ((sum[k] % TAU) + TAU) % TAU;
    }
  }
  WHEEL_TURNS.set(cols, out);
  return out;
}

// ------------------------------------------------------------------ round 103: each wheel's spin and lock

export const SLIP_SPAN_S = 0.025; // wheelSlip: the ground's speed from the records at least this long before and after (s)
export const SLIP_SPIN_FLOOR_MS = 20 / 3.6; // wheelSlip: below this ground speed a spin is a share of this speed (m/s)
export const SLIP_LOCK_FLOOR_MS = 3 / 3.6; // wheelSlip: below this ground speed a lock is a share of this speed (m/s)
const SLIPS = new WeakMap(); // cols -> { key: the radii, out: wheelSlip }

/**
 * Round 103: how much faster (spin, positive) or slower (lock, negative) each wheel turns than the ground under it moves,
 * per record and wheel (the field's order: front left, front right, rear left, rear right), as a share of the ground's
 * speed: 1 is a wheel turning twice as fast as the ground moves, -1 a wheel standing still on moving ground. radii: the
 * four tyres' free radii (m), in the same order.
 * - u: the wheel's rim speed, wheelAngularSpeed × r (positive forward).
 * - v: the ground's speed along the wheel: how far the wheel's tyreContactPoint moved from the record at least
 *   SLIP_SPAN_S before record i to the one at least SLIP_SPAN_S after it (near the drive's ends the first or the last
 *   record, so one-sided at the ends; the same record twice: no value), over the time between them, projected on the
 *   wheel's tyreContactHeading at record i; the heading points to the wheel's rear, so v is minus the projection.
 * - (|u| − |v|) / den with u and v the same way or one of them 0; the opposite ways, (|u| + |v|) / den with the sign of
 *   |u| − |v|: the larger speed decides, a wheel outrunning the ground spins, a wheel the ground outruns locks (so a
 *   locked wheel whose speed rocks around 0 stays about −1). den = max(|v|, floor), the floor by the same side: a spin
 *   (|u| > |v|) SLIP_SPIN_FLOOR_MS, a lock (|u| < |v|) SLIP_LOCK_FLOOR_MS, so a wheel standing still on ground moving at
 *   3 km/h or more reads exactly −1 and a standing car fades to 0. |u| = |v|: 0.
 * NaN for a wheel in the air (wheelLoad not above 0 at record i or at either record of the span) and where a number
 * it needs is not finite. -> Float32Array(4 n), worked out once per cols and radii (the last radii asked are kept).
 */
export function wheelSlip(cols, radii) {
  const key = radii.join(' '), kept = SLIPS.get(cols);
  if (kept?.key === key) return kept.out;
  const n = cols.n, T = cols.t, L = cols.wheelLoad, W = cols.wheelAngularSpeed, P = cols.tyreContactPoint, H = cols.tyreContactHeading;
  const out = new Float32Array(4 * n).fill(Number.NaN);
  let a = 0, b = 0; // the span's two records, both moving on with i
  for (let i = 0; i < n; i++) {
    // a: the last record at least SLIP_SPAN_S before i (none: the first); b: the first at least SLIP_SPAN_S after (none: the last)
    while (a + 1 <= i && T[a + 1] <= T[i] - SLIP_SPAN_S + 1e-9) a++; // 1e-9: rounding of t
    if (b < i) b = i;
    while (b < n - 1 && T[b] < T[i] + SLIP_SPAN_S - 1e-9) b++;
    const dt = T[b] - T[a];
    if (a === b || !(dt > 0)) continue;
    for (let k = 0; k < 4; k++) {
      if (!(L[i * 4 + k] > 0 && L[a * 4 + k] > 0 && L[b * 4 + k] > 0)) continue;
      const u = W[i * 4 + k] * radii[k];
      let along = 0;
      for (let d = 0; d < 3; d++) along += (P[b * 12 + 3 * k + d] - P[a * 12 + 3 * k + d]) / dt * H[i * 12 + 3 * k + d];
      const v = -along, U = Math.abs(u), V = Math.abs(v);
      // the side: the larger of the two decides, also the opposite ways (A1: a locked wheel rocking around 0 stays a lock),
      // and the floor of the divisor is that side's (A6)
      const den = Math.max(V, U > V ? SLIP_SPIN_FLOOR_MS : SLIP_LOCK_FLOOR_MS);
      const s = (u * v >= 0 ? U - V : Math.sign(U - V) * (U + V)) / den;
      if (Number.isFinite(s)) out[i * 4 + k] = s;
    }
  }
  SLIPS.set(cols, { key, out });
  return out;
}

// ------------------------------------------------------------------ the timeline's zoom

/** The timeline's visible span zoomed by `factor` (< 1: in) around the time `at`, which keeps its
 *  share of the span. span: { from, to } (s), or null for the whole drive [start, end]. The result
 *  is kept inside [start, end] and at least `min` wide; null when it covers the whole drive (also
 *  for a drive shorter than min). */
export function zoomSpan(span, at, factor, start, end, min = 1) {
  const from = span ? span.from : start, to = span ? span.to : end;
  const width = Math.max(min, (to - from) * factor);
  if (width >= (end - start) * (1 - 1e-9)) return null; // a hair under the whole drive is the whole drive
  const share = to > from ? Math.max(0, Math.min(1, (at - from) / (to - from))) : 0.5;
  const a = Math.max(start, Math.min(end - width, at - share * width));
  return { from: a, to: a + width };
}

/** The span moved by the least amount that brings `time` into it, keeping its width (null stays null). */
export function followSpan(span, time) {
  if (!span || (time >= span.from && time <= span.to)) return span;
  return time < span.from ? { from: time, to: span.to - (span.from - time) } : { from: span.from + (time - span.to), to: time };
}

/** The span moved by `by` seconds, keeping its width, within [start, end] (null stays null). */
export function panSpan(span, by, start, end) {
  if (!span) return span;
  const width = span.to - span.from, a = Math.max(start, Math.min(end - width, span.from + by));
  return { from: a, to: a + width };
}

/** The span as it was at a press, after a drag of `dx` pixels on a timeline `width` pixels wide: the
 *  picture follows the pointer, so a drag to the right shows earlier times. Within [start, end]; null
 *  stays null; a width that is not a positive finite number, or a dx that is not finite, leaves it. */
export function dragSpan(span, dx, width, start, end) {
  if (!span || !(width > 0) || !Number.isFinite(width) || !Number.isFinite(dx)) return span;
  return panSpan(span, -dx / width * (span.to - span.from), start, end);
}

/** The speed one place slower (dir -1) or faster (dir 1) than `speed` in `speeds` (ascending); at either
 *  end it stays. A speed not in the list counts as the nearest one in it first (the slower on a tie);
 *  not a number counts as the slowest. */
export function speedStep(speeds, speed, dir) {
  let at = 0;
  if (Number.isFinite(speed)) {
    for (let k = 1; k < speeds.length; k++) if (Math.abs(speeds[k] - speed) < Math.abs(speeds[at] - speed)) at = k;
  }
  return speeds[Math.max(0, Math.min(speeds.length - 1, at + (dir < 0 ? -1 : 1)))];
}
