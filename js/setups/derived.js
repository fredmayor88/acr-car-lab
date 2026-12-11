// The measurements a setup turns into, worked out from the game's own geometry and data.
//
// What is exact and what is a model:
// - Toe and camber come from the kinematics (kinematics.js): the steering rod is the Toe
//   setting's length change, the rest of the geometry is the game's.
// - The toe is the game's (acr.exe, CustomSuspension::setSteerLengthOffset; FINDINGS.md): the
//   steering rod's length is its design length + Toe x s, s = -sign(z of the rod's outer end on the
//   hub). That makes a positive Toe toe-in whether the rod is ahead of or behind the wheel
//   (confirmed in game and in the running game's memory on the Stratos, ACR 0.7).
// - The spring is the game's (acr.exe, CustomSuspension::step; research/game-files/FINDINGS.md):
//   compression x = its length at the design position (the hardpoints as stored) + RodLength +
//   the adjuster ring - its length now, and it pushes with K x + ProgressiveK x^2 / 2 (only the
//   Mini has a ProgressiveK). So the free length is the design length + RodLength, and the ring
//   is a spring seat: it moves neither the damper nor the stops.
// - The floor (drive round 129) is five lanes side by side between the wheels (floorLanes), from the
//   game's body mesh (setups-data `body.underside`): a board across the car as wide as the room
//   between the tyres' inner faces at the narrower axle, cut into five strips, each with the lowest
//   line of the body's surfaces in it along the car. The page draws it, stops the body on it in press
//   and lift and turns it red where it touches the ground, lane by lane.
// - Ride height is the height of the car's floor above the ground at each axle, on every car: how
//   far the body can drop there before its floor touches the ground: per lane, its values at the
//   axle, each the least of its row and the rows next to it (rideLanes), and the lowest lane's. So
//   it is the lowest lane within one station of the axle. The game puts the hubs at y = BaseY in the
//   body's frame, so a lane at an axle sits (its height there - BaseY) from the wheel centre:
//   `rideLanes`, and the least of them `rideRef` (rideRefOfLanes). Each ride-height label reads the
//   lanes of its own side and the middle lane; the body also stops on those points (drive round 129
//   fix 1). The game's own ride-height
//   pickup points (`body.pickup`) are not used: ten cars have them, at heights that do not compare
//   between cars. The floor's plane (bodyFloor: tilted by the body's pitch, `floorSlope`, through the
//   lowest point of the mesh's middle strip between the axles) gives the rake its level and the
//   brake lights and the figures their place.
// - Bump stops are the game's (acr.exe 0x144ee2673 sets them up, 0x144ee67f0 works them; ACR 0.7).
//   Each suspension names a rubber stop (DA_Bumpstop_NN: length, base area, taper, two rubber
//   constants) for bump and for droop, and how it is mounted:
//     OnDamper / OnSpring  on that line: it touches once the line has shortened (bump) or
//                          lengthened (droop) by the gap from its design length
//     Custom               between two points of its own, one on the car side and one on the
//                          wheel side: it touches once they are the rubber's length apart (the
//                          gap is not used)
//     Custom + retainer    a droop strap between two such points: it goes taut once they are
//                          the gap apart
//   A stop's distance is measured along the direction it had at the design position, fixed to
//   its car-side part (a strap: the plain distance). Its force is the game's formula below.

import { Corner, dot, len, scale, sub, turn } from './kinematics.js';

const G = 9.81;

/**
 * What the running game adds to a car's data mass besides its fuel: driver, co-driver and the
 * rest (kg). Measured on the Stratos (ACR 0.7): its total reads 1036.9 kg against 822.1 in the
 * data and 34.0 of fuel, and its springs, which sit at their design length on its default setup,
 * carry 922 kg; less the 164.8 kg of hubs that leaves 230.7 kg for this. It is the value for a
 * car without a measurement of its own (`car.running`, from a recording): the other cars are
 * taken to carry the same.
 */
export const CREW_KG = 230.7;

/**
 * What one tyre carries that its spring does not (kg): the hub, and on a live axle (a body flagged
 * IsAxle, kinematics.js) half of the axle's own body, which rides on its two wheels with the hubs.
 * The suspension's other bodies (arms, struts) are counted with the car's body, as they always were.
 * Measured on the Alfa Romeo GTA (2026-12-08): its rear springs hold 254 N a side less than the wheel
 * load less the hub, and half its 50 kg axle is 245 N.
 */
export function unsprungKg(car, which) {
  const axle = (car.suspension?.[which]?.Bodies || []).filter(b => b.IsAxle).reduce((s, b) => s + (b.Mass || 0), 0);
  return (car.hub[which].Mass || 0) + axle / 2;
}

/**
 * What one spring of each axle holds up (N), with the car as the game runs it: its data mass,
 * its fuel and the crew, less what the tyres carry on their own (unsprungKg), split front to rear
 * by its centre of gravity. A car measured on a recording (`car.running`: extraKg in place of the
 * crew, frontShare the front axle's share of the sprung weight) runs at its own numbers. This is
 * weight; what the springs push with at rest is this plus `car.running.springExtraN` (Axle).
 */
export function sprungLoads(car) {
  const unsprung = 2 * (unsprungKg(car, 'front') + unsprungKg(car, 'rear'));
  const sprung = car.mass + (car.fuel?.litres ?? 0) * (car.fuel?.density ?? 0.74) + (car.running?.extraKg ?? CREW_KG) - unsprung;
  const front = car.running?.frontShare ?? car.frontWeight;
  return { front: sprung * front * G / 2, rear: sprung * (1 - front) * G / 2 };
}

