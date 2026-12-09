// A moment of a recorded drive (js/setups/replay.js): wheel travel, steering and the body's pose
// from the recording and the setup selected on the page, and the check of that setup. The
// fixtures are cut from a real drive (Lancia Stratos, gravel, ACR 0.7); the driven setup was the
// default gravel one: adjuster rings 0.115 front and 0.118 rear, 35,000 N/m springs, toe 0, gravel
// hard tyres. replay-drive.bin is the whole drive from pulling away to its end, every 20th record.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { columns, FIELDS, join, slice } from '../js/setups/telemetry.js';
import { Axle } from '../js/setups/derived.js';
import { buildReplay, bumpRoad, checkSetup, fromPlane, groundPlane, levelFrame, planeNormal, restPose, springAlong, FIT_MM, HELD_SHARE } from '../js/setups/replay.js';

const fixture = name => columns(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const still = fixture('replay-still.bin'), air = fixture('replay-air.bin'), bump = fixture('replay-bump.bin');
const drive = fixture('replay-drive.bin');
const car = JSON.parse(readFileSync(new URL('../setups-data/lancia-stratos.game.json', import.meta.url), 'utf8')).car;
const given = {
  car,
  axles: { front: new Axle(car, 'front'), rear: new Axle(car, 'rear') },
  setup: { front: { ring: 0.115, k: 35000, rod: 0 }, rear: { ring: 0.118, k: 35000, rod: 0 } },
  tyres: { front: car.compounds.GravelHard.front.tyre, rear: car.compounds.GravelHard.rear.tyre },
};
const withRings = (front, rear) => ({ ...given, setup: { front: { ...given.setup.front, ring: front }, rear: { ...given.setup.rear, ring: rear } } });

/** A deep copy of a columns object, so a test can change values. */
const copy = c => {
  const out = { n: c.n, step: c.step, t: c.t.slice(), clock: c.clock.slice() };
  for (const name of Object.keys(FIELDS)) out[name] = c[name].slice();
  return out;
};
/** A point of the world in the level frame of record i. */
const inLevel = (f, p) => {
  const d = [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]];
  return [d[0] * f.left[0] + d[2] * f.left[2], d[1], d[0] * f.forward[0] + d[2] * f.forward[2]];
};
const contact = (c, i, w) => [0, 1, 2].map(k => c.tyreContactPoint[i * 12 + w * 3 + k]);
const apply = (pose, p) => [0, 1, 2].map(r => pose.R[r][0] * p[0] + pose.R[r][1] * p[1] + pose.R[r][2] * p[2] + pose.t[r]);
const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
/** Least-squares plane y = a + b x + c z through points: -> { pitch: atan(c), roll: atan(b) } (left up +). */
function plane(pts) {
  const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n, mz = pts.reduce((s, p) => s + p[2], 0) / n;
  let sxx = 0, sxz = 0, szz = 0, sxy = 0, szy = 0;
  for (const [x, y, z] of pts) {
    const dx = x - mx, dy = y - my, dz = z - mz;
    sxx += dx * dx; sxz += dx * dz; szz += dz * dz; sxy += dx * dy; szy += dz * dy;
  }
  const det = sxx * szz - sxz * sxz;
  return { roll: Math.atan((sxy * szz - szy * sxz) / det), pitch: Math.atan((szy * sxx - sxy * sxz) / det) };
}

// ------------------------------------------------------------------ Step 1: the conventions

test('level frame: the front contact points are ahead (+z) and the left ones on +x', () => {
  for (const c of [still, air, bump, drive]) {
    for (let i = 0; i < c.n; i++) {
      const f = levelFrame(c, i);
      assert.ok(Math.abs(Math.hypot(f.forward[0], f.forward[2]) - 1) < 1e-9 && f.forward[1] === 0);
      assert.ok(Math.abs(f.left[0] * f.forward[0] + f.left[2] * f.forward[2]) < 1e-9 && f.left[1] === 0);
      const p = [0, 1, 2, 3].map(w => inLevel(f, contact(c, i, w)));
      assert.ok(p[0][2] > 0.9 && p[1][2] > 0.9 && p[2][2] < -0.9 && p[3][2] < -0.9, `record ${i}: front ahead`);
      assert.ok(p[0][0] > 0.6 && p[2][0] > 0.6 && p[1][0] < -0.6 && p[3][0] < -0.6, `record ${i}: left on +x`);
      // the origin: the mean of the four contact points
      for (const k of [0, 1, 2]) assert.ok(Math.abs(p.reduce((s, q) => s + q[k], 0) / 4) < 1e-6);
      // the car's forward from the contact points agrees with the recorded heading (within 0.4
      // degrees on the three pieces; up to 1.0 degree over the drive, at full lock, where the
      // front contact points move sideways with the steering)
      const across = (p[0][0] + p[1][0] - p[2][0] - p[3][0]) / 2, along = (p[0][2] + p[1][2] - p[2][2] - p[3][2]) / 2;
      assert.ok(Math.abs(Math.atan2(across, along)) < 0.02, `record ${i}: heading`);
    }
  }
});

test('pose tilt agrees with the ground: on the air fixture, for records with four loaded wheels, the pitch of the plane through the four wheel centres minus the pitch of the plane through the four contact points stays within 1.5 degrees of zero; the same for roll', () => {
  const r = buildReplay(air, given);
  const lim = 1.5 * Math.PI / 180;
  let seen = 0;
  for (let i = 0; i < air.n; i++) {
    const m = r.at(air.t[i]);
    if (m.wheels.some(w => w.airborne)) continue;
    seen++;
    const centres = m.wheels.map((w, k) => apply(m.pose, r.centre(k, w.travel)));
    const a = plane(centres), g = plane(m.wheels.map(w => w.ground));
    assert.ok(Math.abs(a.pitch - g.pitch) < lim, `record ${i}: pitch ${(a.pitch - g.pitch) * 180 / Math.PI}`);
    assert.ok(Math.abs(a.roll - g.roll) < lim, `record ${i}: roll ${(a.roll - g.roll) * 180 / Math.PI}`);
  }
  assert.ok(seen > 200);
});

// ------------------------------------------------------------------ Step 2: travel and pose

test('at standstill each wheel sits on its contact point', () => {
  const r = buildReplay(still, given); const m = r.at(0.3);
  for (const x of m.residual) assert.ok(Math.abs(x) < 0.002);           // 2 mm
  assert.equal(m.wheels.filter(w => w.airborne).length, 0);
  assert.ok(Math.abs(m.wheels[0].steer) < 0.02);
});

