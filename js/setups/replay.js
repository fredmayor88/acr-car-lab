// A moment of a recorded drive, drawn with the setup selected on the page: where each wheel is in
// its travel, how the front wheels are steered, and where the body is, so that each loaded wheel
// sits on the ground point the game recorded for it. And the check that tells whether the selected
// setup is the one that was driven.
//
// What is recorded and what is derived (columns from telemetry.js; wheel order front left, front
// right, rear left, rear right):
// - The spring's compression (`suspensionTravel`, m) is recorded: free length + adjuster ring -
//   spring length, the same x as Axle.forces in derived.js. The wheel's travel is derived from it
//   through the geometry, so it depends on the selected ring (and on the toe, a little).
// - The ground under each tyre (`tyreContactPoint`, world, m, Y up) is recorded, also while the
//   wheel is in the air, and so is the tyre's direction on the ground (`tyreContactHeading`, a
//   unit vector pointing backwards along the tyre).
// - The body's pitch and roll are recorded; its height is not. It is fitted so the loaded wheels'
//   centres sit their tyres' loaded radius above their contact points.
// - The tyre's load (`wheelLoad`, N) is recorded; its squash is not. The game's tyre is a spring
//   with damping, and the recorded load is both: k s + c ds/dt = load, with k its stiffness at the
//   recorded pressure and c its damping (the car data's `damping`, N s/m). The squash s is
//   stepped from record to record by that equation, so at an impact it lags the load. The loaded
//   radius is the tyre's radius less s. A wheel without load has no squash, so a landing starts
//   from a round tyre. Without damping in the data, s = load / k.
//
// The conventions, found on the recording of the Stratos (ACR 0.7) against the contact points:
// - `heading` = atan2(-forward.x, forward.z), forward being the car's direction on the level: the
//   front axle's contact points less the rear axle's agree with it within 0.4 degrees.
// - Facing forward, the car's left is (forward.z, 0, -forward.x) in the world: the front left
//   contact point (wheel 0) is on that side.
// - `pitch` is nose up positive, `roll` is left side down positive (on a standstill on a slope the
//   recorded pitch and roll match the slope of the contact points, 2.85 against 2.82 degrees nose
//   up and 0.83 against 0.79 degrees left side up).
//
// Frames:
// - Body frame: the 3D view's frame at rest (view3d.js layout and buildScene), fixed to the body:
//   x to the car's left, y up, z forward, origin on the ground under the centre of mass. Each
//   axle's suspension frame (the design wheel centre, kinematics.js) sits at x = +-track/2,
//   z = zf or zr, y = the tyre's loaded radius less the static travel, for this setup. (On a car
//   whose recorded contact points run wider than its data's track, the measured width: wheelTrack.)
// - Level frame of a record: x to the car's left, y the world's up, z along the car's heading made
//   level; origin at the mean of the four contact points.
//
// The geometry is tabulated once per axle and toe setting, per millimetre of travel, so a moment is
// table lookups (the drawing loop asks for one 60 times a second).

import { Corner } from './kinematics.js';

const G = 9.81;
/** The check: largest spring difference (mm) that still fits; share of held samples that does not. */
export const FIT_MM = 3, HELD_SHARE = 0.01;
const STEP = 0.001; // table step, m of wheel travel
const REACH = 0.15; // on an axle without stops, the travel looked at each way (m)
const STILL_KMH = 0.5, STILL_S = 0.5; // a standstill: under this speed for at least this long
// The check reads the settled end of the standstill: its last SETTLED_S seconds (all of it when it
// is shorter). A car can take many seconds to come to rest after a stage starts (the Lancia Fulvia
// about 20), while its tyres let go of the forces they held.
const SETTLED_S = 2;
// Records further apart than this (a lost stretch): the tyre's squash starts again at load / k, as
// at the first record. A recording thinned to every 20th record (test/fixtures/replay-drive.bin,
// 0.06 s apart) is so at every record: its squash is load / k throughout, on purpose.
const SQUASH_RESTART_S = 0.05;
// On a live axle with its springs this close to its middle (|1 - 2a|, a = springAlong), its wheels'
// own travels are not solved from the two springs (travels)
const SPRING_MIDDLE = 0.05;
export const WHEELS = [['front', 1], ['front', -1], ['rear', 1], ['rear', -1]]; // [axle, side]; side 1 = left