/**
 * Force (N) of a rubber stop pressed in by `delta` metres, as the game works it out:
 *   s = L / (L - x), with x = delta but no more than 70 % of the length L
 *   F = 2 (C1 + C2 s) (s - 1/s^2) x BaseArea x (1 - AreaReduction / s), C1 and C2 in MPa
 * Past 70 % the rubber's force stays there, and past 85 % the game adds a rigid contact: a very
 * stiff spring stands in for it here.
 */
export function rubberForce(stop, delta) {
  if (!stop || delta <= 0) return 0;
  const L = stop.Length, A0 = stop.BaseArea, red = stop.AreaReduction || 0;
  const c1 = stop.C1Coeff || 0, c2 = stop.C2Coeff || 0;
  if (!L || !A0) return 0;
  const x = Math.min(delta, 0.7 * L);
  const s = L / (L - x);
  const rubber = 2 * (c1 + c2 * s) * (s - 1 / (s * s)) * A0 * (1 - red / s) * 1e6;
  return rubber + (delta > HARD_AT * L ? HARD_RATE * (delta - HARD_AT * L) : 0);
}
/** The share of its length a stop can be pressed in before the game's rigid contact takes over. */
export const HARD_AT = 0.85;
const HARD_RATE = 2e7; // N/m, in place of that rigid contact

/** The spring's force (N) at compression x (m): nothing when it is slack, it never pulls. */
export function springForce(hub, k, x) {
  if (x <= 0) return 0;
  const packer = hub.PackerRange && x > hub.PackerRange ? (x - hub.PackerRange) * 500000 : 0;
  return k * x + 0.5 * (hub.ProgressiveK || 0) * x * x + packer;
}
/** Its rate (N/m) there. */
export const springRate = (hub, k, x) => k + (hub.ProgressiveK || 0) * Math.max(0, x);

/**
 * One stop as the game sets it up at the design position (every part at its stored place).
 * -> { ...the rubber's data, asset, gap, mount: 'damper' | 'spring' | 'own', retainer,
 *      b1, p1 (car side, where the game anchors it), b2, p2 (wheel side), dir (unit, fixed to b1),
 *      workDist, line (when on the spring or damper line), length0 (that line's design length) }
 * or null when the suspension has no such stop (or one the game itself refuses: a droop stop on
 * the spring).
 */
function makeStop(susp, which, lines, rodLength) {
  const up = which === 'up';
  const def = up ? susp.BpUpDef : susp.BpDnDef;
  const type = (up ? susp.BpUpType : susp.BpDnType) ?? 0;
  if (!def?.stop) return null;
  const rubber = def.stop, L = rubber.Length, gap = def.Gap || 0;
  const out = { ...rubber, gap, retainer: false, workDist: L };
  if (type === 1 || type === 2) {
    if (type === 1 && !up) return null;
    const line = type === 1 ? lines.spring : lines.damper;
    const d = sub(line.hubPoint, line.carPoint), dist = len(d);
    // the car-side anchor slides along the line: `gap` (and the rod length) of free travel, then
    // the rubber's length. A droop stop's anchor ends up beyond the wheel-side point.
    const shift = up ? dist - gap - L - rodLength : dist + gap + L + rodLength;
    Object.assign(out, { mount: type === 1 ? 'spring' : 'damper', line, length0: dist,
      b1: line.carBody, p1: [0, 1, 2].map(i => line.carPoint[i] + d[i] / dist * shift),
      b2: line.hubBody, p2: line.hubPoint });
  } else {
    const P = up ? 'BpUp' : 'BpDn';
    if (!susp[`${P}CarAttachment`] || !susp[`${P}HubAttachment`]) return null;
    Object.assign(out, { mount: 'own',
      b1: susp[`${P}CarAttachmentBody`] || 'car', p1: susp[`${P}CarAttachment`],
      b2: susp[`${P}HubAttachmentBody`] || 'hub', p2: susp[`${P}HubAttachment`] });
    if (!up && susp.BpDnRetainer) { out.retainer = true; out.workDist = gap; }
  }
  const d = sub(out.p2, out.p1);
  out.dist0 = len(d);
  out.dir = scale(d, 1 / out.dist0);
  return out;
}

