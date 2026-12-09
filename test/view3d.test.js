// The Setups tab's 3D view (js/setups/view3d.js) drawing a moment of a recorded drive: a rigid pose
// for the whole car, steered front hubs and the ground the wheels ran on. buildScene is pure; the
// scene here is the Stratos at rest on its default tarmac setup, built the way the page builds it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Axle } from '../js/setups/derived.js';
import { Corner, rotation } from '../js/setups/kinematics.js';
import { View3D, boxSegs, buildScene, crewSegs, layout, travelLabel, accelLabel, pedalCorners, pedalBars,
  ORBIT_KEYS, KEY_TURN, KEY_ZOOM, KEY_TAP_TURN, KEY_TAP_ZOOM, orbitKeys, PART_ICONS, partIcons, backdropColour, bumpPoint, bumpSegs, bumpIcons } from '../js/setups/view3d.js';

const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

/** The Stratos as the page shows it at rest (useGame and compute in page.js). */
function stratosScene() {
  const data = json('setups-data/lancia-stratos.json');
  const game = json('setups-data/lancia-stratos.game.json').car;
  const body = data.body;
  const wb = game.wheelbase, zAt = { front: wb * (1 - game.frontWeight), rear: -wb * game.frontWeight };
  const slope = body.floorSlope || 0;
  const floor0 = Math.min(...body.boxes.map(b => b.centre[1] - b.half[1] - slope * b.centre[2]));
  const tyre0 = Object.values(game.compounds)[0];
  const clear = w => floor0 + slope * zAt[w] - (game.baseY[w] - tyre0[w].tyre.radius);
  const hasFloor = Math.min(clear('front'), clear('rear')) > 0.04;
  game.floor = hasFloor ? { y0: floor0, slope } : null;
  game.rideRef = body.pickup ? { front: body.pickup.front[1] - game.baseY.front, rear: body.pickup.rear[1] - game.baseY.rear } : null;
  game.boxes = body.boxes;
  game.crew = { driverEye: body.driverEye, coDriverEye: body.coDriverEye, fuelTank: body.fuelTank, engine: body.engine, gearbox: body.gearbox,
    floorY: hasFloor ? floor0 : null };
  const v = data.setups.find(s => s.surface === 'Tarmac').values;
  const comp = game.compounds[data.defaultCompound.Tarmac];
  const axles = {};
  for (const w of ['front', 'rear']) {
    const W = w[0].toUpperCase() + w.slice(1);
    const axle = new Axle(game, w);
    const given = { ring: v[`Suspensions.${W}.AdjusterRing`], k: v[`Suspensions.${W}.SpringStiffness`], camber: v[`Wheels.${W}.Camber`], toe: v[`Wheels.${W}.Toe`] };
    axle.setDefault(given);
    const tyre = comp[w].tyre;
    const stiffness = tyre.stiffnessDeflated + (tyre.stiffnessPerPsi || 0) * (v[`Wheels.${W}.TyrePressure`] ?? tyre.pressureIdeal ?? 25);
    const loadedRadius = tyre.radius - (axle.load + (axle.hub.Mass || 0) * 9.81) / stiffness;
    axles[w] = { axle, m: axle.measure(given, loadedRadius), tyre, disc: game.discs[v[`Brakes.${W}.Disc`]] ?? null, loadedRadius };
  }
  return { car: game, axles };
}
const scene = stratosScene();