/**
 * Record index -> the level frame of that record:
 *  { origin: [x, y, z] (world), forward: [x, 0, z] (unit), left: [x, 0, z] (unit) }.
 */
export function levelFrame(cols, i) {
  const P = cols.tyreContactPoint, o = [0, 0, 0];
  for (let w = 0; w < 4; w++) for (let k = 0; k < 3; k++) o[k] += P[i * 12 + w * 3 + k] / 4;
  const h = cols.heading[i];
  const forward = [-Math.sin(h), 0, Math.cos(h)];
  // which of the two level directions square to forward is left: the side of the front left and
  // rear left contact points (wheels 0 and 2)
  let left = [Math.cos(h), 0, Math.sin(h)];
  const across = (P[i * 12] + P[i * 12 + 6] - P[i * 12 + 3] - P[i * 12 + 9]) * left[0]
    + (P[i * 12 + 2] + P[i * 12 + 8] - P[i * 12 + 5] - P[i * 12 + 11]) * left[2];
  if (across < 0) left = [-left[0], 0, -left[2]];
  return { origin: o, forward, left };
}

// ------------------------------------------------------------------ the geometry, tabulated

const GEOMETRY = new WeakMap(); // Axle -> Map(rod -> table)
const STATIC = new WeakMap(); // Axle -> Map('ring k rod' -> static travel)

/**
 * One axle's geometry against wheel travel, for this steering rod length change: the spring's
 * length, the wheel centre (suspension frame) and the toe-in. From the droop stop's rigid contact
 * to the bump stop's (the game holds the wheel there; derived.js stopTravels), or as far as the
 * links reach within REACH on an axle without such stops, in 1 mm steps (the ends exact). The
 * spring gets shorter with every step of bump; where it stops doing so, the table ends.
 */
function geometry(axle, rod) {
  let byRod = GEOMETRY.get(axle);
  if (!byRod) GEOMETRY.set(axle, (byRod = new Map()));
  if (byRod.has(rod)) return byRod.get(rod);
  const ends = axle.stopTravels();
  const lo = Math.min(0, ends.droopEnd ?? -REACH), hi = Math.max(0, ends.bumpEnd ?? REACH);
  const corner = new Corner(axle.susp);
  const rows = { 1: [], [-1]: [] };
  for (const dir of [1, -1]) {
    const end = dir > 0 ? hi : lo, out = rows[dir];
    corner.solve(0, rod);
    for (let i = dir > 0 ? 0 : 1; ; i++) {
      let t = dir * i * STEP;
      const last = dir * t >= dir * end;
      if (last) t = end;
      let st;
      try { st = corner.solve(t, rod); } catch { break; }
      const L = axle.springLength(st);
      const prev = out.length ? out[out.length - 1].L : dir > 0 ? Infinity : (rows[1][0]?.L ?? -Infinity);
      if (dir > 0 ? L >= prev : L <= prev) break;
      out.push({ t, L, c: st.centre.slice(), toe: st.toeIn });
      if (last) break;
    }
  }
  const all = [...rows[-1].reverse(), ...rows[1]];
  const col = f => Float64Array.from(all, f);
  const g = { ts: col(r => r.t), L: col(r => r.L), cx: col(r => r.c[0]), cy: col(r => r.c[1]), cz: col(r => r.c[2]), toe: col(r => r.toe) };
  byRod.set(rod, g);
  return g;
}

/** The axle's static travel for this setup, as the page works it out (derived.js measure). */
function staticTravel(axle, s) {
  let m = STATIC.get(axle);
  if (!m) STATIC.set(axle, (m = new Map()));
  const key = `${s.ring} ${s.k} ${s.rod}`;
  if (!m.has(key)) m.set(key, axle.staticTravel(s.ring, s.k, s.rod));
  return m.get(key);
}

/** Index j of a table with ts[j] <= t < ts[j + 1] (clamped to the table), and the fraction. */
function locate(ts, t) {
  const n = ts.length;
  if (n < 2 || t <= ts[0]) return [0, 0];
  if (t >= ts[n - 1]) return [n - 2, 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; }
  return [lo, (t - ts[lo]) / (ts[hi] - ts[lo])];
}
const lerp = (a, b, f) => a + (b - a) * f;
/** a to b by the short way round. */
const lerpAngle = (a, b, f) => a + f * Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** The wheel travel (m) at which the spring has length L: { t, held }. Outside the table: its end, held. */
function travelFor(g, L) {
  const { ts, L: Ls } = g, n = ts.length;
  if (L > Ls[0]) return { t: ts[0], held: true };
  if (L < Ls[n - 1]) return { t: ts[n - 1], held: true };
  // the spring's length falls as the travel rises
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (Ls[m] >= L) lo = m; else hi = m; }
  const f = Ls[lo] === Ls[hi] ? 0 : (Ls[lo] - L) / (Ls[lo] - Ls[hi]);
  return { t: lerp(ts[lo], ts[hi], f), held: false };
}

