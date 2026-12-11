// Press and lift: the car's body on its four suspensions, with the wheels welded to the ground.
//
// The body is rigid and moves in heave, pitch and roll. Its mass is the sprung mass (the car's
// mass less the four hubs); its pitch and roll inertia are the game's (car Inertia: x pitch, z
// roll, in the suspension's own axes). Each corner pushes on the body with what the setup gives
// it, all through the geometry's motion ratios at that travel:
//   spring (rate, adjuster ring), bump and droop stops (the rubber), the damper (the setup's slow
//   and fast bump and rebound, the game's knee speeds), and the anti-roll bar of its axle.
// On a live axle these sit inboard of the wheels and work with the axle's height where they sit.
// Not modelled: tyres (the wheels are welded), the body's own flex, aerodynamics.
//
// The geometry is tabulated once per axle, per millimetre of travel, so a step is table lookups.

import { Corner } from './kinematics.js';
import { rubberForce, springForce } from './derived.js';

const G = 9.81;
const T0 = -0.12, STEP = 0.001, N = 241;

/** A function of x from a table: linear between the points, the end slope beyond them. */
function table(x0, dx, ys) {
  const n = ys.length;
  return x => {
    const f = (x - x0) / dx;
    if (f <= 0) return ys[0] + (ys[1] - ys[0]) * f;
    if (f >= n - 1) return ys[n - 1] + (ys[n - 1] - ys[n - 2]) * (f - (n - 1));
    const i = Math.floor(f), w = f - i;
    return ys[i] * (1 - w) + ys[i + 1] * w;
  };
}

/** A rubber stop's force against compression, as a table (the game's formula, derived.js). */
function rubberTable(stop) {
  if (!stop) return () => 0;
  const max = stop.Length, n = 240;
  const ys = Array.from({ length: n + 1 }, (_, i) => rubberForce(stop, (i / n) * max));
  const f = table(0, max / n, ys);
  return c => (c <= 0 ? 0 : f(c));
}

/** The piecewise-linear damper of the game: slow below the knee speed, fast above it. */
export function damperForce(v, d) {
  if (v >= 0) return v <= d.kneeBump ? d.slowBump * v : d.slowBump * d.kneeBump + d.fastBump * (v - d.kneeBump);
  const s = -v;
  return -(s <= d.kneeRebound ? d.slowRebound * s : d.slowRebound * d.kneeRebound + d.fastRebound * (s - d.kneeRebound));
}

/** One axle: wheel force against travel (bump +) and travel speed, for this setup. */
export class AxleSim {
  /**
   * axle: derived.Axle; v: { ring, k, toe, slowBump, slowRebound, fastBump, fastRebound, arb }
   * (a value the car has no setting for: its own, from its physics data)
   */
  constructor(axle, v, staticTravel) {
    this.axle = axle;
    this.rod = axle.hasToe ? axle.rodSign * (v.toe || 0) : 0;
    this.ring = v.ring ?? axle.ring0; this.k = v.k ?? axle.k0; this.arb = v.arb ?? 0;
    const hub = axle.hub.Damper || {};
    this.damper = {
      slowBump: v.slowBump ?? hub.Slow?.Bump ?? 0, slowRebound: v.slowRebound ?? hub.Slow?.Rebound ?? 0,
      fastBump: v.fastBump ?? hub.Fast?.Bump ?? 0, fastRebound: v.fastRebound ?? hub.Fast?.Rebound ?? 0,
      kneeBump: hub.FastThresholdBump, kneeRebound: hub.FastThresholdRebound,
    };
    // geometry against travel: the spring's and the damper's length and each stop's compression,
    // and what each gains per metre of bump. Where the links cannot reach, the last slope goes on.
    const corner = new Corner(axle.susp);
    const { up, down } = axle.stops;
    const read = {
      spring: st => -axle.lineLength(st, axle.spring), damper: st => -axle.lineLength(st, axle.damper),
      up: up && (st => axle.compressionOf(up, st)), down: down && (st => axle.compressionOf(down, st)),
    };
    const Y = Object.fromEntries(Object.keys(read).filter(k => read[k]).map(k => [k, new Array(N).fill(null)]));
    const mid = Math.round(-T0 / STEP);
    for (const dir of [1, -1]) {
      corner.solve(0, this.rod);
      for (let i = mid; i >= 0 && i < N; i += dir) {
        let st;
        try { st = corner.solve(T0 + i * STEP, this.rod); } catch { break; }
        for (const k in Y) Y[k][i] = read[k](st);
      }
    }
    for (const k in Y) {
      const ys = Y[k];
      const first = ys.findIndex(y => y !== null), last = ys.length - 1 - [...ys].reverse().findIndex(y => y !== null);
      for (let i = first - 1; i >= 0; i--) ys[i] = 2 * ys[i + 1] - ys[i + 2];
      for (let i = last + 1; i < N; i++) ys[i] = 2 * ys[i - 1] - ys[i - 2];
    }
    const slope = ys => ys.map((_, i) => (ys[Math.min(i + 1, N - 1)] - ys[Math.max(i - 1, 0)]) / (STEP * (Math.min(i + 1, N - 1) - Math.max(i - 1, 0))));
    this.at = {}; this.mr = {};
    for (const k in Y) { this.at[k] = table(T0, STEP, Y[k]); this.mr[k] = table(T0, STEP, slope(Y[k])); }
    this.stopUp = rubberTable(up);
    this.stopDown = rubberTable(down);
    this.staticTravel = staticTravel;
    // On a live axle the springs, dampers and stops sit inboard of the wheels: each works with the
    // axle's height where it sits, between the two wheels' travels, and its push on the body is
    // carried by both wheels in the same shares. `lever.x`: how far along the axle, from this
    // wheel (0) to the other (1). Independent suspension: all at this wheel.
    const W = axle.corner.axle?.width;
    const along = (body, p) => (W && body === axle.corner.axle.name ? Math.max(0, Math.min(1, p[0] / W)) : 0);
    this.lever = {
      spring: along(axle.spring.hubBody, axle.spring.hubPoint), damper: along(axle.damper.hubBody, axle.damper.hubPoint),
      up: up ? along(up.b2, up.p2) : 0, down: down ? along(down.b2, down.p2) : 0,
    };
    this.live = !!W;
  }