export class Axle {
  /** car: from gameData.loadCar; which: 'front' | 'rear' */
  constructor(car, which) {
    this.which = which;
    const susp = car.suspension[which];
    this.susp = susp;
    this.corner = new Corner(susp);
    this.hub = car.hub[which];
    this.baseY = car.baseY[which];
    // the floor at this axle relative to the wheel centre at the design position (m, up +), the
    // lowest lane's there (rideRefOfLanes); null on a hand-made car without one
    this.rideRef = car.rideRef?.[which] ?? null;
    this.track = car.track[which];
    this.spring = {
      carBody: susp.SpringCarAttachmentBody || 'car', carPoint: susp.SpringCarAttachment,
      hubBody: susp.SpringHubAttachmentBody || 'hub', hubPoint: susp.SpringHubAttachment,
    };
    this.damper = {
      carBody: susp.DamperCarAttachmentBody || 'car', carPoint: susp.DamperCarAttachment,
      hubBody: susp.DamperHubAttachmentBody || 'hub', hubPoint: susp.DamperHubAttachment,
    };
    const lines = { spring: this.spring, damper: this.damper };
    this.stops = { up: makeStop(susp, 'up', lines, this.hub.RodLength || 0), down: makeStop(susp, 'down', lines, this.hub.RodLength || 0) };
    this.hasToe = susp.Joints.some(j => j.IsSteeringRod);
    // design state; the rod's length change per metre of Toe, as the game sets it
    this.design = this.corner.solve(0, 0);
    const rodJoint = susp.Joints.find(j => j.IsSteeringRod);
    this.rodSign = rodJoint ? (-Math.sign(rodJoint.Attachment_Outside[2]) || 1) : 1;
    // the car's own default (the physics asset's hub data), the reference for "change from default"
    this.ring0 = this.hub.AdjusterRing ?? 0;
    this.k0 = this.hub.K;
    // as the game sets it: the spring's design length, plus the rod length
    this.freeLength = this.lineLength(this.design, this.spring) + (this.hub.RodLength || 0);
    // What the springs carry: the car's weight as the game runs it (sprungLoads). On most cars
    // that is, within a few millimetres of travel, what the car's own spring and ring (its
    // physics data) push with at the design position: `designLoad`. Not on the Fulvia and the
    // Mini, whose data springs hold much less there (and less so the Alfa GTA): those rest lower.
    this.designLoad = this.forces(0, 0, this.ring0, this.k0).wheel;
    this.load = sprungLoads(car)[which];
    this.sprungMass = this.load / G;
    // what the tyre carries on its own: the hub, and half of a live axle's body
    this.unsprungMass = unsprungKg(car, which);
    this.cornerMass = this.sprungMass + this.unsprungMass;
    // A measured difference, not a part: the force at the wheel (N, a side) that this axle's springs
    // hold at rest more (+) or less (-) than the weight on them (`load`), as recorded on a car whose
    // springs do not match its weight (`car.running.springExtraN`, tools/build_setups_game.mjs). The
    // suspension's other parts take it back, so it moves where the car rests, not what it weighs.
    this.springExtra = car.running?.springExtraN?.[which] ?? 0;
    // Drive round 116: where staticTravel's search starts the geometry solver, every time: the solution a new axle
    // holds now (the design position). The solver starts from its last solution, and from a travel far from the one
    // asked it can land on a pose the links cannot take (from 36 mm of droop, the Alpine's front at 150 mm of droop,
    // which it cannot reach), so the search would depend on what was solved before it.
    this.searchStart = this.corner.x.slice();
  }

  lineLength(state, line) {
    return len(sub(Corner.at(state, line.carBody, line.carPoint), Corner.at(state, line.hubBody, line.hubPoint)));
  }

  springLength(state) { return this.lineLength(state, this.spring); }

  /** Length lost along `line` per metre of wheel travel (bump), at this travel. */
  ratio(travel, rod, line) {
    const h = 1e-4;
    const up = this.lineLength(this.corner.solve(travel + h, rod), line);
    const dn = this.lineLength(this.corner.solve(travel - h, rod), line);
    this.corner.solve(travel, rod);
    return (dn - up) / (2 * h);
  }

  motionRatio(travel, rod) { return this.ratio(travel, rod, this.spring); }

  /** How far one stop is pressed in (m) at this state: > 0 when touching (a strap: when taut). */
  compressionOf(stop, state) {
    const d = sub(Corner.at(state, stop.b2, stop.p2), Corner.at(state, stop.b1, stop.p1));
    return stop.retainer ? len(d) - stop.workDist : stop.workDist - dot(d, turn(state.poses[stop.b1], stop.dir));
  }

  /** How far each stop is compressed (m) at this state: > 0 when touching. */
  stopCompression(state) {
    const out = {};
    const { up, down } = this.stops;
    if (up) out.up = this.compressionOf(up, state);
    if (down) out.down = this.compressionOf(down, state);
    return out;
  }

  /** A stop's compression gained per metre of wheel travel (bump +), at this travel. */
  stopRatio(which, travel, rod) {
    const h = 1e-4, s = this.stops[which];
    const up = this.compressionOf(s, this.corner.solve(travel + h, rod));
    const dn = this.compressionOf(s, this.corner.solve(travel - h, rod));
    this.corner.solve(travel, rod);
    return (up - dn) / (2 * h);
  }

  /**
   * Wheel travels (m, bump +) where each stop starts to touch and where the game's rigid contact
   * takes over (85 % of the rubber's length): { bump, bumpEnd, droop, droopEnd } (null where the
   * axle has no such stop, or the wheel never gets there). Geometry only: the same for every setup.
   */
  stopTravels() {
    if (this._stopTravels) return this._stopTravels;
    const comp = (t, which) => this.stopCompression(this.corner.solve(t, 0))[which];
    // walk out from the design position in 2 mm steps until the compression passes `target`,
    // then bisect; null if the geometry runs out first. A stop already past it at the design
    // position is looked for the other way.
    const find = (which, dir, target) => {
      let a = 0, ca = comp(0, which) - target;
      if (ca > 0) dir = -dir;
      for (let i = 1; i <= 150; i++) {
        const b = dir * i * 0.002;
        let cb;
        try { cb = comp(b, which) - target; } catch { break; }
        if ((ca < 0) !== (cb < 0)) {
          let lo = a, hi = b, flo = ca;
          for (let k = 0; k < 30; k++) {
            const mid = (lo + hi) / 2, fm = comp(mid, which) - target;
            if ((fm < 0) === (flo < 0)) { lo = mid; flo = fm; } else hi = mid;
          }
          return (lo + hi) / 2;
        }
        a = b; ca = cb;
      }
      return null;
    };
    const { up, down } = this.stops;
    this._stopTravels = {
      bump: up ? find('up', 1, 0) : null, bumpEnd: up ? find('up', 1, HARD_AT * up.Length) : null,
      droop: down ? find('down', -1, 0) : null, droopEnd: down ? find('down', -1, HARD_AT * down.Length) : null,
    };
    this.corner.solve(0, 0);
    return this._stopTravels;
  }