/** Toe-in (rad, front of the wheel turned inboard) and the wheel centre (suspension frame) at travel t. */
function geometryAt(g, t) {
  const [j, f] = locate(g.ts, t), k = Math.min(j + 1, g.ts.length - 1);
  return { toe: lerp(g.toe[j], g.toe[k], f), c: [lerp(g.cx[j], g.cx[k], f), lerp(g.cy[j], g.cy[k], f), lerp(g.cz[j], g.cz[k], f)] };
}

/**
 * How far apart (m) the replay puts an axle's wheel centres: the data's track, or on a car measured
 * on a recording to run its wheels elsewhere, that measurement (`car.running.contactTrack`,
 * tools/build_setups_game.mjs).
 */
export function wheelTrack(car, w) {
  return car.running?.contactTrack?.[w] ?? car.track[w];
}

/**
 * On a live axle (kinematics.js), how far along the axle its spring and its two stops sit, from
 * their own wheel (0) towards the other (1), as dynamics.js takes them: { live, spring, up, down }.
 * On an independent suspension all at the wheel (0).
 */
export function levers(axle) {
  const live = axle.corner.axle, { up, down } = axle.stops;
  const along = (body, p) => (live && body === live.name ? Math.max(0, Math.min(1, p[0] / live.width)) : 0);
  return { live: !!live, spring: along(axle.spring.hubBody, axle.spring.hubPoint), up: up ? along(up.b2, up.p2) : 0, down: down ? along(down.b2, down.p2) : 0 };
}

/** How far along a live axle its spring sits (levers). */
export function springAlong(axle) {
  return levers(axle).spring;
}

/** The axle's height x of the way along it, from a wheel at travel t to the other at t2. */
const alongAxle = (x, t, t2) => (1 - x) * t + x * t2;

/**
 * The state a wheel of a moment is drawn in (kinematics.js Corner): at its travel, with the
 * steering rod `rod` longer; on a live axle with the other wheel at its own travel `other`, so the
 * axle tilts between them and its spring is as long as it was recorded.
 */
export function wheelState(corner, axle, travel, other, rod) {
  return axle.corner.axle ? corner.solve(travel, rod, other) : corner.solve(travel, rod);
}

/**
 * What the spring and the stops hold at the wheel (N) for a wheel of a moment, for the setup
 * `s` ({ ring, k, rod }): { spring, bump, droop }. Axle.forces at each millimetre of travel (worked
 * out once each, kept in `cache`), straight between them. On a live axle each is read where it sits
 * on the axle (levers), between this wheel's travel and the other's: the spring then has the
 * compression that was recorded, and a stop touches when it is reached itself.
 */
export function wheelForces(axle, s, travel, other = travel, cache = new Map()) {
  const at = mm => {
    if (!cache.has(mm)) {
      let f = null;
      try {
        const F = axle.forces(mm / 1000, s.rod, s.ring, s.k);
        f = { spring: F.spring * F.mrS, bump: F.up * F.mrUp, droop: F.down * F.mrDn };
      } catch { /* past what the links reach */ }
      cache.set(mm, f);
    }
    return cache.get(mm);
  };
  const read = t => {
    const i = Math.floor(t * 1000), u = t * 1000 - i;
    const A = at(i) ?? at(i + 1), B = at(i + 1) ?? A;
    if (!A) return { spring: 0, bump: 0, droop: 0 };
    return { spring: A.spring + (B.spring - A.spring) * u, bump: A.bump + (B.bump - A.bump) * u, droop: A.droop + (B.droop - A.droop) * u };
  };
  const L = levers(axle);
  if (!L.live) return read(travel);
  return { spring: read(alongAxle(L.spring, travel, other)).spring, bump: read(alongAxle(L.up, travel, other)).bump,
    droop: read(alongAxle(L.down, travel, other)).droop };
}