/** The loaded wheels' residuals (m, absolute) at every record of a fixture. */
function loadedResiduals(c) {
  const r = buildReplay(c, given);
  const res = [];
  for (let i = 0; i < c.n; i++) {
    const m = r.at(c.t[i]);
    m.wheels.forEach((w, k) => { if (!w.airborne) res.push(Math.abs(m.residual[k])); });
  }
  return res;
}

test('driving, the whole drive thinned to every 20th record: 95% of the loaded-wheel residuals are under 5 mm', () => {
  const res = loadedResiduals(drive);
  assert.ok(res.length > 3500);
  assert.ok(quantile(res, 0.95) < 0.005, `95th percentile ${quantile(res, 0.95)}`);
});

// Measured on these two pieces with the tyre's damping in its squash: 95th percentile 6.8 mm (air)
// and 6.0 mm (bump), half under 1.7 and 1.4 mm (without it: 8.1 and 6.8 mm). What is left: the
// recorded pitch and roll are right to about 0.15 to 0.3 degrees, which is 2 to 4 mm over half
// the track. The rest is not explained by the ground's slope under the tyre, the
// wheel's lean or another tyre stiffness. These limits are the ruling for these pieces.
test('the hardest pieces (landings, the largest compression): 95% of the loaded-wheel residuals are under 8 mm and half of them under 2.5 mm', () => {
  for (const c of [air, bump]) {
    const res = loadedResiduals(c);
    assert.ok(res.length > 500);
    assert.ok(quantile(res, 0.95) < 0.008, `95th percentile ${quantile(res, 0.95)}`);
    assert.ok(quantile(res, 0.5) < 0.0025, `median ${quantile(res, 0.5)}`);
  }
});

test('travel inverts the page model: forces(travel).x equals the recorded springX within 0.1 mm', () => {
  const r = buildReplay(air, given);
  for (let i = 0; i < air.n; i += 25) {
    const m = r.at(air.t[i]);
    m.wheels.forEach((w, k) => {
      const s = given.setup[w.w];
      const x = given.axles[w.w].forces(w.travel, s.rod, s.ring, s.k).x;
      assert.ok(Math.abs(x - air.suspensionTravel[i * 4 + k]) < 1e-4, `record ${i}, wheel ${k}`);
      assert.ok(Math.abs(w.springX - air.suspensionTravel[i * 4 + k]) < 1e-9);
      assert.ok(Math.abs(r.travel[i * 4 + k] - w.travel) < 1e-6);
    });
  }
  assert.equal(r.held, 0);
});

/** The tyre's vertical stiffness (N/m) of wheel k at record i, at its recorded pressure. */
const tyreK = (c, i, k) => { const t = given.tyres[k < 2 ? 'front' : 'rear']; return t.stiffnessDeflated + t.stiffnessPerPsi * c.wheelsPressure[i * 4 + k]; };

test('tyre damping: at a landing the squash lags the load', () => {
  // Air fixture, front left (wheel 0), record 78: the first record with load after 5 records in
  // the air; load 3,945 N, which is 20.4 mm of squash by load / k. The tyre lands round, and in
  // the one record (3 ms) since, with c / k about 2.6 ms, its squash has reached
  // 1 - exp(-dt k / c) of load / k: 14.0 mm, 6.4 mm short.
  const i = 78, k = 0, tyre = given.tyres.front;
  assert.ok(air.wheelLoad[(i - 1) * 4 + k] <= 0 && air.wheelLoad[i * 4 + k] > 0);
  const kt = tyreK(air, i, k), load = air.wheelLoad[i * 4 + k], still = load / kt;
  assert.ok(still > 0.003);
  const w = buildReplay(air, given).at(air.t[i]).wheels[k];
  const lagged = still * (1 - Math.exp(-(air.t[i] - air.t[i - 1]) * kt / tyre.damping));
  assert.ok(Math.abs((tyre.radius - w.radius) - lagged) < 1e-6, `squash ${tyre.radius - w.radius}`);
  assert.ok(still - lagged > 0.003);
  // without damping the squash is load / k at once
  const undamped = { ...given, tyres: { front: { ...given.tyres.front, damping: 0 }, rear: { ...given.tyres.rear, damping: 0 } } };
  const u = buildReplay(air, undamped).at(air.t[i]).wheels[k];
  assert.ok(Math.abs(u.radius - (tyre.radius - still)) < 1e-6);
});

test('tyre damping: at standstill the squash is load / k', () => {
  const r = buildReplay(still, given);
  let seen = 0;
  for (let i = 0; i < still.n && still.t[i] < 0.9; i++) {
    if (still.t[i] < 0.1) continue;
    const m = r.at(still.t[i]);
    m.wheels.forEach((w, k) => {
      const expected = given.tyres[w.w].radius - still.wheelLoad[i * 4 + k] / tyreK(still, i, k);
      assert.ok(Math.abs(w.radius - expected) < 5e-5, `record ${i}, wheel ${k}: ${w.radius - expected}`);
    });
    seen++;
  }
  assert.ok(seen > 200);
});

test('a wheel without load is airborne and its residual is NaN', () => {
  const r = buildReplay(air, given);
  let seen = 0;
  for (let i = 0; i < air.n; i++) {
    for (let k = 0; k < 4; k++) {
      if (air.wheelLoad[i * 4 + k] > 0) continue;
      const m = r.at(air.t[i]);
      assert.equal(m.wheels[k].airborne, true);
      assert.ok(Number.isNaN(m.residual[k]));
      assert.equal(m.wheels[k].radius, given.tyres[m.wheels[k].w].radius); // round: no squash
      seen++;
    }
  }
  assert.ok(seen > 100);
});

test('with no loaded wheel the body follows the recorded vertical speed and meets both ends without a step', () => {
  // records a .. b - 1 lose their load; all four wheels are loaded at a - 1 and at b
  const c = copy(air);
  const loaded = i => [0, 1, 2, 3].every(k => c.wheelLoad[i * 4 + k] > 0);
  let a = 1;
  while (!(loaded(a - 1) && loaded(a + 60))) a++;
  const b = a + 60;
  for (let i = a; i < b; i++) for (let k = 0; k < 4; k++) c.wheelLoad[i * 4 + k] = 0;
  const r = buildReplay(c, given);
  for (let i = a; i < b; i++) assert.equal(r.at(c.t[i]).wheels.filter(w => w.airborne).length, 4);
  // pose.t[1] is the height over this record's level frame, whose origin moves with the ground
  // under the four tyres (here up to 5 mm a record): a step is looked for in the body's height in
  // the world, against what the recorded vertical speed gives from one record to the next
  const world = i => levelFrame(c, i).origin[1] + r.at(c.t[i]).pose.t[1];
  const beyond = i => world(i) - world(i - 1) - (c.t[i] - c.t[i - 1]) * (c.velocity[(i - 1) * 3 + 1] + c.velocity[i * 3 + 1]) / 2;
  assert.ok(Math.abs(beyond(a)) < 0.001, `step in: ${beyond(a)}`);
  assert.ok(Math.abs(beyond(b)) < 0.001, `step out: ${beyond(b)}`);
  // inside, and on to the next loaded record: the recorded vertical speed plus the same small
  // correction every record
  for (let i = a; i <= b; i++) assert.ok(Math.abs(beyond(i) - beyond(a)) < 1e-6, `record ${i}`);
});