  /** The spring's push at the wheel (N) at travel t. */
  springAt(t) {
    const a = this.axle;
    return springForce(a.hub, this.k, a.freeLength + this.ring + this.at.spring(t)) * this.mr.spring(t);
  }

  /** What the rubber stops carry at travel t, at the wheel (N, both positive): { bump, droop }. */
  stopForces(t) {
    return {
      bump: this.at.up ? this.stopUp(this.at.up(t)) * this.mr.up(t) : 0,
      droop: this.at.down ? -this.stopDown(this.at.down(t)) * this.mr.down(t) : 0,
    };
  }

  /**
   * Force at the wheel pushing the body up (N), at travel t (bump +) moving at speed v (bump +).
   * Less the axle's measured springExtra (derived.js Axle): what its springs hold more than the
   * weight on them, which the suspension's other parts take back.
   */
  force(t, v, dampers = true) {
    const s = this.stopForces(t);
    const F = this.springAt(t) + s.bump - s.droop - this.axle.springExtra;
    if (!dampers) return F;
    const mrD = this.mr.damper(t);
    return F + damperForce(v * mrD, this.damper) * mrD;
  }

  /**
   * The same on a live axle, with the other wheel at travel t2 moving at v2: what this corner's
   * spring, damper and stops push up with at this wheel (`self`) and at the other one (`other`);
   * the springExtra (see force) is this wheel's own.
   */
  forceSplit(t, v, t2, v2, dampers = true) {
    if (!this.live) return { self: this.force(t, v, dampers), other: 0 };
    let self = -this.axle.springExtra, other = 0;
    const add = (x, f) => { self += (1 - x) * f; other += x * f; };
    const at = (x, a, b) => (1 - x) * a + x * b;
    const L = this.lever;
    add(L.spring, this.springAt(at(L.spring, t, t2)));
    if (this.at.up) { const te = at(L.up, t, t2); add(L.up, this.stopUp(this.at.up(te)) * this.mr.up(te)); }
    if (this.at.down) { const te = at(L.down, t, t2); add(L.down, this.stopDown(this.at.down(te)) * this.mr.down(te)); }
    if (dampers) {
      const te = at(L.damper, t, t2), mrD = this.mr.damper(te);
      add(L.damper, damperForce(at(L.damper, v, v2) * mrD, this.damper) * mrD);
    }
    return { self, other };
  }
}

/**
 * The ground's push on the body's floor in press and lift: FLOOR_K (N/m) and FLOOR_C (N s/m) per point for a floor of
 * up to FLOOR_POINTS points (the four bottom corners of three collision boxes, the floor before drive round 111).
 */
export const FLOOR_K = 1e7;
export const FLOOR_C = 6.7e4;
export const FLOOR_POINTS = 12;