/**
 * Per record and wheel (as `travel`, buildReplay's), the travel to hold against the axle's bump
 * stop travel (Axle.stopTravels().bump): the wheel's own on an independent suspension (the same
 * array is returned when neither axle is live), on a live axle the axle's height where the stop sits.
 */
export function bumpStopTravel(travel, axles) {
  const L = { front: levers(axles.front), rear: levers(axles.rear) };
  if (!L.front.live && !L.rear.live) return travel;
  const out = Float64Array.from(travel), n = travel.length / 4;
  for (const [w, k] of [['front', 0], ['rear', 2]]) {
    if (!L[w].live) continue;
    for (let i = 0; i < n; i++) {
      const l = travel[i * 4 + k], r = travel[i * 4 + k + 1];
      out[i * 4 + k] = alongAxle(L[w].up, l, r);
      out[i * 4 + k + 1] = alongAxle(L[w].up, r, l);
    }
  }
  return out;
}

/**
 * The wheel travel of every wheel of every record, for this setup: { geo, travel, held (records) }.
 * On a live axle the two springs sit on the one rigid axle, inboard of the wheels: each spring
 * follows the axle's height where it sits, (1 - a) of its own wheel's travel and a of the other's
 * (a = springAlong). The table gives the travel with both wheels at one height; the two wheels'
 * own travels are those two equations solved. With the springs (nearly) in the middle of the axle
 * (|1 - 2a| under SPRING_MIDDLE) the two equations do not tell the wheels apart: each wheel then
 * keeps the travel the table gives it, as on a level axle.
 */
function travels(cols, given) {
  const geo = {}, along = {}, n = cols.n;
  for (const w of ['front', 'rear']) { geo[w] = geometry(given.axles[w], given.setup[w].rod); along[w] = springAlong(given.axles[w]); }
  const travel = new Float64Array(n * 4);
  let held = 0;
  for (let i = 0; i < n; i++) {
    let any = false;
    for (let k = 0; k < 4; k++) {
      const w = WHEELS[k][0], axle = given.axles[w];
      const r = travelFor(geo[w], axle.freeLength + given.setup[w].ring - cols.suspensionTravel[i * 4 + k]);
      travel[i * 4 + k] = r.t;
      any ||= r.held;
    }
    for (const [w, k] of [['front', 0], ['rear', 2]]) {
      const a = along[w];
      if (!a || Math.abs(1 - 2 * a) < SPRING_MIDDLE) continue;
      const l = travel[i * 4 + k], r = travel[i * 4 + k + 1];
      travel[i * 4 + k] = ((1 - a) * l - a * r) / (1 - 2 * a);
      travel[i * 4 + k + 1] = ((1 - a) * r - a * l) / (1 - 2 * a);
    }
    if (any) held++;
  }
  return { geo, travel, held: n ? held / n : 0 };
}

// ------------------------------------------------------------------ the replay

/**
 * The rotation from the body frame to the level frame: nose up by `pitch`, left side down by
 * `roll` (rad), the body's forward level along z.
 */
function rotation(pitch, roll) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  // pitch about x (forward goes to [0, sin, cos]) after roll about z (left goes to [cos, -sin, 0])
  return [[cr, sr, 0], [-sr * cp, cr * cp, sp], [sr * sp, -cr * sp, cp]];
}
const mul = (R, p) => [R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2], R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2], R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2]];

/**
 * cols: from telemetry.columns. given: what the replay needs of the page's state:
 *   { car, axles: { front: Axle, rear: Axle },
 *     setup: { front: { ring, k, rod }, rear: { ring, k, rod } },   // rod as Axle.measure derives it from toe
 *     tyres: { front: tyre, rear: tyre },                            // car.compounds[name][w].tyre
 *     pressure: { front, rear } }                                    // optional: the setup's tyre pressure, psi
 * -> { duration, n, held (share of records with a wheel held at a table end, 0..1),
 *      travel: Float32Array n*4 (wheel travel of every record, m),
 *      centre(k, travel) -> wheel k's centre in the body frame at that travel,
 *      at(time) -> moment }
 * moment = { time, index (nearest record),
 *   wheels: [4 of { w, side (1 = left), travel (m, from design, bump +), springX (m, recorded),
 *                   load (N, recorded), airborne (load <= 0), steer (rad about the up axis, left +;
 *                   0 for rear), radius (m, tyre loaded radius), ground: [x, y, z] (level frame) }],
 *   pose: { R: 3x3, t: [x, y, z] },   // body frame -> level frame
 *   residual: [4] (m: the wheel centre's height less its loaded radius less its ground's; NaN in the air) }
 */