test('a drive that starts and ends in the air does not throw', () => {
  const c = copy(air);
  for (const i of [...Array(30).keys(), ...Array.from({ length: 30 }, (_, k) => c.n - 1 - k)]) {
    for (let k = 0; k < 4; k++) c.wheelLoad[i * 4 + k] = 0;
  }
  const r = buildReplay(c, given);
  for (const time of [0, c.t[15], c.t[29], c.t[c.n - 15], r.duration]) {
    const m = r.at(time);
    assert.ok([...m.pose.t, ...m.pose.R.flat()].every(Number.isFinite));
    assert.equal(m.wheels.filter(w => w.airborne).length, 4);
  }
  // nothing loaded at all: still a picture
  for (let i = 0; i < c.n; i++) for (let k = 0; k < 4; k++) c.wheelLoad[i * 4 + k] = 0;
  const none = buildReplay(c, given).at(0.5);
  assert.ok([...none.pose.t, ...none.pose.R.flat()].every(Number.isFinite));
});

test('front wheels steer with steerAngle: on the air fixture the mean front steer correlates with steerAngle above 0.8, range within ±0.6 rad; rear steer is 0', () => {
  // `steer` is left +; the recorded steerAngle is right +: it is compared with -steerAngle.
  // (That steer's own sign is right: at standstill the geometry's toe-in cancels the recorded
  // tyre directions to within 0.001 rad on both front wheels, and steer has the sign of the
  // recorded yaw rate.)
  const r = buildReplay(air, given);
  const xs = [], ys = [];
  for (let i = 0; i < air.n; i++) {
    const m = r.at(air.t[i]);
    for (const w of m.wheels) assert.ok(Math.abs(w.steer) <= 0.6);
    assert.equal(m.wheels[2].steer, 0); assert.equal(m.wheels[3].steer, 0);
    xs.push(-air.steerAngle[i]); ys.push((m.wheels[0].steer + m.wheels[1].steer) / 2);
  }
  const mean = v => v.reduce((s, x) => s + x, 0) / v.length;
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  assert.ok(sxy / Math.sqrt(sxx * syy) > 0.8, `correlation ${sxy / Math.sqrt(sxx * syy)}`);
});

test('interpolation: at((t[i] + t[i+1]) / 2) lies between the two records\' travel and pose', () => {
  const r = buildReplay(bump, given);
  const between = (v, a, b) => v >= Math.min(a, b) - 1e-9 && v <= Math.max(a, b) + 1e-9;
  for (const i of [10, 100, 150, 250]) {
    const a = r.at(bump.t[i]), b = r.at(bump.t[i + 1]), m = r.at((bump.t[i] + bump.t[i + 1]) / 2);
    assert.equal(a.index, i); assert.equal(b.index, i + 1);
    assert.ok(m.index === i || m.index === i + 1);
    for (let k = 0; k < 4; k++) assert.ok(between(m.wheels[k].travel, a.wheels[k].travel, b.wheels[k].travel), `record ${i}, wheel ${k}`);
    for (let k = 0; k < 3; k++) assert.ok(between(m.pose.t[k], a.pose.t[k], b.pose.t[k]), `record ${i}, t[${k}]`);
    for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) {
      assert.ok(between(m.pose.R[p][q], a.pose.R[p][q], b.pose.R[p][q]) || Math.abs(m.pose.R[p][q] - a.pose.R[p][q]) < 1e-6, `record ${i}, R[${p}][${q}]`);
    }
  }
});

// ------------------------------------------------------------------ Step 3: the check

test('the driven setup fits', () => {
  const c = checkSetup(still, given);
  assert.deepEqual(c.state, 'fits');
  assert.equal(c.held, 0);
});

test('27,500 N/m rear springs do not fit, by about 20 mm', () => {
  const c = checkSetup(still, { ...given, setup: { ...given.setup, rear: { ...given.setup.rear, k: 27500 } } });
  assert.equal(c.state, 'off'); assert.ok(c.mm > 10 && c.mm < 30);
});

test('no standstill: unchecked', () => assert.equal(checkSetup(air, given).state, 'unchecked'));

test('more than 1% held at a table end: off', () => {
  const wrong = withRings(0.06, 0.06);
  assert.ok(buildReplay(air, wrong).held > HELD_SHARE);
  assert.equal(buildReplay(air, given).held, 0);
  // the air fixture has no standstill: the held share alone says it does not fit
  const c = checkSetup(air, wrong);
  assert.equal(c.state, 'off'); assert.equal(c.mm, null);
  assert.ok(c.held > HELD_SHARE);
  assert.equal(c.held, buildReplay(air, wrong).held);
  assert.equal(FIT_MM, 3);
});

// The Skoda Fabia RS Rally2 (ACR 0.7, 2026-12-08), standing at the start line of a gravel stage on
// its `Gravel · Balanced` default (hard gravel tyres), leaning: roll -0.9 degrees. Its anti-roll
// bars (2,250 N/m front, 16,750 rear) carry load from one side to the other, which a check without
// them takes for a wrong spring.
const skodaStill = fixture('replay-skoda-still.bin');
const skodaCar = JSON.parse(readFileSync(new URL('../setups-data/skoda-fabia-rs-rally2-2022.game.json', import.meta.url), 'utf8')).car;
const skodaGravel = JSON.parse(readFileSync(new URL('../setups-data/skoda-fabia-rs-rally2-2022.json', import.meta.url), 'utf8'))
  .setups.find(s => s.name === 'Gravel · Balanced').values;
const skoda = {
  car: skodaCar,
  axles: { front: new Axle(skodaCar, 'front'), rear: new Axle(skodaCar, 'rear') },
  setup: Object.fromEntries(['Front', 'Rear'].map(A => [A.toLowerCase(), {
    ring: skodaGravel[`Suspensions.${A}.AdjusterRing`], k: skodaGravel[`Suspensions.${A}.SpringStiffness`], rod: 0,
    arb: skodaGravel[`Axles.${A}.ARBStiffness`],
  }])),
  tyres: { front: skodaCar.compounds.GravelHard.front.tyre, rear: skodaCar.compounds.GravelHard.rear.tyre },
};
const withoutBars = g => ({ ...g, setup: Object.fromEntries(['front', 'rear'].map(w => { const { arb, ...s } = g.setup[w]; return [w, s]; })) });