/**
 * Drive round 114: how far down the hand reaches (m, below the grabbed point's rest; page.js onPull cuts the drag
 * there) and its largest push down (× the whole weight). Enough to press every car's floor onto the ground at either
 * axle or between them, on any legal ring and spring, with force to spare on the bump stops. Up stays as before: 0.5 m
 * (page.js) and 3 × the weight (grabMax). The hand's stiffness (grabK) is the same both ways; what
 * round 132 changed is how far the hand moves for the mouse's travel (view3d.js handLift).
 */
export const HAND_REACH_DOWN = 0.9;
export const HAND_FORCE_DOWN = 7;

/**
 * Each floor point's stiffness and damping for a floor of n points: FLOOR_K and FLOOR_C shared out as over
 * FLOOR_POINTS points, so a floor sampled more finely is no stiffer. With FLOOR_POINTS or fewer, FLOOR_K and FLOOR_C
 * themselves (drive round 113 to 123: the four points of the floor's plane at the two axles). How many points n
 * counts: floorShareCount. -> { k, c }
 */
export function floorRates(n) {
  const share = FLOOR_POINTS / Math.max(FLOOR_POINTS, n);
  return { k: FLOOR_K * share, c: FLOOR_C * share };
}

/**
 * Drive round 129 fix 1: the n floorRates shares the ground's stiffness over. A floor whose every point has a lane (the
 * page's: five lanes, page.js floorPoints): twice the point count of the lane with the most, its ride points included.
 * A press or lift puts the body on a few points of one or two lanes, not on all five; shared over every point of the five,
 * a point carrying it alone sank up to 21 mm. Twice the largest lane is as the floor of rounds 124 to 128 counted, two
 * rails of the same points, where the deepest was 7.8 mm. Any other floor (hand-made, points without a lane): its count.
 */
export function floorShareCount(floor) {
  if (!floor.length || floor.some(q => q.lane === undefined)) return floor.length;
  const per = new Map();
  for (const q of floor) per.set(q.lane, (per.get(q.lane) ?? 0) + 1);
  return 2 * Math.max(...per.values());
}

export class BodySim {
  /**
   * car: gameData.loadCar; axles: { front: AxleSim, rear: AxleSim }; pos: { zf, zr } (axle z in the
   * caller's frame); opts: { welded, tyres: { front: { stiffness, damping }, rear } }.
   * The body's centre of gravity sits at `z0`, where the axles' static sprung loads balance:
   * (Lf zf + Lr zr) / (Lf + Lr). It is the origin of the given positions only when the loads split
   * as the positions do; on a car with a measured split (`car.running`) it is not. Every position
   * stays in the caller's frame; only the moments and the heave are taken about `z0`. The pitch
   * inertia is the data's, taken as it is about `z0` (the shift would change it by about 2 kg m2 in 900).
   * Starts at rest, where the static travels balance the weight.
   *
   * Each wheel is its unsprung mass (the hub, and half of a live axle's body) on its tyre: a
   * spring (the game's vertical stiffness at the setup's pressure) with the tyre's own damping, so
   * the tyres squash under load. Welded: the
   * tyre also pulls, so the wheels never leave the ground. Not welded: it only pushes, so the car
   * can be lifted off the ground and dropped.
   */
  constructor(car, axles, pos, opts = {}) {
    this.axles = axles;
    this.welded = opts.welded !== false;
    this.mass = 2 * (axles.front.axle.sprungMass + axles.rear.axle.sprungMass);
    this.Ip = car.inertia?.[0] || 900;
    this.Ir = car.inertia?.[2] || 250;
    const Lf = axles.front.axle.load, Lr = axles.rear.axle.load;
    this.z0 = (Lf * pos.zf + Lr * pos.zr) / (Lf + Lr);
    this.corners = [];
    for (const [w, z] of [['front', pos.zf], ['rear', pos.zr]]) {
      const ax = axles[w];
      const tyre = opts.tyres?.[w] ?? { stiffness: 2e5, damping: 450 };
      const m = ax.axle.unsprungMass || 30;
      for (const side of [1, -1]) {
        this.corners.push({ w, side, x: side * car.track[w] / 2, z, ax, m, tyre,
          // tyre squash at rest: it carries the corner's sprung load and the wheel's own weight
          squash0: (ax.axle.load + m * G) / tyre.stiffness, u: 0, v: 0 });
      }
    }
    this.s = { y: 0, p: 0, r: 0, vy: 0, vp: 0, vr: 0 };
    this.push = null; // { x, z, target } : the grabbed point is pulled towards `target` (body up +)
    this.weight = this.mass * G;
    this.dampers = true; // false: the suspension dampers left out (the tyres keep their own damping)
    // the floor: points fixed to the body (on the page each of its five lanes' hull over the whole body,
    // at that lane's x, and its ride points: page.js floorPoints), { x, z, h0, lane } with h0 their height over the
    // ground with the body at the static solution, taken where the body rests on its suspension alone (tableRest,
    // below: floorHeight); they push back once they reach it, each with floorRates' share of the whole floor's
    // stiffness and damping, over floorShareCount points
    const floor = opts.floor ?? [];
    this.floor = []; // left out until the body has found its rest on its suspension alone (below)
    ({ k: this.floorK, c: this.floorC } = floorRates(floorShareCount(floor)));
    this.floorForce = 0;
    this.grabK = (this.mass + this.corners.reduce((a, c) => a + c.m, 0)) * G / 0.08; // full weight at 8 cm
    this.grabC = 2 * Math.sqrt(this.grabK * this.mass / 3);
    this.grabMax = 3 * (this.mass + this.corners.reduce((a, c) => a + c.m, 0)) * G; // the hand's largest pull up
    this.grabMaxDown = HAND_FORCE_DOWN * (this.mass + this.corners.reduce((a, c) => a + c.m, 0)) * G; // and push down
    this.arbForce = { front: 0, rear: 0 };
    // the tables are a millimetre apart (and beyond their ends a straight line on): let the car find its own rest on
    // them, and measure from there. Drive round 121 fix 1: first on its suspension alone (`tableRest`, a fraction of a
    // millimetre off the static solution where a travel lies outside the tables), which is where the floor's points and
    // the page's ride heights (snapshot `rise`) are both measured from, so the two agree to the last bit; then, if the
    // floor reaches the ground there, its rest on the floor too
    for (let i = 0; i < 15; i++) this.advance(0.2);
    this.tableRest = { y: this.s.y, p: this.s.p, r: this.s.r };
    this.floor = floor;
    if (floor.some(q => this.floorHeight(q) < 0)) for (let i = 0; i < 15; i++) this.advance(0.2);
    for (const c of this.corners) { c.rest = this.travel(c); c.restU = c.u; }
    const s = this.s; s.vy = s.vp = s.vr = 0;
    this.restPose = { y: s.y, p: s.p, r: s.r };
    for (const c of this.corners) c.v = 0;
  }