export function buildReplay(cols, given) {
  const { car } = given, n = cols.n;
  const { geo, travel: travelCols, held } = travels(cols, given);

  // the body frame at rest, as the 3D view lays it out for this setup: the tyres squashed by the
  // corner's static load at the setup's pressure (`given.pressure`, psi; without it the tyre's
  // ideal pressure, as page.js does). It only places the frame: the fit below moves with it by
  // less than 0.1 mm (pitch0 takes the frames' difference as a turn, which is near enough).
  const wb = car.wheelbase, fw = car.frontWeight;
  const frame = {};
  for (const w of ['front', 'rear']) {
    const axle = given.axles[w], tyre = given.tyres[w];
    const psi = given.pressure?.[w] ?? tyre.pressureIdeal ?? 25;
    const squash = (axle.load + axle.unsprungMass * G) / (tyre.stiffnessDeflated + (tyre.stiffnessPerPsi || 0) * psi);
    frame[w] = { z: w === 'front' ? wb * (1 - fw) : -wb * fw, half: wheelTrack(car, w) / 2,
      yc: tyre.radius - squash - staticTravel(axle, given.setup[w]) };
  }
  // The recorded pitch is the game's body frame's, in which the design wheel centres sit at BaseY.
  // In the view's body frame they sit at yc: the game's frame is pitched nose up by this in it.
  const pitch0 = Math.atan2((frame.front.yc - car.baseY.front) - (frame.rear.yc - car.baseY.rear), frame.front.z - frame.rear.z);
  const centre = (k, t) => {
    const [w, side] = WHEELS[k], F = frame[w], { c } = geometryAt(geo[w], t);
    return [side * (F.half - c[0]), F.yc + c[1], F.z + c[2]];
  };
  // the tyre's squash of each wheel, stepped record to record (see the top of the file)
  const squash = new Float64Array(4);
  const squashStep = (i, k, load) => {
    const tyre = given.tyres[WHEELS[k][0]], c = tyre.damping || 0;
    const kt = tyre.stiffnessDeflated + (tyre.stiffnessPerPsi || 0) * cols.wheelsPressure[i * 4 + k];
    const dt = i ? cols.t[i] - cols.t[i - 1] : Infinity;
    if (load <= 0) squash[k] = 0;
    else if (!c || dt > SQUASH_RESTART_S) squash[k] = load / kt;
    else squash[k] += (load / kt - squash[k]) * (1 - Math.exp(-dt * kt / c));
    return load > 0 ? tyre.radius - squash[k] : tyre.radius;
  };

  // every record: steering, loaded radius, ground (its own level frame), pose
  const steer = new Float64Array(n * 4), radius = new Float64Array(n * 4), ground = new Float64Array(n * 12);
  const pitch = new Float64Array(n), roll = new Float64Array(n), pos = new Float64Array(n * 3);
  const originY = new Float64Array(n), loaded = new Uint8Array(n);
  const H = cols.tyreContactHeading, P = cols.tyreContactPoint;
  for (let i = 0; i < n; i++) {
    const f = levelFrame(cols, i);
    originY[i] = f.origin[1];
    pitch[i] = cols.pitch[i] - pitch0;
    roll[i] = cols.roll[i];
    const R = rotation(pitch[i], roll[i]);
    let sx = 0, sz = 0, sy = 0, m = 0;
    for (let k = 0; k < 4; k++) {
      const [w, side] = WHEELS[k], q = i * 12 + k * 3, travel = travelCols[i * 4 + k];
      const d = [P[q] - f.origin[0], P[q + 1] - f.origin[1], P[q + 2] - f.origin[2]];
      const g = [d[0] * f.left[0] + d[2] * f.left[2], d[1], d[0] * f.forward[0] + d[2] * f.forward[2]];
      ground.set(g, q);
      const load = cols.wheelLoad[i * 4 + k];
      radius[i * 4 + k] = squashStep(i, k, load);
      if (w === 'front') {
        // the tyre's direction on the level, against the car's forward (left +), less the toe the
        // geometry gives at this travel (toe-in turns a left wheel to the right)
        const a = Math.atan2(-(H[q] * f.left[0] + H[q + 2] * f.left[2]), -(H[q] * f.forward[0] + H[q + 2] * f.forward[2]));
        steer[i * 4 + k] = a + side * geometryAt(geo[w], travel).toe;
      }
      const c = mul(R, centre(k, travel));
      sx += c[0]; sz += c[2];
      if (load > 0) { sy += g[1] + radius[i * 4 + k] - c[1]; m++; }
    }
    pos[i * 3] = -sx / 4; pos[i * 3 + 2] = -sz / 4;
    if (m) { pos[i * 3 + 1] = sy / m; loaded[i] = 1; }
  }

  // No wheel with load: the body's height in the world follows the recorded vertical speed from
  // the last moment with load, corrected in a straight line so it meets the next one.
  const T = cols.t, vy = i => cols.velocity[i * 3 + 1];
  const rise = (a, b) => (T[b] - T[a]) * (vy(a) + vy(b)) / 2; // the height gained from record a to b
  for (let i = 0; i < n;) {
    if (loaded[i]) { i++; continue; }
    let j = i;
    while (j < n && !loaded[j]) j++; // records i .. j - 1 have no load
    const Y = new Float64Array(j - i);
    if (i > 0) {
      let y = originY[i - 1] + pos[(i - 1) * 3 + 1];
      for (let k = i; k < j; k++) Y[k - i] = y += rise(k - 1, k);
      if (j < n) {
        const miss = y + rise(j - 1, j) - (originY[j] + pos[j * 3 + 1]), span = T[j] - T[i - 1];
        for (let k = i; k < j; k++) Y[k - i] -= miss * (T[k] - T[i - 1]) / span;
      }
    } else if (j < n) {
      // the drive starts in the air: back from the first moment with load
      let y = originY[j] + pos[j * 3 + 1];
      for (let k = j - 1; k >= i; k--) Y[k - i] = y -= rise(k, k + 1);
    } else {
      // nothing has load: the body starts at its rest height over the ground
      let y = originY[0];
      for (let k = 0; k < j; k++) Y[k] = k ? (y += rise(k - 1, k)) : y;
    }
    for (let k = i; k < j; k++) pos[k * 3 + 1] = Y[k - i] - originY[k];
    i = j;
  }

  const travel = Float32Array.from(travelCols);
  const duration = n ? T[n - 1] - T[0] : 0;

  function at(time) {
    if (!n) return null;
    time = Math.max(T[0], Math.min(T[n - 1], time));
    const [i, f] = locate(T, time), j = Math.min(i + 1, n - 1);
    const pitchNow = lerpAngle(pitch[i], pitch[j], f), rollNow = lerpAngle(roll[i], roll[j], f);
    const R = rotation(pitchNow, rollNow);
    const t = [0, 1, 2].map(k => lerp(pos[i * 3 + k], pos[j * 3 + k], f));
    const wheels = [], residual = [];
    for (let k = 0; k < 4; k++) {
      const [w, side] = WHEELS[k], a = i * 4 + k, b = j * 4 + k;
      const load = lerp(cols.wheelLoad[a], cols.wheelLoad[b], f);
      const wheel = {
        w, side,
        travel: lerp(travelCols[a], travelCols[b], f),
        springX: lerp(cols.suspensionTravel[a], cols.suspensionTravel[b], f),
        load, airborne: load <= 0,
        steer: w === 'front' ? lerpAngle(steer[a], steer[b], f) : 0,
        radius: lerp(radius[a], radius[b], f),
        ground: [0, 1, 2].map(q => lerp(ground[i * 12 + k * 3 + q], ground[j * 12 + k * 3 + q], f)),
      };
      wheels.push(wheel);
      const c = centre(k, wheel.travel);
      residual.push(wheel.airborne ? NaN : R[1][0] * c[0] + R[1][1] * c[1] + R[1][2] * c[2] + t[1] - wheel.radius - wheel.ground[1]);
    }
    return { time, index: f < 0.5 ? i : j, wheels, pose: { R, t }, residual };
  }

  return { duration, n, held, travel, centre, at };
}

