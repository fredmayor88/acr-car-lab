// Suspension kinematics from the game's own joint list (DA_<Car>_Suspension_Front/_Rear).
//
// Coordinates are the game's: metres, relative to the wheel centre at the design position,
// x inboard, y up, z forward. Each moving part (the hub, plus every named body such as a
// lower arm or a strut) has a pose: a rotation about the wheel-centre origin and a translation.
// The car body is fixed. The joints, as the game defines them:
//
//   type 1  rod        fixed distance between a point on Body_1 and one on Body_2
//   type 2  hinge      the two axis points coincide on both bodies
//   type 3  fixed      the two bodies move as one (a hub on a live axle)
//   type 4  prismatic  same rotation; Body_2's point stays on Body_1's axis line
//   type 5  ball       the points coincide
//
// An empty Body_1 is the car, an empty Body_2 the hub. Fixing the hub's vertical travel
// leaves as many equations as unknowns; a damped Gauss-Newton (Levenberg-Marquardt) with a
// numeric Jacobian solves it in a handful of iterations.
//
// A live axle (a body flagged IsAxle) reaches across the car to the other wheel: its centre sits
// at half its width from this wheel. Its links marked symmetrical exist on both sides, so they
// are mirrored about the car's centre line here; the others (a Panhard rod, a single top link)
// exist once. The other wheel's height is a second input: the same as this one's unless given.

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = a => Math.sqrt(dot(a, a));

/** Rotation matrix of a rotation vector (Rodrigues). */
export function rotation(rv) {
  const th = len(rv);
  if (th < 1e-12) return [[1, -rv[2], rv[1]], [rv[2], 1, -rv[0]], [-rv[1], rv[0], 1]];
  const [x, y, z] = scale(rv, 1 / th);
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c;
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C],
  ];
}
const mul = (R, p) => [dot(R[0], p), dot(R[1], p), dot(R[2], p)];
/** A direction fixed to a part, as it points now. */
export const turn = (pose, v) => mul(pose.R, v);
const IDENTITY = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
export const place = (pose, p) => add(mul(pose.R, p), pose.t);

/** Solve A x = b (small dense system, partial pivoting). */
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-18;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-18));
}

export class Corner {
  /** `susp` is a decoded CustomSuspension asset. */
  constructor(susp) {
    this.susp = susp;
    this.bodies = ['hub', ...(susp.Bodies || []).map(b => b.Name)];
    this.joints = (susp.Joints || []).map(j => ({
      name: j.Name, type: j.Type,
      a: j.Body_1 || 'car', b: j.Body_2 || 'hub',
      pin: j.Attachment_Inside, pout: j.Attachment_Outside,
      steer: !!j.IsSteeringRod,
      length: len(sub(j.Attachment_Inside, j.Attachment_Outside)),
    }));
    const known = new Set(['car', ...this.bodies]);
    for (const j of this.joints) {
      if (![1, 2, 3, 4, 5].includes(j.type)) throw new Error(`joint ${j.name}: type ${j.type} is not modelled`);
      if (!known.has(j.a) || !known.has(j.b)) throw new Error(`joint ${j.name}: unknown body`);
    }
    // a live axle: the other wheel's centre on it, and its symmetrical links on the other side
    const axle = (susp.Bodies || []).find(b => b.IsAxle);
    this.axle = axle ? { name: axle.Name, width: 2 * axle.Position[0] } : null;
    if (this.axle) {
      const W = this.axle.width, flip = p => [W - p[0], p[1], p[2]];
      const sym = new Set((susp.Joints || []).filter(j => j.IsSymmetrical).map(j => j.Name));
      for (const j of [...this.joints]) {
        if (!sym.has(j.name) || j.a === 'hub' || j.b === 'hub' || ![j.a, j.b].includes(this.axle.name)) continue;
        this.joints.push({ ...j, name: `${j.name} (other side)`, pin: flip(j.pin), pout: flip(j.pout), steer: false, mirrored: true });
      }
    }
    this.x = new Array(6 * this.bodies.length).fill(0);
  }

  poses(x) {
    const out = { car: IDENTITY };
    this.bodies.forEach((name, i) => {
      const k = 6 * i;
      out[name] = { R: rotation([x[k], x[k + 1], x[k + 2]]), t: [x[k + 3], x[k + 4], x[k + 5]] };
    });
    return out;
  }