test('the Skoda fixture: a standstill on gravel, leaning, on its Gravel · Balanced values', () => {
  assert.equal(skodaStill.n, 450);
  assert.deepEqual([skoda.setup.front, skoda.setup.rear], [
    { ring: 0.227, k: 25000, rod: 0, arb: 2250 }, { ring: 0.209, k: 22500, rod: 0, arb: 16750 }]);
  for (let i = 0; i < skodaStill.n; i++) assert.ok(skodaStill.speedKmh[i] < 0.5);
  assert.ok(skodaStill.roll[0] * 180 / Math.PI < -0.8);
});

test('the setup check counts the anti-roll bars: with them the driven Skoda setup fits, under 2 mm', () => {
  const c = checkSetup(skodaStill, skoda);
  assert.equal(c.state, 'fits');
  assert.ok(c.mm < 2, `${c.mm} mm`);
  assert.equal(c.held, 0);
});

test('without the bars (left out or 0) the same standstill is off, by more than 3 mm', () => {
  const zero = { ...skoda, setup: { front: { ...skoda.setup.front, arb: 0 }, rear: { ...skoda.setup.rear, arb: 0 } } };
  const a = checkSetup(skodaStill, withoutBars(skoda)), b = checkSetup(skodaStill, zero);
  assert.equal(a.state, 'off'); assert.ok(a.mm > 3, `${a.mm} mm`);
  assert.deepEqual(b, a);
});

test('with the bars in, a wrong spring rate is still off', () => {
  const c = checkSetup(skodaStill, { ...skoda, setup: { ...skoda.setup, rear: { ...skoda.setup.rear, k: 30000 } } });
  assert.equal(c.state, 'off'); assert.ok(c.mm > 10, `${c.mm} mm`);
});

test('the bar pushes up on the more compressed side of its axle and down on the other', () => {
  // The bars with their sign turned (as if they pulled the more compressed side down) take the
  // check further off than no bars at all; the right way round they bring it closer.
  const only = (front, rear) => ({ ...skoda, setup: { front: { ...skoda.setup.front, arb: front }, rear: { ...skoda.setup.rear, arb: rear } } });
  const none = checkSetup(skodaStill, only(0, 0)).mm, right = checkSetup(skodaStill, only(2250, 16750)).mm;
  const wrong = checkSetup(skodaStill, only(-2250, -16750)).mm;
  assert.ok(right < none && none < wrong, `${right} < ${none} < ${wrong}`);
});

// The Mini Cooper S (ACR 0.7, 2026-12-08), standing at the start line of a tarmac stage on its
// `Tarmac · Balanced` default (soft tarmac tyres). Its springs (a progressive rate) are the car's
// own: the setup has no spring rate, and the page takes it from the car; both rings are in the setup.
const miniStill = fixture('replay-mini-still.bin');
const miniCar = JSON.parse(readFileSync(new URL('../setups-data/mini-cooper-s-1964.game.json', import.meta.url), 'utf8')).car;
const miniTarmac = JSON.parse(readFileSync(new URL('../setups-data/mini-cooper-s-1964.json', import.meta.url), 'utf8'))
  .setups.find(s => s.name === 'Tarmac · Balanced').values;
const miniAxles = { front: new Axle(miniCar, 'front'), rear: new Axle(miniCar, 'rear') };
const mini = (kScale = 1) => ({
  car: miniCar,
  axles: miniAxles,
  setup: Object.fromEntries(['Front', 'Rear'].map(A => {
    const w = A.toLowerCase(), ax = miniAxles[w];
    return [w, { ring: miniTarmac[`Suspensions.${A}.AdjusterRing`] ?? ax.ring0, k: (miniTarmac[`Suspensions.${A}.SpringStiffness`] ?? ax.k0) * kScale, rod: 0,
      arb: miniTarmac[`Axles.${A}.ARBStiffness`] }];
  })),
  tyres: { front: miniCar.compounds.TarmacSoft.front.tyre, rear: miniCar.compounds.TarmacSoft.rear.tyre },
  pressure: { front: miniTarmac['Wheels.Front.TyrePressure'], rear: miniTarmac['Wheels.Rear.TyrePressure'] },
});

test('the Mini fixture: a standstill on tarmac, on its Tarmac · Balanced values and the own spring rate of the car', () => {
  assert.equal(miniStill.n, 450);
  for (let i = 0; i < miniStill.n; i++) assert.ok(miniStill.speedKmh[i] < 0.5);
  assert.equal(miniTarmac['Suspensions.Front.SpringStiffness'], undefined);
  assert.equal(miniTarmac['Suspensions.Front.AdjusterRing'] > 0, true);
  const m = mini();
  assert.equal(m.setup.front.k, miniAxles.front.k0);
  assert.equal(m.setup.rear.k, miniAxles.rear.k0);
  assert.deepEqual([m.setup.front.arb, m.setup.rear.arb], [2500, 3500]);
});

test('the Mini: with the own spring rate of the car the driven setup fits, under 3 mm', () => {
  const c = checkSetup(miniStill, mini());
  assert.equal(c.state, 'fits');
  assert.ok(c.mm < 3, `${c.mm} mm`);
  assert.equal(c.held, 0);
});

test('the Mini: a spring rate 1.5 times its own is off, by 4 to 6 mm', () => {
  // not 20 % higher: the Mini's spring is stiff, and 20 % moves its rest by 2.3 mm, inside FIT_MM
  const c = checkSetup(miniStill, mini(1.5));
  assert.equal(c.state, 'off');
  assert.ok(c.mm > 4 && c.mm < 6, `${c.mm} mm`);
});

// The settled end of a standstill. Three copies of the Skoda fixture joined make one standstill of
// about 4 seconds; the springs of the first or the last copy are moved by `first` / `last` metres.
const skodaLong = (first = 0, last = 0) => {
  const a = copy(skodaStill), c = copy(skodaStill);
  for (let i = 0; i < a.suspensionTravel.length; i++) { a.suspensionTravel[i] += first; c.suspensionTravel[i] += last; }
  return join([a, skodaStill, c]);
};
const settling = s => ({ ...skoda, car: { ...skodaCar, running: { ...skodaCar.running, settleSeconds: s } } });

test('the check reads the settled end of the standstill: what the springs did before its last 2 seconds does not count', () => {
  const long = skodaLong(0.010);
  assert.equal(long.n, 1350);
  assert.ok(long.t[long.n - 1] > 4 && long.t[long.n - 1] < 4.1, `${long.t[long.n - 1]} s`);
  for (let i = 0; i < long.n; i++) assert.ok(long.speedKmh[i] < 0.5);
  const c = checkSetup(long, skoda);
  assert.deepEqual(c, checkSetup(skodaLong(), skoda));
  assert.equal(c.state, 'fits');
});