  /** Forces at this travel: spring and stops along their lines, and what they hold at the wheel. */
  forces(travel, rod, ring, k) {
    const st = this.corner.solve(travel, rod);
    const x = this.freeLength + ring - this.springLength(st);
    const spring = springForce(this.hub, k, x);
    const c = this.stopCompression(st);
    const up = rubberForce(this.stops.up, c.up ?? 0);
    const down = rubberForce(this.stops.down, c.down ?? 0);
    const mrS = this.ratio(travel, rod, this.spring);
    // a stop's hold on the wheel: its compression gained per metre of bump (a droop stop loses
    // compression in bump, so it pulls the wheel down: mrDn is that loss)
    const mrUp = this.stops.up ? this.stopRatio('up', travel, rod) : 0;
    const mrDn = this.stops.down ? -this.stopRatio('down', travel, rod) : 0;
    return { spring, x, up, down, c, mrS, mrUp, mrDn, wheel: spring * mrS + up * mrUp - down * mrDn };
  }

  /**
   * Wheel travel (bump +) where spring and stops hold `load` (N, at the wheel; unless given, what
   * they hold at rest: the corner's sprung load and the measured springExtra), for this ring and
   * spring rate.
   *
   * First a bisection between −0.15 and +0.15 m, where every default setup rests. Drive round 116:
   * when it saw no sign change (every force it tried on the same side of the load as at −0.15 m, so
   * it ran to +0.15 m), the rest is outside that window: deeper in droop when the spring and stops
   * hold more than the load even at −0.15 m (the ring at its max on the i20's front and the Fabia,
   * whose droop stops sit below −0.148 and −0.174 m), higher in bump when they hold less even at
   * +0.15 m. Then it walks on from that end in 2 mm steps until the force crosses the load, and
   * bisects that step; if the links' reach ends first (forces throws), the last travel they reach
   * is the rest: the end where the force is nearest the load. A rest inside the window is found by
   * the same bisection as before, started as on a new axle (searchStart), so it is the same to the
   * last bit as before on a new axle, and no longer depends on what the axle solved before.
   */
  staticTravel(ring, k, rod, load = this.load + this.springExtra) {
    // past the end of what the links can reach, the wheel is held: a bump that far carries
    // anything, a droop that far nothing
    const f = t => {
      try { return this.forces(t, rod, ring, k).wheel - load; } catch { return t > 0 ? 1e12 : -1e12; }
    };
    this.corner.x = this.searchStart.slice(); // the same start every time (searchStart)
    let lo = -0.15, hi = 0.15, flo = f(lo);
    const below = flo > 0; // at −0.15 m the spring and stops already hold more than the load
    for (let i = 0; i < 44; i++) {
      const mid = (lo + hi) / 2, fm = f(mid);
      if ((fm < 0) === (flo < 0)) { lo = mid; flo = fm; } else hi = mid;
    }
    if (hi !== 0.15) return (lo + hi) / 2;
    return this.restBeyond(below ? -0.15 : 0.15, below ? -1 : 1, rod, ring, k, load);
  }

  /**
   * staticTravel outside its window: from travel `from` (m), walk `dir` (−1 droop, +1 bump) in 2 mm
   * steps until the force at the wheel crosses `load`, then bisect that step (44 halvings, as the
   * window's own search). If the links reach no further first (forces throws), the last travel they
   * reach. The walk stops at 1 m of travel either way, far past any car's links. It starts the geometry solver
   * from searchStart too (fix 1): the window's search can leave it at the other end, 300 mm from `from`.
   */
  restBeyond(from, dir, rod, ring, k, load) {
    const f = t => this.forces(t, rod, ring, k).wheel - load;
    this.corner.x = this.searchStart.slice();
    let a = from, fa;
    try { fa = f(a); } catch { return a; }
    for (let i = 1; i <= 500 - Math.round(Math.abs(from) / 0.002); i++) {
      const b = from + dir * i * 0.002;
      let fb;
      try { fb = f(b); } catch { return a; }
      if ((fb < 0) !== (fa < 0)) {
        let lo = a, hi = b, flo = fa;
        for (let n = 0; n < 44; n++) {
          const mid = (lo + hi) / 2, fm = f(mid);
          if ((fm < 0) === (flo < 0)) { lo = mid; flo = fm; } else hi = mid;
        }
        return (lo + hi) / 2;
      }
      a = b; fa = fb;
    }
    return a;
  }

  /** The values a setup gives this axle, with the car's own where the car has no such setting. */
  values(v) {
    return { ring: v.ring ?? this.ring0, k: v.k ?? this.k0, camber: v.camber ?? this.hub.StaticCamber ?? 0, toe: v.toe ?? 0 };
  }

  /**
   * values: { ring, k, camber (deg, the setting), toe (m, the setting) } (a missing one: the
   * car's own), tyreRadius (m) -> every derived measurement of this axle, plus the solved state
   * for the 3D view.
   */
  measure(given, tyreRadius) {
    const values = this.values(given);
    const rod = this.hasToe ? this.rodSign * (values.toe || 0) : 0;
    const deg = r => r * 180 / Math.PI;
    // the toe the setting alone gives, at the design height: what the Toe value means
    const toeSetting = rod ? -deg(this.corner.solve(0, rod).toeIn - this.design.toeIn) : 0;
    const travel = this.staticTravel(values.ring, values.k, rod);
    const F = this.forces(travel, rod, values.ring, values.k);
    const state = this.corner.solve(travel, rod);
    // the wheel rate: the spring's, plus a touching stop's stiffness, at the wheel
    const dt = 1e-4;
    const stiff = this.forces(travel + dt, rod, values.ring, values.k).wheel;
    const soft = this.forces(travel - dt, rod, values.ring, values.k).wheel;
    this.corner.solve(travel, rod);
    const wheelRate = (stiff - soft) / (2 * dt);
    const rate = springRate(this.hub, values.k, F.x) * F.mrS * F.mrS;
    const toeIn = deg(state.toeIn - this.design.toeIn);
    const camberKin = deg(state.camber - this.design.camber);
    const stopInfo = (s, comp, force, mr) => s && {
      asset: s.asset, gap: s.gap, length: s.Length, mount: s.mount, retainer: s.retainer,
      free: -comp, // metres left before it touches; negative = compressed
      freeAtWheel: mr ? -comp / mr : null,
      force, share: force * mr / this.load,
      compression: Math.max(0, comp), compressionShare: Math.max(0, comp) / s.Length,
    };
    return {
      state, travel,
      rideHeight: this.rideRef === null ? null : tyreRadius + this.rideRef - travel,
      motionRatio: F.mrS,
      wheelRate, springRate: rate,
      frequency: Math.sqrt(wheelRate / this.sprungMass) / (2 * Math.PI),
      camber: values.camber + camberKin,
      camberGain: camberKin,
      toeOut: -toeIn, // per wheel, degrees, at this ride height; positive = toe-out
      toeSetting,
      springForce: F.spring,
      bump: stopInfo(this.stops.up, F.c.up ?? -Infinity, F.up, F.mrUp),
      droop: stopInfo(this.stops.down, F.c.down ?? -Infinity, F.down, F.mrDn),
    };
  }
}