  residuals(x, travel, rodDelta, travelOther) {
    const P = this.poses(x);
    const r = [];
    for (const j of this.joints) {
      const A = P[j.a], B = P[j.b];
      if (j.type === 1) {
        r.push(len(sub(place(A, j.pin), place(B, j.pout))) - (j.length + (j.steer ? rodDelta : 0)));
      } else if (j.type === 5) {
        r.push(...sub(place(A, j.pin), place(B, j.pout)));
      } else if (j.type === 2) {
        r.push(...sub(place(B, j.pin), place(A, j.pin)), ...sub(place(B, j.pout), place(A, j.pout)));
      } else if (j.type === 3) {
        // one rigid part: same rotation, same translation (every part starts at the same pose)
        const M = A.R.map((_, i) => [0, 1, 2].map(k => dot([A.R[0][i], A.R[1][i], A.R[2][i]],
          [B.R[0][k], B.R[1][k], B.R[2][k]])));
        r.push((M[2][1] - M[1][2]) / 2, (M[0][2] - M[2][0]) / 2, (M[1][0] - M[0][1]) / 2, ...sub(B.t, A.t));
      } else if (j.type === 4) {
        const M = A.R.map((_, i) => [0, 1, 2].map(k => dot([A.R[0][i], A.R[1][i], A.R[2][i]],
          [B.R[0][k], B.R[1][k], B.R[2][k]])));
        r.push((M[2][1] - M[1][2]) / 2, (M[0][2] - M[2][0]) / 2, (M[1][0] - M[0][1]) / 2);
        const a0 = place(A, j.pin);
        const d = sub(place(A, j.pout), a0);
        const dn = scale(d, 1 / len(d));
        const e = sub(place(B, j.pout), a0);
        r.push(...sub(e, scale(dn, dot(e, dn))));
      }
    }
    r.push(x[4] - travel); // the hub's translation is the wheel centre's: fix its height
    // the other wheel's centre, a point on the live axle
    if (this.axle) r.push(place(P[this.axle.name], [this.axle.width, 0, 0])[1] - (travelOther ?? travel));
    return r;
  }

  /** Pose of every part with the wheel `travel` metres up from design (bump +) and the
   *  steering rod `rodDelta` metres longer; on a live axle, the other wheel `travelOther` up
   *  (the same, unless given). Starts from the last solution. */
  solve(travel = 0, rodDelta = 0, travelOther = travel) {
    let x = this.x.slice();
    let lambda = 1e-3;
    let r = this.residuals(x, travel, rodDelta, travelOther);
    let cost = dot2(r);
    for (let it = 0; it < 60 && cost > 1e-26; it++) {
      const J = jacobian(xx => this.residuals(xx, travel, rodDelta, travelOther), x, r);
      const n = x.length;
      const JTJ = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, k) =>
        J.reduce((s, row) => s + row[i] * row[k], 0)));
      const JTr = Array.from({ length: n }, (_, i) => J.reduce((s, row, m) => s + row[i] * r[m], 0));
      for (;;) {
        const A = JTJ.map((row, i) => row.map((v, k) => (i === k ? v * (1 + lambda) + 1e-12 : v)));
        const step = solveLinear(A, JTr.map(v => -v));
        const xn = x.map((v, i) => v + step[i]);
        const rn = this.residuals(xn, travel, rodDelta, travelOther);
        const cn = dot2(rn);
        if (cn < cost) {
          x = xn; r = rn; cost = cn; lambda = Math.max(lambda / 10, 1e-12);
          break;
        }
        lambda *= 10;
        if (lambda > 1e12) { it = Infinity; break; }
      }
    }
    if (cost > 1e-16) throw new Error(`${this.susp.Joints?.[0]?.Name ?? 'suspension'}: no solution (residual ${Math.sqrt(cost).toExponential(1)})`);
    this.x = x;
    return this.state(x);
  }

  state(x) {
    const P = this.poses(x);
    const hub = P.hub;
    const heading = mul(hub.R, [0, 0, 1]); // the wheel's forward direction
    const up = mul(hub.R, [0, 1, 0]);
    return {
      poses: P,
      // toe-in positive: the front of the wheel turned inboard (+x)
      toeIn: Math.atan2(heading[0], heading[2]),
      // camber negative when the top of the wheel leans inboard
      camber: -Math.atan2(up[0], up[1]),
      centre: hub.t,
    };
  }

  /** Where a point fixed to `body` (car, hub or a named body) is in this state. */
  static at(state, body, p) { return place(state.poses[body || 'car'], p); }
}

const dot2 = r => r.reduce((s, v) => s + v * v, 0);

function jacobian(f, x, r0) {
  const h = 1e-7;
  const cols = x.map((_, i) => {
    const xp = x.slice(); xp[i] += h;
    const xm = x.slice(); xm[i] -= h;
    const rp = f(xp), rm = f(xm);
    return rp.map((v, k) => (v - rm[k]) / (2 * h));
  });
  return r0.map((_, m) => cols.map(c => c[m]));
}