// ------------------------------------------------------------------ Bumps ×k: the small shape drawn bigger
//
// page.js drawMoment, while the Bumps box is ticked: what differs from the flat plane under the car is drawn k times
// bigger. The plane is the one that best fits the four ground points under the wheels (groundPlane), in the level frame
// of the moment; a steady slope or bank lies in it and is drawn as it is.
//  - The road (every point of what ground() gives): its distance from the plane times k, along the plane's normal
//    (bumpRoad, fromPlane); distances along the plane do not change.
//  - The car: nothing of it is solved again. Next to the moment's scene the page builds a reference scene (restPose):
//    the same car with the same steering and wheel spin, every wheel at its rest travel, the body standing at rest on
//    the plane. view3d.js bumpSegs then moves every drawn point of the car by k - 1 times its difference from the same
//    point of the reference, along the plane's normal (planeNormal): what the car moved against its rest on the plane is
//    drawn k times. The numbers (the table, the bars, the charts) never see any of it.

/**
 * The plane that best fits the wheels' ground points (least squares in height: y = a x + b z + c, level frame), into
 * `out` ({ a, b, c }), which is returned. A wheel without a ground point of three finite numbers is left out; three
 * points give the plane through them. Fewer than three usable points, or points along one line: null (the caller
 * then draws the moment as it is). No allocation.
 */