/** Along the car, where its axles are in the body's frame (m, z forward from the centre of gravity). */
export function axleZ(car) {
  return { front: car.wheelbase * (1 - car.frontWeight), rear: -car.wheelbase * car.frontWeight };
}

/**
 * Drive round 111: the car's floor's plane, fixed to the body, from the game's body mesh (setups-data `body`):
 * tilted by the body's pitch, `slope` = body.floorSlope (height gained per metre forward, 0 when absent), and
 * touching the lowest point of the mesh's centre strip between the axles: y0 = the least (yCentre - slope z) over
 * the rows [z, yAll, yCentre] of body.underside.profile with a yCentre and z from the rear axle to the front axle
 * (axleZ). Its height in the body's frame at z is y0 + slope z; it spans the body, z from underside.zRear to
 * underside.zFront, x within ± underside.halfWidth. -> { y0, slope, zRear, zFront, halfWidth }. Throws when no row
 * qualifies (every centre value between the axles null, or the axles outside the profile): there is no floor to draw.
 * Drive round 124: no longer drawn nor what ride height measures; it stays for the rake's level (slope: the rake reads
 * this plane through the middle strip between the axles), the body's extent (the brake lights) and the figures' floor
 * (y0). Drive round 129: the floor is the five lanes (floorLanes). A body with no middle-strip value between the axles
 * stops the page here.
 */
export function bodyFloor(body, car) {
  const u = body.underside, slope = body.floorSlope || 0, z = axleZ(car);
  let y0 = Infinity;
  for (const [rz, , yc] of u.profile) {
    if (yc !== null && rz >= z.rear && rz <= z.front) y0 = Math.min(y0, yc - slope * rz);
  }
  if (!Number.isFinite(y0)) throw new Error('bodyFloor: no centre-strip row between the axles');
  return { y0, slope, zRear: u.zRear, zFront: u.zFront, halfWidth: u.halfWidth };
}

/** The floor's (bodyFloor) height in the body's frame at z (m forward). */
export const floorAt = (floor, z) => floor.y0 + floor.slope * z;

/**
 * Drive round 129: the car's floor, five lanes side by side between the wheels, from body.underside (boardHalfWidth b, the
 * room between the tyres' inner faces at the narrower axle; each row's fifth value, the lowest point of the body's surfaces
 * in each lane). Lane k spans -b + k 2b/5 to -b + (k + 1) 2b/5 across the car (x to the left: lane 0 on the car's right, 2
 * the middle, 4 its left). -> five { x, profile: [{ z, y }] }, lane 0 first: x the lane's centre, (k - 2) 0.4 b (the
 * middle lane's exactly 0); profile rear to front, one point per row whose value in that lane is not null, the value as it
 * is (not smoothed: a value high above its neighbours is real shape, a wheel arch or a raised middle). A lane with no value
 * has an empty profile, and nothing draws it or stops on it. The page draws each lane's line, stops the body on each lane's
 * lower hull (floorHull) and on its ride points (rideLanes) and turns a lane red where it touches the ground.
 */
export function floorLanes(body) {
  const u = body.underside, b = u.boardHalfWidth;
  return [0, 1, 2, 3, 4].map(k => ({
    x: (k - 2) * 0.4 * b,
    profile: u.profile.filter(r => r[4][k] !== null).map(r => ({ z: r[0], y: r[4][k] })),
  }));
}

/**
 * The points of a profile (a lane's of floorLanes) on its lower convex hull, rear to front, the first and the last always on it: the
 * only points that can touch flat ground, at any pitch, so the only ones press and lift needs. Points in a straight line
 * with their neighbours are left out. -> [{ z, y }] (the profile's own objects)
 */
export function floorHull(profile) {
  const hull = [];
  for (const p of profile) {
    // drop the last point while it is not below the line from the one before it to p
    while (hull.length >= 2) {
      const a = hull[hull.length - 2], b = hull[hull.length - 1];
      if ((b.z - a.z) * (p.y - a.y) - (b.y - a.y) * (p.z - a.z) > 0) break;
      hull.pop();
    }
    hull.push(p);
  }
  return hull;
}

/**
 * Drive round 122: a profile's (a lane's, rear to front) height in the body's frame at z (m forward): on the straight
 * line between the two points around z; before the first point or after the last, that point's height.
 */
export function floorProfileAt(profile, z) {
  if (z <= profile[0].z) return profile[0].y;
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1], b = profile[i];
    // on a point, its own y: the line through it can differ in the last digit, and the view joins pieces there
    if (z === b.z) return b.y;
    if (z < b.z) return a.y + (b.y - a.y) * (z - a.z) / (b.z - a.z);
  }
  return profile.at(-1).y;
}