const IDENTITY = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
const apply = (pose, p) => [0, 1, 2].map(r => pose.R[r][0] * p[0] + pose.R[r][1] * p[1] + pose.R[r][2] * p[2] + pose.t[r]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const unit = a => { const l = Math.hypot(...a); return a.map(x => x / l); };
const mul = (R, p) => [0, 1, 2].map(r => R[r][0] * p[0] + R[r][1] * p[1] + R[r][2] * p[2]);
function near(a, b, tol, what) {
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(a[k] - b[k]) <= tol, `${what}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
}
const samePoints = (got, want, tol, what) => {
  assert.equal(got.length, want.length, `${what}: count`);
  got.forEach((s, i) => { near(s.a, want[i].a, tol, `${what} ${i} a`); near(s.b, want[i].b, tol, `${what} ${i} b`); });
};

/**
 * Each wheel's frame from its outer tyre ring (28 segments from its foremost point, then the inner
 * ring): FL, FR, RL, RR. Its centre, its forward and its up direction.
 */
function wheels(segs) {
  const rings = segs.filter(s => s.kind === 'tyre' && s.width === 1.4);
  assert.equal(rings.length, 8 * 28);
  return [0, 1, 2, 3].map(w => {
    const outer = rings.slice(56 * w, 56 * w + 28), inner = rings.slice(56 * w + 28, 56 * w + 56);
    const co = mid(outer[0].a, outer[14].a), ci = mid(inner[0].a, inner[14].a);
    return { centre: mid(co, ci), fwd: unit(sub(outer[0].a, outer[14].a)), up: unit(sub(outer[7].a, co)), segs: [...outer, ...inner] };
  });
}

/** The steering axis of a front corner in the view's frame at rest: from SteerRefBottom to SteerRefUpper on the hub. */
function steeringAxis(sc, side) {
  const L = layout(sc), ax = sc.axles.front, susp = sc.car.suspension.front;
  const half = sc.car.track.front / 2, yc = L.bodyY(L.zf);
  const W = p => [side * (half - p[0]), yc + p[1], L.zf + p[2]];
  const st = ax.m.state;
  const from = W(Corner.at(st, 'hub', susp.SteerRefBottom)), to = W(Corner.at(st, 'hub', susp.SteerRefUpper));
  return { from, n: unit(sub(to, from)) };
}
/** A point turned by `angle` about the axis (right-handed in the view's frame: x left, y up, z forward). */
const turnAbout = (axis, angle, p) => {
  const R = rotation(axis.n.map(x => x * angle));
  const d = mul(R, sub(p, axis.from));
  return [axis.from[0] + d[0], axis.from[1] + d[1], axis.from[2] + d[2]];
};

// Sampled from the code at commit 4f07302, before the pose, the steering and the ground: the
// Stratos at rest, k = 1; 20 segments at index round(i * (count - 1) / 19): [index, kind, width, a, b].
const BEFORE = {
  count: 1426,
  samples: [[0,"link",1.4,[0.39149998903274535,0.2975080815558775,1.3743400382137299],[0.5915254077384755,0.3111064081237205,1.396860415345377]],[75,"stop",1.3,[0.4483646037467086,0.31382386161987597,1.2640071160842659],[0.4419979810506171,0.308679448590301,1.2585371321719914]],[150,"spring",1.2,[0.44945584181455434,0.3075591346064602,1.251215505242056],[0.46012656874231717,0.3131752621364368,1.2606506650215972]],[225,"tyre",1.4,[0.8404483483908016,0.00200354738605657,1.347766938688224],[0.839641454313016,0.02388092950242615,1.4103301969112172]],[300,"disc",1.6,[0.6381340410788567,0.37786893125529375,1.3762659528042063],[0.6373667074423615,0.3990705190453168,1.348617070985209]],[375,"stop",1.3,[-0.37152762417008106,0.34816441365157574,1.2818420822777397],[-0.37273270116987073,0.34913756828264264,1.2740575786873198]],[450,"spring",1.2,[-0.3544992028781523,0.37813781423301035,1.2512077499169094],[-0.346766009424728,0.3688840916229733,1.2606414066063234]],[525,"spring",1.2,[-0.464709493428274,0.2417279987307412,1.3124826342642495],[-0.47765341236181547,0.24918040110817707,1.315850749926161]],[600,"tyre",1.4,[-0.603627112271085,0,1.2159952809132994],[-0.603886213316289,0,1.2818615220733907]],[675,"disc",1.6,[-0.6089053369394467,0.4113796320876536,1.3164146958371798],[-0.6087455562898222,0.4159255221381404,1.2818623276786656]],[750,"chassis",1.4,[0.5519007374728954,0.6607766502954442,-0.8749665787575798],[0.5589557430656752,0.6616617073763598,-0.8856078984062451]],[825,"spring",1.2,[0.5143974022494662,0.6548798718153961,-0.8675272575335082],[0.5031448736312583,0.6495357283595511,-0.8769615514195251]],[900,"tyre",1.4,[0.8787265657366801,0.3557169977587999,-0.6095826192753926],[0.876648878850767,0.4182458817732807,-0.6314744918975104]],[975,"chassis",1,[0.8745870014534405,0.480282058124912,-0.8981612755037481],[0.8748024490576741,0.47379450824495206,-0.9474663040902032]],[1050,"stop",1.3,[-0.5229371111916358,0.7828938031906701,-0.9214707694313964],[-0.5310590819807063,0.7839126933551701,-0.9160013044385509]],[1125,"stop",1.3,[-0.5620031209633927,0.5811877750035115,-0.8885046664535214],[-0.5565761935843312,0.5805069618643457,-0.8803190359545481]],[1200,"spring",1.2,[-0.5572713572963038,0.5501475124289416,-0.8675273680742587],[-0.5694952656944732,0.5477484726824554,-0.8769616588518383]],[1275,"tyre",1.4,[-0.5639003077859521,0.34525631890018654,-0.6095818969789211],[-0.5618226209000391,0.40778520291466736,-0.6314737696010388]],[1350,"disc",1.6,[-0.651321768567149,0.34904537568312854,-1.0137751502392802],[-0.6523909739834335,0.3168654782026016,-1.02711185858464]],[1425,"grid",0.6,[-1.5,0,2.4],[1.5,0,2.4]]],
  // the crew and the collision boxes, sampled the same way, 5 each (drive round 82: the crew's list
  // ends with the engine's and the gearbox's boxes, 12 edges each, after the samples: 102 + 24)
  crew: { count: 126, samples: [[0,[0.34903,0.914781843290403,-0.09269],[0.34141795325112867,0.953050186526912,-0.09269]],[27,[0.24903,0.822374784500008,-0.13095834323650904],[0.24903,0.814781843290403,-0.09269000000000001]],[48,[-0.210761656763491,1.0071697965415316,-0.09269],[-0.24903,1.014781843290403,-0.09269]],[80,[-0.05903,0.6747468956643616,-0.16269],[-0.12903,0.21529200789427305,-0.31269]],[101,[0.3,0.7300026666217672,-0.732],[0.3,0.7302273299320332,-0.28200000000000003]]] },
  box: { count: 36, samples: [[0,[-0.83728,0.09477176255546732,-1.35474],[-0.83728,0.09590686144929073,0.91886]],[9,[0.83728,0.09477176255546732,-1.35474],[0.83728,1.2554517625554673,-1.35474]],[18,[-0.84604,0.8801968664418087,0.91887],[0.84604,0.8801968664418087,0.91887]],[26,[-0.79529,0.21781207171174033,-1.91496],[0.79529,0.21781207171174033,-1.91496]],[35,[0.79529,0.8483120717117403,-1.91496],[0.79529,0.8485917625554673,-1.3547399999999998]]] },
};

test('without the new fields the segments are exactly as before', () => {
  const segs = buildScene(scene);
  assert.equal(segs.length, BEFORE.count);
  for (const [i, kind, width, a, b] of BEFORE.samples) {
    assert.equal(segs[i].kind, kind, `segment ${i}`);
    assert.equal(segs[i].width, width, `segment ${i}`);
    near(segs[i].a, a, 1e-9, `segment ${i} a`);
    near(segs[i].b, b, 1e-9, `segment ${i} b`);
  }
  for (const [list, want] of [[crewSegs(scene), BEFORE.crew], [boxSegs(scene), BEFORE.box]]) {
    assert.equal(list.length, want.count);
    for (const [i, a, b] of want.samples) { near(list[i].a, a, 1e-9, `${i} a`); near(list[i].b, b, 1e-9, `${i} b`); }
  }
});

test('pose identity moves nothing but drops the grid and ride-height markers', () => {
  const plain = buildScene(scene);
  const posed = buildScene({ ...scene, pose: IDENTITY });
  assert.ok(plain.some(s => s.kind === 'grid') && plain.some(s => s.kind === 'mark'));
  assert.ok(!posed.some(s => s.kind === 'grid' || s.kind === 'mark'));
  const kept = plain.filter(s => s.kind !== 'grid' && s.kind !== 'mark');
  assert.equal(posed.length, kept.length);
  posed.forEach((s, i) => {
    assert.equal(s.kind, kept[i].kind); assert.equal(s.width, kept[i].width);
    // the tyres are no longer flattened at y = 0: the same points, above the ground
    const flat = p => (s.kind === 'tyre' ? [p[0], Math.max(0, p[1]), p[2]] : p);
    near(flat(s.a), kept[i].a, 1e-12, `${i} a`); near(flat(s.b), kept[i].b, 1e-12, `${i} b`);
  });
  samePoints(crewSegs({ ...scene, pose: IDENTITY }), crewSegs(scene), 1e-12, 'crew');
  samePoints(boxSegs({ ...scene, pose: IDENTITY }), boxSegs(scene), 1e-12, 'boxes');
});

test('pose with t = [0, 0.1, 0] lifts every car segment by 0.1', () => {
  const lift = { R: IDENTITY.R, t: [0, 0.1, 0] };
  const up = p => [p[0], p[1] + 0.1, p[2]];
  // with a pose the body's own small press-and-lift angles are not used
  const body = { y: 0.03, p: 0.02, r: -0.01 };
  const at = sc => ({ ...scene, ...sc });
  const want = buildScene(at({ pose: IDENTITY })).map(s => ({ a: up(s.a), b: up(s.b) }));
  samePoints(buildScene(at({ pose: lift, body })), want, 1e-12, 'scene');
  samePoints(crewSegs(at({ pose: lift, body })), crewSegs(at({ pose: IDENTITY })).map(s => ({ a: up(s.a), b: up(s.b) })), 1e-12, 'crew');
  samePoints(boxSegs(at({ pose: lift, body })), boxSegs(at({ pose: IDENTITY })).map(s => ({ a: up(s.a), b: up(s.b) })), 1e-12, 'boxes');
});

test('pose rolled 0.2 rad: the left wheel centre is lower than the right by about track × sin 0.2', () => {
  // roll left side down positive: a rotation about z by -0.2
  const c = Math.cos(0.2), s = Math.sin(0.2);
  const roll = { R: [[c, s, 0], [-s, c, 0], [0, 0, 1]], t: [0, 0, 0] };
  const segs = buildScene({ ...scene, pose: roll });
  const [fl, fr, rl, rr] = wheels(segs);
  for (const [left, right, which] of [[fl, fr, 'front'], [rl, rr, 'rear']]) {
    const drop = right.centre[1] - left.centre[1];
    assert.ok(Math.abs(drop - scene.car.track[which] * Math.sin(0.2)) < 0.01, `${which}: ${drop}`);
  }
  // and every car point is the rest point rotated
  samePoints(segs, buildScene({ ...scene, pose: IDENTITY }).map(q => ({ a: apply(roll, q.a), b: apply(roll, q.b) })), 1e-12, 'rolled');
});

test('with a pose a tyre below y = 0 is not flattened', () => {
  // at rest the tyre is squashed: its unloaded radius reaches below the ground
  const low = list => Math.min(...list.filter(s => s.kind === 'tyre').flatMap(s => [s.a[1], s.b[1]]));
  assert.equal(low(buildScene(scene)), 0);
  const squash = scene.axles.front.tyre.radius - scene.axles.front.loadedRadius;
  assert.ok(squash > 0.002);
  assert.ok(low(buildScene({ ...scene, pose: IDENTITY })) < -squash / 2);
});

/** The tyre segments by wheel (FL, FR, RL, RR): each wheel draws 28 + 28 ring segments and 14 across. */
function tyresByWheel(segs) {
  const tyres = segs.filter(s => s.kind === 'tyre');
  assert.equal(tyres.length, 4 * 70);
  return [0, 1, 2, 3].map(w => tyres.slice(70 * w, 70 * w + 70));
}

test('with a pose and a ground height for a wheel, that wheel\'s tyre is flattened at it after the pose has placed it', () => {
  // the pose lifts the car by 0.1; the rear left's ground is 12 mm above the lifted, round tyre's
  // lowest point, so the round tyre reaches below it
  const lift = { R: IDENTITY.R, t: [0, 0.1, 0] };
  const round = buildScene({ ...scene, pose: lift });
  const lowRL = Math.min(...tyresByWheel(round)[2].flatMap(s => [s.a[1], s.b[1]]));
  const h = lowRL + 0.012;
  const flat = buildScene({ ...scene, pose: lift, under: { rear: { 1: h } } });
  assert.equal(flat.length, round.length);
  const [before, after] = [tyresByWheel(round), tyresByWheel(flat)];
  // the rear left: every point raised to h where it was below, and nothing else moved
  const clamp = p => [p[0], Math.max(h, p[1]), p[2]];
  after[2].forEach((s, i) => { near(s.a, clamp(before[2][i].a), 1e-12, `RL ${i} a`); near(s.b, clamp(before[2][i].b), 1e-12, `RL ${i} b`); });
  const ys = after[2].flatMap(s => [s.a[1], s.b[1]]);
  assert.ok(ys.every(y => y >= h - 1e-12), 'no point below the ground');
  assert.ok(new Set(after[2].flatMap(s => [s.a, s.b].filter(p => p[1] === h).map(p => p.join()))).size >= 2, 'flattened: at least two points at the ground');
  // the wheels without a height keep their round tyres
  for (const w of [0, 1, 3]) samePoints(after[w], before[w], 0, `wheel ${w}`);
  // and nothing but the tyre changes
  samePoints(flat.filter(s => s.kind !== 'tyre'), round.filter(s => s.kind !== 'tyre'), 0, 'the rest');
});

test('a wheel in the air (no height, or null) keeps its round tyre with a pose', () => {
  const round = buildScene({ ...scene, pose: IDENTITY });
  const under = { front: { 1: null, [-1]: undefined }, rear: {} };
  samePoints(buildScene({ ...scene, pose: IDENTITY, under }), round, 0, 'no heights');
});

test('without a pose the ground heights change nothing', () => {
  const under = { front: { 1: 0.05, [-1]: 0.05 }, rear: { 1: 0.05, [-1]: 0.05 } };
  samePoints(buildScene({ ...scene, under }), buildScene(scene), 0, 'no pose');
});

test('the ground height under each wheel is documented next to the pose', () => {
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const doc = src.slice(src.indexOf('The scene as line segments'), src.indexOf('export function buildScene'));
  assert.match(doc, /scene\.under/);
});

test('the page hands over the ground height of a loaded wheel and none for a wheel in the air', () => {
  const src = readFileSync(new URL('../js/setups/page.js', import.meta.url), 'utf8');
  const draw = src.slice(src.indexOf('function drawMoment('), src.indexOf('\n}\n', src.indexOf('function drawMoment(')));
  assert.match(draw, /wh\.airborne \? null : wh\.ground\[1\]/);
  assert.match(draw, /const scene = \{[^}]*\bunder\b/);
});

test('steer 0.3 rad on the front left turns that wheel\'s forward by 0.3 about the steering axis and leaves the other three alone; the steering rod ends on the turned hub point', () => {
  const before = buildScene({ ...scene, pose: IDENTITY });
  const after = buildScene({ ...scene, pose: IDENTITY, steer: { front: { 1: 0.3, [-1]: 0 } } });
  const w0 = wheels(before), w1 = wheels(after);
  const axis = steeringAxis(scene, 1);
  const R = rotation(axis.n.map(x => x * 0.3));
  near(w1[0].fwd, mul(R, w0[0].fwd), 1e-9, 'forward');
  near(w1[0].up, mul(R, w0[0].up), 1e-9, 'up');
  near(w1[0].centre, turnAbout(axis, 0.3, w0[0].centre), 1e-9, 'centre');
  // positive turns the front of the wheel to the car's left (+x)
  assert.ok(w1[0].fwd[0] - w0[0].fwd[0] > 0.25, 'to the left');
  for (const w of [1, 2, 3]) samePoints(w1[w].segs, w0[w].segs, 0, `wheel ${w}`);
  // the steering rod: its body end stays, its hub end is turned with the hub. The rods in order:
  // front left, front right, and the rear's toe rods
  const rod = list => list.filter(s => s.kind === 'link' && s.width === 1.4);
  const [r0, r1] = [rod(before), rod(after)];
  assert.equal(r1.length, 4);
  near(r1[0].a, r0[0].a, 0, 'rod body end');
  near(r1[0].b, turnAbout(axis, 0.3, r0[0].b), 1e-9, 'rod hub end');
  assert.ok(Math.hypot(...sub(r1[0].b, r0[0].b)) > 0.01);
  samePoints(r1.slice(1), r0.slice(1), 0, 'the other rods');
});

test('steer on the front right also turns its front to the car\'s left', () => {
  const before = wheels(buildScene(scene)), after = wheels(buildScene({ ...scene, steer: { front: { [-1]: 0.3 } } }));
  const axis = steeringAxis(scene, -1);
  assert.ok(axis.n[1] > 0.9);
  near(after[1].fwd, mul(rotation(axis.n.map(x => x * 0.3)), before[1].fwd), 1e-9, 'forward');
  assert.ok(after[1].fwd[0] - before[1].fwd[0] > 0.25);
  samePoints(after[0].segs, before[0].segs, 0, 'the left wheel');
});

test('ground lines, one per side, come out as given, not moved by the pose', () => {
  const line = (x, y0) => Array.from({ length: 9 }, (_, i) => [x, y0 + 0.01 * i, -4 + i]);
  const lines = [line(0.7, 0.01), line(-0.7, -0.02)];
  const cross = [[[0.7, 0.01, 0], [-0.7, -0.02, 0]], [[0.7, 0.015, 0.5], [-0.7, -0.015, 0.5]]];
  const copy = JSON.parse(JSON.stringify({ lines, cross }));
  const c = Math.cos(0.2), s = Math.sin(0.2);
  const pose = { R: [[c, s, 0], [-s, c, 0], [0, 0, 1]], t: [0.1, 0.2, 0.3] };
  const segs = buildScene({ ...scene, pose, ground: { lines, cross } });
  const ground = segs.filter(s => s.kind === 'ground');
  assert.equal(ground.length, 16, 'both lines drawn');
  assert.deepEqual(ground, lines.flatMap(pts => pts.slice(1).map((b, i) => ({ a: pts[i], b, kind: 'ground', width: 1.4 }))));
  assert.deepEqual(segs.filter(s => s.kind === 'grid'), cross.map(([a, b]) => ({ a, b, kind: 'grid', width: 0.6 })));
  assert.deepEqual({ lines, cross }, copy, 'the given lines are not changed');
  // the scene's doc comment says what it takes
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const doc = src.slice(src.indexOf('The scene as line segments'), src.indexOf('export function buildScene'));
  assert.match(doc, /scene\.ground \{ lines: \[left, right\]/);
});

test('the view keeps where it looks while a pose is drawn', () => {
  globalThis.window ??= {};
  globalThis.ResizeObserver ??= class { observe() {} };
  const canvas = { getContext: () => ({}), addEventListener() {}, clientWidth: 0, clientHeight: 0 };
  const view = new View3D(canvas);
  view.set(scene);
  const L = layout(scene);
  assert.deepEqual(view.target, [0, 0.3, (L.zf + L.zr) / 2]);
  view.target = [1, 2, 3];
  view.set({ ...scene, pose: IDENTITY });
  assert.deepEqual(view.target, [1, 2, 3]);
  view.set(scene);
  assert.deepEqual(view.target, [0, 0.3, (L.zf + L.zr) / 2]);
});

test('the wireframe opens at distance 5.6, and 3D, Front and Side return to it (Top 12)', () => {
  globalThis.window ??= {};
  globalThis.ResizeObserver ??= class { observe() {} };
  const canvas = { getContext: () => ({}), addEventListener() {}, clientWidth: 0, clientHeight: 0 };
  const view = new View3D(canvas);
  view.draw = () => {};
  assert.equal(view.cam.dist, 5.6);
  for (const [name, dist] of [['three', 5.6], ['front', 5.6], ['side', 5.6], ['top', 12], ['three', 5.6]]) {
    view.zoom(2);
    view.setView(name);
    assert.equal(view.cam.dist, dist, name);
  }
});

test('the direction of travel: an arrow on the ground from the middle of the car, with a pose only', () => {
  const dir = [Math.sin(0.4), 0, Math.cos(0.4)];
  const c = Math.cos(0.2), s = Math.sin(0.2);
  const pose = { R: [[c, s, 0], [-s, c, 0], [0, 0, 1]], t: [0.1, 0.2, 0.3] };
  const close = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
  const arrow = buildScene({ ...scene, pose, travel: { dir } }).filter(x => x.kind === 'travel');
  assert.equal(arrow.length, 3, 'a shaft and two strokes');
  for (const x of arrow) { assert.equal(x.width, 2); assert.equal(x.a[1], 0); assert.equal(x.b[1], 0); }
  const tip = dir.map(v => 1.5 * v);
  near(arrow[0].a, [0, 0, 0], 1e-12, 'shaft from the origin, not moved by the pose');
  near(arrow[0].b, tip, 1e-12, 'shaft 1.5 m along dir');
  const side = [];
  for (const head of arrow.slice(1)) {
    near(head.a, tip, 1e-12, 'stroke from the tip');
    const d = [0, 1, 2].map(q => head.b[q] - head.a[q]);
    close(Math.hypot(...d), 0.25, 1e-12, 'stroke 0.25 m');
    close(Math.acos(-(d[0] * dir[0] + d[2] * dir[2]) / 0.25) * 180 / Math.PI, 25, 1e-9, 'stroke 25 degrees off the shaft');
    side.push(Math.sign(d[0] * dir[2] - d[2] * dir[0]));
  }
  assert.deepEqual(side.sort(), [-1, 1], 'one stroke each side');
  // none without it, with null, or without a pose
  assert.equal(buildScene({ ...scene, pose }).filter(x => x.kind === 'travel').length, 0);
  assert.equal(buildScene({ ...scene, pose, travel: null }).filter(x => x.kind === 'travel').length, 0);
  assert.equal(buildScene({ ...scene, travel: { dir } }).filter(x => x.kind === 'travel').length, 0);
  // documented next to scene.ground, drawn in the accent colour
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const doc = src.slice(src.indexOf('The scene as line segments'), src.indexOf('export function buildScene'));
  assert.match(doc, /scene\.travel \{ dir: \[x, 0, z\], angle \} \| null/);
  assert.match(src, /travel: col\('--accent'\)/);
});

test('the slide angle: a label with the whole number of degrees, a little beyond the arrow tip, with a pose and an arrow only', () => {
  const dir = [Math.sin(0.4), 0, Math.cos(0.4)];
  const pose = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0.1, 0.2, 0.3] };
  const lab = travelLabel({ ...scene, pose, travel: { dir, angle: 12.4 } });
  assert.equal(lab.text, '12°');
  near(lab.at, dir.map(v => 1.65 * v), 1e-12, '0.15 m beyond the 1.5 m tip, on the ground');
  assert.equal(travelLabel({ ...scene, pose, travel: { dir, angle: 12.6 } }).text, '13°');
  assert.equal(travelLabel({ ...scene, pose }), null);
  assert.equal(travelLabel({ ...scene, pose, travel: null }), null);
  assert.equal(travelLabel({ ...scene, travel: { dir, angle: 12.4 } }), null, 'no pose');
  // drawn in the arrow's colour, from the scene's label, with no segment of its own
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const draw = src.slice(src.indexOf('travelLabel(this.scene)'), src.indexOf("if (this.mode === 'push') this.drawHandles"));
  assert.match(draw, /fillStyle = colours\.travel;/);
  assert.match(draw, /fillText\(slide\.text/);
  assert.equal(buildScene({ ...scene, pose, travel: { dir, angle: 12.4 } }).filter(x => x.kind === 'travel').length, 3);
});

test('ground lines coloured by kind: 0 as before, 1 in the air, 2 on the bump stop, 2 wide; cross lines as they were', () => {
  const line = (x, y0) => Array.from({ length: 5 }, (_, i) => [x, y0 + 0.01 * i, -2 + i]);
  const lines = [line(0.7, 0.01), line(-0.7, -0.02)];
  const cross = [[[0.7, 0.01, 0], [-0.7, -0.02, 0]]];
  const kinds = [Uint8Array.from([1, 0, 1, 2, 0]), Uint8Array.from([0, 0, 0, 0, 2])];
  const segs = buildScene({ ...scene, pose: IDENTITY, ground: { lines, cross, kinds } });
  const style = { 0: ['ground', 1.4], 1: ['air', 2], 2: ['bump', 2] };
  const want = lines.flatMap((pts, side) => pts.slice(1).map((b, i) => {
    const [kind, width] = style[kinds[side][i + 1]]; // a segment takes the kind of its second point
    return { a: pts[i], b, kind, width };
  }));
  assert.deepEqual(segs.filter(s => ['ground', 'air', 'bump'].includes(s.kind)), want);
  assert.deepEqual(segs.filter(s => s.kind === 'grid'), cross.map(([a, b]) => ({ a, b, kind: 'grid', width: 0.6 })));
  // without kinds (or null): every segment plain
  for (const g of [{ lines, cross }, { lines, cross, kinds: null }]) {
    const plain = buildScene({ ...scene, pose: IDENTITY, ground: g });
    assert.ok(!plain.some(s => s.kind === 'air' || s.kind === 'bump'));
    assert.equal(plain.filter(s => s.kind === 'ground').length, 8);
  }
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  assert.match(src, /air: col\('--accent'\)/);
  assert.match(src, /bump: col\('--warn'\)/);
  const doc = src.slice(src.indexOf('The scene as line segments'), src.indexOf('export function buildScene'));
  assert.match(doc, /kinds/);
});

test('the g arrow: flat on the ground from the middle of the car, 1.5 m per g, with a pose and a usable value only', () => {
  const pose = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0.1, 0.2, 0.3] };
  const arrow = (accel, sc = { ...scene, pose }) => buildScene({ ...sc, accel }).filter(x => x.kind === 'accel');
  const close = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
  // braking at 0.6 g: the shaft runs back, 0.9 m
  let a = arrow({ lat: 0, long: -0.6 });
  assert.equal(a.length, 3, 'a shaft and two strokes');
  for (const x of a) { assert.equal(x.width, 2); assert.equal(x.a[1], 0); assert.equal(x.b[1], 0); }
  near(a[0].a, [0, 0, 0], 1e-12, 'from the origin, not moved by the pose');
  near(a[0].b, [0, 0, -0.9], 1e-12, 'shaft');
  const tip = a[0].b, sides = [];
  for (const head of a.slice(1)) {
    near(head.a, tip, 1e-12, 'stroke from the tip');
    const d = [0, 1, 2].map(q => head.b[q] - head.a[q]);
    close(Math.hypot(...d), 0.2, 1e-12, 'stroke 0.2 m');
    close(Math.acos((d[0] * 0 + d[2] * 1) / 0.2) * 180 / Math.PI, 25, 1e-9, '25 degrees off the shaft, back along it');
    sides.push(Math.sign(d[0]));
  }
  assert.deepEqual(sides.sort(), [-1, 1]);
  // a left turn at 0.4 g: to the left (x), 0.6 m
  near(arrow({ lat: 0.4, long: 0 })[0].b, [0.6, 0, 0], 1e-12, 'lateral');
  // a short arrow (0.21 m): strokes half its length
  a = arrow({ lat: 0.1, long: 0.1 });
  close(Math.hypot(a[1].b[0] - a[1].a[0], a[1].b[2] - a[1].a[2]), Math.hypot(0.15, 0.15) / 2, 1e-12, 'half the arrow');
  // nothing: under 0.05 g, null, not a number, no pose
  assert.equal(arrow({ lat: 0.03, long: 0.03 }).length, 0);
  assert.equal(arrow(null).length, 0);
  assert.equal(arrow({ lat: NaN, long: 0.5 }).length, 0);
  assert.equal(arrow({ lat: 0, long: Infinity }).length, 0);
  assert.equal(arrow({ lat: 0, long: -0.6 }, scene).length, 0, 'no pose');
  // drawn in --fg-strong, documented with the travel arrow
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  assert.match(src, /accel: col\('--gforce'\)/);
  const doc = src.slice(src.indexOf('The scene as line segments'), src.indexOf('export function buildScene'));
  assert.match(doc, /scene\.accel \{ lat, long \} \| null/);
});

test('brake lights: two bars on the rear face of the rearmost box, thicker the harder the brake, with a pose only', () => {
  const boxes = [{ centre: [0, 0.1, -0.2], half: [0.8, 0.3, 1.5] }, { centre: [0.05, 0.2, -0.9], half: [0.7, 0.25, 1.0] }]; // the second reaches further back
  const car = { ...scene.car, boxes };
  const lit = (brake, extra = {}) => buildScene({ ...scene, car, pose: IDENTITY, brake, ...extra }).filter(x => x.kind === 'brake');
  const bars = lit(1);
  assert.equal(bars.length, 2);
  // the same placing as boxSegs: with the identity pose a body-frame point differs from a corner by the offset only
  const [cx, cy, cz] = boxes[1].centre, [hx, hy, hz] = boxes[1].half;
  // the lower left rear corner is the one of the two with the smaller y at x = cx - hx, z = cz - hz
  const rearLeft = boxSegs({ ...scene, car: { ...car, boxes: [boxes[1]] }, pose: IDENTITY }).flatMap(s => [s.a, s.b])
    .filter(p => Math.abs(p[0] - (cx - hx)) < 1e-9 && Math.abs(p[2] - (cz - hz)) < 1e-9).sort((a, b) => a[1] - b[1])[0];
  const at = (x, y) => [rearLeft[0] + (x - (cx - hx)), rearLeft[1] + (y - (cy - hy)), rearLeft[2]];
  const y = cy + 0.2 * hy;
  const want = [[cx - 0.45 * hx, cx - 0.85 * hx], [cx + 0.45 * hx, cx + 0.85 * hx]];
  for (const [i, [x0, x1]] of want.entries()) {
    near(bars[i].a, at(x0, y), 1e-9, `bar ${i} start`);
    near(bars[i].b, at(x1, y), 1e-9, `bar ${i} end`);
    assert.equal(bars[i].width, 5);
  }
  assert.equal(lit(0.5)[0].width, 3.5);
  assert.equal(lit(0.02).length, 2);
  assert.equal(lit(0.01).length, 0);
  assert.equal(lit(undefined).length, 0);
  assert.equal(lit(NaN).length, 0);
  assert.equal(buildScene({ ...scene, car, brake: 1 }).filter(x => x.kind === 'brake').length, 0, 'no pose');
  assert.equal(lit(1, { car: { ...scene.car, boxes: [] } }).length, 0, 'no boxes');
  assert.equal(lit(1, { car: { ...scene.car, boxes: undefined } }).length, 0);
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  assert.match(src, /brake: col\('--brake'\)/);
  const doc = src.slice(src.indexOf('The scene as line segments'), src.indexOf('export function buildScene'));
  assert.match(doc, /scene\.brake/);
});

test('the g label: the size of the g with two decimals and the unit, 0.15 m beyond the arrow\'s tip, with a pose and an arrow only', () => {
  const pose = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0.1, 0.2, 0.3] };
  const lab = accel => accelLabel({ ...scene, pose, accel });
  let l = lab({ lat: 0, long: -0.6 });
  assert.equal(l.text, '0.60 g');
  near(l.at, [0, 0, -1.05], 1e-12, 'beyond the 0.9 m tip');
  l = lab({ lat: 0.3, long: 0.4 });
  assert.equal(l.text, '0.50 g');
  near(l.at, [0.54, 0, 0.72], 1e-12, '0.9 m along [0.6, 0, 0.8]: the 0.75 m arrow and 0.15');
  assert.equal(lab({ lat: 0.004, long: 0.999 }).text, '1.00 g');
  assert.equal(lab({ lat: 0.03, long: 0.03 }), null);
  assert.equal(lab(null), null);
  assert.equal(lab({ lat: NaN, long: 0.5 }), null);
  assert.equal(accelLabel({ ...scene, accel: { lat: 0, long: -0.6 } }), null, 'no pose');
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const draw = src.slice(src.indexOf('accelLabel(this.scene)'), src.indexOf("if (this.mode === 'push') this.drawHandles"));
  assert.match(draw, /fillStyle = colours\.accel;/);
  assert.ok(src.indexOf('travelLabel(this.scene)') < src.indexOf('accelLabel(this.scene)'), 'after the travel label');
});

test('the wheels turn: five spokes per wheel from the rim circle\'s centre, pointing up at spin 0 and forward at a quarter turn; the tread lines turn too', () => {
  const flat = { 1: { toeOut: 0, camber: 0 }, [-1]: { toeOut: 0, camber: 0 } };
  const level = { ...scene, pose: IDENTITY, axles: { front: { ...scene.axles.front, angles: flat }, rear: { ...scene.axles.rear, angles: flat } } };
  const withSpin = a => ({ ...level, spin: { front: { 1: a, [-1]: a }, rear: { 1: a, [-1]: a } } });
  const spokes = sc => buildScene(sc).filter(s => s.kind === 'spoke');
  const groups = list => { const m = new Map(); for (const s of list) { const k = JSON.stringify(s.a); m.set(k, [...(m.get(k) ?? []), s]); } return [...m.values()]; };
  const rim = scene.axles.front.tyre.rimDiameter / 2;
  const all = spokes(withSpin(0));
  assert.equal(all.length, 20);
  const g = groups(all);
  assert.equal(g.length, 4, 'five from each wheel\'s one point');
  for (const wheel of g) {
    assert.equal(wheel.length, 5);
    for (const s of wheel) assert.ok(Math.abs(Math.hypot(...sub(s.b, s.a)) - rim) < 1e-6, 'rim radius');
    assert.equal(wheel[0].width, 1);
  }
  // spin 0: the first spoke of each wheel straight up; a quarter turn: forward (+z), left and right
  for (const wheel of g) near(unit(sub(wheel[0].b, wheel[0].a)), [0, 1, 0], 1e-6, 'up at 0');
  for (const wheel of groups(spokes(withSpin(Math.PI / 2)))) near(unit(sub(wheel[0].b, wheel[0].a)), [0, 0, 1], 1e-6, 'forward at a quarter turn');
  // the other four are 72 degrees apart
  const first = g[0];
  for (let i = 1; i < 5; i++) {
    const a = unit(sub(first[0].b, first[0].a)), b = unit(sub(first[i].b, first[i].a));
    assert.ok(Math.abs(Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) - Math.min(i, 5 - i) * 2 * Math.PI / 5) < 1e-6, `spoke ${i}`);
  }
  // the tread lines turn about the axle: moved at 0.1, back where they were after one line's spacing
  const treads = sc => buildScene(sc).filter(s => s.kind === 'tyre' && s.width === 0.6);
  const t0 = treads(withSpin(0)), t1 = treads(withSpin(0.1)), t14 = treads(withSpin(2 * Math.PI / 14));
  assert.equal(t0.length, t1.length);
  assert.ok(t0.some((s, i) => Math.hypot(...sub(s.a, t1[i].a)) > 1e-3), 'moved at 0.1');
  const key = s => JSON.stringify([s.a, s.b].map(p => p.map(x => Math.round(x * 1e5) / 1e5)));
  const sorted = list => list.map(key).sort();
  assert.deepEqual(sorted(t14), sorted(t0), 'the same lines after 2 pi / 14');
  // without scene.spin: no spoke, and the same lines as with an undefined spin
  assert.equal(spokes(level).length, 0);
  samePoints(buildScene({ ...level, spin: undefined }), buildScene(level), 0, 'no spin');
  // a spin value that is not a number: that wheel has none, the others keep theirs
  const bad = withSpin(0);
  bad.spin.front[1] = NaN;
  assert.equal(spokes(bad).length, 15);
  assert.equal(groups(spokes(bad)).length, 3);
  // the page's wheels are drawn with the colour of the rim circle
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  assert.match(src, /colours\.spoke = colours\.chassis;/);
});

test('drive round 52 fix 1: the pedal bars go by the eight corners of a box around the car in the level frame', () => {
  const pose = { R: [[Math.cos(0.3), 0, Math.sin(0.3)], [0, 1, 0], [-Math.sin(0.3), 0, Math.cos(0.3)]], t: [0.4, 0.2, -0.3] };
  const pedals = { gas: 0.5, brake: 0.2 };
  // a made-up car: wheelbase 2.4 m, 45 % on the front, so the front axle at z 1.32 and the rear at -1.08
  const axle = { tyre: { radius: 0.3 }, m: { travel: 0.05 } };
  const made = track => ({ car: { track, wheelbase: 2.4, frontWeight: 0.45 }, axles: { front: axle, rear: axle }, pose, pedals });
  const key = list => list.map(c => c.map(v => Math.round(v * 1e9) / 1e9).join(' ')).sort();
  const box = (x, zf, zr) => { const out = []; for (const sx of [-x, x]) for (const y of [0, 1.2]) for (const z of [zf, zr]) out.push([sx, y, z]); return out; };
  // the wider axle decides x: its half track + 0.2 m, both sides; y 0 and 1.2 m; z the axles' z + and - 0.35 m
  let c = pedalCorners(made({ front: 1.5, rear: 1.6 }));
  assert.equal(c.length, 8);
  assert.deepEqual(key(c), key(box(1.0, 1.32 + 0.35, -1.08 - 0.35)), 'the rear is wider');
  c = pedalCorners(made({ front: 1.7, rear: 1.5 }));
  assert.deepEqual(key(c), key(box(1.05, 1.67, -1.43)), 'the front is wider');
  // the axles' z are buildScene's (layout)
  const L = layout(scene), half = Math.max(scene.car.track.front, scene.car.track.rear) / 2;
  assert.deepEqual(key(pedalCorners({ ...scene, pose, pedals })), key(box(half + 0.2, L.zf + 0.35, L.zr - 0.35)), 'the Stratos');
  // the pose does not move them
  assert.deepEqual(key(pedalCorners({ ...scene, pose: IDENTITY, pedals })), key(pedalCorners({ ...scene, pose, pedals })));
  // none without a pose or pedals
  assert.equal(pedalCorners({ ...scene, pedals }), null, 'no pose');
  assert.equal(pedalCorners({ ...scene, pose, pedals: null }), null);
  assert.equal(pedalCorners({ ...scene, pose }), null);
  // no segment of their own: the bars are drawn in screen space
  assert.equal(buildScene({ ...scene, pose, pedals }).length, buildScene({ ...scene, pose }).length);
});

test('drive round 52 fix 1: the two bars to the right of the projected corners, at their middle height, kept inside the canvas', () => {
  const W = 1051, H = 540, v = { gas: 0.5, brake: 0.25 };
  // corners as View3D.project gives them ([x, y, depth]), or null for one that does not project
  const pts = [[100.4, 50, 3], [180.2, 120, 3], null, [150, 90.6, 3], [120, 70, 4]];
  const bars = pedalBars(pts, W, H, v);
  assert.equal(bars.length, 2);
  // the pair's left edge 14 px right of the largest x (rounded to whole px); the middle between the smallest and the largest y
  assert.deepEqual(bars.map(b => [b.kind, b.x, b.y, b.w, b.h]), [['brake', 194, 62, 9, 46], ['throttle', 207, 62, 9, 46]]);
  assert.equal(bars[0].fill, 0.25 * 46);
  assert.equal(bars[1].fill, 0.5 * 46);
  // a corner that does not project is left out: the same as without it
  assert.deepEqual(pedalBars(pts.filter(Boolean), W, H, v), bars);
  assert.deepEqual(pedalBars([null, [300, 200, 2], undefined, [310, 260, 2]], W, H, v).map(b => [b.x, b.y]), [[324, 207], [337, 207]]);
  // none projects: nothing
  assert.equal(pedalBars([null, null, null], W, H, v), null);
  assert.equal(pedalBars([], W, H, v), null);
  // moved inside the canvas, at least 8 px from each edge, not shrunk
  const at = list => pedalBars(list, W, H, v).map(b => [b.x, b.y, b.w, b.h]);
  assert.deepEqual(at([[1040, 200, 1], [1000, 300, 1]]), [[W - 8 - 22, 227, 9, 46], [W - 8 - 9, 227, 9, 46]], 'the right edge');
  assert.deepEqual(at([[-300, 200, 1], [-100, 300, 1]]), [[8, 227, 9, 46], [21, 227, 9, 46]], 'the left edge');
  assert.deepEqual(at([[300, -100, 1], [320, -50, 1]]), [[334, 8, 9, 46], [347, 8, 9, 46]], 'the top edge');
  assert.deepEqual(at([[300, 600, 1], [320, 700, 1]]), [[334, H - 8 - 46, 9, 46], [347, H - 8 - 46, 9, 46]], 'the bottom edge');
  // the values: under 0 is 0, over 1 is 1, not a number is 0
  const fill = (gas, brake) => pedalBars([[0, 0, 1]], W, H, { gas, brake }).map(b => b.fill);
  assert.deepEqual(fill(1, 0), [0, 46]);
  assert.deepEqual(fill(-0.2, 1.3), [46, 0]);
  assert.deepEqual(fill(NaN, undefined), [0, 0]);
  assert.deepEqual(fill(null, 'x'), [0, 0]);
  assert.deepEqual(fill(Infinity, -Infinity), [0, 46]);
});

test('drive round 52: the view draws the bars last, in --brake and --throttle, with a muted outline and a faint ground fill, and documents scene.pedals', () => {
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  assert.match(src, /throttle: col\('--throttle'\)/);
  assert.match(src, /brake: col\('--brake'\)/);
  const draw = src.slice(src.indexOf('  draw() {'), src.indexOf('\n  }\n', src.indexOf('  draw() {')));
  const at = draw.indexOf('pedalCorners(this.scene)');
  assert.ok(at > 0, 'drawn in draw()');
  assert.ok(at > draw.indexOf('accelLabel(this.scene)') && at > draw.indexOf('travelLabel(this.scene)') && at > draw.indexOf('for (const l of lines)'), 'after the segments and the labels');
  assert.ok(at < draw.indexOf("if (this.mode === 'push') this.drawHandles"), 'before the handles, which a replay never has');
  const bars = draw.slice(at);
  // fix 1: every corner projected, then the bars from them and the canvas size
  assert.match(bars, /pedalBars\(corners\.map\(p => this\.project\(p, W, H\)\), W, H, this\.scene\.pedals\)/);
  assert.match(bars, /if \(pedals\) \{/);
  assert.match(bars, /fillStyle = colours\.pill;/, 'the ground\'s colour inside');
  assert.match(bars, /globalAlpha = PEDAL_GROUND_ALPHA;\s*ctx\.fillStyle = colours\.pill;/, 'faint');
  const alpha = Number(/const PEDAL_GROUND_ALPHA = ([\d.]+);/.exec(src)[1]);
  assert.ok(alpha > 0 && alpha < 1, 'faint, not solid');
  assert.match(bars, /globalAlpha = 1;/);
  assert.match(bars, /b\.kind === 'brake' \? colours\.brake : colours\.throttle/);
  assert.match(bars, /strokeStyle = colours\.chassis;/, 'the muted lines\' colour');
  assert.match(bars, /lineWidth = 1;/);
  assert.match(bars, /fillRect\(b\.x, b\.y \+ b\.h - b\.fill, b\.w, b\.fill\)/, 'from the bottom up');
  assert.ok(bars.indexOf('colours.pill') < bars.indexOf('colours.throttle') && bars.indexOf('colours.throttle') < bars.indexOf('strokeRect('), 'ground, value, outline');
  assert.doesNotMatch(bars.slice(0, bars.indexOf("if (this.mode === 'push')")), /fillText|strokeText/, 'no text');
  const doc = src.slice(src.indexOf('The scene as line segments'), src.indexOf('export function buildScene'));
  assert.match(doc, /scene\.pedals \{ gas, brake \} \| null/);
  assert.match(doc, /to the right of the car as drawn/);
  assert.doesNotMatch(src, /pedalAnchor/);
});

// ------------------------------------------------------------------ drive round 62: the camera keys

/** A view on a stand-in canvas, as the tests above build one; its draws are counted. */
function keyView() {
  globalThis.window ??= {};
  globalThis.ResizeObserver ??= class { observe() {} };
  const canvas = { getContext: () => ({}), addEventListener() {}, setPointerCapture() {}, clientWidth: 0, clientHeight: 0 };
  const view = new View3D(canvas);
  view.draws = 0;
  view.draw = () => { view.draws++; };
  return view;
}
const held = (...codes) => new Map(codes.map(c => [c, { moved: 0, down: true }]));
const CAM0 = { yaw: -0.75, pitch: 0.32, dist: 5.6 };
const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);

test('drive round 62: the camera keys are the six physical keys, at 1.6 rad and a factor of 2 per second, a tap at least 2° and 4 %', () => {
  assert.deepEqual(Object.keys(ORBIT_KEYS).sort(), ['KeyA', 'KeyD', 'KeyE', 'KeyQ', 'KeyS', 'KeyW']);
  assert.equal(KEY_TURN, 1.6);
  assert.equal(KEY_ZOOM, 2);
  close(KEY_TAP_TURN, 2 * Math.PI / 180, 'tap turn');
  assert.equal(KEY_TAP_ZOOM, 0.04);
});

test('drive round 62: each key moves the camera the way a drag does (A left, D right, W up, S down), Q out, E in', () => {
  // the drag itself, on a view: 10 px to the left, then 10 px up
  const v = keyView();
  v.down({ pointerId: 1, button: 0, clientX: 100, clientY: 100 });
  const { yaw: y0, pitch: p0 } = v.cam;
  v.move({ pointerId: 1, clientX: 90, clientY: 100 });
  const left = Math.sign(v.cam.yaw - y0);
  v.move({ pointerId: 1, clientX: 90, clientY: 90 });
  const up = Math.sign(v.cam.pitch - p0);
  assert.ok(left !== 0 && up !== 0);
  const dt = 0.1, turn = KEY_TURN * dt;
  const after = code => orbitKeys(CAM0, held(code), dt);
  close(after('KeyA').yaw - CAM0.yaw, left * turn, 'A as a drag to the left');
  close(after('KeyD').yaw - CAM0.yaw, -left * turn, 'D as a drag to the right');
  close(after('KeyW').pitch - CAM0.pitch, up * turn, 'W as a drag up');
  close(after('KeyS').pitch - CAM0.pitch, -up * turn, 'S as a drag down');
  for (const c of ['KeyA', 'KeyD']) { assert.equal(after(c).pitch, CAM0.pitch, c); assert.equal(after(c).dist, CAM0.dist, c); }
  for (const c of ['KeyW', 'KeyS']) { assert.equal(after(c).yaw, CAM0.yaw, c); assert.equal(after(c).dist, CAM0.dist, c); }
  close(after('KeyQ').dist, CAM0.dist * 2 ** dt, 'Q zooms out: further');
  close(after('KeyE').dist, CAM0.dist / 2 ** dt, 'E zooms in: nearer');
  for (const c of ['KeyQ', 'KeyE']) { assert.equal(after(c).yaw, CAM0.yaw, c); assert.equal(after(c).pitch, CAM0.pitch, c); }
  // a second held 1.6 rad, and twice the distance
  close(orbitKeys(CAM0, held('KeyA'), 1).yaw - CAM0.yaw, 1.6, 'one second of A');
  close(orbitKeys(CAM0, held('KeyQ'), 1).dist, CAM0.dist * 2, 'one second of Q');
});

test('drive round 62: opposite keys cancel, A with W turns both ways, a zoom key works with the turning keys', () => {
  const dt = 0.05;
  assert.equal(orbitKeys(CAM0, held('KeyA', 'KeyD'), dt).yaw, CAM0.yaw);
  assert.equal(orbitKeys(CAM0, held('KeyW', 'KeyS'), dt).pitch, CAM0.pitch);
  close(orbitKeys(CAM0, held('KeyQ', 'KeyE'), dt).dist, CAM0.dist, 'Q and E');
  const aw = orbitKeys(CAM0, held('KeyA', 'KeyW'), dt), a = orbitKeys(CAM0, held('KeyA'), dt), w = orbitKeys(CAM0, held('KeyW'), dt);
  assert.equal(aw.yaw, a.yaw);
  assert.equal(aw.pitch, w.pitch);
  const all = orbitKeys(CAM0, held('KeyD', 'KeyS', 'KeyE'), dt);
  assert.equal(all.yaw, orbitKeys(CAM0, held('KeyD'), dt).yaw);
  assert.equal(all.pitch, orbitKeys(CAM0, held('KeyS'), dt).pitch);
  assert.equal(all.dist, orbitKeys(CAM0, held('KeyE'), dt).dist);
  // another code does nothing; the camera given is not changed
  assert.deepEqual(orbitKeys(CAM0, held('KeyX', 'Space', 'KeyF'), dt), CAM0);
  const cam = { ...CAM0 };
  orbitKeys(cam, held('KeyA', 'KeyW', 'KeyQ'), dt);
  assert.deepEqual(cam, CAM0);
});

test('drive round 62: the motion goes with the time, not with the number of steps', () => {
  const keys = held('KeyA', 'KeyS', 'KeyQ');
  const one = orbitKeys(CAM0, keys, 0.2);
  const half = orbitKeys(CAM0, keys, 0.1);
  close(one.yaw - CAM0.yaw, 2 * (half.yaw - CAM0.yaw), 'twice the time, twice the turn');
  close(one.dist / CAM0.dist, (half.dist / CAM0.dist) ** 2, 'twice the time, the zoom squared');
  // ten steps of 20 ms as far as five of 40 ms: twice the frame rate is not twice as fast
  let fast = CAM0, slow = CAM0;
  for (let i = 0; i < 10; i++) fast = orbitKeys(fast, keys, 0.02);
  for (let i = 0; i < 5; i++) slow = orbitKeys(slow, keys, 0.04);
  for (const k of ['yaw', 'pitch', 'dist']) close(fast[k], slow[k], k);
  close(fast.yaw, one.yaw, 'as one step of 0.2 s');
  assert.deepEqual(orbitKeys(CAM0, keys, 0), CAM0, 'no time: no motion');
});

test('drive round 62: a short tap moves at least 2° or 4 %, on its release; a longer press nothing more', () => {
  const let_ = (code, moved) => new Map([[code, { moved, down: false }]]);
  close(orbitKeys(CAM0, let_('KeyA', 0), 0.016).yaw - CAM0.yaw, KEY_TAP_TURN, 'A tapped between two frames: 2°');
  close(orbitKeys(CAM0, let_('KeyD', 0), 0.016).yaw - CAM0.yaw, -KEY_TAP_TURN, 'D');
  close(Math.abs(orbitKeys(CAM0, let_('KeyW', 0), 0.016).pitch - CAM0.pitch), KEY_TAP_TURN, 'W');
  close(orbitKeys(CAM0, let_('KeyQ', 0), 0.016).dist, CAM0.dist * 1.04, 'Q tapped: 4 % further');
  close(orbitKeys(CAM0, let_('KeyE', 0), 0.016).dist, CAM0.dist / 1.04, 'E tapped: 4 % nearer');
  // what it already moved counts: a key held 10 ms gets the rest of the 2°, one held long enough nothing
  const tenMs = KEY_TURN * 0.01;
  close(orbitKeys(CAM0, let_('KeyA', 0.01), 0.016).yaw - CAM0.yaw, KEY_TAP_TURN - tenMs, 'the rest of the 2°');
  assert.deepEqual(orbitKeys(CAM0, let_('KeyA', 0.5), 0.016), CAM0, 'held half a second: no more on release');
  assert.deepEqual(orbitKeys(CAM0, let_('KeyQ', 0.5), 0.016), CAM0);
  // a press and its tap in steps: as far as the tap and no further
  let cam = orbitKeys(CAM0, new Map([['KeyA', { moved: 0, down: true }]]), 0.005);
  cam = orbitKeys(cam, let_('KeyA', 0.005), 0.016);
  close(cam.yaw - CAM0.yaw, KEY_TAP_TURN, 'held 5 ms and let go: 2° in all');
});

test('drive round 62: the keys keep the pitch and the distance within the drag\'s and the wheel\'s limits', () => {
  const far = orbitKeys(CAM0, held('KeyQ'), 10), near = orbitKeys(CAM0, held('KeyE'), 10);
  assert.equal(far.dist, 14);
  assert.equal(near.dist, 1.4);
  const low = orbitKeys(CAM0, held(Math.sign(orbitKeys(CAM0, held('KeyW'), 1).pitch - CAM0.pitch) < 0 ? 'KeyW' : 'KeyS'), 10);
  const high = orbitKeys(CAM0, held(Math.sign(orbitKeys(CAM0, held('KeyW'), 1).pitch - CAM0.pitch) < 0 ? 'KeyS' : 'KeyW'), 10);
  assert.equal(low.pitch, -0.2);
  assert.equal(high.pitch, Math.PI / 2 - 0.001);
  // the drag holds the same two limits
  const v = keyView();
  v.down({ pointerId: 1, button: 0, clientX: 0, clientY: 0 });
  v.move({ pointerId: 1, clientX: 0, clientY: 5000 });
  const dragOne = v.cam.pitch;
  v.move({ pointerId: 1, clientX: 0, clientY: -5000 });
  assert.deepEqual([dragOne, v.cam.pitch].sort((a, b) => a - b), [low.pitch, high.pitch]);
  v.zoom(100);
  assert.equal(v.cam.dist, far.dist);
  v.zoom(0.001);
  assert.equal(v.cam.dist, near.dist);
});

test('drive round 62: the view\'s turnByKeys moves its camera by such a step, within the limits, and does not draw', () => {
  const v = keyView();
  const before = { ...v.cam };
  v.turnByKeys(held('KeyA', 'KeyQ'), 0.1);
  const want = orbitKeys(before, held('KeyA', 'KeyQ'), 0.1);
  assert.deepEqual({ ...v.cam }, want);
  assert.equal(v.draws, 0, 'the page draws it, once a frame');
  v.turnByKeys(held('KeyS'), 10);
  const sDir = Math.sign(orbitKeys(CAM0, held('KeyS'), 1).pitch - CAM0.pitch);
  assert.equal(v.cam.pitch, sDir > 0 ? Math.PI / 2 - 0.001 : -0.2);
  v.turnByKeys(held('KeyW'), 10);
  assert.equal(v.cam.pitch, sDir > 0 ? -0.2 : Math.PI / 2 - 0.001);
  v.turnByKeys(held('KeyQ'), 10);
  assert.equal(v.cam.dist, 14);
  v.turnByKeys(held('KeyE'), 10);
  assert.equal(v.cam.dist, 1.4);
  // a reset of the view, then the keys go on from it
  v.setView('front');
  const reset = { ...v.cam };
  v.turnByKeys(held('KeyD'), 0.1);
  close(v.cam.yaw, reset.yaw - KEY_TURN * 0.1, 'from the reset view');
  assert.equal(v.cam.pitch, reset.pitch);
  assert.equal(v.cam.dist, 5.6);
});

// Drive round 82: the engine and the gearbox, boxes at the places the game plays their sounds from,
// after the fuel tank's 12 edges: the engine's 12, then the gearbox's 12, solid, width 1.2.
test('drive round 82: the engine (0.5 m) and the gearbox (0.3 m) are solid boxes after the dashed fuel tank, only the parts the car has', () => {
  const crew = scene.car.crew;
  const withCrew = c => crewSegs({ ...scene, car: { ...scene.car, crew: c } });
  const { engine, gearbox, ...rest } = crew;
  assert.ok(engine && gearbox, 'the Stratos has both');
  const before = withCrew(rest);
  const both = withCrew(crew);
  assert.equal(both.length, before.length + 24);
  samePoints(both.slice(0, before.length), before, 0, 'what was there keeps its place');
  // the tank's 12, the last before: still dashed, 1.2
  assert.ok(before.slice(-12).every(s => s.dash && s.width === 1.2), 'the tank stays dashed');
  for (const [segs, at, half] of [[both.slice(-24, -12), engine, 0.25], [both.slice(-12), gearbox, 0.15]]) {
    assert.equal(segs.length, 12);
    assert.ok(segs.every(s => !s.dash && s.width === 1.2), 'solid, 1.2');
    // the box centred on the part's point, half sizes `half` in the body's frame, placed on the body
    // the way the collision boxes are (the same corners and edges as boxSegs draws for such a box)
    const want = boxSegs({ ...scene, car: { ...scene.car, boxes: [{ centre: at, half: [half, half, half] }] } });
    samePoints(segs, want, 1e-12, `the box at ${JSON.stringify(at)}`);
    // across and along the car the view keeps the body's axes: there each corner is `half` from the point
    for (const k of [0, 2]) {
      const dev = segs.flatMap(s => [s.a, s.b]).map(q => Math.abs(q[k] - at[k]));
      assert.ok(Math.max(...dev) <= half + 1e-9 && Math.min(...dev) >= half - 1e-9, `axis ${k}: ${Math.min(...dev)}..${Math.max(...dev)} against ${half}`);
    }
  }
  // only one of the two: only its 12; neither: as before
  samePoints(withCrew({ ...rest, engine }), both.slice(0, -12), 0, 'engine only');
  samePoints(withCrew({ ...rest, gearbox }), [...before, ...both.slice(-12)], 0, 'gearbox only');
  assert.ok(withCrew({ ...rest, gearbox }).slice(-12).every(s => !s.dash));
  assert.equal(before.length, 102, 'neither: the two figures and the tank, as before the round');
});

test('drive round 82: the page hands the engine and the gearbox of the car\'s data to the crew the view draws', () => {
  const src = readFileSync(new URL('../js/setups/page.js', import.meta.url), 'utf8');
  const crew = src.slice(src.indexOf('game.crew = {'), src.indexOf('};', src.indexOf('game.crew = {')));
  assert.match(crew, /engine: body\.engine, gearbox: body\.gearbox/);
});

// Drive round 82, follow-up 1: a pictogram on each part, flat on the screen at its box's centre:
// a drop on the fuel tank, the dashboard's engine symbol on the engine, a cog on the gearbox.
test('drive round 82 follow-up 1: PART_ICONS, a drop, the engine symbol and a cog with its hole, closed polylines within -1..1', () => {
  assert.deepEqual(Object.keys(PART_ICONS), ['fuel', 'engine', 'gearbox']);
  assert.ok(Object.isFrozen(PART_ICONS));
  for (const lines of Object.values(PART_ICONS)) for (const line of lines) for (const [x, y] of line) {
    assert.ok(Math.abs(x) <= 1 + 1e-12 && Math.abs(y) <= 1 + 1e-12, `${x}, ${y}`);
  }
  assert.deepEqual(PART_ICONS.fuel.map(l => l.length), [11]);
  assert.deepEqual(PART_ICONS.engine.map(l => l.length), [29]);
  assert.deepEqual(PART_ICONS.gearbox.map(l => l.length), [32, 12]);
  assert.deepEqual(PART_ICONS.fuel[0][0], [0, 1], 'the drop\'s tip at the top');
  // the engine symbol: the 19 x 14 grid centred and divided by 9.5; its first point (3, 2)
  near([...PART_ICONS.engine[0][0], 0], [(3 - 9.5) / 9.5, (2 - 7) / 9.5, 0], 1e-12, 'engine first point');
  const [cog, hole] = PART_ICONS.gearbox;
  cog.forEach(([x, y], i) => assert.ok(Math.abs(Math.hypot(x, y) - [0.72, 1, 1, 0.72][i % 4]) < 1e-12, `cog ${i}`));
  hole.forEach(([x, y], i) => assert.ok(Math.abs(Math.hypot(x, y) - 0.3) < 1e-12, `hole ${i}`));
});

test('drive round 82 follow-up 1: partIcons, the parts the car has, at their boxes\' centres, sized by their boxes\' smallest half size, moved by the pose', () => {
  const centres = sc => {
    const segs = crewSegs(sc);
    return [segs.slice(-36, -24), segs.slice(-24, -12), segs.slice(-12)].map(box => {
      const pts = box.flatMap(s => [s.a, s.b]);
      return [0, 1, 2].map(k => pts.reduce((t, q) => t + q[k], 0) / pts.length);
    });
  };
  const rolled = { R: [[Math.cos(0.2), -Math.sin(0.2), 0], [Math.sin(0.2), Math.cos(0.2), 0], [0, 0, 1]], t: [0.1, 0.2, -0.3] };
  for (const sc of [scene, { ...scene, pose: IDENTITY }, { ...scene, pose: { R: IDENTITY.R, t: [0, 0.1, 0] } }, { ...scene, pose: rolled }]) {
    const icons = partIcons(sc);
    assert.deepEqual(icons.map(i => i.kind), ['fuel', 'engine', 'gearbox']);
    assert.deepEqual(icons.map(i => i.size), [0.15, 0.25, 0.15]);
    const want = centres(sc);
    icons.forEach((icon, i) => near(icon.at, want[i], 1e-12, icon.kind));
  }
  // lifted by the pose: the same points 0.1 higher
  partIcons({ ...scene, pose: { R: IDENTITY.R, t: [0, 0.1, 0] } }).forEach((icon, i) => {
    const at = partIcons({ ...scene, pose: IDENTITY })[i].at;
    near(icon.at, [at[0], at[1] + 0.1, at[2]], 1e-12, `${icon.kind} lifted`);
  });
  const { engine, gearbox, ...rest } = scene.car.crew;
  const withCrew = c => partIcons({ ...scene, car: { ...scene.car, crew: c } });
  assert.deepEqual(withCrew(rest).map(i => i.kind), ['fuel']);
  assert.deepEqual(withCrew({ ...rest, gearbox }).map(i => i.kind), ['fuel', 'gearbox']);
  assert.deepEqual(partIcons({ ...scene, car: { ...scene.car, crew: undefined } }), []);
  assert.deepEqual(partIcons(null), []);
});

test('drive round 82 follow-ups 1 and 2: the view strokes each pictogram over the scene\'s lines and under the texts, on a disc of its background, in the crew\'s colour at 1.2, its unit 8 to 16 px, no words', () => {
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const draw = src.slice(src.indexOf('  draw() {'), src.indexOf('\n  }\n', src.indexOf('  draw() {')));
  // round 84b: both called with the view's showParts (the Heavy parts checkbox)
  const at = draw.indexOf('partIcons(this.scene, this.showParts)');
  // follow-up 2: after every line of the scene (the one loop that strokes them, after the boxes are
  // added) and before the first text the view draws
  const strokeLines = draw.indexOf('for (const l of lines)');
  assert.ok(strokeLines > draw.indexOf('boxSegs(this.scene)') && strokeLines > draw.indexOf('crewSegs(this.scene, this.showParts)'), 'every line in the one list');
  assert.ok(at > 0 && draw.indexOf('crewSegs(this.scene, this.showParts)') > 0, 'both calls found');
  assert.ok(at > strokeLines, 'after the lines');
  assert.ok(at < draw.indexOf('fillText') && at < draw.indexOf('strokeText'), 'before the texts');
  const block = draw.slice(draw.lastIndexOf('ctx.save();', at), draw.indexOf('ctx.restore();', at) + 'ctx.restore();'.length);
  assert.ok(block.startsWith('ctx.save();'), 'the canvas state (the global alpha too) saved and restored');
  assert.match(block, /ctx\.strokeStyle = colours\.crew;/);
  assert.match(block, /ctx\.lineWidth = 1\.2;/);
  assert.match(block, /ctx\.lineJoin = 'round';/);
  assert.match(block, /ctx\.setLineDash\(\[\]\);/);
  // half the part's size at the view's scale there (pixels per metre: scaleRef / depth), 8 to 16 px
  assert.match(block, /const u = Math\.min\(16, Math\.max\(8, icon\.size \* scaleRef\(W, H\) \/ p\[2\] \/ 2\)\);/);
  // first a disc of the view's background, 1.35 units, at 0.85, no outline; then the strokes, opaque
  const disc = block.indexOf('ctx.arc(p[0], p[1], 1.35 * u, 0, TAU);');
  assert.ok(disc > block.indexOf('const u ='), 'the disc');
  assert.match(block, /ctx\.globalAlpha = 0\.85; ctx\.fillStyle = colours\.backdrop;\s*ctx\.beginPath\(\); ctx\.arc\(p\[0\], p\[1\], 1\.35 \* u, 0, TAU\); ctx\.fill\(\);\s*ctx\.globalAlpha = 1; ctx\.strokeStyle = colours\.crew;/);
  assert.ok(disc < block.indexOf('PART_ICONS[icon.kind]'), 'the disc before the strokes');
  assert.equal(block.split('fill(').length, 2, 'one fill, the disc\'s');
  assert.equal(block.split('stroke()').length, 2, 'one stroke, the polylines\'; none round the disc');
  // a unit point (x, y) at (px + x * u, py - y * u), for the first point and the others alike
  assert.equal(block.split('(p[0] + x * u, p[1] - y * u)').length, 3);
  assert.doesNotMatch(block, /[+-] x \* u, p\[1\] \+ y/);
  assert.match(block, /ctx\.closePath\(\); ctx\.stroke\(\);/);
  assert.doesNotMatch(block, /Text/);
  // the pixels per metre the projection uses at a depth
  assert.match(src, /const f = scaleRef\(W, H\) \/ depth;/);
  // the background read with the view's other colours: the panel's surface over the page's
  assert.match(draw, /backdrop: backdropColour\(col\('--surface'\), col\('--bg'\)\)/);
});

test('drive round 82 follow-up 2: the background behind the view, its panel\'s surface over the page\'s, as the page composes them', () => {
  // the light theme: a see-through white over the page's paper
  assert.equal(backdropColour('rgba(255,255,255,.62)', '#F5F2EB'), 'rgb(251, 250, 247)');
  assert.equal(backdropColour('rgba(0, 0, 0, 0.5)', '#fff'), 'rgb(128, 128, 128)');
  // an opaque surface (the dark theme) is the colour itself; one it cannot read is passed through
  assert.equal(backdropColour('#30353A', '#212529'), '#30353A');
  assert.equal(backdropColour('rgb(48, 53, 58)', '#212529'), 'rgb(48, 53, 58)');
  assert.equal(backdropColour('', ''), '');
  // the themes' own values
  const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');
  assert.match(css, /--surface:rgba\(255,255,255,\.62\);/);
  assert.match(css, /--bg:#F5F2EB;/);
});

// ------------------------------------------------------------------ drive round 84b: the Heavy parts checkbox

test('drive round 84b: with the parts off, the crew\'s lines are the figures only (3 boxes of 12 edges fewer) and no pictogram; on, as before', () => {
  const rolled = { R: [[Math.cos(0.2), -Math.sin(0.2), 0], [Math.sin(0.2), Math.cos(0.2), 0], [0, 0, 1]], t: [0.1, 0.2, -0.3] };
  for (const sc of [scene, { ...scene, pose: IDENTITY }, { ...scene, pose: rolled }]) {
    const on = crewSegs(sc), off = crewSegs(sc, false);
    assert.equal(on.length, 126, 'the Stratos has all three parts');
    assert.equal(off.length, on.length - 3 * 12, 'the tank\'s, the engine\'s and the gearbox\'s 12 edges each fewer');
    // the figures' lines are the same in both states; what is left out is the last 36 (the three boxes)
    assert.deepEqual(off, on.slice(0, -36));
    assert.ok(off.every(s => !s.dash), 'no dashed edge of the tank left');
    // on, given or not, exactly what was drawn before the checkbox
    assert.deepEqual(crewSegs(sc, true), on);
    assert.deepEqual(partIcons(sc, true), partIcons(sc));
    assert.equal(partIcons(sc).length, 3);
    assert.deepEqual(partIcons(sc, false), [], 'no pictogram');
  }
  // a car with the tank only: 12 fewer; no crew: nothing either way
  const { engine, gearbox, ...rest } = scene.car.crew;
  const tankOnly = { ...scene, car: { ...scene.car, crew: rest } };
  assert.equal(crewSegs(tankOnly).length - crewSegs(tankOnly, false).length, 12);
  assert.deepEqual(crewSegs(tankOnly, false), crewSegs(scene, false), 'the figures alike');
  assert.deepEqual(crewSegs(null, false), []);
  assert.deepEqual(partIcons(null, false), []);
});

/** A drawing context that records every call it gets, with the stroke colour at that moment. */
function recordingContext() {
  const calls = [];
  const state = {};
  const ctx = new Proxy(state, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') return () => ({ width: 30 });
      return (...args) => { calls.push({ fn: k, args, strokeStyle: t.strokeStyle, fillStyle: t.fillStyle, globalAlpha: t.globalAlpha, lineWidth: t.lineWidth }); };
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  return { ctx, calls };
}

test('drive round 84b: the view\'s draw with showParts false fills no pictogram disc and strokes no pictogram line, nor the parts\' boxes', () => {
  globalThis.window ??= {};
  globalThis.ResizeObserver ??= class { observe() {} };
  const hadStyle = 'getComputedStyle' in globalThis, style = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ getPropertyValue: name => `colour${name}` });
  try {
    const { ctx, calls } = recordingContext();
    const canvas = { getContext: () => ctx, addEventListener() {}, clientWidth: 800, clientHeight: 500 };
    const view = new View3D(canvas);
    assert.equal(view.showParts, true, 'on at first');
    view.set(scene);
    const drawn = parts => {
      view.showParts = parts;
      calls.length = 0;
      view.draw();
      const crewStrokes = calls.filter(c => c.fn === 'stroke' && c.strokeStyle === 'colour--muted-text').length;
      return { discs: calls.filter(c => c.fn === 'arc').length, closed: calls.filter(c => c.fn === 'closePath').length, crewStrokes, all: calls.length };
    };
    const on = drawn(true), off = drawn(false);
    // on: the three discs, the four closed polylines (drop, engine, cog and its hole)
    assert.equal(on.discs, 3);
    assert.equal(on.closed, 4);
    // off: none of either
    assert.equal(off.discs, 0, 'no pictogram disc filled');
    assert.equal(off.closed, 0, 'no pictogram line stroked');
    // the crew's colour: the 36 box edges and the 4 pictogram lines fewer; the figures stay
    assert.equal(on.crewStrokes - off.crewStrokes, 36 + 4);
    assert.equal(off.crewStrokes, 90, 'the two figures');
    // on again: as at first
    assert.deepEqual(drawn(true), on);
  } finally {
    if (hadStyle) globalThis.getComputedStyle = style; else delete globalThis.getComputedStyle;
  }
});

// ------------------------------------------------------------------ drive round 94: the ground beside the tracks

/** A ground as ground() gives it with `beside`: two straight lines 1.4 m apart, cross lines every 0.5 m between them,
 *  the outer lines and cross line ends 0.75 m outside, the left side 5 cm lower. */
function besideGround() {
  const line = x => Array.from({ length: 9 }, (_, i) => [x, 0.01 * i, -2 + 0.5 * i]);
  const lines = [line(0.7), line(-0.7)];
  const out = (p, sign) => [p[0] + sign * 0.75, p[1] + (sign > 0 ? -0.05 : 0.02), p[2]];
  const cross = [0, 2, 4, 6, 8].map(k => [lines[0][k], lines[1][k]]);
  return { lines, cross, kinds: null, outer: lines.map((pts, side) => pts.map(p => out(p, side ? -1 : 1))), crossOuter: cross.map(([a, b]) => [out(a, 1), out(b, -1)]) };
}

test('drive round 94: with outer and crossOuter, the outer lines of their own kind, each cross line carried out to both, and the middle line; without, as before', () => {
  const g = besideGround();
  const copy = JSON.parse(JSON.stringify(g));
  const plain = buildScene({ ...scene, pose: IDENTITY, ground: { lines: g.lines, cross: g.cross, kinds: null } });
  const segs = buildScene({ ...scene, pose: IDENTITY, ground: g });
  // the outer lines: one polyline per side, in the new kind, thinner than a track (0.8 against 1.4)
  assert.deepEqual(segs.filter(s => s.kind === 'groundside'), g.outer.flatMap(pts => pts.slice(1).map((b, i) => ({ a: pts[i], b, kind: 'groundside', width: 0.8 }))));
  // the cross lines as before, then (after the tracks) the middle line and the two pieces of each cross line out to the outer lines
  const grid = segs.filter(s => s.kind === 'grid');
  const mid = ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  assert.deepEqual(grid, [
    ...g.cross.map(([a, b]) => ({ a, b, kind: 'grid', width: 0.6 })),
    ...g.cross.slice(1).map((c, i) => ({ a: mid(g.cross[i]), b: mid(c), kind: 'grid', width: 0.6 })),
    ...g.cross.flatMap((c, i) => [0, 1].map(side => ({ a: c[side], b: g.crossOuter[i][side], kind: 'grid', width: 0.6 }))),
  ]);
  assert.equal(grid.length, 5 + 4 + 2 * 5, 'the cross lines, the middle line, two pieces per cross line');
  // the tracks and everything else exactly as without them
  const added = new Set(['groundside']);
  const rest = segs.filter(s => !added.has(s.kind) && !(s.kind === 'grid'));
  assert.deepEqual(rest, plain.filter(s => s.kind !== 'grid'));
  assert.deepEqual(g, copy, 'the given ground is not changed');
  // without outer and crossOuter (undefined or null): no new segment, the same segments as before
  for (const without of [{ lines: g.lines, cross: g.cross }, { lines: g.lines, cross: g.cross, kinds: null, outer: null, crossOuter: null }]) {
    const s = buildScene({ ...scene, pose: IDENTITY, ground: without });
    assert.deepEqual(s, plain);
    assert.ok(!s.some(x => x.kind === 'groundside'));
    assert.equal(s.filter(x => x.kind === 'grid').length, g.cross.length);
  }
  // the doc comment says what scene.ground takes
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const doc = src.slice(src.indexOf('The scene as line segments'), src.indexOf('export function buildScene'));
  assert.match(doc, /outer: \[left, right\]/);
  assert.match(doc, /crossOuter: \[\[left, right\]/);
  assert.match(doc, /middle line/);
});

test('drive round 94: the view strokes the outer lines in the ground\'s colour at half strength; every other line stays opaque', () => {
  globalThis.window ??= {};
  globalThis.ResizeObserver ??= class { observe() {} };
  const hadStyle = 'getComputedStyle' in globalThis, style = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ getPropertyValue: name => `colour${name}` });
  try {
    const { ctx, calls } = recordingContext();
    const canvas = { getContext: () => ctx, addEventListener() {}, clientWidth: 800, clientHeight: 500 };
    const view = new View3D(canvas);
    const g = besideGround();
    const strokes = ground => {
      view.set({ ...scene, pose: IDENTITY, ground });
      calls.length = 0;
      view.draw();
      return calls.filter(c => c.fn === 'stroke');
    };
    const all = strokes(g);
    const faint = all.filter(c => c.globalAlpha !== 1);
    assert.equal(faint.length, 2 * 8, 'the two outer lines, 8 segments each');
    for (const c of faint) {
      assert.equal(c.globalAlpha, 0.5);
      assert.equal(c.strokeStyle, 'colour--fg', 'the ground\'s colour');
      assert.equal(c.lineWidth, 0.8);
    }
    assert.equal(ctx.globalAlpha, 1, 'opaque again after the lines');
    // the tracks themselves: the same colour, opaque and 1.4 wide (the tyres share the colour: counted against no ground lines)
    const tracks = list => list.filter(c => c.strokeStyle === 'colour--fg' && c.globalAlpha === 1 && c.lineWidth === 1.4).length;
    assert.equal(tracks(all) - tracks(strokes({ lines: [[], []], cross: [] })), 2 * 8);
    // without outer: no faint stroke at all
    assert.equal(strokes({ lines: g.lines, cross: g.cross }).filter(c => c.globalAlpha !== 1).length, 0);
    const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
    assert.match(src, /colours\.groundside = colours\.ground;/);
  } finally {
    if (hadStyle) globalThis.getComputedStyle = style; else delete globalThis.getComputedStyle;
  }
});

test('drive round 97: Angles ×10 is gone: toe and camber are drawn at their real size, and buildScene takes the scene only', () => {
  const angles = (toeOut, camber) => ({ 1: { toeOut, camber }, [-1]: { toeOut, camber } });
  const at = a => ({ ...scene, pose: IDENTITY, axles: { ...scene.axles, front: { ...scene.axles.front, angles: a } } });
  const deg = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180 / Math.PI;
  const [w0] = wheels(buildScene(at(angles(0, 0))));
  const [wc] = wheels(buildScene(at(angles(0, 2))));
  const [wt] = wheels(buildScene(at(angles(1, 0))));
  assert.ok(Math.abs(deg(wc.up, w0.up) - 2) < 1e-6, `camber 2 degrees: ${deg(wc.up, w0.up)}`);
  assert.ok(Math.abs(deg(wt.fwd, w0.fwd) - 1) < 1e-6, `toe 1 degree: ${deg(wt.fwd, w0.fwd)}`);
  assert.equal(buildScene.length, 1, 'one parameter');
  for (const f of ['js/setups/view3d.js', 'js/setups/page.js']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.ok(!/exaggerat|id: 'exag'|Angles ×10/.test(src), f);
  }
});

// ------------------------------------------------------------------ round 97: Bumps, the car's points against the reference

const N_TILT = unit([-0.06, 1, 0.09]); // a tilted plane's normal
const along = (p, n, d) => p.map((v, i) => v + d * n[i]);

test('drive round 97: bumpPoint: what a point moved against its reference along n is drawn k times; along the plane as it is; k 1 as it is', () => {
  const q = [0.3, 0.4, -1.2], s = [1, 0.06, 0];
  // a direction in the tilted plane: s less its part along the normal
  const sn = s[0] * N_TILT[0] + s[1] * N_TILT[1] + s[2] * N_TILT[2], inPlane = unit(s.map((v, i) => v - sn * N_TILT[i]));
  assert.ok(Math.abs(inPlane[0] * N_TILT[0] + inPlane[1] * N_TILT[1] + inPlane[2] * N_TILT[2]) < 1e-15);
  for (const n of [[0, 1, 0], N_TILT]) {
    const t = n === N_TILT ? inPlane : [1, 0, 0];
    for (const k of [3, 5, 10]) {
      const p = along(along(q, n, 0.012), t, 0.05); // 12 mm up from the reference, 5 cm along the plane
      const got = bumpPoint(p, q, k, n);
      near(got, along(along(q, n, k * 0.012), t, 0.05), 1e-15, `k ${k}`);
      near(bumpPoint(along(q, n, -0.004), q, k, n), along(q, n, -k * 0.004), 1e-15, 'below alike');
      assert.deepEqual(bumpPoint(q, q, k, n), q, 'at its reference: as it is');
    }
    assert.deepEqual(bumpPoint([1, 2, 3], q, 1, n), [1, 2, 3], 'k 1');
  }
  const p = [1, 2, 3];
  assert.notEqual(bumpPoint(p, p, 5, N_TILT), p, 'a new point');
  assert.deepEqual(p, [1, 2, 3], 'the point given unchanged');
});

test('drive round 97: a wheel moved only up by d against the reference is drawn up by k d, its rim a circle of the same size; the rest of the car as it is', () => {
  const ref = buildScene({ ...scene, pose: IDENTITY });
  // the front left tyre's two rings: the first 56 of them, in one run
  const ringStart = ref.findIndex(x => x.kind === 'tyre' && x.width === 1.4);
  assert.ok(ringStart >= 0 && ref.slice(ringStart, ringStart + 56).every(x => x.kind === 'tyre' && x.width === 1.4));
  for (const n of [[0, 1, 0], N_TILT]) {
    for (const k of [3, 5, 10]) {
      const d = 0.02;
      const moment = ref.map((s, i) => (i >= ringStart && i < ringStart + 56 ? { ...s, a: along(s.a, n, d), b: along(s.b, n, d) } : s));
      const drawn = bumpSegs(moment, ref, { k, n });
      drawn.forEach((s, i) => {
        const lift = i >= ringStart && i < ringStart + 56 ? k * d : 0;
        near(s.a, along(ref[i].a, n, lift), 1e-12, `segment ${i} a`);
        near(s.b, along(ref[i].b, n, lift), 1e-12, `segment ${i} b`);
      });
      // the rim: its 28 points at the same distances from its centre as at rest
      const [w0] = wheels(ref), [w1] = wheels(drawn);
      near(w1.centre, along(w0.centre, n, k * d), 1e-12, 'its centre k d up');
      w1.segs.forEach((s, i) => assert.ok(Math.abs(Math.hypot(...sub(s.a, w1.centre)) - Math.hypot(...sub(w0.segs[i].a, w0.centre))) < 1e-12, `rim point ${i}`));
    }
  }
});

test('drive round 97: a point of the body e above its reference is drawn k e above it; every list built from a reference matched point for point', () => {
  const ref = { ...scene, pose: IDENTITY };
  for (const [f, name] of [[buildScene, 'scene'], [crewSegs, 'crew'], [boxSegs, 'boxes']]) {
    const r = f(ref);
    assert.ok(r.length > 0, name);
    for (const e of [0.01, -0.007]) {
      const moment = r.map(s => ({ ...s, a: along(s.a, N_TILT, e), b: along(s.b, N_TILT, e) }));
      bumpSegs(moment, r, { k: 5, n: N_TILT }).forEach((s, i) => {
        near(s.a, along(r[i].a, N_TILT, 5 * e), 1e-12, `${name} ${i}`);
        near(s.b, along(r[i].b, N_TILT, 5 * e), 1e-12, `${name} ${i}`);
      });
    }
  }
  const icons = partIcons(ref), moved = icons.map(c => ({ ...c, at: along(c.at, N_TILT, 0.01) }));
  assert.ok(icons.length > 0);
  bumpIcons(moved, icons, { k: 5, n: N_TILT }).forEach((c, i) => {
    near(c.at, along(icons[i].at, N_TILT, 0.05), 1e-12, `icon ${i}`);
    assert.equal(c.kind, icons[i].kind);
    assert.equal(c.size, icons[i].size);
  });
});

test('drive round 97: bumpSegs and bumpIcons: the moment\'s kind, width and dash kept; another length or width, or another icon, drawn as it is; nothing given is changed', () => {
  const ref = [{ a: [0, 0, 0], b: [0, 1, 0], kind: 'stop', width: 2 }, { a: [1, 0, 0], b: [1, 1, 0], kind: 'link', width: 1, dash: [2, 2] }];
  const list = [{ a: [0, 0.1, 0], b: [0, 1.1, 0], kind: 'disc', width: 2 }, { a: [1, 0, 0], b: [1, 1.2, 0], kind: 'link', width: 1, dash: [2, 2] }];
  const before = JSON.stringify([ref, list]);
  const got = bumpSegs(list, ref, { k: 3, n: [0, 1, 0] });
  assert.deepEqual(got.map(({ a, b, ...rest }) => rest), [{ kind: 'disc', width: 2 }, { kind: 'link', width: 1, dash: [2, 2] }]);
  near(got[0].a, [0, 0.3, 0], 1e-15, 'a stop pressed in the moment (another kind): matched, drawn as the moment\'s');
  near(got[1].b, [1, 1.6, 0], 1e-15, 'k times its 0.2');
  assert.equal(got[0].kind, 'disc');
  assert.equal(JSON.stringify([ref, list]), before, 'nothing given changed');
  assert.notEqual(got[0], list[0]);
  assert.equal(bumpSegs(list, ref.slice(1), { k: 3, n: [0, 1, 0] }), list, 'another length: as it is');
  assert.equal(bumpSegs(list, ref.slice(0, 1), { k: 3, n: [0, 1, 0] }), list, 'shorter, the same width where both have one');
  assert.equal(bumpSegs(list.slice(0, 1), ref, { k: 3, n: [0, 1, 0] })[0].a[1], 0.1, 'longer: as it is');
  assert.equal(bumpSegs(list, [ref[0], { ...ref[1], width: 1.4 }], { k: 3, n: [0, 1, 0] }), list, 'another width: as it is');
  const icons = [{ kind: 'fuel', at: [0, 0.2, 0], size: 0.3 }], refIcons = [{ kind: 'fuel', at: [0, 0.1, 0], size: 0.3 }];
  near(bumpIcons(icons, refIcons, { k: 5, n: [0, 1, 0] })[0].at, [0, 0.6, 0], 1e-15, 'an icon');
  assert.equal(bumpIcons(icons, refIcons, undefined), icons, 'no Bumps');
  assert.equal(bumpIcons(icons, refIcons, null), icons);
  assert.equal(bumpIcons(icons, [], { k: 5, n: [0, 1, 0] }), icons, 'another length');
  assert.equal(bumpIcons(icons, [{ ...refIcons[0], kind: 'engine' }], { k: 5, n: [0, 1, 0] }), icons, 'another icon');
  assert.deepEqual(icons, [{ kind: 'fuel', at: [0, 0.2, 0], size: 0.3 }]);
});

test('drive round 97: View3D.draw: without scene.bumps no reference is built and no point is moved; the boxes\' reference only while they are shown', () => {
  const src = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const draw = src.slice(src.indexOf('\n  draw() {'), src.indexOf('\n  }\n', src.indexOf('\n  draw() {')));
  assert.ok(draw.includes('    const B = this.scene.bumps;\n    const bumped = (list, ref) => (B ? bumpSegs(list, ref(B.ref), B) : list);\n'));
  assert.ok(draw.includes('const segs = bumped(buildScene(this.scene), buildScene);'));
  assert.ok(draw.includes('for (const s of bumped(crewSegs(this.scene, this.showParts), sc => crewSegs(sc, this.showParts))) {'));
  assert.ok(draw.includes('if (this.showBoxes) for (const s of bumped(boxSegs(this.scene), boxSegs)) {'));
  assert.ok(draw.includes('for (const icon of bumpIcons(partIcons(this.scene, this.showParts), B && partIcons(B.ref, this.showParts), B)) {'));
  assert.equal(draw.split('B.ref').length, 3, 'the reference read in these two places only');
  // the labels and the pedal bars are not moved: they are drawn from the scene's level-frame data
  assert.equal(draw.split('bumpSegs(').length, 2);
  assert.equal(draw.split('bumpIcons(').length, 2);
});