export function groundPlane(wheels, out) {
  let n = 0, sx = 0, sy = 0, sz = 0;
  for (const w of wheels) {
    const g = w?.ground;
    if (!usable(g)) continue;
    n++; sx += g[0]; sy += g[1]; sz += g[2];
  }
  if (n < 3) return null;
  const mx = sx / n, my = sy / n, mz = sz / n;
  let xx = 0, xz = 0, zz = 0, xy = 0, zy = 0;
  for (const w of wheels) {
    const g = w?.ground;
    if (!usable(g)) continue;
    const dx = g[0] - mx, dy = g[1] - my, dz = g[2] - mz;
    xx += dx * dx; xz += dx * dz; zz += dz * dz; xy += dx * dy; zy += dz * dy;
  }
  const det = xx * zz - xz * xz;
  if (!(det > 1e-9 * (xx + zz) * (xx + zz))) return null; // along one line: no plane
  out.a = (xy * zz - zy * xz) / det;
  out.b = (zy * xx - xy * xz) / det;
  out.c = my - out.a * mx - out.b * mz;
  return out;
}

const usable = g => !!g && Number.isFinite(g[0]) && Number.isFinite(g[1]) && Number.isFinite(g[2]);

/** p ([x, y, z], level frame), in place: its distance from the plane P (groundPlane) times k, along the plane's normal. */
export function fromPlane(p, P, k) {
  const s = (k - 1) * (p[1] - P.a * p[0] - P.b * p[2] - P.c) / (1 + P.a * P.a + P.b * P.b);
  p[0] -= s * P.a;
  p[1] += s;
  p[2] -= s * P.b;
}

/** Every point of a road (ground(): lines, cross, outer, crossOuter), in place, by fromPlane. */
export function bumpRoad(road, P, k) {
  bumpLines(road.lines, P, k);
  bumpLines(road.cross, P, k);
  bumpLines(road.outer, P, k);
  bumpLines(road.crossOuter, P, k);
}
function bumpLines(lines, P, k) {
  if (!lines) return;
  for (let i = 0; i < lines.length; i++) for (let j = 0; j < lines[i].length; j++) fromPlane(lines[i][j], P, k);
}

/** The plane's unit normal, upwards: [-a, 1, -b] / its length. */
export function planeNormal(P) {
  const L = Math.sqrt(1 + P.a * P.a + P.b * P.b);
  return [-P.a / L, 1 / L, -P.b / L];
}

/**
 * The body standing at rest on the plane P, for a moment whose pose places its frame's origin at t: { R, t }, R as
 * rotation() makes it with the plane's own pitch and roll (those that turn the body's up onto planeNormal), so the body's
 * ground at rest lies in P with the moment's heading; its origin straight over or under t, on P.
 */
export function restPose(P, t) {
  const L = Math.sqrt(1 + P.a * P.a + P.b * P.b);
  return { R: rotation(Math.atan(P.b), Math.asin(-P.a / L)), t: [t[0], P.a * t[0] + P.b * t[2] + P.c, t[2]] };
}

// ------------------------------------------------------------------ the setup check

/** The longest stretch of records under STILL_KMH lasting at least STILL_S: [first, last] or null. */
export function standstill(cols) {
  let best = null, from = -1;
  for (let i = 0; i <= cols.n; i++) {
    if (i < cols.n && cols.speedKmh[i] < STILL_KMH) { if (from < 0) from = i; continue; }
    if (from >= 0 && cols.t[i - 1] - cols.t[from] >= STILL_S && (!best || i - 1 - from > best[1] - best[0])) best = [from, i - 1];
    from = -1;
  }
  return best;
}

