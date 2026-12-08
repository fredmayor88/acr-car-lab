// A moment of a recorded drive on a car with a live axle (the Alfa Romeo GTA's and the Lancia
// Fulvia's rear): the page draws each wheel with the other wheel's travel, reads the spring and the
// stops where they sit on the axle, and marks a bump where the axle reaches its stop
// (js/setups/replay.js wheelState, wheelForces, bumpStopTravel). On a car without a live axle the
// same functions give what the page worked out before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { columns, FIELDS, marks } from '../js/setups/telemetry.js';
import { Axle, springForce } from '../js/setups/derived.js';
import { Corner } from '../js/setups/kinematics.js';
import { buildReplay, bumpStopTravel, levers, wheelForces, wheelState } from '../js/setups/replay.js';

const fixture = name => columns(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const copy = c => {
  const out = { n: c.n, step: c.step, t: c.t.slice(), clock: c.clock.slice() };
  for (const name of Object.keys(FIELDS)) out[name] = c[name].slice();
  return out;
};
/** The page's given for a car's `Tarmac · Balanced` setup (rings and springs of the setup, else the car's own). */
function tarmac(slug) {
  const car = JSON.parse(readFileSync(new URL(`../setups-data/${slug}.game.json`, import.meta.url), 'utf8')).car;
  const v = JSON.parse(readFileSync(new URL(`../setups-data/${slug}.json`, import.meta.url), 'utf8'))
    .setups.find(s => s.name === 'Tarmac · Balanced').values;
  const axles = { front: new Axle(car, 'front'), rear: new Axle(car, 'rear') }, setup = {};
  for (const [w, A] of [['front', 'Front'], ['rear', 'Rear']]) {
    const ax = axles[w];
    setup[w] = { ring: v[`Suspensions.${A}.AdjusterRing`] ?? ax.ring0, k: v[`Suspensions.${A}.SpringStiffness`] ?? ax.k0, rod: 0 };
  }
  return { car, axles, setup, tyres: { front: car.compounds.TarmacSoft.front.tyre, rear: car.compounds.TarmacSoft.rear.tyre } };
}
const LIVE = [['alfa-romeo-gta-1300-junior-1972', 'replay-alfa-still.bin'], ['lancia-fulvia-coupe-hf-1970', 'replay-fulvia-still.bin']];

/** A rolled moment: the rear springs recorded 30 mm more (left) and 10 mm less (right) than the ring. */
function rolled(slug, fx) {
  const g = tarmac(slug), c = copy(fixture(fx)), ring = g.setup.rear.ring;
  c.suspensionTravel[2] = ring + 0.03; c.suspensionTravel[3] = ring - 0.01;
  const r = buildReplay(c, g);
  return { g, ax: g.axles.rear, ring, recorded: [ring + 0.03, ring - 0.01], tl: r.travel[2], tr: r.travel[3] };
}

test('a live axle in a replay: each wheel drawn with the other wheel\'s travel has the spring compression that was recorded, and the two halves of the axle meet', () => {
  for (const [slug, fx] of LIVE) {
    const { ax, ring, recorded, tl, tr } = rolled(slug, fx);
    const W = ax.corner.axle.width, name = ax.corner.axle.name;
    const left = wheelState(new Corner(ax.susp), ax, tl, tr, 0), right = wheelState(new Corner(ax.susp), ax, tr, tl, 0);
    const comp = st => ax.freeLength + ring - ax.springLength(st);
    assert.ok(Math.abs(comp(left) - recorded[0]) < 0.001, `${slug} left: ${comp(left)} against ${recorded[0]}`);
    assert.ok(Math.abs(comp(right) - recorded[1]) < 0.001, `${slug} right: ${comp(right)} against ${recorded[1]}`);
    // the middle of the axle, from each wheel's side: the same height, no step
    const mid = st => Corner.at(st, name, [W / 2, 0, 0])[1];
    assert.ok(Math.abs(mid(left) - mid(right)) < 0.001, `${slug}: ${mid(left)} against ${mid(right)}`);
    // drawn as a level axle the halves would sit at their own wheels' heights, far apart
    const levelL = new Corner(ax.susp).solve(tl, 0), levelR = new Corner(ax.susp).solve(tr, 0);
    assert.ok(Math.abs(mid(levelL) - mid(levelR)) > 0.04, `${slug}: the level reading would step by ${mid(levelL) - mid(levelR)}`);
  }
});

test('a live axle in a replay: the table\'s spring force is the one the recorded spring compression gives', () => {
  for (const [slug, fx] of LIVE) {
    const { g, ax, recorded, tl, tr } = rolled(slug, fx);
    const s = g.setup.rear, L = levers(ax);
    const F = wheelForces(ax, s, tl, tr);
    // where the spring sits on the axle; at that height the spring has the recorded compression
    const te = (1 - L.spring) * tl + L.spring * tr, at = ax.forces(te, 0, s.ring, s.k);
    assert.ok(Math.abs(at.x - recorded[0]) < 0.001, `${slug}: ${at.x}`);
    const want = springForce(ax.hub, s.k, recorded[0]) * at.mrS;
    assert.ok(Math.abs(F.spring - want) < 0.01 * want, `${slug}: ${F.spring} N against ${want} N`);
    // read at the wheel's own travel it would be more than 5 % off
    assert.ok(Math.abs(wheelForces(ax, s, tl).spring - want) > 0.05 * want, slug);
  }
});

test('a live axle in a replay: a bump is marked where the axle reaches its stop, not where the wheel alone would', () => {
  for (const [slug, fx] of LIVE) {
    const g = tarmac(slug), c = fixture(fx), ax = g.axles.rear, bump = ax.stopTravels().bump, n = c.n;
    const stops = { front: g.axles.front.stopTravels().bump, rear: bump };
    assert.ok(levers(ax).up > 0.1, `${slug}: the stop sits on the axle`);
    const bumps = travel => marks(c, bumpStopTravel(travel, g.axles), stops).filter(m => m.kind === 'bump').map(m => m.wheel);
    const level = travel => marks(c, travel, stops).filter(m => m.kind === 'bump').map(m => m.wheel);
    const travel = (l, r) => { const t = new Float64Array(n * 4); for (let i = 0; i < n; i++) { t[i * 4 + 2] = l; t[i * 4 + 3] = r; } return t; };
    // the left wheel 5 mm past the level axle's stop, the right one 60 mm below it: the axle at the
    // stop has not reached it
    const near = travel(bump + 0.005, bump - 0.06);
    assert.deepEqual(level(near), [2], slug);
    assert.deepEqual(bumps(near), [], slug);
    // the left wheel 20 mm past it, the right one 30 mm below it: the axle at the left stop is past
    // it, at the right one not
    assert.deepEqual(bumps(travel(bump + 0.02, bump - 0.03)), [2], slug);
    // the left wheel 10 mm past it, the right one 55 mm below it: at the stop's place (Alfa 0.131 of
    // the way along the axle) the axle is 1.5 mm past the stop; at the spring's (0.181) it would be
    // 1.8 mm short of it
    assert.deepEqual(bumps(travel(bump + 0.01, bump - 0.055)), [2], slug);
  }
});

test("a live axle in a replay: the table's stop forces are read where the stops sit on the axle", () => {
  const g = tarmac('alfa-romeo-gta-1300-junior-1972'), ax = g.axles.rear, s = g.setup.rear, L = levers(ax);
  const st = ax.stopTravels(), at = (x, t, t2) => (1 - x) * t + x * t2;
  // the left wheel 2 mm short of the bump stop's travel, the right one 40 mm past it: the axle has
  // reached the stop where it sits (3.5 mm in), the left wheel alone has not
  let tl = st.bump - 0.002, tr = st.bump + 0.04;
  assert.ok(at(L.up, tl, tr) > st.bump);
  let F = wheelForces(ax, s, tl, tr);
  assert.ok(F.bump > 5, `bump ${F.bump} N`);
  assert.equal(wheelForces(ax, s, tl, tl).bump, 0);
  assert.ok(Math.abs(F.bump - wheelForces(ax, s, at(L.up, tl, tr), at(L.up, tl, tr)).bump) < 1e-6);
  // the left wheel 2 mm past the droop stop's travel, the right one 40 mm short of it: the axle
  // has not reached the stop where it sits, the left wheel alone has
  tl = st.droop - 0.002; tr = st.droop + 0.04;
  assert.ok(at(L.down, tl, tr) > st.droop);
  F = wheelForces(ax, s, tl, tr);
  assert.equal(F.droop, 0);
  assert.ok(wheelForces(ax, s, tl, tl).droop > 5, `droop ${wheelForces(ax, s, tl, tl).droop} N`);
});

test('without a live axle the moment\'s state, forces and bump marks are what the page worked out before', () => {
  for (const slug of ['lancia-stratos', 'mini-cooper-s-1964', 'alpine-a110-1-8-1973']) {
    const car = JSON.parse(readFileSync(new URL(`../setups-data/${slug}.game.json`, import.meta.url), 'utf8')).car;
    const axles = { front: new Axle(car, 'front'), rear: new Axle(car, 'rear') };
    for (const w of ['front', 'rear']) {
      const ax = axles[w], s = { ring: ax.ring0, k: ax.k0, rod: 0 };
      assert.equal(levers(ax).live, false);
      for (const [t, other] of [[0.012, -0.03], [-0.02, 0.025]]) {
        assert.deepEqual(wheelState(new Corner(ax.susp), ax, t, other, 0), new Corner(ax.susp).solve(t, 0), `${slug} ${w}`);
        // the page's reading before: Axle.forces at each millimetre, straight between them
        const at = mm => { const F = ax.forces(mm / 1000, 0, s.ring, s.k); return { spring: F.spring * F.mrS, bump: F.up * F.mrUp, droop: F.down * F.mrDn }; };
        const i = Math.floor(t * 1000), u = t * 1000 - i, A = at(i), B = at(i + 1);
        const before = { spring: A.spring + (B.spring - A.spring) * u, bump: A.bump + (B.bump - A.bump) * u, droop: A.droop + (B.droop - A.droop) * u };
        // (the same within the solver's last digits: Axle.forces starts from the corner's last solution)
        const got = wheelForces(ax, s, t, other);
        for (const k of ['spring', 'bump', 'droop']) assert.ok(Math.abs(got[k] - before[k]) < 1e-6, `${slug} ${w} ${k}: ${got[k]} against ${before[k]}`);
      }
    }
    const travel = Float64Array.from({ length: 40 }, (_, i) => (i % 7) / 100);
    assert.equal(bumpStopTravel(travel, axles), travel, slug);
  }
});