/**
 * Drive round 129 fix 1: where ride height is measured from, per lane and axle. For each lane of the floor (floorLanes,
 * lane 0 first) and each axle: the lane's values (each row's, body.underside.profile's fifth), each the least of its row
 * and the rows next to it (a null ignored: on a car with a live rear axle the floor rises right over the axle line and is
 * low again 0.1 m away, and ride height reads the low part), on the straight line between the two around the axle's z
 * (floorProfileAt), over the wheel centre at the design position (the hubs sit at y = BaseY in the body's frame). A lane
 * with no point at or behind the axle, or none at or ahead of it, has no value there. -> { front: [{ x, lane, y }], rear }
 * (m, up +), one entry per lane with a value, lane 0 first: the car's `rideLanes`. The page's ride-height labels read the
 * lanes of their own side and the middle lane, and the page stops the body on these points too (page.js floorPoints).
 */
export function rideLanes(body, car) {
  const rows = body.underside.profile, z = axleZ(car), out = { front: [], rear: [] };
  floorLanes(body).forEach(({ x }, k) => {
    const at = r => r?.[4]?.[k] ?? null, line = [];
    rows.forEach((r, i) => {
      if (at(r) === null) return;
      line.push({ z: r[0], y: Math.min(...[at(rows[i - 1]), at(r), at(rows[i + 1])].filter(y => y !== null)) });
    });
    for (const w of ['front', 'rear']) {
      if (line.length && line[0].z <= z[w] && line.at(-1).z >= z[w]) out[w].push({ x, lane: k, y: floorProfileAt(line, z[w]) - car.baseY[w] });
    }
  });
  return out;
}

/**
 * Drive round 122 (round 129 fix 1: the least of the lanes, rideLanes): where ride height is measured from, at each axle:
 * the lowest lane's height there (how low the body itself reaches, so how far it can drop before its floor touches the
 * ground) over the wheel centre at the design position. Throws when no lane reaches an axle. -> { front, rear } (m, up
 * +), the car's `rideRef`
 */
export function rideRefOfLanes(lanes) {
  const least = w => {
    if (!lanes[w].length) throw new Error(`rideRefOfLanes: no lane reaches the ${w} axle`);
    return Math.min(...lanes[w].map(l => l.y));
  };
  return { front: least('front'), rear: least('rear') };
}

/**
 * The ends of a wheel's travel bar and where its stops start to touch (m, bump +), from the axle's stopTravels():
 * the ends are droopEnd and bumpEnd; a stop that is missing starts 50 mm from `anchor`, an end that is missing is
 * 20 mm beyond its stop. -> { lo (the droop end), hi (the bump end), droop, bump }
 */
export function travelEnds(stops, anchor) {
  const bump = stops.bump ?? anchor + 0.05, droop = stops.droop ?? anchor - 0.05;
  return { lo: stops.droopEnd ?? droop - 0.02, hi: stops.bumpEnd ?? bump + 0.02, droop, bump };
}

/**
 * A travel bar of the panel of values (the main panel's and the suspension chart's, round 102): where the wheel is in its whole travel, from the droop end (0) to the
 * bump end (1). From the axle's stopTravels(), the travel at rest and the travel now (m, bump +). The ends are
 * travelEnds', with a missing stop placed from `anchor`: the wheel now, unless given (round 98: the main panel's
 * standing bars give the travel at rest, so their ends and zones stay put while the wheel moves). Each place is a
 * share of the bar's length, held between 0 and 1: the droop zone from the droop end to where the droop stop
 * touches, the bump zone from where the bump stop touches to the bump end (stops the wrong way round would make
 * the zones cross: they meet half way instead), the mark at rest and the line now. The line is past the mark
 * towards the bump end exactly when the wheel is compressed (now above rest), so long as rest is inside the ends.
 * -> { droopZone: [from, to], bumpZone: [from, to], rest, now }
 */
export function travelBar(stops, rest, now, anchor = now) {
  const { lo, hi, droop, bump } = travelEnds(stops, anchor);
  const at = v => Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  let d = at(droop), b = at(bump);
  if (d > b) d = b = (d + b) / 2;
  return { droopZone: [0, d], bumpZone: [b, 1], rest: at(rest), now: at(now) };
}

/** Round 101: the inverse of travelBar's places, for the suspension chart's tooltip: the travel (m, bump +) at the share
 *  s (0 to 1) of a bar from its droop end, the ends travelEnds' { lo, hi } (the bar's, as drawn). */
export function travelAtShare(ends, s) {
  return ends.lo + s * (ends.hi - ends.lo);
}

/**
 * Round 98: the steps along a travel bar at which stiffnessProfile works the stiffness out (m): 1 mm in the stops'
 * zones, so the start of a stop is a clear step and the rubber's rise is drawn as it is; 5 mm between them, where
 * only the spring and the levers change it, and slowly.
 */
export const STIFFNESS_STEP = { stops: 0.001, free: 0.005 };