test('what the springs do in the last 2 seconds of the standstill does count', () => {
  const c = checkSetup(skodaLong(0, 0.010), skoda);
  assert.equal(c.state, 'off'); assert.ok(c.mm > 5, `${c.mm} mm`);
});

test('a car that settles slowly (running.settleSeconds): on a shorter standstill the check gives no verdict', () => {
  assert.equal(skodaCar.running.settleSeconds, undefined);
  const long = skodaLong();
  assert.deepEqual(checkSetup(long, settling(10)), { state: 'unchecked', mm: null, held: 0 });
  assert.deepEqual(checkSetup(skodaStill, settling(2)), { state: 'unchecked', mm: null, held: 0 });
  // a standstill as long as that or longer: the same verdict as without the key
  assert.deepEqual(checkSetup(long, settling(3)), checkSetup(long, skoda));
  assert.equal(checkSetup(long, settling(3)).state, 'fits');
  // no verdict is not a pass: held at a table end is still off
  const held = checkSetup(air, { ...withRings(0.06, 0.06), car: { ...car, running: { settleSeconds: 10 } } });
  assert.equal(held.state, 'off'); assert.ok(held.held > HELD_SHARE);
});

test('the body frame sits at the loaded radius of the tyres at the setup pressure, as the page draws it at rest', () => {
  // the static squash of a front tyre: the corner's sprung load and its hub's weight, at k for this psi
  const axle = given.axles.front, tyre = given.tyres.front, load = axle.load + axle.hub.Mass * 9.81;
  const k = psi => tyre.stiffnessDeflated + tyre.stiffnessPerPsi * psi;
  const at = psi => buildReplay(still, { ...given, pressure: { front: psi, rear: psi } });
  const y = r => r.centre(0, 0)[1];
  const lo = at(28), hi = at(32);
  assert.ok(Math.abs((y(hi) - y(lo)) - (load / k(28) - load / k(32))) < 5e-5, `${y(hi) - y(lo)}`);
  // without a pressure: the tyre's ideal one, as the page does when the setup has none
  assert.ok(Math.abs(y(buildReplay(still, given)) - y(at(tyre.pressureIdeal))) < 1e-12);
  // the fit hardly depends on it: the frames' small pitch difference is taken as a turn
  const a = lo.at(0.3), b = hi.at(0.3);
  for (let w = 0; w < 4; w++) assert.ok(Math.abs(a.residual[w] - b.residual[w]) < 5e-5);
});

// The three cars measured last (ACR 0.7, 2026-12-08), each standing at the start line of an Alsace
// tarmac stage on its untouched `Tarmac · Balanced` default (soft tarmac tyres): the whole
// standstill, thinned (tools/make_replay_fixture.mjs). The page's given for that setup: the ring
// and spring rate of the setup, else the car's own; the bar of the setup, else the car's own; the
// toe through the steering rod. `scale` multiplies an axle's spring rate; `car` replaces the car.
function tarmacGiven(slug, scale = {}, car) {
  const game = car ?? JSON.parse(readFileSync(new URL(`../setups-data/${slug}.game.json`, import.meta.url), 'utf8')).car;
  const v = JSON.parse(readFileSync(new URL(`../setups-data/${slug}.json`, import.meta.url), 'utf8'))
    .setups.find(s => s.name === 'Tarmac · Balanced').values;
  const axles = { front: new Axle(game, 'front'), rear: new Axle(game, 'rear') };
  const setup = {}, pressure = {};
  for (const [w, A] of [['front', 'Front'], ['rear', 'Rear']]) {
    const ax = axles[w];
    setup[w] = { ring: v[`Suspensions.${A}.AdjusterRing`] ?? ax.ring0, k: (v[`Suspensions.${A}.SpringStiffness`] ?? ax.k0) * (scale[w] ?? 1),
      rod: ax.hasToe ? ax.rodSign * (v[`Wheels.${A}.Toe`] ?? 0) : 0, arb: v[`Axles.${A}.ARBStiffness`] ?? game.arb?.[w] ?? 0 };
    pressure[w] = v[`Wheels.${A}.TyrePressure`];
  }
  return { car: game, axles, setup, pressure, tyres: { front: game.compounds.TarmacSoft.front.tyre, rear: game.compounds.TarmacSoft.rear.tyre } };
}
const alfaStill = fixture('replay-alfa-still.bin');
const alfa = tarmacGiven('alfa-romeo-gta-1300-junior-1972');

test('the Alfa fixture: its start-line standstill on its Tarmac · Balanced values, 15.7 s, every 10th record', () => {
  assert.equal(alfaStill.n, 524);
  for (let i = 0; i < alfaStill.n; i++) assert.ok(alfaStill.speedKmh[i] < 0.5);
  assert.ok(Math.abs(alfaStill.t[alfaStill.n - 1] - 15.69) < 0.01, `${alfaStill.t[alfaStill.n - 1]} s`);
  // no spring rate or ring setting: the car's own; the bars the car's own (4,500 N/m front, none rear)
  assert.deepEqual([alfa.setup.front.k, alfa.setup.rear.k, alfa.setup.front.arb, alfa.setup.rear.arb], [200000, 26000, 4500, 0]);
  assert.ok(alfa.axles.rear.corner.axle && !alfa.axles.front.corner.axle, 'a live axle at the rear');
});

test("a live axle's own body rides on its wheels: the Alfa's driven setup fits, with its 50 kg axle counted on the tyres", () => {
  assert.ok(Math.abs(alfa.axles.rear.unsprungMass - (alfa.car.hub.rear.Mass + 25)) < 1e-9);
  assert.equal(alfa.axles.front.unsprungMass, alfa.car.hub.front.Mass);
  const c = checkSetup(alfaStill, alfa);
  assert.equal(c.state, 'fits'); assert.ok(c.mm <= 1.5, `${c.mm} mm`); assert.equal(c.held, 0);
});

test('the Alfa: a spring rate 1.5 times its own is off, at either axle', () => {
  const front = checkSetup(alfaStill, tarmacGiven('alfa-romeo-gta-1300-junior-1972', { front: 1.5 }));
  const rear = checkSetup(alfaStill, tarmacGiven('alfa-romeo-gta-1300-junior-1972', { rear: 1.5 }));
  assert.equal(front.state, 'off'); assert.ok(front.mm > 6, `front ${front.mm} mm`);
  assert.equal(rear.state, 'off'); assert.ok(rear.mm > 20, `rear ${rear.mm} mm`);
});

