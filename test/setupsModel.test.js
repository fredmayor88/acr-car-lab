import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changed, check, decimals, format, options, parse, problems, rangeTip, settle, step }
  from '../js/setups/model.js';

const data = JSON.parse(readFileSync('setups-data/lancia-stratos.json', 'utf8'));
const P = id => data.params.find(p => p.id === id);
const ring = P('Suspensions.Front.AdjusterRing');
const toe = P('Wheels.Front.Toe');
const spring = P('Suspensions.Front.SpringStiffness');
const tarmac = data.setups.find(s => s.surface === 'Tarmac').values;

test('decimals show every step', () => {
  assert.equal(decimals(0.001), 3);
  assert.equal(decimals(0.0001), 4);
  assert.equal(decimals(7500), 0);
  assert.equal(decimals(0.1), 1);
});

test('typed values: a decimal comma works, out of range is refused, off-grid snaps with a note', () => {
  assert.deepEqual(parse(ring, '0,057'), { ok: true, value: 0.057 });
  assert.equal(parse(ring, '0.3').ok, false);
  assert.match(parse(ring, '0.3').error, /0\.000 to 0\.250/);
  assert.equal(parse(ring, 'abc').ok, false);
  const r = parse(spring, '60000');
  assert.equal(r.value, 57500);
  assert.match(r.note, /steps of 7500/);
  assert.deepEqual(parse(toe, '-0.0003'), { ok: true, value: -0.0003 });
});

test('a step stays on the grid and inside the range', () => {
  assert.equal(step(ring, 0.05, 1), 0.051);
  assert.equal(step(ring, 0.05, -1, 10), 0.04);
  assert.equal(step(ring, 0.25, 1), 0.25);
  assert.equal(step(toe, 0, 1), 0.0001);
  assert.equal(step(spring, 35000, -1), 35000);
});

test('the game defaults are all legal', () => {
  for (const s of data.setups) assert.deepEqual(problems(data.params, s.values), [], s.name);
});

test('a new disc brings a caliper that fits it, and pads of the same grade', () => {
  const v = settle(data.params, { ...tarmac, 'Brakes.Front.Disc': 'Girling_271mm_Type1_271x22_Planar_5x108_GirlingDisc00' });
  const cal = options(P('Brakes.Front.Caliper'), v).map(o => o.id);
  assert.ok(cal.includes(v['Brakes.Front.Caliper']));
  assert.equal(format(P('Brakes.Front.PadCompound'), v['Brakes.Front.PadCompound']), 'Medium');
  assert.match(v['Brakes.Front.PadCompound'], /^Type07_/);
  assert.deepEqual(problems(data.params, v), []);
});

test('an option from another car is caught', () => {
  const v = { ...tarmac, 'Brakes.Front.Disc': 'Nope' };
  assert.deepEqual(problems(data.params, v).map(x => x.id), ['Brakes.Front.Disc', 'Brakes.Front.Caliper']);
});

test('changed lists the values that differ from the base', () => {
  assert.deepEqual([...changed(data.params, { ...tarmac, 'Wheels.Front.Toe': 0.0002 }, tarmac)], ['Wheels.Front.Toe']);
});

test('check refuses fractions on a whole-number setting', () => {
  assert.equal(check(P('Differentials.Rear.LSDFrictionPlates'), 3.5).ok, false);
});

test('a rubber bump stop: nothing before contact, then progressively stiffer', async () => {
  const { rubberForce } = await import('../js/setups/derived.js');
  // DA_Bumpstop_17, the Stratos front stop
  const stop = { Length: 0.03, BaseArea: 0.002, AreaReduction: 0.35, C1Coeff: 0.75, C2Coeff: 0.16 };
  assert.equal(rubberForce(stop, 0), 0);
  assert.equal(rubberForce(stop, -0.01), 0);
  const f = [0.002, 0.005, 0.01, 0.02].map(d => rubberForce(stop, d));
  for (let i = 1; i < f.length; i++) assert.ok(f[i] > f[i - 1]);
  // stiffer per millimetre the further in: progressive
  assert.ok((f[3] - f[2]) / 10 > (f[1] - f[0]) / 3);
  // the game's own formula (acr.exe 0x144ee67f0): at 10 mm in, s = 1.5
  const s = 1.5, at10 = 2 * (0.75 + 0.16 * s) * (s - 1 / (s * s)) * 0.002 * (1 - 0.35 / s) * 1e6;
  assert.ok(Math.abs(f[2] - at10) < 1e-6);
  // past 70 % of its length the rubber adds nothing more; past 85 % a rigid contact takes over
  assert.equal(rubberForce(stop, 0.022), rubberForce(stop, 0.025));
  assert.ok(rubberForce(stop, 0.03) > 5 * rubberForce(stop, 0.025));
  // a straight block of the same rubber is stiffer than the tapered one
  assert.ok(rubberForce({ ...stop, AreaReduction: 0 }, 0.005) > f[1]);
});

test('the damper: slow below the knee speed, fast above it, in both directions', async () => {
  const { damperForce } = await import('../js/setups/dynamics.js');
  const d = { slowBump: 4000, fastBump: 2000, slowRebound: 6000, fastRebound: 3000, kneeBump: 0.1, kneeRebound: 0.1 };
  assert.equal(damperForce(0, d), 0);
  assert.equal(damperForce(0.05, d), 200);
  assert.equal(damperForce(0.2, d), 4000 * 0.1 + 2000 * 0.1);
  assert.equal(damperForce(-0.05, d), -300);
  assert.equal(damperForce(-0.3, d), -(6000 * 0.1 + 3000 * 0.2));
});

test('the 3D view: +x is the car\'s left, and the Front view looks at the front of the car', async () => {
  globalThis.window ??= {};
  const { View3D } = await import('../js/setups/view3d.js');
  const v = Object.create(View3D.prototype);
  v.pan = [0, 0, 0]; v.target = [0, 0.3, 0];
  const P = p => v.project(p, 1000, 600);
  // from behind (the Rear view), looking forward: the car's left is on the left of the screen
  v.cam = { yaw: Math.PI, pitch: 0.06, dist: 4.3 };
  assert.ok(P([0, 0.3, -0.9])[2] < P([0, 0.3, 1.3])[2], 'rear view: the rear is nearer');
  assert.ok(P([0.7, 0.3, 0])[0] < 500, 'rear view: +x (left) on the left of the screen');
  // the Front view: the front is nearer, and the car's left is on the right of the screen
  v.cam = { yaw: 0, pitch: 0.06, dist: 4.3 };
  assert.ok(P([0, 0.3, 1.3])[2] < P([0, 0.3, -0.9])[2], 'front view: the front is nearer');
  assert.ok(P([0.7, 0.3, 0])[0] > 500, 'front view: +x (left) on the right of the screen');
});

test('drive round 65: the tooltip of the range bar: the range, and how to set it only while the value can be changed', () => {
  assert.equal(rangeTip(spring), '35000 to 80000 N/m. Click or drag to set.');
  assert.equal(rangeTip(spring, false), '35000 to 80000 N/m. Click or drag to set.');
  assert.equal(rangeTip(spring, true), '35000 to 80000 N/m.');
  const plates = P('Differentials.Rear.LSDFrictionPlates');
  assert.equal(plates.unit, '');
  assert.equal(rangeTip(plates, true), `${plates.min} to ${plates.max}.`);
  assert.equal(rangeTip(plates), `${plates.min} to ${plates.max}. Click or drag to set.`);
});