/**
 * Round 98: the stiffness at the wheel along a wheel's travel bar, from which the main panel's suspension bars get their
 * two layers' widths (springWidth, stopWidth): d(Axle.forces(t, rod, ring, k).wheel)/dt, with the setup's `s` { ring, k, rod } as Axle.measure takes them for
 * its wheelRate, so it holds the spring (a rising rate included), the levers, and each stop where it touches. On a
 * live axle the other wheel at the same height, as Axle.forces is. `ends`: travelEnds' { lo, hi, droop, bump }. The
 * bar is cut where the stops start to touch (held inside lo..hi; the wrong way round, half way between them, as in
 * travelBar) and each piece into equal steps no longer than STIFFNESS_STEP's, so a stop's start is the end of a
 * step. -> { at: the travels (m), lo first and hi last, rate: the stiffness (N/m) over each step, rate[i] from at[i]
 * to at[i + 1]; spring: the same for the spring alone at the wheel, d(spring x mrS)/dt, no stops: equal to rate where
 * no stop touches; touch: [the index in `at` where the droop stop starts to touch, the bump stop's] (fix 2 of round
 * 98, for stiffnessAt) }. Where forces throws (beyond what the links reach) a step takes the nearest step's that has one
 * (none has: 0). The rubber's force stays put from 70 % to 85 % of its length (rubberForce), so there `rate` falls
 * back to the spring's: the values are the real ones (the drawing holds its width there, heldWidths). Slow, a few
 * hundred Axle.forces: worked out once per setup.
 */
export function stiffnessProfile(axle, s, ends) {
  const { lo, hi } = ends;
  const [d, b] = stopStarts(ends);
  const at = [lo], touch = [];
  for (const [from, to, step] of [[lo, d, STIFFNESS_STEP.stops], [d, b, STIFFNESS_STEP.free], [b, hi, STIFFNESS_STEP.stops]]) {
    const n = Math.ceil((to - from) / step - 1e-9);
    for (let i = 1; i <= n; i++) at.push(i === n ? to : from + (to - from) * i / n);
    touch.push(at.length - 1); // where this piece ends: the droop stop's start, the bump stop's start, hi
  }
  // each travel's force at the wheel, the whole and the spring's alone; null beyond what the links reach
  const f = at.map(t => {
    try {
      const F = axle.forces(t, s.rod, s.ring, s.k);
      return { wheel: F.wheel, spring: F.spring * F.mrS };
    } catch { return null; }
  });
  const rate = new Float64Array(at.length - 1), spring = new Float64Array(at.length - 1);
  const has = [];
  for (let i = 0; i < rate.length; i++) {
    if (f[i] === null || f[i + 1] === null) continue;
    rate[i] = (f[i + 1].wheel - f[i].wheel) / (at[i + 1] - at[i]);
    spring[i] = (f[i + 1].spring - f[i].spring) / (at[i + 1] - at[i]);
    has.push(i);
  }
  // a step without a value takes the nearest step's that has one (`has` is in order, so the nearest only moves on)
  if (has.length) {
    for (let i = 0, j = 0; i < rate.length; i++) {
      while (j + 1 < has.length && Math.abs(has[j + 1] - i) <= Math.abs(has[j] - i)) j++;
      rate[i] = rate[has[j]];
      spring[i] = spring[has[j]];
    }
  }
  return { at: Float64Array.from(at), rate, spring, touch: touch.slice(0, 2) };
}

/**
 * Fix 1 of round 98: the stiffness at the wheel (N/m) at travel t (m, as the profile's `at`), from a stiffnessProfile:
 * its real `rate` (not the drawing's held widths). Each step's rate stands at the step's middle, and between two
 * middles it goes in a straight line from the one to the other; before the first middle the first step's, after the
 * last the last step's. Fix 2: never across a stop's start (the profile's `touch`: the indices in `at` where the droop
 * stop and the bump stop start to touch). The bar is three pieces, on the droop stop (t at its start or below), between
 * the stops, and on the bump stop (t at its start or above), and t takes only its own piece's steps: none of a stop's
 * stiffness before the wheel is on it, all of it from where it touches. A piece without steps (a stop's start held at
 * the bar's end): the nearest one that has some. No `touch`: one piece. -> a number, or null for a t that is not a
 * finite number or a profile without steps
 */
export function stiffnessAt(profile, t) {
  const { at, rate, touch } = profile, n = rate.length;
  if (!n || !Number.isFinite(t)) return null;
  let s = 0, e = n - 1;
  if (touch) {
    const [iD, iB] = touch, pieces = [[0, iD - 1], [iD, iB - 1], [iB, n - 1]];
    const g = t <= at[iD] ? 0 : t >= at[iB] ? 2 : 1;
    // its own piece, else the nearest with steps (from the middle one, the droop side first)
    const order = [[0, 1, 2], [1, 0, 2], [2, 1, 0]][g];
    [s, e] = pieces[order.find(k => pieces[k][1] >= pieces[k][0])];
  }
  const mid = i => (at[i] + at[i + 1]) / 2;
  if (t <= mid(s)) return rate[s];
  if (t >= mid(e)) return rate[e];
  let lo = s, hi = e; // mid(lo) < t < mid(hi)
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (mid(m) <= t) lo = m; else hi = m;
  }
  return rate[lo] + (t - mid(lo)) / (mid(hi) - mid(lo)) * (rate[hi] - rate[lo]);
}

/** Where the droop stop and the bump stop start to touch on a bar (travelEnds' `ends`), held inside its ends; the wrong
 *  way round, half way between them (as in travelBar). -> [droop, bump] (m) */
function stopStarts(ends) {
  const inside = v => Math.max(ends.lo, Math.min(ends.hi, v));
  const d = inside(ends.droop), b = inside(ends.bump);
  return d > b ? [(d + b) / 2, (d + b) / 2] : [d, b];
}

/**
 * Round 98: which of a bar's steps (a stiffnessProfile's `at`) lie in a stop's zone, from its `ends`: 'droop' from the
 * droop end to where the droop stop touches, 'bump' from where the bump stop touches to the bump end, null between.
 * -> one per step
 */
export function stepZones(at, ends) {
  const [d, b] = stopStarts(ends);
  return Array.from({ length: at.length - 1 }, (_, i) => (at[i + 1] <= d + 1e-12 ? 'droop' : at[i] >= b - 1e-12 ? 'bump' : null));
}