test("a live axle: the check holds its two springs' mean against the axle's mean load, so load moved from one of its wheels to the other changes nothing", () => {
  const moved = (k, n) => { const c = copy(alfaStill); for (let i = 0; i < c.n; i++) { c.wheelLoad[i * 4 + k] -= n; c.wheelLoad[i * 4 + (k ^ 1)] += n; } return c; };
  const before = checkSetup(alfaStill, alfa);
  assert.deepEqual(checkSetup(moved(2, 150), alfa), before);
  // an independent axle is read wheel by wheel: the same move at the front shows
  assert.ok(checkSetup(moved(0, 150), alfa).mm > before.mm + 1, `${checkSetup(moved(0, 150), alfa).mm} against ${before.mm}`);
});

test("a live axle: each wheel's travel comes from both springs, and the axle solved with those travels gives both springs back", () => {
  for (const [slug, cols] of [['alfa-romeo-gta-1300-junior-1972', alfaStill], ['lancia-fulvia-coupe-hf-1970', fixture('replay-fulvia-still.bin')]]) {
    const g = tarmacGiven(slug), ax = g.axles.rear, ring = g.setup.rear.ring, c = copy(cols);
    for (const [left, right] of [[0.03, -0.01], [-0.02, 0.025], [0.01, 0.01]]) {
      c.suspensionTravel[2] = ring + left; c.suspensionTravel[3] = ring + right;
      const r = buildReplay(c, g), tl = r.travel[2], tr = r.travel[3];
      const back = (a, b) => ax.freeLength + ring - ax.springLength(ax.corner.solve(a, 0, b)) - ring;
      assert.ok(Math.abs(back(tl, tr) - left) < 1e-3, `${slug} left ${back(tl, tr)} against ${left}`);
      assert.ok(Math.abs(back(tr, tl) - right) < 1e-3, `${slug} right ${back(tr, tl)} against ${right}`);
      if (left !== right) assert.ok(Math.abs(tl - tr) > 1.3 * Math.abs(left - right), `${slug}: the axle tilts more than its springs differ`);
      ax.corner.solve(0, 0);
    }
  }
});

test('the check counts a measured springExtra: 300 N more a side on the Skoda rear springs takes its driven setup off', () => {
  const withExtra = n => {
    const c = { ...skodaCar, running: { ...skodaCar.running, springExtraN: { rear: n } } };
    return { ...skoda, car: c, axles: { front: new Axle(c, 'front'), rear: new Axle(c, 'rear') } };
  };
  assert.deepEqual(checkSetup(skodaStill, withExtra(0)), checkSetup(skodaStill, skoda));
  const c = checkSetup(skodaStill, withExtra(300));
  assert.equal(c.state, 'off'); assert.ok(c.mm > 10, `${c.mm} mm`);
});

// The Lancia Fulvia's second drive: it stood 35.6 s; its springs sank by up to 33 mm while its
// tyres let go of the forces they held, to within 0.5 mm of rest by about 12 s and 0.1 mm by about
// 20. Its rear is a live axle.
const fulviaStill = fixture('replay-fulvia-still.bin');
const fulvia = tarmacGiven('lancia-fulvia-coupe-hf-1970');

test('the Fulvia fixture: its start-line standstill on its Tarmac · Balanced values, 35.6 s, every 20th record', () => {
  assert.equal(fulviaStill.n, 594);
  for (let i = 0; i < fulviaStill.n; i++) assert.ok(fulviaStill.speedKmh[i] < 0.5);
  assert.ok(Math.abs(fulviaStill.t[fulviaStill.n - 1] - 35.6) < 0.05, `${fulviaStill.t[fulviaStill.n - 1]} s`);
  assert.deepEqual(fulvia.car.running, { extraKg: 220.5, frontShare: 0.6467, springExtraN: { front: -47, rear: 90 }, settleSeconds: 12 });
  // the rear springs at the start and at the end of the standstill (mm): the car sinks
  const rear = i => (fulviaStill.suspensionTravel[i * 4 + 2] + fulviaStill.suspensionTravel[i * 4 + 3]) / 2 * 1000;
  assert.ok(rear(0) < 55 && rear(fulviaStill.n - 1) > 79, `${rear(0)} to ${rear(fulviaStill.n - 1)} mm`);
});

test('the Fulvia: with its measured springExtra the driven setup fits; without it, or with a spring 1.5 times as stiff, it does not', () => {
  const c = checkSetup(fulviaStill, fulvia);
  assert.equal(c.state, 'fits'); assert.ok(c.mm <= 1.5, `${c.mm} mm`); assert.equal(c.held, 0);
  const plain = { ...fulvia.car, running: { ...fulvia.car.running, springExtraN: undefined } };
  const without = checkSetup(fulviaStill, tarmacGiven('lancia-fulvia-coupe-hf-1970', {}, plain));
  assert.equal(without.state, 'off'); assert.ok(without.mm > 4, `${without.mm} mm`);
  for (const w of ['front', 'rear']) {
    const stiff = checkSetup(fulviaStill, tarmacGiven('lancia-fulvia-coupe-hf-1970', { [w]: 1.5 }));
    assert.equal(stiff.state, 'off', w); assert.ok(stiff.mm > 10, `${w} ${stiff.mm} mm`);
  }
});

test('the Fulvia: a standstill shorter than its 12 seconds of settling gets no verdict; one of 12 seconds or more is checked (its first drive stood 13.2)', () => {
  const first = s => slice(fulviaStill, 0, fulviaStill.t.findIndex(t => t > s));
  assert.deepEqual(checkSetup(first(11.5), fulvia), { state: 'unchecked', mm: null, held: 0 });
  assert.deepEqual(checkSetup(first(4), fulvia), { state: 'unchecked', mm: null, held: 0 });
  for (const s of [12.5, 13.2]) {
    const c = checkSetup(first(s), fulvia);
    assert.equal(c.state, 'fits', `${s} s`); assert.ok(c.mm <= 1.5, `${s} s: ${c.mm} mm`);
  }
  // read as it would be without the key, the first 4 seconds of a car still sinking say off: the
  // warning the key holds back would be false
  const plain = { ...fulvia.car, running: { ...fulvia.car.running, settleSeconds: undefined } };
  const early = checkSetup(first(4), tarmacGiven('lancia-fulvia-coupe-hf-1970', {}, plain));
  assert.equal(early.state, 'off'); assert.ok(early.mm > 4, `${early.mm} mm`);
});

// The Alpine A110: it stood 27.7 s at the start line and came to rest after about 10. Its rear
// springs (swing axles) hold a measured 367 N a side more than the weight on them.
const alpineStill = fixture('replay-alpine-still.bin');
const alpine = tarmacGiven('alpine-a110-1-8-1973');