/**
 * Is the selected setup the one that was driven? On the longest standstill (under 0.5 km/h for
 * at least 0.5 s), each wheel's spring compression under its recorded load, by the page's model,
 * against the recorded one (means over the settled end of the standstill: its last 2 seconds, or
 * all of it when it is shorter). A car that is slow to come to rest says so in its data
 * (`car.running.settleSeconds`): on a standstill shorter than that the check gives no verdict
 * ('unchecked'). The load the spring carries is the tyre's less what the tyre carries on its own
 * (the hub, and half of a live axle's body: derived.js unsprungKg), plus the axle's measured
 * springExtra (derived.js Axle), and less what the axle's anti-roll bar carries: the bar's rate
 * (`given.setup[w].arb`, N/m, missing = 0) x (the left wheel's travel - the right one's), each
 * travel taken from the recorded compression through the travel table; the bar pushes up on the
 * more compressed side and down on the other, as in dynamics.js. On a live axle the mean of its
 * two springs is held against its two wheels' mean load (the bar drops out). It sees the adjuster
 * ring, the spring rate and the bars' rates (the bars count when the car stands leaning), not
 * dampers, camber or toe. Independently, more than HELD_SHARE of the records held at an end of
 * the travel table does not fit either.
 * -> { state: 'fits' | 'off' | 'unchecked', mm: largest difference (mm, one decimal) | null,
 *      held: share of records with a wheel held at a table end (0..1, as buildReplay's) }
 */
export function checkSetup(cols, given) {
  const { geo, held } = travels(cols, given);
  let still = standstill(cols);
  const settle = given.car?.running?.settleSeconds ?? 0;
  if (still && cols.t[still[1]] - cols.t[still[0]] < settle) still = null;
  let worst = null;
  if (still) {
    let [a, b] = still;
    while (cols.t[b] - cols.t[a] > SETTLED_S) a++;
    const count = b - a + 1;
    const load = [0, 0, 0, 0], x = [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) {
      for (let i = a; i <= b; i++) { load[k] += cols.wheelLoad[i * 4 + k]; x[k] += cols.suspensionTravel[i * 4 + k]; }
      load[k] /= count; x[k] /= count;
    }
    // each wheel's travel at its recorded compression, as buildReplay takes it
    const travel = x.map((xk, k) => {
      const w = WHEELS[k][0];
      return travelFor(geo[w], given.axles[w].freeLength + given.setup[w].ring - xk).t;
    });
    worst = 0;
    for (let k = 0; k < 4; k++) {
      const [w, side] = WHEELS[k], axle = given.axles[w], s = given.setup[w];
      // the axle's bar: rate x (left travel - right travel); k ^ 1 is the other wheel of the axle
      const bar = s.arb ? s.arb * (side > 0 ? travel[k] - travel[k ^ 1] : travel[k ^ 1] - travel[k]) : 0;
      // what this spring carries: the tyre's load less what the tyre carries on its own (the hub,
      // half of a live axle) and the bar's share, and the axle's measured springExtra (derived.js).
      // On a live axle the two springs sit on one rigid axle, and what splits the load between its
      // two wheels (the springs inboard of them, the bar, the axle's links) is not all in the
      // model: there the mean of the two springs is held against the axle's mean load.
      let carried = load[k] - axle.unsprungMass * G - side * bar + axle.springExtra, xk = x[k];
      if (axle.corner.axle) {
        carried = (load[k] + load[k ^ 1]) / 2 - axle.unsprungMass * G + axle.springExtra;
        xk = (x[k] + x[k ^ 1]) / 2;
      }
      // the page's own static model, under that load (derived.js)
      const t = axle.staticTravel(s.ring, s.k, s.rod, carried);
      worst = Math.max(worst, Math.abs(axle.forces(t, s.rod, s.ring, s.k).x - xk));
    }
  }
  const mm = worst === null ? null : Math.round(worst * 1e4) / 10;
  if (held > HELD_SHARE) return { state: 'off', mm, held };
  if (worst === null) return { state: 'unchecked', mm: null, held };
  return { state: worst * 1000 <= FIT_MM ? 'fits' : 'off', mm, held };
}