  bodyAt(x, z) { return this.s.y + this.s.p * z + this.s.r * x; }
  /** How far the body at (x, z) is above where it rests on its suspension alone (tableRest; 0 while that is found). */
  riseAt(x, z) { const t = this.tableRest ?? { y: 0, p: 0, r: 0 }; return this.bodyAt(x, z) - (t.y + t.p * z + t.r * x); }
  /** A floor point's height over the ground (m): its static height h0, moved by the body's rise there. */
  floorHeight(q) { return q.h0 + this.riseAt(q.x, q.z); }
  bodySpeedAt(x, z) { return this.s.vy + this.s.vp * z + this.s.vr * x; }
  travel(c) { return c.ax.staticTravel - (this.bodyAt(c.x, c.z) - c.u); }
  speed(c) { return -(this.bodySpeedAt(c.x, c.z) - c.v); }
  /** Tyre force on the wheel (N, up). Not welded: zero once the wheel is off the ground. */
  tyreForce(c) {
    const f = c.tyre.stiffness * (c.squash0 - c.u) - c.tyre.damping * c.v;
    return this.welded ? f : (c.squash0 - c.u <= 0 ? 0 : Math.max(0, f));
  }

  forces() {
    // each corner's spring, damper and stops; on a live axle part of their push goes to the other wheel
    const F = this.corners.map(() => 0);
    this.corners.forEach((c, i) => {
      const j = this.corners.findIndex((o, k) => k !== i && o.w === c.w), o = this.corners[j];
      const f = c.ax.forceSplit(this.travel(c), this.speed(c), this.travel(o), this.speed(o), this.dampers);
      F[i] += f.self; F[j] += f.other;
    });
    // anti-roll bars: the more compressed side gets pushed up, the other pulled down
    for (const w of ['front', 'rear']) {
      const [i, j] = this.corners.map((c, k) => (c.w === w ? k : -1)).filter(k => k >= 0);
      const d = this.travel(this.corners[i]) - this.travel(this.corners[j]);
      const f = this.axles[w].arb * d;
      F[i] += f; F[j] -= f;
      this.arbForce[w] = f;
    }
    return F;
  }