test('the Alpine fixture: its start-line standstill on its Tarmac · Balanced values, 27.7 s, every 20th record', () => {
  assert.equal(alpineStill.n, 463);
  for (let i = 0; i < alpineStill.n; i++) assert.ok(alpineStill.speedKmh[i] < 0.5);
  assert.ok(Math.abs(alpineStill.t[alpineStill.n - 1] - 27.72) < 0.01, `${alpineStill.t[alpineStill.n - 1]} s`);
  assert.deepEqual(alpine.car.running, { extraKg: 243.4, frontShare: 0.4069, springExtraN: { rear: 367 }, settleSeconds: 10,
    contactTrack: { front: 1.364, rear: 1.373 } });
});

test('the Alpine: with its measured springExtra the driven setup fits; without it, or with a spring 1.5 times as stiff, it does not', () => {
  const c = checkSetup(alpineStill, alpine);
  assert.equal(c.state, 'fits'); assert.ok(c.mm <= 1.5, `${c.mm} mm`); assert.equal(c.held, 0);
  const plain = { ...alpine.car, running: { ...alpine.car.running, springExtraN: undefined } };
  const without = checkSetup(alpineStill, tarmacGiven('alpine-a110-1-8-1973', {}, plain));
  assert.equal(without.state, 'off'); assert.ok(without.mm > 4, `${without.mm} mm`);
  for (const w of ['front', 'rear']) {
    const stiff = checkSetup(alpineStill, tarmacGiven('alpine-a110-1-8-1973', { [w]: 1.5 }));
    assert.equal(stiff.state, 'off', w); assert.ok(stiff.mm > 6, `${w} ${stiff.mm} mm`);
  }
  // a standstill shorter than its 10 seconds of settling gets no verdict
  const first = slice(alpineStill, 0, alpineStill.t.findIndex(t => t > 8));
  assert.deepEqual(checkSetup(first, alpine), { state: 'unchecked', mm: null, held: 0 });
});

test('a measured contactTrack: the replay puts the wheel centres that far apart; without one, at the data\'s track', () => {
  const plain = { ...alpine.car, running: { ...alpine.car.running, contactTrack: undefined } };
  const a = buildReplay(alpineStill, alpine), b = buildReplay(alpineStill, tarmacGiven('alpine-a110-1-8-1973', {}, plain));
  for (const [k, w, side] of [[0, 'front', 1], [1, 'front', -1], [2, 'rear', 1], [3, 'rear', -1]]) {
    const d = a.centre(k, 0)[0] - b.centre(k, 0)[0];
    assert.ok(Math.abs(d - side * (alpine.car.running.contactTrack[w] - alpine.car.track[w]) / 2) < 1e-12, `wheel ${k}: ${d}`);
  }
  // it moves the fit: the leaning standstill's residuals change
  const m = a.at(20), n = b.at(20);
  assert.ok(m.residual.some((x, k) => Math.abs(x - n.residual[k]) > 1e-4));
});

test("a live axle whose springs sit in its middle: each wheel keeps the travel its own spring gives, as on a level axle (the two springs' equations cannot tell the wheels apart there)", () => {
  const game = JSON.parse(readFileSync(new URL('../setups-data/alfa-romeo-gta-1300-junior-1972.game.json', import.meta.url), 'utf8')).car;
  const rear = game.suspension.rear, body = rear.Bodies.find(b => b.IsAxle);
  assert.equal(rear.SpringHubAttachmentBody, body.Name);
  // the springs moved to the middle of the axle: a = 0.5
  rear.SpringHubAttachment = [body.Position[0], ...rear.SpringHubAttachment.slice(1)];
  const g = tarmacGiven('alfa-romeo-gta-1300-junior-1972', {}, game), ax = g.axles.rear, ring = g.setup.rear.ring;
  assert.equal(springAlong(ax), 0.5);
  const c = copy(alfaStill);
  c.suspensionTravel[2] = ring + 0.02; c.suspensionTravel[3] = ring - 0.01;
  const r = buildReplay(c, g);
  for (const [k, x] of [[2, ring + 0.02], [3, ring - 0.01]]) {
    const t = r.travel[k];
    assert.ok(Number.isFinite(t), `wheel ${k}: ${t}`);
    // the axle level at that travel has the recorded spring compression
    assert.ok(Math.abs(ax.forces(t, 0, ring, g.setup.rear.k).x - x) < 0.001, `wheel ${k}`);
  }
});

// ------------------------------------------------------------------ round 97: Bumps ×k, the plane and what is drawn bigger

const wheelsAt = pts => pts.map(ground => ({ ground }));
const CORNERS = [[0.75, 1.2], [-0.75, 1.2], [0.75, -1.1], [-0.75, -1.1]]; // x, z of the four wheels: FL, FR, RL, RR
const closeTo = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
/** The distance of p from the plane P, along its normal (+ above). */
const fromP = (p, P) => (p[1] - P.a * p[0] - P.b * p[2] - P.c) / Math.hypot(1, P.a, P.b);
/** rotation(pitch, roll) of replay.js: nose up by pitch, left side down by roll. */
const rot = (pitch, roll) => {
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  return [[cr, sr, 0], [-sr * cp, cr * cp, sp], [sr * sp, -cr * sp, cp]];
};
const anglesOf = R => ({ pitch: Math.atan2(R[1][2], R[2][2]), roll: Math.atan2(R[0][1], R[0][0]) });

test('drive round 97: the plane under the car: level, tilted, with one point missing; none with fewer than three or along a line', () => {
  const out = { a: 9, b: 9, c: 9 };
  // level, at 0.1 m: the plane y = 0.1, written into the object given
  assert.equal(groundPlane(wheelsAt(CORNERS.map(([x, z]) => [x, 0.1, z])), out), out, 'the object given, no other');
  for (const [k, v] of [['a', 0], ['b', 0], ['c', 0.1]]) closeTo(out[k], v, 1e-12, k);
  // tilted: y = 0.05 x - 0.1 z + 0.02 (left side up, nose down), every point on it
  const tilt = (x, z) => 0.05 * x - 0.1 * z + 0.02;
  groundPlane(wheelsAt(CORNERS.map(([x, z]) => [x, tilt(x, z), z])), out);
  for (const [k, v] of [['a', 0.05], ['b', -0.1], ['c', 0.02]]) closeTo(out[k], v, 1e-12, `tilted ${k}`);
  // least squares: one corner 4 cm up leaves a twist of 1 cm at each corner, alternately above and below
  groundPlane(wheelsAt(CORNERS.map(([x, z], i) => [x, tilt(x, z) + (i === 0 ? 0.04 : 0), z])), out);
  const res = CORNERS.map(([x, z], i) => tilt(x, z) + (i === 0 ? 0.04 : 0) - (out.a * x + out.b * z + out.c));
  for (const [i, s] of [[0, 1], [1, -1], [2, -1], [3, 1]]) closeTo(res[i], s * 0.01, 1e-12, `twist ${i}`);
  // one point missing (none, or not three finite numbers): the plane through the three others
  for (const gone of [undefined, null, [NaN, 0, 1], [0, Infinity, 1], [0, 0]]) {
    const w = wheelsAt(CORNERS.map(([x, z]) => [x, tilt(x, z), z]));
    w[2] = gone === undefined ? {} : { ground: gone };
    w[0].ground[1] += 0.03; // the three left define the plane: the first point lies on it
    groundPlane(w, out);
    for (const p of [w[0], w[1], w[3]].map(x => x.ground)) closeTo(fromP(p, out), 0, 1e-12, `three points, ${gone}`);
  }
  // fewer than three, or along one line: none (the moment is then drawn as it is)
  out.a = 7;
  assert.equal(groundPlane(wheelsAt([[0, 0, 1], [1, 0, 0]]), out), null);
  assert.equal(groundPlane(wheelsAt([[0, 0, 1], [1, NaN, 0], [2, 0, 0], [3, 0]]), out), null, 'two usable');
  assert.equal(groundPlane(wheelsAt([[0, 0, 0], [0, 0.1, 1], [0, 0.2, 2], [0, 0.3, 3]]), out), null, 'along one line');
  assert.equal(out.a, 7, 'not written');
});