/**
 * Round 98: the widths of a suspension bar's outer layer as it is drawn, from the width of each step (`widths`) of a
 * stiffnessProfile (`at`) and the bar's `ends`. Between the stops' starts the widths as they are; in a stop's zone the
 * width never gets narrower towards the bar's end: from where the stop touches it is the largest so far, upwards in the
 * bump zone, downwards in the droop zone. So the last millimetres before the rigid contact, where the rubber's force
 * stays put and the real stiffness falls back to the spring's, are drawn as wide as the rubber got. A rule of the
 * drawing only: the profile keeps the real values. -> a new array of the widths
 */
export function heldWidths(at, widths, ends) {
  const zones = stepZones(at, ends);
  const out = Array.from(widths);
  for (let i = 0, most = -Infinity; i < out.length; i++) if (zones[i] === 'bump') out[i] = most = Math.max(most, out[i]);
  for (let i = out.length - 1, most = -Infinity; i >= 0; i--) if (zones[i] === 'droop') out[i] = most = Math.max(most, out[i]);
  return out;
}

/** Round 98: the shares of a suspension bar's width its two layers take at most: the spring's (inner) and the stops' (outer). */
export const BAR_LAYERS = { spring: 0.4, stops: 0.6 };

/**
 * Round 98: the width of a suspension bar's inner layer, the spring alone at the wheel (a stiffnessProfile's `spring`),
 * as a share of the bar's width: in proportion, from nothing, BAR_LAYERS.spring at `maxSpring` (the stiffest spring
 * anywhere in the four bars), so a spring twice as stiff is twice as wide. Never under 0.03, so it is never invisible.
 */
export function springWidth(spring, maxSpring) {
  if (!(spring > 0) || !(maxSpring > 0)) return 0.03;
  return Math.max(0.03, Math.min(BAR_LAYERS.spring, BAR_LAYERS.spring * spring / maxSpring));
}

/**
 * Round 98: the width of a suspension bar's outer layer, what a stop adds to the spring (`added`: the profile's rate less
 * its spring), as a share of the bar's width, drawn outside the inner layer: in proportion, from nothing, BAR_LAYERS.stops
 * at `maxAdded` (the most any stop of that kind adds in the four bars: bump stops and droop stops each on their own
 * scale), and no more. Nothing added: no width.
 */
export function stopWidth(added, maxAdded) {
  if (!(added > 0) || !(maxAdded > 0)) return 0;
  return Math.min(BAR_LAYERS.stops, BAR_LAYERS.stops * added / maxAdded);
}

/**
 * A weight bar of the panel of values (round 102): the share of the car's weight on the front tyres, the load on the two
 * front tyres over the load on all four. From the corners { w: 'front' | 'rear', side (1: left), tyre (N), airborne };
 * a corner in the air counts 0. Round 98: `mine` tells a corner of the side whose share it is, the front's unless
 * given (leftShare gives the left's). -> a number from 0 to 1, or null when the four loads add up to less than 50 N
 * (the car in the air: no share to speak of) or a load is not a finite number.
 */
export function frontShare(corners, mine = c => c.w === 'front') {
  let front = 0, all = 0;
  for (const c of corners) {
    const load = c.airborne ? 0 : c.tyre;
    if (!Number.isFinite(load)) return null;
    all += load;
    if (mine(c)) front += load;
  }
  return all < 50 ? null : Math.max(0, Math.min(1, front / all));
}

/** Round 98: the share of the car's weight on the left tyres, side 1: frontShare's rule for the other pair of tyres. */
export function leftShare(corners) {
  return frontShare(corners, c => c.side > 0);
}

/** The weight bar's window in a replay (s): its share is the average over this long around the moment shown. */
export const WEIGHT_WINDOW_S = 0.5;

/**
 * The weight bar's share in a replay: the share of the car's weight on the front tyres, averaged over the records
 * within window / 2 seconds of record i (before and after; at the ends of the drive, what exists of it). An average of
 * loads, not of shares: the front tyres' loads summed over those records, over all four tyres' loads summed over the
 * same records. From the drive's columns: t, each record's time (s), and load, each record's four tyre loads (N) in
 * replay.js's WHEELS order, the two front wheels first (front left, front right, rear left, rear right). A load of 0 or
 * less is a wheel in the air and counts 0, as in frontShare. It depends only on the drive, i and the window, nothing
 * carried from one call to the next; a window of 0 gives record i's own share. Round 98: `mine` tells the place k (0 to
 * 3) of a tyre of the side whose share it is, the front's unless given (leftShareAround gives the left's). -> a number
 * from 0 to 1, or null when the loads add up to less than 50 N per record on average or a load in the window is not a
 * finite number.
 */
export function frontShareAround(t, load, i, window, mine = k => k < 2) {
  const half = window / 2 + 1e-9; // 1e-9: the rounding of t
  let a = i, b = i;
  while (a > 0 && t[i] - t[a - 1] <= half) a--;
  while (b < t.length - 1 && t[b + 1] - t[i] <= half) b++;
  let front = 0, all = 0;
  for (let j = a; j <= b; j++) {
    for (let k = 0; k < 4; k++) {
      const v = load[j * 4 + k];
      if (!Number.isFinite(v)) return null;
      if (v <= 0) continue;
      all += v;
      if (mine(k)) front += v;
    }
  }
  return all < 50 * (b - a + 1) ? null : Math.max(0, Math.min(1, front / all));
}

/** Round 98: the left tyres' share in a replay (front left and rear left in WHEELS): frontShareAround's rule for them. */
export function leftShareAround(t, load, i, window) {
  return frontShareAround(t, load, i, window, k => k % 2 === 0);
}