  /** The hand's force on the body (N, up), from the grabbed point's distance to the target: at most grabMax up, grabMaxDown down. */
  grabForce() {
    const p = this.push;
    if (!p) return 0;
    const f = this.grabK * (p.target - this.bodyAt(p.x, p.z)) - this.grabC * this.bodySpeedAt(p.x, p.z);
    return Math.max(-this.grabMaxDown, Math.min(this.grabMax, f));
  }

  step(dt) {
    const F = this.forces();
    const p = this.push;
    let fy = -this.weight, mp = 0, mr = 0;
    this.corners.forEach((c, i) => { fy += F[i]; mp += F[i] * (c.z - this.z0); mr += F[i] * c.x; });
    if (p) { const f = this.grabForce(); fy += f; mp += f * (p.z - this.z0); mr += f * p.x; }
    this.floorForce = 0;
    for (const q of this.floor) {
      const h = this.floorHeight(q);
      if (h >= 0) continue;
      const f = Math.max(0, -this.floorK * h - this.floorC * this.bodySpeedAt(q.x, q.z));
      fy += f; mp += f * (q.z - this.z0); mr += f * q.x;
      this.floorForce += f;
    }
    this.corners.forEach((c, i) => {
      c.v += ((this.tyreForce(c) - F[i]) / c.m - G) * dt;
      c.u += c.v * dt;
    });
    const s = this.s;
    // `y` is the height at the origin, the centre of gravity at z0 is `y + p z0`: the heave of the
    // origin is the centre's less z0 times the pitch acceleration
    s.vy += (fy / this.mass - this.z0 * mp / this.Ip) * dt; s.vp += (mp / this.Ip) * dt; s.vr += (mr / this.Ir) * dt;
    s.y += s.vy * dt; s.p += s.vp * dt; s.r += s.vr * dt;
  }

  /** Run `seconds` of time in 0.25 ms steps (stable on the tyres and deep into the rubber). */
  advance(seconds) {
    const n = Math.min(800, Math.ceil(seconds / 0.00025));
    const dt = seconds / n;
    for (let i = 0; i < n; i++) this.step(dt);
  }

  /** Grab the body at (x, z): from now on that point is pulled towards its height + `lift`. */
  grab(x, z) { this.push = { x, z, target: this.bodyAt(x, z), base: this.bodyAt(x, z) }; }
  pull(lift) { if (this.push) this.push.target = this.push.base + lift; }
  /**
   * Slide the hand to (x, z), keeping how far it has pressed or lifted: the target moves by the
   * difference of the body's rest height between the two points, so nothing jumps.
   */
  moveGrab(x, z) {
    const p = this.push;
    if (!p) return;
    const r = this.restPose;
    const d = (r.p * z + r.r * x) - (r.p * p.z + r.r * p.x);
    p.base += d; p.target += d; p.x = x; p.z = z;
  }
  release() { this.push = null; }

  /**
   * Drive round 121: per floor point, in the order given, where it is and how deep it is under the ground now (m, 0 when
   * clear): a point with a depth touches the ground and pushes back (step). Drive round 129: with the point's lane, when
   * it has one (page.js floorPoints). New objects each call. -> [{ x, z, depth }] or [{ x, z, lane, depth }]
   */
  floorTouch() {
    return this.floor.map(q => ({ x: q.x, z: q.z, ...(q.lane === undefined ? {} : { lane: q.lane }), depth: Math.max(0, -this.floorHeight(q)) }));
  }

  atRest() {
    const s = this.s;
    return !this.push && Math.abs(s.vy) < 2e-4 && Math.abs(s.vp) < 2e-4 && Math.abs(s.vr) < 2e-4
      // still is not enough: a car held still and let go is still, but not where it rests
      && this.corners.every(c => Math.abs(c.v) < 2e-4
        && Math.abs(this.travel(c) - c.rest) < 5e-5 && Math.abs(c.u - c.restU) < 5e-5);
  }

  /**
   * Per corner: travel and its change from rest (compression +), the wheel's lift, the force the
   * suspension holds, the tyre's load and squash, whether it is off the ground; `rise` (drive round 121 fix 1), how
   * far the body there is above where it rests on its suspension alone (riseAt), as the floor's points are measured.
   */
  snapshot() {
    const F = this.forces();
    return this.corners.map((c, i) => ({ w: c.w, side: c.side, travel: this.travel(c),
      fromRest: this.travel(c) - c.rest, force: F[i], wheel: c.u, wheelFromRest: c.u - c.restU,
      stops: c.ax.stopForces(this.travel(c)),
      tyre: this.tyreForce(c), squash: Math.max(0, c.squash0 - c.u),
      airborne: !this.welded && c.u >= c.squash0, rise: this.riseAt(c.x, c.z) }));
  }
}