test('drive round 97: a road that lies in the plane is drawn as it is; a bump of h on a level road is drawn at k h; on a tilted plane only the distance from it is multiplied', () => {
  const k = 5;
  // a road in a tilted plane: every point of its lines, cross lines, outer lines and outer ends stays (within rounding)
  const P = { a: 0.07, b: -0.12, c: 0.03 }, on = (x, z) => [x, P.a * x + P.b * z + P.c, z];
  const road = {
    lines: [[on(0.8, -4), on(0.8, 0), on(0.8, 4)], [on(-0.8, -4), on(-0.8, 4)]], cross: [[on(0.8, 1), on(-0.8, 1)]],
    kinds: null, outer: [[on(1.55, -4), on(1.55, 4)], [on(-1.55, -4)]], crossOuter: [[on(1.55, 1), on(-1.55, 1)]],
  };
  const before = JSON.parse(JSON.stringify(road));
  bumpRoad(road, P, k);
  for (const key of ['lines', 'cross', 'outer', 'crossOuter']) {
    road[key].forEach((line, i) => line.forEach((p, j) => p.forEach((v, q) => closeTo(v, before[key][i][j][q], 1e-15, `${key} ${i} ${j}`))));
  }
  // a level road (the plane y = 0) with a bump of h 3 m ahead: drawn at k h, straight up, the level points as they were
  const h = 0.04, level = { a: 0, b: 0, c: 0 };
  const flat = { lines: [[[0.8, 0, 2], [0.8, h, 3], [0.8, 0, 4]], [[-0.8, 0, 3]]], cross: [[[0.8, h, 3], [-0.8, 0, 3]]] };
  bumpRoad(flat, level, k);
  assert.deepEqual(flat.lines[0], [[0.8, 0, 2], [0.8, k * h, 3], [0.8, 0, 4]]);
  assert.deepEqual(flat.cross[0], [[0.8, k * h, 3], [-0.8, 0, 3]]);
  // a tilted plane with a bump of h along its normal: k h from the plane, at the same foot on the plane
  const n = [-P.a, 1, -P.b].map(v => v / Math.hypot(1, P.a, P.b)), foot = on(0.4, 2.5);
  const p = foot.map((v, q) => v + h * n[q]);
  closeTo(fromP(p, P), h, 1e-15, 'h before');
  fromPlane(p, P, k);
  closeTo(fromP(p, P), k * h, 1e-15, 'k h after');
  p.forEach((v, q) => closeTo(v - k * h * n[q], foot[q], 1e-15, `the foot ${q}`));
  // below the plane alike; k = 1 leaves everything
  const below = foot.map((v, q) => v - h * n[q]);
  fromPlane(below, P, k);
  closeTo(fromP(below, P), -k * h, 1e-15, 'below');
  const same = [0.3, 0.5, 1];
  fromPlane(same, P, 1);
  assert.deepEqual(same, [0.3, 0.5, 1]);
});


test('drive round 97: the plane\'s normal; the body at rest on the plane: its up along the normal, its ground in the plane, its origin over or under the moment\'s', () => {
  for (const P of [{ a: 0, b: 0, c: 0 }, { a: 0, b: 0, c: 0.2 }, { a: 0.06, b: -0.09, c: 0.01 }, { a: -0.3, b: 0.2, c: -0.05 }]) {
    const L = Math.hypot(1, P.a, P.b), n = planeNormal(P);
    [-P.a / L, 1 / L, -P.b / L].forEach((v, q) => closeTo(n[q], v, 1e-15, `the normal ${q}`));
    closeTo(Math.hypot(...n), 1, 1e-15, 'of length 1');
    // along the normal from a point on the plane: that far from it
    const foot = [0.4, P.a * 0.4 + P.b * 2.5 + P.c, 2.5];
    closeTo(fromP(foot.map((v, q) => v + 0.03 * n[q]), P), 0.03, 1e-15, 'the distance along it');
    const t = [0.05, P.c + 0.3, -0.1], rest = restPose(P, t);
    // a rotation, made as replay.js makes one: the plane's own pitch and roll
    const { pitch, roll } = anglesOf(rest.R);
    rot(pitch, roll).forEach((r, i) => r.forEach((v, j) => closeTo(rest.R[i][j], v, 1e-15, 'rotation(pitch, roll)')));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) closeTo(rest.R[i].reduce((s, v, q) => s + v * rest.R[j][q], 0), i === j ? 1 : 0, 1e-12, 'orthonormal');
    // the body's up is the plane's normal
    rest.R.map(row => row[1]).forEach((v, q) => closeTo(v, n[q], 1e-15, `up ${q}`));
    // its origin on the plane, straight over or under the moment's; the body's ground (y = 0) lies in the plane
    closeTo(rest.t[0], t[0], 0, 'x kept');
    closeTo(rest.t[2], t[2], 0, 'z kept');
    closeTo(fromP(rest.t, P), 0, 1e-15, 'on the plane');
    for (const [x, z] of CORNERS) {
      const p = [0, 1, 2].map(i => rest.R[i][0] * x + rest.R[i][2] * z + rest.t[i]);
      closeTo(fromP(p, P), 0, 1e-15, `the ground under ${x}, ${z}`);
    }
    // the heading kept: the body's forward has no sideways part
    closeTo(rest.R[0][2], 0, 0, 'forward stays in the x = 0 plane');
    assert.notEqual(rest.t, t, 'a new origin, the moment\'s kept');
  }
});
