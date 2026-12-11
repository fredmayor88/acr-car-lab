// Every car has a Setups tab, and the model that draws it holds for every one of them: the
// suspensions the game builds in ways the Stratos does not have (live axles, stops with mounting
// points of their own, droop straps, a rising-rate spring), each car's own loaded weight, the
// ranges that differ by surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { Axle, CREW_KG, STIFFNESS_STEP, WEIGHT_WINDOW_S, frontShare, frontShareAround, heldWidths, leftShare, leftShareAround, rubberForce, sprungLoads, springForce,
  BAR_LAYERS, springWidth, stepZones, stiffnessAt, stiffnessProfile, stopWidth, travelBar, travelEnds, unsprungKg,
  axleZ, bodyFloor, floorAt, floorHull, floorLanes, floorProfileAt, rideLanes, rideRefOfLanes } from '../js/setups/derived.js';
import { AxleSim, BodySim, FLOOR_C, FLOOR_K, FLOOR_POINTS, HAND_FORCE_DOWN, HAND_REACH_DOWN, floorRates, floorShareCount } from '../js/setups/dynamics.js';
import { buildScene, layout, rideLabels } from '../js/setups/view3d.js';
import { check } from '../js/setups/model.js';

const json = p => JSON.parse(readFileSync(p, 'utf8'));
const pageSource = readFileSync('js/setups/page.js', 'utf8');
const cars = json('data/index.json').cars.map(c => c.slug);
const P306 = 'peugeot-306-ii-maxi-1997'; // drive round 121: the first car whose floor was its real profile; since round 124 every car's
/**
 * Drive round 124: where ride height was measured from before this round, on every car but the 306: the floor's plane
 * (bodyFloor) at each axle over the wheel centre at the design position (derived.js rideRefOf, gone with the rectangle).
 * The tests work out the numbers of before from it. -> { front, rear } (m, up +)
 */
function planeRef(floor, car) {
  const z = axleZ(car);
  return { front: floorAt(floor, z.front) - car.baseY.front, rear: floorAt(floor, z.rear) - car.baseY.rear };
}
const load = slug => {
  const data = json(`setups-data/${slug}.json`), game = json(`setups-data/${slug}.game.json`).car;
  // as useGame measures it on every car (drive round 129 fix 1: per lane, and the least of the lanes) at each axle
  game.floor = bodyFloor(data.body, game);
  game.rideLanes = rideLanes(data.body, game);
  game.rideRef = rideRefOfLanes(game.rideLanes);
  return { data, game, axles: { front: new Axle(game, 'front'), rear: new Axle(game, 'rear') } };
};
const cap = w => w[0].toUpperCase() + w.slice(1);
const given = (v, w) => ({ ring: v[`Suspensions.${cap(w)}.AdjusterRing`], k: v[`Suspensions.${cap(w)}.SpringStiffness`],
  camber: v[`Wheels.${cap(w)}.Camber`], toe: v[`Wheels.${cap(w)}.Toe`] });

test('every car on the site has its setups data, its game data and its Setups page', () => {
  assert.equal(cars.length, 20);
  for (const slug of cars) {
    for (const f of [`setups-data/${slug}.json`, `setups-data/${slug}.game.json`, `${slug}/setups/index.html`]) {
      assert.ok(existsSync(f), f);
    }
    assert.match(readFileSync(`${slug}/gears/index.html`, 'utf8'), /<a href="\.\.\/setups\/">Setups<\/a>/, slug);
  }
});

test('every default setup of every car is legal on its own surface, but for the one the game ships outside its range', () => {
  const offRange = [];
  for (const slug of cars) {
    const { params, setups } = json(`setups-data/${slug}.json`);
    for (const s of setups) {
      for (const p of params) {
        const v = s.values[p.id];
        assert.ok(v !== undefined, `${slug} ${s.name}: ${p.label} has no value`);
        if (p.kind === 'option') {
          const opts = p.options ?? p.optionsBy[s.values[p.dependsOn]] ?? [];
          assert.ok(opts.some(o => o.id === v), `${slug} ${s.name}: ${p.label} = ${v}`);
        } else if (p.kind !== 'bool') {
          const r = check({ ...p, ...p.bySurface?.[s.surface] }, v);
          if (!r.ok || Math.abs(r.value - v) > 1e-9) offRange.push(`${slug} ${s.surface} ${p.label} ${v}`);
        }
      }
    }
  }
  // the Polo's tarmac front anti-roll bar: the game's own preset, 2000 N/m past the range it gives
  assert.deepEqual(offRange, ['volkswagen-polo-gti-r5-2018 Tarmac Anti-roll Bar Stiffness Front 19500']);
});

test('a surface can have its own range: the i20 gravel springs', () => {
  const p = json('setups-data/hyundai-i20-rally2-2021.json').params.find(q => q.id === 'Suspensions.Front.SpringStiffness');
  assert.deepEqual([p.min, p.max, p.step], [38000, 56000, 6000]);
  assert.deepEqual(p.bySurface, { Gravel: { min: 21000, max: 27000, step: 2000 } });
});

test('settings the default setups leave alone come from the car: brake parts, master cylinders, the proportioning valve', () => {
  const alfa = json('setups-data/alfa-romeo-gta-1300-junior-1972.json');
  const by = Object.fromEntries(alfa.params.map(p => [p.id, p]));
  assert.deepEqual([by['Brakes.BrakesMain.ProportioningPreload'].min, by['Brakes.BrakesMain.ProportioningPreload'].max], [1.75, 4]);
  assert.equal(alfa.setups[0].values['Brakes.BrakesMain.MasterCylinder'], 'AlfaRomeoGiuliaGTA1300Junior_Set0');
  assert.deepEqual(by['Brakes.Rear.Disc'].corners, ['Brakes.RearLeft.Disc', 'Brakes.RearRight.Disc']);
  // the Fiat 124's valve tops out one step past the 2.05 in its data, as on its setup screen
  const f124 = json('setups-data/fiat-124-abarth-rally-16v-1974.json').params.find(p => p.suffix === 'ProportioningPreload');
  assert.deepEqual([f124.min, f124.max, f124.step], [0.85, 2.1, 0.25]);
  // the Xsara's engine and throttle maps are written with a new setup, though the page does not edit them
  const xsara = json('setups-data/citroen-xsara-wrc-2003.json');
  assert.deepEqual(Object.keys(xsara.setups[0].unedited), ['Other.Electronic.EngineMap', 'Other.Electronic.ThrottleMap']);
});

test('every car: both axles solve, every default setup rests between its stops with sane numbers', () => {
  for (const slug of cars) {
    const { data, game, axles } = load(slug);
    for (const s of data.setups) {
      for (const w of ['front', 'rear']) {
        const m = axles[w].measure(given(s.values, w), 0.3);
        for (const k of ['travel', 'wheelRate', 'springRate', 'frequency', 'camber', 'toeOut', 'motionRatio']) {
          assert.ok(Number.isFinite(m[k]), `${slug} ${s.name} ${w}: ${k}`);
        }
        assert.ok(Math.abs(m.travel) < 0.11, `${slug} ${s.name} ${w}: travel ${m.travel}`);
        // one exception, pinned: the Alpine's front on its gravel and snow defaults (the same front
        // spring) is 0.999 Hz at its measured weight. At its data's weight that front rested 0.9 mm
        // into its droop stop (wheel rate 39,560 N/m, 2.74 Hz); at the measured weight, heavier in
        // front, it rests about 16 mm of wheel travel clear of the stop, on the soft spring alone
        // (5,804 N/m)
        if (slug === 'alpine-a110-1-8-1973' && ['Gravel · Balanced', 'Snow · Balanced'].includes(s.name) && w === 'front') {
          assert.ok(m.frequency > 0.999 && m.frequency < 1, `${slug} ${s.name} ${w}: ${m.frequency} Hz`);
        } else {
          assert.ok(m.frequency > 1 && m.frequency < 3.5, `${slug} ${s.name} ${w}: ${m.frequency} Hz`);
        }
        assert.ok(m.motionRatio > 0.15 && m.motionRatio < 1.05, `${slug} ${w}: motion ratio ${m.motionRatio}`);
        assert.ok(m.bump && m.droop, `${slug} ${w}: both stops`);
      }
    }
    assert.ok(game.mass > 500 && game.fuel.density === 0.74, slug);
  }
});

test('the loaded weight: on the Stratos it is what its springs hold at the design position, as measured', () => {
  const { game, axles } = load('lancia-stratos');
  const total = game.mass + game.fuel.litres * game.fuel.density + CREW_KG;
  assert.ok(Math.abs(total - (1036.9 + 49.9)) < 0.2, String(total));
  for (const w of ['front', 'rear']) {
    assert.ok(Math.abs(axles[w].load / axles[w].designLoad - 1) < 0.006, `${w}: ${axles[w].load} against ${axles[w].designLoad}`);
    assert.equal(sprungLoads(game)[w], axles[w].load);
  }
});

test('the loaded weight: the Skoda runs at its own measured weight and front share, and rests where it was recorded', () => {
  const { data, game, axles } = load('skoda-fabia-rs-rally2-2022');
  assert.deepEqual(game.running, { extraKg: 322.8, frontShare: 0.5557 });
  const total = game.mass + game.fuel.litres * game.fuel.density + game.running.extraKg;
  assert.ok(Math.abs(total - (1097.42 + 322.8)) < 0.01, String(total));
  const loads = sprungLoads(game);
  assert.ok(Math.abs(loads.front - 3348.7) < 1, `front ${loads.front}`);
  assert.ok(Math.abs(loads.rear - 2677.3) < 1, `rear ${loads.rear}`);
  for (const w of ['front', 'rear']) assert.equal(axles[w].load, loads[w]);
  // the spring compression at rest by the model, against the recorded axle means at standstill
  // (2026-12-08: the Tarmac default on an Alsace stage, the Gravel default on Greece Loutraki)
  for (const [name, recorded] of [['Tarmac · Balanced', { front: 63.19, rear: 56.24 }], ['Gravel · Balanced', { front: 150.05, rear: 133.03 }]]) {
    const v = data.setups.find(s => s.name === name).values;
    for (const w of ['front', 'rear']) {
      const g = given(v, w), m = axles[w].measure(g, 0.3);
      const x = axles[w].forces(m.travel, 0, g.ring, g.k).x * 1000;
      assert.ok(Math.abs(x - recorded[w]) < 1, `${name} ${w}: ${x} mm against ${recorded[w]}`);
    }
  }
});

test('the loaded weight: each car measured on a recording runs at its own weight and front share, and rests where it was recorded', () => {
  // the spring compression at rest by the model, against the recorded axle means at standstill
  // (2026-12-08: the Tarmac default on an Alsace stage). Only the Mini's spring rate is the car's
  // own (its setup has none), taken as the page takes it; both of its rings are in its setups. A
  // case: the slug, its running weight, its data mass and its fuel in litres, each spring's load in
  // N, the recorded rest in mm and the margin for it in mm
  const cases = [
    ['fiat-131-abarth-1976', { extraKg: 268.4, frontShare: 0.5199 }, 875.1, 46, { front: 2528.8, rear: 2335.0 }, { front: 71.5, rear: 97.6 }, 2.5],
    ['mini-cooper-s-1964', { extraKg: 193.8, frontShare: 0.6034 }, 588.0, 20, { front: 2061.5, rear: 1355.1 }, { front: 16.3, rear: 10.9 }, 1],
    ['peugeot-306-ii-maxi-1997', { extraKg: 290.0, frontShare: 0.6279 }, 833.9, 20, { front: 2872.4, rear: 1702.0 }, { front: 42.9, rear: 45.4 }, 1],
    ['peugeot-208-rally4', { extraKg: 254.7, frontShare: 0.5425 }, 984.6, 20, { front: 2931.4, rear: 2472.5 }, { front: 66.4, rear: 62.1 }, 1],
    ['lancia-037-evoluzione-2-1984', { extraKg: 263.8, frontShare: 0.4454 }, 870.1, 46, { front: 2134.5, rear: 2658.1 }, { front: 43.9, rear: 67.4 }, 1],
    ['fiat-124-abarth-rally-16v-1974', { extraKg: 203.0, frontShare: 0.5705 }, 860.6, 20, { front: 2633.2, rear: 1982.3 }, { front: 35.1, rear: 45.9 }, 1],
    ['lancia-delta-s4-1986', { extraKg: 273.8, frontShare: 0.4437 }, 870.1, 46, { front: 2128.4, rear: 2668.2 }, { front: 43.2, rear: 60.8 }, 1.5],
    ['audi-quattro-gr4-1981', { extraKg: 289.3, frontShare: 0.5983 }, 1065.35, 20, { front: 3423.9, rear: 2299.2 }, { front: 71.9, rear: 48.9 }, 1],
    ['lancia-delta-integrale-evoluzione-1992', { extraKg: 316.1, frontShare: 0.6018 }, 1054.7, 0, { front: 3484.8, rear: 2306.2 }, { front: 55.9, rear: 48.6 }, 1],
    ['subaru-impreza-555-s3-1993', { extraKg: 295.1, frontShare: 0.5867 }, 1097.7, 20, { front: 3508.4, rear: 2472.0 }, { front: 62.4, rear: 51.7 }, 1],
    ['citroen-xsara-wrc-2003', { extraKg: 288.6, frontShare: 0.5604 }, 1128.5, 0, { front: 3393.6, rear: 2661.9 }, { front: 76.7, rear: 57.7 }, 1.2],
    ['lancia-delta-s4-evo2-italtecnica-2021', { extraKg: 273.8, frontShare: 0.4722 }, 870.1, 46, { front: 2265.2, rear: 2531.5 }, { front: 46.0, rear: 57.7 }, 1.5],
    ['hyundai-i20-rally2-2021', { extraKg: 316.9, frontShare: 0.5510 }, 1100.3, 0, { front: 3320.2, rear: 2705.6 }, { front: 73.2, rear: 59.6 }, 1],
    ['peugeot-206-wrc-1999', { extraKg: 286.8, frontShare: 0.5745 }, 1108.0, 20, { front: 3400.1, rear: 2518.5 }, { front: 61.3, rear: 61.2 }, 1],
    ['volkswagen-polo-gti-r5-2018', { extraKg: 314.1, frontShare: 0.5686 }, 1080.72, 20, { front: 3344.9, rear: 2537.9 }, { front: 64.2, rear: 50.1 }, 1],
    // the Alfa's rear is a live axle: its springs hold the weight less the hubs and half of its 50 kg axle
    ['alfa-romeo-gta-1300-junior-1972', { extraKg: 246.4, frontShare: 0.5000 }, 676.5, 20, { front: 1869.3, rear: 1869.3 }, { front: 25.0, rear: 71.9 }, 1],
    // the Fulvia's too (30 kg); its springs hold 47 N a side less (front) and 90 N more (rear) than
    // the weight on them, as measured (springExtraN), so they rest where they were recorded
    ['lancia-fulvia-coupe-hf-1970', { extraKg: 220.5, frontShare: 0.6467, springExtraN: { front: -47, rear: 90 }, settleSeconds: 12 }, 771.6, 20, { front: 2707.4, rear: 1479.1 }, { front: 82.4, rear: 80.4 }, 1],
    // the Alpine's rear springs hold 367 N a side more than the weight on them (springExtraN)
    ['alpine-a110-1-8-1973', { extraKg: 243.4, frontShare: 0.4069, springExtraN: { rear: 367 }, settleSeconds: 10, contactTrack: { front: 1.364, rear: 1.373 } }, 604.2, 20, { front: 1444.2, rear: 2105.1 }, { front: 25.4, rear: 40.0 }, 1],
  ];
  for (const [slug, running, dataMass, litres, springN, recorded, margin] of cases) {
    const { data, game, axles } = load(slug);
    assert.deepEqual(game.running, running, slug);
    assert.ok(Math.abs(game.mass - dataMass) < 0.05, `${slug}: ${game.mass}`);
    assert.equal(game.fuel.litres, litres, slug);
    const total = game.mass + game.fuel.litres * game.fuel.density + game.running.extraKg;
    assert.ok(Math.abs(total - (dataMass + litres * 0.74 + running.extraKg)) < 0.2, `${slug}: ${total}`);
    const loads = sprungLoads(game);
    for (const w of ['front', 'rear']) {
      assert.ok(Math.abs(loads[w] - springN[w]) < 1, `${slug} ${w}: ${loads[w]}`);
      assert.equal(axles[w].load, loads[w]);
    }
    const v = data.setups.find(s => s.name === 'Tarmac · Balanced').values;
    for (const w of ['front', 'rear']) {
      const g = axles[w].values(given(v, w)), m = axles[w].measure(g, 0.3);
      const x = axles[w].forces(m.travel, 0, g.ring, g.k).x * 1000;
      assert.ok(Math.abs(x - recorded[w]) < margin, `${slug} ${w}: ${x} mm against ${recorded[w]}`);
    }
  }
});

const MEASURED = ['skoda-fabia-rs-rally2-2022', 'fiat-131-abarth-1976', 'mini-cooper-s-1964', 'peugeot-306-ii-maxi-1997',
  'peugeot-208-rally4', 'lancia-037-evoluzione-2-1984', 'fiat-124-abarth-rally-16v-1974', 'lancia-delta-s4-1986',
  'audi-quattro-gr4-1981', 'lancia-delta-integrale-evoluzione-1992', 'subaru-impreza-555-s3-1993', 'citroen-xsara-wrc-2003',
  'lancia-delta-s4-evo2-italtecnica-2021', 'hyundai-i20-rally2-2021', 'peugeot-206-wrc-1999', 'volkswagen-polo-gti-r5-2018',
  'alfa-romeo-gta-1300-junior-1972', 'lancia-fulvia-coupe-hf-1970', 'alpine-a110-1-8-1973'];

test('the loaded weight of every car without a measurement of its own: exactly the old formula', () => {
  // 1 car (the Stratos): it has no `running` entry; it takes the 230.7 kg constant
  let seen = 0;
  for (const slug of cars) {
    const { game } = load(slug);
    if (MEASURED.includes(slug)) continue;
    assert.equal(game.running, undefined, slug);
    const hubs = 2 * ((game.hub.front.Mass || 0) + (game.hub.rear.Mass || 0));
    const sprung = game.mass + (game.fuel?.litres ?? 0) * (game.fuel?.density ?? 0.74) + CREW_KG - hubs;
    assert.deepEqual(sprungLoads(game), { front: sprung * game.frontWeight * 9.81 / 2, rear: sprung * (1 - game.frontWeight) * 9.81 / 2 }, slug);
    seen++;
  }
  assert.equal(seen, 1);
});

test('what a tyre carries on its own: the hub, and half of a live axle; on the 18 cars without a live axle exactly the hub', () => {
  const live = { 'alfa-romeo-gta-1300-junior-1972': 25, 'lancia-fulvia-coupe-hf-1970': 15 };
  for (const slug of cars) {
    const { game, axles } = load(slug);
    for (const w of ['front', 'rear']) {
      const extra = w === 'rear' ? live[slug] ?? 0 : 0;
      assert.equal(unsprungKg(game, w), (game.hub[w].Mass || 0) + extra, `${slug} ${w}`);
      assert.equal(axles[w].unsprungMass, unsprungKg(game, w));
      assert.equal(axles[w].cornerMass, axles[w].sprungMass + axles[w].unsprungMass);
      if (!extra) assert.equal(axles[w].unsprungMass, game.hub[w].Mass || 0, `${slug} ${w}`);
    }
    // the corners add up to the whole running car
    const total = game.mass + game.fuel.litres * game.fuel.density + (game.running?.extraKg ?? CREW_KG);
    assert.ok(Math.abs(2 * (axles.front.cornerMass + axles.rear.cornerMass) - total) < 1e-9, slug);
  }
});

test('a measured springExtra: the springs hold the weight on them plus it at rest, the weight stays, and a car without one is as before', () => {
  const { data, game } = load('skoda-fabia-rs-rally2-2022');
  const extra = { ...game, running: { ...game.running, springExtraN: { rear: 300 } } };
  const plain = { front: new Axle(game, 'front'), rear: new Axle(game, 'rear') };
  const more = { front: new Axle(extra, 'front'), rear: new Axle(extra, 'rear') };
  assert.deepEqual([plain.front.springExtra, plain.rear.springExtra, more.front.springExtra, more.rear.springExtra], [0, 0, 0, 300]);
  assert.deepEqual(sprungLoads(extra), sprungLoads(game));
  const v = data.setups.find(s => s.name === 'Tarmac · Balanced').values, g = given(v, 'rear');
  const rest = more.rear.measure(g, 0.3).travel;
  assert.ok(Math.abs(rest - plain.rear.staticTravel(g.ring, g.k, 0, plain.rear.load + 300)) < 1e-9);
  assert.equal(more.front.measure(given(v, 'front'), 0.3).travel, plain.front.measure(given(v, 'front'), 0.3).travel);
  assert.ok(rest > plain.rear.measure(g, 0.3).travel + 0.005, 'the springs hold more: the car rests lower');
  // in the body simulation the suspension's other parts take the extra back: the corner still holds its weight
  const sim = new AxleSim(more.rear, g, rest);
  assert.ok(Math.abs(sim.force(rest, 0) - more.rear.load) < 0.01 * more.rear.load, `${sim.force(rest, 0)} against ${more.rear.load}`);
  // and the body, left alone, stays at that rest
  const sims = {};
  for (const w of ['front', 'rear']) sims[w] = new AxleSim(more[w], { ...given(v, w), arb: v[`Axles.${cap(w)}.ARBStiffness`] }, more[w].measure(given(v, w), 0.3).travel);
  const body = new BodySim(extra, sims, { zf: game.wheelbase * (1 - game.frontWeight), zr: -game.wheelbase * game.frontWeight });
  body.advance(3);
  for (const c of body.snapshot()) {
    const r = more[c.w].measure(given(v, c.w), 0.3).travel;
    assert.ok(Math.abs(c.travel - r) < 1e-4, `${c.w} ${c.side}: ${(c.travel - r) * 1000} mm`);
  }
});

test('the static travel under another load: left out, the axle load; more load, more travel', () => {
  const { axles } = load('lancia-stratos');
  for (const w of ['front', 'rear']) {
    const a = axles[w], ring = w === 'front' ? 0.115 : 0.118;
    const own = a.staticTravel(ring, 35000, 0);
    assert.ok(Math.abs(a.staticTravel(ring, 35000, 0, a.load) - own) < 1e-9);
    assert.ok(Math.abs(own - a.measure({ ring, k: 35000, toe: 0 }, 0.3).travel) < 1e-12);
    assert.ok(a.staticTravel(ring, 35000, 0, a.load * 1.2) > own + 0.005, w);
  }
});

test('the loaded weight: on 18 cars it is within 90 kg of what their own springs hold at the design position, two carry far more', () => {
  const lower = [];
  for (const slug of cars) {
    const { axles } = load(slug);
    const kg = 2 * (axles.front.load + axles.rear.load - axles.front.designLoad - axles.rear.designLoad) / 9.81;
    if (kg > 90) lower.push(slug); else assert.ok(Math.abs(kg) < 90, `${slug}: ${kg} kg`);
  }
  assert.deepEqual(lower, ['lancia-fulvia-coupe-hf-1970', 'mini-cooper-s-1964']);
});

test('the stops, as the game mounts them: on the damper, on points of their own, or a strap', () => {
  const stratos = load('lancia-stratos').axles;
  assert.deepEqual([stratos.front.stops.up.mount, stratos.front.stops.down.mount], ['damper', 'damper']);
  // on the damper: the gap, then the rubber. The Stratos front touches 15 mm of damper travel in.
  const t = stratos.front.stopTravels();
  assert.ok(Math.abs(t.bump - 0.0256) < 0.0005 && t.bumpEnd > t.bump && t.droop < -0.08, JSON.stringify(t));
  const alfa = load('alfa-romeo-gta-1300-junior-1972').axles;
  assert.equal(alfa.front.stops.up.mount, 'own');
  // a rubber the asset stores no length for has the class default, 50 mm
  assert.equal(alfa.front.stops.up.Length, 0.05);
  // the rear droop stop is a strap, 100 mm long at the design position and taut at 150
  const strap = alfa.rear.stops.down;
  assert.ok(strap.retainer && Math.abs(strap.workDist - 0.15) < 1e-6 && Math.abs(strap.dist0 - 0.1) < 1e-6);
  assert.ok(Math.abs(alfa.rear.stopTravels().droop + 0.05) < 0.001);
  assert.ok(Math.abs(alfa.rear.compressionOf(strap, alfa.rear.design) + 0.05) < 1e-6);
});

test('the travel bar of the table of values: each place a share of the whole travel, droop end 0, bump end 1', () => {
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} against ${b}`);
  // a made-up axle: rigid contact at -100 and +100 mm, rubber from -80 and +80 mm, resting at 0
  const st = { droopEnd: -0.1, droop: -0.08, bump: 0.08, bumpEnd: 0.1 };
  const p = travelBar(st, 0, 0.05);
  assert.deepEqual(Object.keys(p).sort(), ['bumpZone', 'droopZone', 'now', 'rest']);
  near(p.droopZone[0], 0, 'the droop zone starts at the left end');
  near(p.droopZone[1], 0.1, 'and ends where the droop stop touches');
  near(p.bumpZone[0], 0.9, 'the bump zone starts where the bump stop touches');
  near(p.bumpZone[1], 1, 'and ends at the right end');
  near(p.rest, 0.5, 'the rest mark');
  near(p.now, 0.75, 'the line now');
  // the line is right of the rest mark exactly when the wheel is compressed (fromRest > 0), on it at rest,
  // also beyond the ends and on a real car whose rest is not in the middle
  const stratos = load('lancia-stratos').axles.front.stopTravels();
  for (const [stops, rest] of [[st, 0], [st, 0.03], [stratos, 0], [stratos, -0.02]]) {
    for (let i = -50; i <= 50; i++) {
      const d = i * 0.005, q = travelBar(stops, rest, rest + d);
      if (i === 0) assert.equal(q.now, q.rest, 'at rest: on the mark');
      else assert.equal(q.now > q.rest, d > 0, `fromRest ${d}`);
      for (const v of [q.now, q.rest, ...q.droopZone, ...q.bumpZone]) assert.ok(v >= 0 && v <= 1, `in the bar: ${v}`);
    }
  }
  // a value beyond an end stays at that end
  assert.equal(travelBar(st, 0, 0.3).now, 1);
  assert.equal(travelBar(st, 0, -0.3).now, 0);
  assert.equal(travelBar(st, 0.5, 0).rest, 1);
  assert.equal(travelBar(st, -0.5, 0).rest, 0);
  // the zones sit at their ends and do not cross, even with stops the wrong way round
  const crossed = travelBar({ droopEnd: -0.1, droop: 0.05, bump: -0.05, bumpEnd: 0.1 }, 0, 0);
  assert.deepEqual([crossed.droopZone[0], crossed.bumpZone[1]], [0, 1]);
  assert.ok(crossed.droopZone[1] <= crossed.bumpZone[0], JSON.stringify(crossed));
  near(crossed.droopZone[1], 0.5, 'they meet half way');
  near(crossed.bumpZone[0], 0.5, 'they meet half way');
  // today's fallbacks when a stop is missing: the rubber starts 50 mm from the wheel now, the rigid contact 20 mm beyond
  const none = travelBar({ droopEnd: null, droop: null, bump: null, bumpEnd: null }, 0, 0.01);
  // ends -0.06 and 0.08, rubber from -0.04 and 0.06
  near(none.droopZone[1], 0.02 / 0.14, 'droop zone, fallback');
  near(none.bumpZone[0], 0.12 / 0.14, 'bump zone, fallback');
  near(none.now, 0.5, 'the line now, fallback');
  near(none.rest, 0.06 / 0.14, 'the rest mark, fallback');
  // only an end missing: 20 mm beyond its stop
  const noEnd = travelBar({ droopEnd: null, droop: -0.08, bump: 0.08, bumpEnd: null }, 0, 0);
  near(noEnd.droopZone[1], 0.02 / 0.2, 'droop end 20 mm past the droop stop');
  near(noEnd.bumpZone[0], 0.18 / 0.2, 'bump end 20 mm past the bump stop');
  // only a stop missing, its end given
  const noBump = travelBar({ droopEnd: -0.1, droop: -0.08, bump: null, bumpEnd: 0.1 }, 0, 0.02);
  near(noBump.bumpZone[0], 0.17 / 0.2, 'the bump stop 50 mm above the wheel now');
  // round 98: an anchor given (the main panel's standing bars give the travel at rest) places a missing stop instead of
  // the wheel now, so the ends and the zones stay put while the wheel moves; with both stops there it changes nothing
  const anchored = d => travelBar({ droopEnd: null, droop: null, bump: null, bumpEnd: null }, 0, d, 0);
  for (const d of [-0.03, 0, 0.01, 0.04]) {
    near(anchored(d).droopZone[1], 0.02 / 0.14, `droop zone, anchored, now ${d}`);
    near(anchored(d).bumpZone[0], 0.12 / 0.14, `bump zone, anchored, now ${d}`);
    near(anchored(d).rest, 0.5, `the rest mark, anchored, now ${d}`);
    near(anchored(d).now, 0.5 + d / 0.14, `the line now, anchored, now ${d}`);
  }
  assert.deepEqual(travelBar(st, 0.01, 0.05, 0.01), travelBar(st, 0.01, 0.05));
  assert.deepEqual(travelEnds({ droopEnd: null, droop: null, bump: null, bumpEnd: null }, 0.01), { lo: -0.06, hi: 0.08, droop: -0.04, bump: 0.060000000000000005 });
  assert.deepEqual(travelEnds(st, 5), { lo: -0.1, hi: 0.1, droop: -0.08, bump: 0.08 }, 'stops and ends given: the anchor is not used');
});

test('drive round 98: the stiffness along a travel bar: the steps, a linear spring flat, a rising one rising, a stop a step up', () => {
  const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} against ${b}`);
  assert.deepEqual(STIFFNESS_STEP, { stops: 0.001, free: 0.005 });
  // a made-up axle: forces(t, rod, ring, k).wheel is all stiffnessProfile asks of it
  const axle = wheel => ({ calls: [], forces(t, rod, ring, k) { this.calls.push([rod, ring, k]); return { wheel: wheel(t, k) }; } });
  const ends = { lo: -0.1, droop: -0.08, bump: 0.06, hi: 0.1 };
  const linear = axle((t, k) => k * (t + 0.1));
  const p = stiffnessProfile(linear, { ring: 0.12, k: 30000, rod: 0.001 }, ends);
  // the travels: lo first and hi last, the stops' starts exactly, 1 mm steps in the zones and 5 mm between them
  assert.equal(p.at[0], -0.1);
  assert.equal(p.at.at(-1), 0.1);
  assert.equal(p.rate.length, p.at.length - 1);
  assert.ok(p.at.includes(-0.08) && p.at.includes(0.06), 'the stops start at the end of a step');
  for (let i = 0; i < p.rate.length; i++) {
    const [a, b] = [p.at[i], p.at[i + 1]];
    assert.ok(b > a, `in order at ${i}`);
    const inZone = b <= -0.08 + 1e-12 || a >= 0.06 - 1e-12;
    assert.ok(b - a <= (inZone ? 0.001 : 0.005) + 1e-12, `step ${i}: ${b - a}`);
  }
  assert.equal(p.rate.length, 20 + 28 + 40);
  // the setup's values go to forces as Axle.measure gives them: the rod, the ring, the spring rate
  assert.ok(linear.calls.every(c => c.join(' ') === '0.001 0.12 30000'));
  // a linear spring: the same stiffness all along, its rate
  for (const r of p.rate) near(r, 30000, 1e-6, 'flat');
  // a rising rate (k x + P x^2 / 2): the stiffness rises with the travel, k + P x in the middle of each step
  const rising = stiffnessProfile(axle((t, k) => k * (t + 0.1) + 0.5 * 1.5e6 * (t + 0.1) ** 2), { ring: 0, k: 30000, rod: 0 }, ends);
  for (let i = 1; i < rising.rate.length; i++) assert.ok(rising.rate[i] > rising.rate[i - 1], `rising at ${i}`);
  near(rising.rate[0], 30000 + 1.5e6 * 0.0005, 1e-6, 'the first step');
  // the stops' start the wrong way round: they meet half way, as in travelBar, and nothing is outside lo..hi
  const crossed = stiffnessProfile(linear, { ring: 0, k: 1, rod: 0 }, { lo: -0.1, droop: 0.05, bump: -0.05, hi: 0.1 });
  assert.ok(crossed.at.includes(0) && crossed.at.every((t, i) => i === 0 || t > crossed.at[i - 1]));
  assert.ok(crossed.at.every(t => t >= -0.1 && t <= 0.1));
  // where forces throws (beyond what the links reach), a step takes the nearest step's that has one
  const reach = stiffnessProfile(axle(t => { if (t > 0.071 || t < -0.0905) throw new Error('out of reach'); return 1000 * t + 1e5 * Math.max(0, t) ** 2; }),
    { ring: 0, k: 1, rod: 0 }, ends);
  const firstOut = reach.at.findIndex(t => t > 0.071) - 1, lastIn = firstOut - 1;
  for (let i = firstOut; i < reach.rate.length; i++) assert.equal(reach.rate[i], reach.rate[lastIn], `past the reach, step ${i}`);
  const lowIn = reach.at.findIndex(t => t >= -0.0905);
  for (let i = 0; i < lowIn; i++) assert.equal(reach.rate[i], reach.rate[lowIn], `below the reach, step ${i}`);
  assert.ok(reach.rate[lastIn] > reach.rate[lowIn], 'the steps that have one keep their own');
  // nowhere in reach: 0 all along
  assert.ok(stiffnessProfile(axle(() => { throw new Error('no'); }), { ring: 0, k: 1, rod: 0 }, ends).rate.every(r => r === 0));
});

test('drive round 98: on the cars, the stiffness at rest is the wheel rate, and each bump stop starts with a step up', () => {
  for (const [slug, w] of [['lancia-stratos', 'front'], ['lancia-stratos', 'rear'], ['alfa-romeo-gta-1300-junior-1972', 'rear'], ['mini-cooper-s-1964', 'front']]) {
    const ax = load(slug).axles[w];
    const m = ax.measure({}, 0.3);
    const stops = ax.stopTravels(), ends = travelEnds(stops, m.travel);
    const p = stiffnessProfile(ax, { ring: ax.ring0, k: ax.k0, rod: 0 }, ends);
    const at = t => p.rate[p.at.findIndex(x => x > t) - 1];
    assert.ok(Math.abs(at(m.travel) / m.wheelRate - 1) < 0.01, `${slug} ${w}: ${at(m.travel)} at rest against ${m.wheelRate}`);
    // the bump stop: the step that starts where it touches is stiffer than the one ending there, by more than the steps
    // before it change from one to the next
    const i = p.at.indexOf(stops.bump);
    assert.ok(i > 1, `${slug} ${w}: a step ends where the bump stop starts`);
    const [before, below, above] = [p.rate[i - 2], p.rate[i - 1], p.rate[i]];
    assert.ok(above > below * 1.1 && above - below > 5 * Math.abs(below - before), `${slug} ${w}: ${before}, ${below}, then ${above}`);
    // the spring alone: the whole stiffness where no stop touches, less inside a touching stop's zone
    const free = (s, e) => e <= stops.bump - 1e-12 && s >= stops.droop - 1e-12;
    for (let k = 0; k < p.rate.length; k++) {
      if (free(p.at[k], p.at[k + 1])) assert.ok(Math.abs(p.rate[k] - p.spring[k]) <= 1e-6 * Math.abs(p.rate[k]) + 1e-6, `${slug} ${w}: free at ${p.at[k]}`);
    }
    for (let k = i; k < p.rate.length && p.at[k] < stops.bump + 0.01; k++) {
      assert.ok(p.rate[k] > p.spring[k] * 1.05, `${slug} ${w}: on the bump stop at ${p.at[k]}: ${p.rate[k]} against ${p.spring[k]}`);
    }
  }
  // a live axle: Axle.forces as it is, the other wheel at the same height
  const alfa = load('alfa-romeo-gta-1300-junior-1972').axles.rear;
  assert.ok(alfa.corner.axle, 'the Alfa\'s rear is a live axle');
});

test('drive round 98: the profile\'s two values on a made-up axle, and the drawn width held in the stops\' zones', () => {
  // a spring of 30 kN/m and a bump stop that adds 400 kN/m from 60 mm: `spring` is the spring alone, `rate` both
  const axle = { forces: t => ({ wheel: 30000 * (t + 0.1) + 4e5 * Math.max(0, t - 0.06), spring: 30000 * (t + 0.1) / 1.25, mrS: 1.25 }) };
  const ends = { lo: -0.1, droop: -0.08, bump: 0.06, hi: 0.1 };
  const p = stiffnessProfile(axle, { ring: 0, k: 1, rod: 0 }, ends);
  for (let i = 0; i < p.rate.length; i++) {
    assert.ok(Math.abs(p.spring[i] - 30000) < 1e-6, `spring alone at ${p.at[i]}`);
    if (p.at[i] < 0.06 - 1e-12) assert.ok(Math.abs(p.rate[i] - p.spring[i]) < 1e-6, `equal outside the stop at ${p.at[i]}`);
    else assert.ok(p.rate[i] > p.spring[i] + 3e5, `larger on the stop at ${p.at[i]}`);
  }
  // heldWidths: between the stops as given; in the bump zone the largest so far going up, in the droop zone going down
  const at = [-0.1, -0.09, -0.08, -0.04, 0, 0.06, 0.07, 0.08, 0.09, 0.1];
  const widths = [0.5, 0.9, 0.3, 0.2, 0.25, 0.6, 0.9, 0.4, 0.7];
  //               droop zone  | free between | bump zone
  assert.deepEqual(heldWidths(at, widths, ends), [0.9, 0.9, 0.3, 0.2, 0.25, 0.6, 0.9, 0.9, 0.9]);
  assert.deepEqual(widths, [0.5, 0.9, 0.3, 0.2, 0.25, 0.6, 0.9, 0.4, 0.7], 'the widths given are left as they are');
  // the zones of the steps: droop up to the droop stop's start, bump from the bump stop's start, none between
  assert.deepEqual(stepZones(at, ends), ['droop', 'droop', null, null, null, 'bump', 'bump', 'bump', 'bump']);
  // never narrower towards either end inside a zone, on a real car's outer layer (what the stops add)
  const ax = load('lancia-stratos').axles.front;
  const m = ax.measure({}, 0.3), e = travelEnds(ax.stopTravels(), m.travel);
  const real = stiffnessProfile(ax, { ring: ax.ring0, k: ax.k0, rod: 0 }, e);
  const added = Array.from(real.rate, (r, i) => Math.max(0, r - real.spring[i]));
  const most = Math.max(...added);
  const outer = added.map(v => stopWidth(v, most));
  const drawn = heldWidths(real.at, outer, e);
  const iBump = real.at.indexOf(e.bump), iDroop = real.at.indexOf(e.droop);
  for (let i = iBump + 1; i < drawn.length; i++) assert.ok(drawn[i] >= drawn[i - 1], `bump zone at ${real.at[i]}`);
  for (let i = iDroop - 2; i >= 0; i--) assert.ok(drawn[i] >= drawn[i + 1], `droop zone at ${real.at[i]}`);
  for (let i = iDroop; i < iBump; i++) assert.equal(drawn[i], outer[i], `free at ${real.at[i]}`);
  // what the stops add falls back near the end (the rubber's flat part): the rule is doing work there
  assert.ok(added.slice(iBump).some((r, k, a) => k > 0 && r < a[k - 1]), 'the profile itself is not held');
  assert.ok(drawn.some((v, i) => v > outer[i]), 'held somewhere');
});

test('drive round 98 fix 1: the stiffness at a travel, from the profile: the rate of each step at its middle, a straight line between, the end ones beyond', () => {
  // steps of 10 mm: 10 kN/m, 20 kN/m, then 50 kN/m; their middles at 5, 15 and 25 mm
  const p = { at: Float64Array.from([0, 0.01, 0.02, 0.03]), rate: Float64Array.from([10000, 20000, 50000]) };
  assert.equal(stiffnessAt(p, 0.005), 10000);
  assert.equal(stiffnessAt(p, 0.015), 20000);
  assert.ok(Math.abs(stiffnessAt(p, 0.01) - 15000) < 1e-9, 'half way between two middles');
  assert.ok(Math.abs(stiffnessAt(p, 0.0175) - 27500) < 1e-9, 'a quarter of the way from 20 to 50');
  assert.equal(stiffnessAt(p, 0), 10000, 'before the first middle: the first step');
  assert.equal(stiffnessAt(p, -1), 10000);
  assert.equal(stiffnessAt(p, 0.03), 50000, 'after the last middle: the last step');
  assert.equal(stiffnessAt(p, 9), 50000);
  assert.equal(stiffnessAt(p, NaN), null);
  assert.equal(stiffnessAt({ at: Float64Array.from([0]), rate: new Float64Array(0) }, 0), null);
  // the real rate, not the drawing's: on the Stratos at rest the wheel rate, on the bump stop far stiffer
  const ax = load('lancia-stratos').axles.front, m = ax.measure({}, 0.3), stops = ax.stopTravels();
  const prof = stiffnessProfile(ax, { ring: ax.ring0, k: ax.k0, rod: 0 }, travelEnds(stops, m.travel));
  assert.ok(Math.abs(stiffnessAt(prof, m.travel) / m.wheelRate - 1) < 0.02, `${stiffnessAt(prof, m.travel)} against ${m.wheelRate}`);
  assert.ok(stiffnessAt(prof, stops.bump + 0.005) > 2 * m.wheelRate);
});

test('drive round 98 fix 2: the stiffness at a travel never takes a stop\'s before the wheel is on it, and takes it from where it touches', () => {
  // a spring of 30 kN/m, a bump stop that adds 400 kN/m from 60 mm and a droop stop that adds 400 kN/m from -80 mm down
  const axle = { forces: t => ({ wheel: 30000 * (t + 0.1) + 4e5 * Math.max(0, t - 0.06) - 4e5 * Math.max(0, -0.08 - t),
    spring: 30000 * (t + 0.1) / 1.25, mrS: 1.25 }) };
  const ends = { lo: -0.1, droop: -0.08, bump: 0.06, hi: 0.1 };
  const p = stiffnessProfile(axle, { ring: 0, k: 1, rod: 0 }, ends);
  assert.deepEqual(p.touch.map(i => p.at[i]), [-0.08, 0.06], 'the stops\' starts');
  const near = (t, want, msg) => assert.ok(Math.abs(stiffnessAt(p, t) / want - 1) < 0.01, `${msg}: ${stiffnessAt(p, t)} against ${want}`);
  // 1 mm short of each stop, and anywhere between them: the spring alone (the steps' middles straddle each start)
  near(0.059, 30000, '1 mm short of the bump stop');
  near(0.0599, 30000, '0.1 mm short of the bump stop');
  near(-0.079, 30000, '1 mm short of the droop stop');
  near(-0.0799, 30000, '0.1 mm short of the droop stop');
  for (let t = -0.0795; t < 0.06; t += 0.0025) near(t, 30000, `free at ${t}`);
  // at the start and beyond: the stop's stiffness, all of it
  for (const t of [0.06, 0.0605, 0.065, 0.1, 1]) near(t, 430000, `on the bump stop at ${t}`);
  for (const t of [-0.08, -0.0805, -0.09, -0.1, -1]) near(t, 430000, `on the droop stop at ${t}`);
  // a stop's start held at the bar's end (no steps on that stop): the next piece's steps
  const flat = stiffnessProfile(axle, { ring: 0, k: 1, rod: 0 }, { lo: -0.08, droop: -0.09, bump: 0.06, hi: 0.1 });
  assert.equal(flat.touch[0], 0);
  assert.ok(Math.abs(stiffnessAt(flat, -0.08) / 30000 - 1) < 0.01 && Math.abs(stiffnessAt(flat, -0.5) / 30000 - 1) < 0.01);
  // the wrong way round (the starts met half way): nothing between, each side its stop's
  const crossed = stiffnessProfile(axle, { ring: 0, k: 1, rod: 0 }, { lo: -0.1, droop: 0.05, bump: -0.05, hi: 0.1 });
  assert.equal(crossed.touch[0], crossed.touch[1]);
  assert.ok(Number.isFinite(stiffnessAt(crossed, 0)) && Number.isFinite(stiffnessAt(crossed, 0.001)) && Number.isFinite(stiffnessAt(crossed, -0.001)));
  // on the cars: 1 mm short of a stop the spring alone (within 1 %), at its start and beyond stiffer
  for (const [slug, w] of [['lancia-stratos', 'front'], ['lancia-stratos', 'rear'], ['mini-cooper-s-1964', 'front']]) {
    const ax = load(slug).axles[w], m = ax.measure({}, 0.3), stops = ax.stopTravels(), e = travelEnds(stops, m.travel);
    const q = stiffnessProfile(ax, { ring: ax.ring0, k: ax.k0, rod: 0 }, e);
    const springAt = t => q.spring[q.at.findIndex(x => x > t) - 1];
    for (const [side, start, dir] of [['bump', e.bump, 1], ['droop', e.droop, -1]]) {
      if (stops[side] === null || start <= e.lo || start >= e.hi) continue;
      const short = start - dir * 0.001;
      // (the spring alone may be 0 there: the Stratos' front spring carries no force near full droop)
      assert.ok(Math.abs(stiffnessAt(q, short) - springAt(short)) <= 0.01 * Math.abs(springAt(short)) + 1e-6, `${slug} ${w} ${side}: 1 mm short, ${stiffnessAt(q, short)} against ${springAt(short)}`);
      for (const t of [start, start + dir * 0.0005, start + dir * 0.002]) {
        assert.ok(stiffnessAt(q, t) > stiffnessAt(q, short) * 1.05 + 1000, `${slug} ${w} ${side}: on it at ${t}, ${stiffnessAt(q, t)} against ${stiffnessAt(q, short)}`);
      }
    }
  }
});

test('drive round 98: the widths of the two layers: the spring in proportion up to 0.4, what the stops add in proportion up to 0.6', () => {
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-12, `${msg}: ${a} against ${b}`);
  assert.deepEqual(BAR_LAYERS, { spring: 0.4, stops: 0.6 });
  // the spring: 0.4 at the stiffest spring of the four bars, twice the stiffness twice the width, from nothing
  const maxSpring = 60000;
  assert.equal(springWidth(maxSpring, maxSpring), 0.4);
  near(springWidth(30000, maxSpring), 0.2, 'half the spring, half the width');
  near(springWidth(20000, maxSpring), 2 * springWidth(10000, maxSpring), 'twice the value, twice the width');
  near(springWidth(15000, maxSpring), 0.1, 'in proportion from nothing');
  assert.equal(springWidth(2 * maxSpring, maxSpring), 0.4, 'held at 0.4');
  // the floor: never invisible
  assert.equal(springWidth(100, maxSpring), 0.03);
  for (const v of [0, -5000, Number.NaN, undefined, null]) assert.equal(springWidth(v, maxSpring), 0.03, String(v));
  assert.equal(springWidth(1000, 0), 0.03, 'no spring anywhere');
  // the stops: 0.6 at the most a stop of that kind adds, in proportion, nothing added: nothing
  const maxAdded = 2e6;
  assert.equal(stopWidth(maxAdded, maxAdded), 0.6);
  near(stopWidth(5e5, maxAdded), 0.15, 'a quarter of the most');
  near(stopWidth(4e5, maxAdded), 2 * stopWidth(2e5, maxAdded), 'twice the value, twice the width');
  assert.equal(stopWidth(3 * maxAdded, maxAdded), 0.6, 'held at 0.6');
  for (const v of [0, -10, Number.NaN, undefined, null]) assert.equal(stopWidth(v, maxAdded), 0, String(v));
  assert.equal(stopWidth(100, 0), 0);
  // monotonic, both
  let ls = 0, lo = 0;
  for (let v = 0; v <= 3 * maxAdded; v += 9973) {
    assert.ok(springWidth(v / 30, maxSpring) >= ls && stopWidth(v, maxAdded) >= lo, `${v}`);
    ls = springWidth(v / 30, maxSpring); lo = stopWidth(v, maxAdded);
  }
});

test('drive round 98: the left share, the mirror of the front share', () => {
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} against ${b}`);
  const car = (fl, fr, rl, rr, air = {}) => [['front', 1, fl, 'fl'], ['front', -1, fr, 'fr'], ['rear', 1, rl, 'rl'], ['rear', -1, rr, 'rr']]
    .map(([w, side, tyre, k]) => ({ w, side, tyre, airborne: Boolean(air[k]) }));
  near(leftShare(car(2500, 2500, 2500, 2500)), 0.5, 'four equal loads');
  near(leftShare(car(300, 200, 300, 200)), 0.6, 'left 300 + 300, right 200 + 200');
  near(leftShare(car(300, 200, 300, 200, { fl: true })), 300 / 700, 'one left corner airborne');
  near(leftShare(car(300, 200, 300, 200, { fl: true, rl: true })), 0, 'both left corners airborne');
  near(leftShare(car(Number.NaN, 200, 300, 200, { fl: true })), 300 / 700, 'an airborne corner\'s load is not read');
  assert.equal(leftShare(car(10, 10, 10, 10)), null, 'all under 50 N in total');
  assert.equal(leftShare(car(3000, 3000, 2000, 2000, { fl: true, fr: true, rl: true, rr: true })), null, 'all four airborne');
  near(leftShare(car(25, 0, 25, 0)), 1, '50 N is enough');
  for (const bad of [undefined, null, Number.NaN, Infinity, '300']) assert.equal(leftShare(car(300, 200, bad, 200)), null, String(bad));
  assert.equal(leftShare(car(300, -100, 300, 0)), 1);
  // the same rule as the front's: the corners with their sides taken for axles give the front share
  for (const loads of [[300, 200, 250, 180], [0, 900, 40, 3], [700, 700, 1, 1]]) {
    const c = car(...loads), turned = c.map(x => ({ ...x, w: x.side > 0 ? 'front' : 'rear' }));
    assert.equal(leftShare(c), frontShare(turned));
  }
});

test('drive round 98: the left share in a replay, the loads averaged over the window around a record (frontShareAround\'s mirror)', async () => {
  const { WHEELS } = await import('../js/setups/replay.js');
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} against ${b}`);
  // the loads are in WHEELS' order: the left wheels are the first and the third
  assert.deepEqual(WHEELS.map(([, side]) => side), [1, -1, 1, -1]);
  const drive = (times, rec) => ({ t: Float64Array.from(times), load: Float32Array.from(times.flatMap((_, j) => rec(j))) });
  const steps = n => Array.from({ length: n }, (_, j) => j / 10);
  const flat = drive(steps(11), () => [300, 200, 300, 200]);
  for (const win of [0, 0.3, 0.5, 1, 5]) for (let i = 0; i < 11; i++) near(leftShareAround(flat.t, flat.load, i, win), 0.6, `${win} s at ${i}`);
  const hop = drive(steps(11), j => (j === 6 ? [0, 200, 300, 200] : [300, 200, 300, 200]));
  near(leftShareAround(hop.t, hop.load, 5, 0.5), (5 * 600 - 300) / (5 * 1000 - 300), 'one wheel in the air in the window');
  near(leftShareAround(hop.t, hop.load, 6, 0), 300 / 700, 'its own share, with a window of 0');
  near(leftShareAround(hop.t, hop.load, 2, 0.5), 0.6, 'out of the window: not seen');
  const ramp = drive(steps(11), j => [50 * (j + 1), 1000 - 50 * (j + 1), 0, 0]);
  const meanOf = js => js.reduce((a, j) => a + 50 * (j + 1), 0) / (1000 * js.length);
  near(leftShareAround(ramp.t, ramp.load, 0, 0.5), meanOf([0, 1, 2]), 'the first record');
  near(leftShareAround(ramp.t, ramp.load, 10, 0.5), meanOf([8, 9, 10]), 'the last record');
  near(leftShareAround(ramp.t, ramp.load, 5, 1), meanOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'a window of 1 s');
  const uneven = drive([0, 0.01, 0.02, 0.5, 0.51, 1.0], j => [0, 0, 50 * (j + 1), 1000 - 50 * (j + 1)]);
  near(leftShareAround(uneven.t, uneven.load, 3, 0.5), meanOf([3, 4]), 'only the records within 0.25 s of 0.5 s');
  for (const bad of [Number.NaN, Infinity]) {
    const broken = drive(steps(11), j => (j === 7 ? [300, 200, bad, 200] : [300, 200, 300, 200]));
    assert.equal(leftShareAround(broken.t, broken.load, 5, 0.5), null, String(bad));
    near(leftShareAround(broken.t, broken.load, 3, 0.5), 0.6, `${bad} out of the window`);
  }
  const jump = drive(steps(11), j => (j >= 4 && j <= 8 ? [0, 0, -5, 0] : [300, 200, 300, 200]));
  assert.equal(leftShareAround(jump.t, jump.load, 6, 0.5), null, 'the whole window in the air');
  const light = drive(steps(3), j => [[10, 10, 5, 5], [10, 10, 10, 10], [20, 20, 20, 20]][j]);
  assert.equal(leftShareAround(light.t, light.load, 0, 0.3), null, '30 and 40 N: 35 N per record');
  near(leftShareAround(light.t, light.load, 1, 0.3), 75 / 150, '30, 40 and 80 N: 50 N per record');
  // a window of 0 gives each record's own share, as leftShare has it for that record's corners
  const rough = drive(steps(11), j => [300 + 37 * j, 280 - 13 * j, 150 + 29 * (j % 3), j === 4 ? 0 : 190]);
  for (let i = 0; i < 11; i++) {
    const corners = WHEELS.map(([w, side], k) => ({ w, side, tyre: rough.load[i * 4 + k], airborne: rough.load[i * 4 + k] <= 0 }));
    near(leftShareAround(rough.t, rough.load, i, 0), leftShare(corners), `record ${i}`);
    // and the front's, from the same records, as before
    near(frontShareAround(rough.t, rough.load, i, 0), frontShare(corners), `front, record ${i}`);
  }
});

test('drive round 84: the weight bar\'s share, the load on the front tyres over the load on all four', () => {
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} against ${b}`);
  const car = (fl, fr, rl, rr, air = {}) => [['front', fl, 'fl'], ['front', fr, 'fr'], ['rear', rl, 'rl'], ['rear', rr, 'rr']]
    .map(([w, tyre, k]) => ({ w, tyre, airborne: Boolean(air[k]) }));
  near(frontShare(car(2500, 2500, 2500, 2500)), 0.5, 'four equal loads');
  near(frontShare(car(300, 300, 200, 200)), 0.6, 'front 300 + 300, rear 200 + 200');
  // a front corner in the air counts 0, whatever load is left in it
  near(frontShare(car(300, 300, 200, 200, { fl: true })), 300 / 700, 'one front corner airborne');
  near(frontShare(car(300, 300, 200, 200, { fl: true, fr: true })), 0, 'both front corners airborne');
  near(frontShare(car(300, Number.NaN, 200, 200, { fr: true })), 300 / 700, 'an airborne corner\'s load is not read');
  // the car in the air: less than 50 N on the four together
  assert.equal(frontShare(car(10, 10, 10, 10)), null, 'all under 50 N in total');
  assert.equal(frontShare(car(3000, 3000, 2000, 2000, { fl: true, fr: true, rl: true, rr: true })), null, 'all four airborne');
  near(frontShare(car(25, 25, 0, 0)), 1, '50 N is enough');
  // a load that is not a number
  for (const bad of [undefined, null, Number.NaN, Infinity, '300']) assert.equal(frontShare(car(300, bad, 200, 200)), null, String(bad));
  // within 0 and 1 even if a load came in below 0
  assert.equal(frontShare(car(300, 300, -100, 0)), 1);
});

test('drive round 84 follow-up 1: the weight bar\'s share in a replay, the loads averaged over the window around a record', async () => {
  const { WHEELS } = await import('../js/setups/replay.js');
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} against ${b}`);
  // the loads are in WHEELS' order, the two front wheels first
  assert.deepEqual(WHEELS.map(([w]) => w), ['front', 'front', 'rear', 'rear']);
  assert.equal(WEIGHT_WINDOW_S, 0.5);
  const drive = (times, rec) => ({ t: Float64Array.from(times), load: Float32Array.from(times.flatMap((_, j) => rec(j))) });
  const steps = n => Array.from({ length: n }, (_, j) => j / 10); // a record every 0.1 s
  // a constant share stays, at every record and for any window, the ends included
  const flat = drive(steps(11), () => [300, 300, 200, 200]);
  for (const win of [0, 0.3, 0.5, 1, 5]) for (let i = 0; i < 11; i++) near(frontShareAround(flat.t, flat.load, i, win), 0.6, `${win} s at ${i}`);
  // one record with a front wheel in the air: the five records within 0.25 s of record 5 are averaged, and that
  // record moves the average by its part only (its wheel counts 0, the others count as recorded)
  const hop = drive(steps(11), j => (j === 6 ? [0, 300, 200, 200] : [300, 300, 200, 200]));
  near(frontShareAround(hop.t, hop.load, 5, 0.5), (5 * 600 - 300) / (5 * 1000 - 300), 'one wheel in the air in the window');
  near(frontShareAround(hop.t, hop.load, 6, 0), 300 / 700, 'its own share, with a window of 0');
  near(frontShareAround(hop.t, hop.load, 2, 0.5), 0.6, 'out of the window: not seen');
  // the ends: what exists of the window. Each record's front load tells which were taken
  const ramp = drive(steps(11), j => [50 * (j + 1), 0, 1000 - 50 * (j + 1), 0]);
  const meanOf = js => js.reduce((a, j) => a + 50 * (j + 1), 0) / (1000 * js.length);
  near(frontShareAround(ramp.t, ramp.load, 0, 0.5), meanOf([0, 1, 2]), 'the first record: the 0.25 s after it');
  near(frontShareAround(ramp.t, ramp.load, 10, 0.5), meanOf([8, 9, 10]), 'the last record: the 0.25 s before it');
  near(frontShareAround(ramp.t, ramp.load, 5, 0.5), meanOf([3, 4, 5, 6, 7]), 'the middle: 0.25 s on each side');
  near(frontShareAround(ramp.t, ramp.load, 5, 1), meanOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'a window of 1 s');
  // uneven time steps: the window is in seconds, not in records
  const uneven = drive([0, 0.01, 0.02, 0.5, 0.51, 1.0], j => [50 * (j + 1), 0, 1000 - 50 * (j + 1), 0]);
  near(frontShareAround(uneven.t, uneven.load, 3, 0.5), meanOf([3, 4]), 'only the records within 0.25 s of 0.5 s');
  near(frontShareAround(uneven.t, uneven.load, 0, 0.5), meanOf([0, 1, 2]), 'three records in the first 0.02 s');
  near(frontShareAround(uneven.t, uneven.load, 5, 0.5), meanOf([5]), 'alone in its window');
  // a load that is not a finite number in the window: null; outside it: not seen
  for (const bad of [Number.NaN, Infinity]) {
    const broken = drive(steps(11), j => (j === 7 ? [300, bad, 200, 200] : [300, 300, 200, 200]));
    assert.equal(frontShareAround(broken.t, broken.load, 5, 0.5), null, String(bad));
    near(frontShareAround(broken.t, broken.load, 3, 0.5), 0.6, `${bad} out of the window`);
  }
  // the whole window in the air: null; a window partly in the air: the records with load
  const jump = drive(steps(11), j => (j >= 4 && j <= 8 ? [0, 0, -5, 0] : [300, 300, 200, 200]));
  assert.equal(frontShareAround(jump.t, jump.load, 6, 0.5), null, 'the whole window in the air');
  near(frontShareAround(jump.t, jump.load, 3, 0.5), 0.6, 'landing in the window');
  // under 50 N per record on average: null
  const light = drive(steps(3), j => [[10, 10, 5, 5], [10, 10, 10, 10], [20, 20, 20, 20]][j]);
  assert.equal(frontShareAround(light.t, light.load, 0, 0.3), null, '30 and 40 N: 35 N per record');
  near(frontShareAround(light.t, light.load, 1, 0.3), 80 / 150, '30, 40 and 80 N: 50 N per record');
  // a window of 0 gives each record's own share, as frontShare has it for that record's corners
  const rough = drive(steps(11), j => [300 + 37 * j, 280 - 13 * j, 150 + 29 * (j % 3), j === 4 ? 0 : 190]);
  for (let i = 0; i < 11; i++) {
    const corners = WHEELS.map(([w], k) => ({ w, tyre: rough.load[i * 4 + k], airborne: rough.load[i * 4 + k] <= 0 }));
    near(frontShareAround(rough.t, rough.load, i, 0), frontShare(corners), `record ${i}`);
  }
});

test('a live axle: both wheels up together keeps it level, one wheel up tilts it', () => {
  for (const slug of ['alfa-romeo-gta-1300-junior-1972', 'lancia-fulvia-coupe-hf-1970']) {
    const { axles, game } = load(slug);
    const c = axles.rear.corner;
    assert.ok(c.axle && Math.abs(c.axle.width - game.track.rear) < 1e-6, slug);
    const heave = c.solve(0.04, 0);
    assert.ok(Math.abs(heave.camber - axles.rear.design.camber) < 2e-4, `${slug}: camber in heave`);
    const roll = c.solve(0.04, 0, -0.04);
    const tilt = Math.atan2(0.08, c.axle.width);
    assert.ok(Math.abs(Math.abs(roll.camber - axles.rear.design.camber) - tilt) < 0.01, `${slug}: camber in roll ${roll.camber}`);
    c.solve(0, 0);
    assert.equal(load('lancia-stratos').axles.rear.corner.axle, null);
  }
});

test('the spring: the Mini alone rises in rate, the others are straight', () => {
  const mini = load('mini-cooper-s-1964').game.hub.front;
  assert.equal(mini.ProgressiveK, 15e6);
  assert.equal(springForce(mini, mini.K, 0.012), 550000 * 0.012 + 0.5 * 15e6 * 0.012 ** 2);
  assert.equal(springForce({}, 65000, 0.05), 3250);
  assert.equal(springForce({}, 65000, -0.01), 0);
  assert.equal(rubberForce({ Length: 0.05, BaseArea: 0.0005 }, 0.01), 0, 'no rubber constants, no force');
});

test('press and lift: every car settles where the static measurement puts it, and a live axle rolls softer than it heaves', () => {
  for (const slug of ['alfa-romeo-gta-1300-junior-1972', 'mini-cooper-s-1964', 'subaru-impreza-555-s3-1993', 'alpine-a110-1-8-1973',
    'skoda-fabia-rs-rally2-2022', 'fiat-131-abarth-1976', 'peugeot-306-ii-maxi-1997', 'peugeot-208-rally4',
    'lancia-037-evoluzione-2-1984', 'fiat-124-abarth-rally-16v-1974', 'lancia-delta-s4-1986', 'audi-quattro-gr4-1981',
    'lancia-delta-integrale-evoluzione-1992', 'citroen-xsara-wrc-2003', 'lancia-delta-s4-evo2-italtecnica-2021',
    'hyundai-i20-rally2-2021', 'peugeot-206-wrc-1999', 'volkswagen-polo-gti-r5-2018']) {
    const { data, game, axles } = load(slug);
    const v = data.setups[0].values, sims = {}, rest = {};
    for (const w of ['front', 'rear']) {
      const A = cap(w), g = given(v, w);
      rest[w] = axles[w].measure(g, 0.3).travel;
      sims[w] = new AxleSim(axles[w], { ...g, slowBump: v[`Dampers.${A}.SlowBump`], slowRebound: v[`Dampers.${A}.SlowRebound`],
        fastBump: v[`Dampers.${A}.FastBump`], fastRebound: v[`Dampers.${A}.FastRebound`], arb: v[`Axles.${A}.ARBStiffness`] }, rest[w]);
      assert.ok(Math.abs(sims[w].force(rest[w], 0) - axles[w].load) < 0.02 * axles[w].load, `${slug} ${w}: the table at rest`);
    }
    const wb = game.wheelbase;
    const sim = new BodySim(game, sims, { zf: wb * (1 - game.frontWeight), zr: -wb * game.frontWeight });
    for (const c of sim.snapshot()) assert.ok(Math.abs(c.travel - rest[c.w]) < 0.002, `${slug} ${c.w}: ${c.travel} against ${rest[c.w]}`);
  }
  const { axles, data } = load('alfa-romeo-gta-1300-junior-1972');
  const rear = new AxleSim(axles.rear, given(data.setups[0].values, 'rear'), 0);
  assert.ok(rear.live && rear.lever.spring > 0.1 && rear.lever.spring < 0.3);
  const heave = rear.forceSplit(0.01, 0, 0.01, 0, false), roll = rear.forceSplit(0.01, 0, -0.01, 0, false);
  const still = rear.forceSplit(0, 0, 0, 0, false);
  assert.ok(Math.abs(heave.self + heave.other - rear.force(0.01, 0, false)) < 1e-6);
  assert.ok(roll.self - still.self < 0.8 * (heave.self - still.self), 'softer in roll: the springs sit inboard of the wheels');
});

/** A body simulation of a car on its first setup, as the page builds it (positions from the data's front weight); `opts`
 *  BodySim's (a floor, welded). */
function bodyOf(slug, opts = {}) {
  const { data, game, axles } = load(slug);
  const v = data.setups[0].values, sims = {};
  for (const w of ['front', 'rear']) {
    const A = cap(w), g = given(v, w);
    sims[w] = new AxleSim(axles[w], { ...g, slowBump: v[`Dampers.${A}.SlowBump`], slowRebound: v[`Dampers.${A}.SlowRebound`],
      fastBump: v[`Dampers.${A}.FastBump`], fastRebound: v[`Dampers.${A}.FastRebound`], arb: v[`Axles.${A}.ARBStiffness`] }, axles[w].measure(g, 0.3).travel);
  }
  const wb = game.wheelbase;
  return new BodySim(game, sims, { zf: wb * (1 - game.frontWeight), zr: -wb * game.frontWeight }, opts);
}

test("the body simulation balances about where the sprung loads balance: the centre of the data for a car without a measured split, wheelbase × (measured share − data's share) from it for one with", () => {
  // sprungLoads splits by running.frontShare and the positions are zf = wb (1 - frontWeight), zr = -wb frontWeight,
  // so the balance point is exactly wb (frontShare - frontWeight). The Lancia 037 and the two Lancia
  // Delta S4s are the cars whose measured share is above their data's: their balance point is in front
  // of the data's centre.
  for (const slug of cars) {
    const { game } = load(slug);
    const z0 = bodyOf(slug).z0;
    if (game.running) assert.ok(Math.abs(z0 - game.wheelbase * (game.running.frontShare - game.frontWeight)) < 1e-9, `${slug}: ${z0}`);
    else assert.ok(Math.abs(z0) < 1e-9, `${slug}: ${z0}`);
  }
  const skoda = bodyOf('skoda-fabia-rs-rally2-2022').z0;
  assert.ok(skoda > -0.030 && skoda < -0.028, `Skoda ${skoda}`);
  assert.ok(bodyOf('lancia-037-evoluzione-2-1984').z0 > 0);
  assert.ok(bodyOf('lancia-delta-s4-1986').z0 > 0);
  assert.ok(bodyOf('lancia-delta-s4-evo2-italtecnica-2021').z0 > 0);
});

test('the bodies of the cars measured last, left alone for a few seconds, stay within 0.1 mm of their static rest at all four corners', () => {
  for (const slug of ['alfa-romeo-gta-1300-junior-1972', 'lancia-fulvia-coupe-hf-1970', 'alpine-a110-1-8-1973']) {
    const { data, axles } = load(slug);
    const v = data.setups[0].values, sim = bodyOf(slug);
    sim.advance(3);
    for (const c of sim.snapshot()) {
      const rest = axles[c.w].measure(given(v, c.w), 0.3).travel;
      assert.ok(Math.abs(c.travel - rest) < 1e-4, `${slug} ${c.w} ${c.side}: ${(c.travel - rest) * 1000} mm`);
    }
  }
});

test('the body of the Skoda, left alone for a few seconds, stays within 0.1 mm of its static rest at all four corners', () => {
  const { data, axles } = load('skoda-fabia-rs-rally2-2022');
  const v = data.setups[0].values, sim = bodyOf('skoda-fabia-rs-rally2-2022');
  sim.advance(3);
  for (const c of sim.snapshot()) {
    const rest = axles[c.w].measure(given(v, c.w), 0.3).travel;
    assert.ok(Math.abs(c.travel - rest) < 1e-4, `${c.w} ${c.side}: ${(c.travel - rest) * 1000} mm`);
  }
});

test('a force on the body: at z0 it does not pitch it, at the origin it does, and either way the centre of gravity rises by force / mass', () => {
  const dt = 0.001;
  for (const at of ['z0', 'origin']) {
    const rest = bodyOf('mini-cooper-s-1964'), pushed = bodyOf('mini-cooper-s-1964');
    const z = at === 'z0' ? pushed.z0 : 0;
    pushed.grab(0, z); pushed.pull(0.01);
    const f = pushed.grabForce();
    assert.ok(f > 100, `${f} N`);
    rest.step(dt); pushed.step(dt);
    const dvy = pushed.s.vy - rest.s.vy, dvp = pushed.s.vp - rest.s.vp;
    // the centre of gravity's vertical speed is vy + z0 vp
    assert.ok(Math.abs(dvy + pushed.z0 * dvp - f / pushed.mass * dt) < 1e-9 * Math.abs(f), `${at}: ${dvy + pushed.z0 * dvp} against ${f / pushed.mass * dt}`);
    if (at === 'z0') assert.ok(Math.abs(dvp) < 1e-12, `pitch ${dvp}`);
    else assert.ok(Math.abs(dvp) > 1e-5, `pitch ${dvp}`);
  }
});

test('the centre-of-mass handle takes the mass of the body at z0 of the simulation, not at the origin', () => {
  const src = readFileSync('js/setups/page.js', 'utf8');
  const at = src.indexOf('function centreOfMassZ(');
  const fn = src.slice(at, src.indexOf('function buildSim', at));
  assert.match(fn, /body \* z0/);
  assert.match(src, /view\.cgZ = centreOfMassZ\(L, SIM\.sim\.z0\);/);
  assert.doesNotMatch(fn, /at the origin/);
});

// The tyres are picked per stage in the game, next to the brakes in its own screens; the page
// shows the picker first, right under the setup's name and lines and above its first section (Gearbox on the cars that
// have one, else Suspensions), where it is not forgotten. The editor draws the same for every car.
test('the tyre picker comes before the first section of the setup, on every car', () => {
  for (const slug of cars) {
    assert.match(json(`setups-data/${slug}.json`).params[0].section, /^(Gearbox|Suspensions)$/, slug);
  }
  const src = readFileSync('js/setups/page.js', 'utf8');
  const fn = name => {
    const at = src.indexOf(`\nfunction ${name}(`);
    assert.ok(at > 0, name);
    return src.slice(at, src.indexOf('\n}\n', at) + 2);
  };
  assert.doesNotMatch(fn('renderMeasures'), /compound|Tyres fitted/, 'not under the measurements');
  const ed = fn('renderEditor');
  const sections = ed.indexOf("h('div', { class: 'psection' }"), picker = ed.indexOf('tyrePicker()');
  const head = ed.indexOf("class: 'edhead'");
  assert.ok(head > 0 && picker > head && sections > picker, 'after the head, before the setup\'s sections');
  assert.equal(src.match(/id: 'compound'/g).length, 1, 'one picker on the page');
});

test('in the body simulation each tyre at rest carries its corner\'s load and its wheel\'s own weight: on a live axle the hub and half the axle', () => {
  for (const slug of ['alfa-romeo-gta-1300-junior-1972', 'lancia-fulvia-coupe-hf-1970', 'lancia-stratos']) {
    const { game, axles } = load(slug), sim = bodyOf(slug);
    for (const c of sim.snapshot()) {
      const want = axles[c.w].load + unsprungKg(game, c.w) * 9.81;
      assert.ok(Math.abs(c.tyre - want) < 5, `${slug} ${c.w} ${c.side}: ${c.tyre} N against ${want} N`);
    }
  }
});

// Drive round 82: the engine and the gearbox, where the game plays their sounds from (the car's
// skeleton sockets Socket_Audio_Engine and Socket_Audio_Transmission), in the body's frame like the
// fuel tank: inside the box that encloses the car's three collision boxes.
// Follow-up 2: the gearbox only where the body's skeleton (the one with the engine's socket) has it.
test('drive round 82: every car has body.engine, and 18 have body.gearbox; three finite numbers each, inside its collision boxes', () => {
  let gearboxes = 0;
  for (const slug of cars) {
    const { body } = json(`setups-data/${slug}.json`);
    const lo = [0, 1, 2].map(k => Math.min(...body.boxes.map(b => b.centre[k] - b.half[k])));
    const hi = [0, 1, 2].map(k => Math.max(...body.boxes.map(b => b.centre[k] + b.half[k])));
    assert.ok('engine' in body, `${slug}: engine`);
    if ('gearbox' in body) gearboxes++;
    for (const part of ['engine', 'gearbox'].filter(part => part in body)) {
      const p = body[part];
      assert.ok(Array.isArray(p) && p.length === 3 && p.every(Number.isFinite), `${slug} ${part}: ${JSON.stringify(p)}`);
      for (let k = 0; k < 3; k++) assert.ok(p[k] > lo[k] && p[k] < hi[k], `${slug} ${part}[${k}] = ${p[k]}, boxes ${lo[k]}..${hi[k]}`);
    }
  }
  assert.equal(gearboxes, 18, "a gearbox where the body's skeleton has its point");
});

test('drive round 82: the Stratos\'s engine is behind the driver and its gearbox behind the engine; the Audi\'s engine ahead of the driver, its gearbox behind the engine', () => {
  const stratos = json('setups-data/lancia-stratos.json').body, audi = json('setups-data/audi-quattro-gr4-1981.json').body;
  assert.ok(stratos.engine[2] < stratos.driverEye[2], `Stratos engine ${stratos.engine[2]}, eye ${stratos.driverEye[2]}`);
  assert.ok(stratos.gearbox[2] < stratos.engine[2], `Stratos gearbox ${stratos.gearbox[2]}, engine ${stratos.engine[2]}`);
  assert.ok(audi.engine[2] > audi.driverEye[2], `Audi engine ${audi.engine[2]}, eye ${audi.driverEye[2]}`);
  assert.ok(audi.gearbox[2] < audi.engine[2], `Audi gearbox ${audi.gearbox[2]}, engine ${audi.engine[2]}`);
});

// Drive round 83: the engine's type, size and induction, from the game's car table (DT_Cars), and
// its place, from where the data puts it: front (ahead of the driver's eye), rear (behind the rear
// axle) or mid. The Gearing page's data carries a copy of it as engine.layout.
test('drive round 83: every car has engine, its type, displacement, induction and place; its Gearing data carries the same as engine.layout', () => {
  for (const slug of cars) {
    const { engine } = json(`setups-data/${slug}.json`);
    assert.deepEqual(Object.keys(engine ?? {}).sort(), ['displacementCc', 'induction', 'position', 'type'], slug);
    assert.ok(typeof engine.type === 'string' && engine.type, `${slug} type ${engine.type}`);
    assert.ok(typeof engine.induction === 'string' && engine.induction, `${slug} induction ${engine.induction}`);
    assert.ok(Number.isInteger(engine.displacementCc) && engine.displacementCc > 500 && engine.displacementCc < 5000,
      `${slug} displacementCc ${engine.displacementCc}`);
    assert.ok(['front', 'mid', 'rear'].includes(engine.position), `${slug} position ${engine.position}`);
    assert.deepEqual(json(`data/${slug}.json`).engine.layout, engine, slug);
  }
});

test('drive round 83: the Alpine\'s engine is rear-mounted, the Stratos\'s mid-mounted, the Audi\'s front-mounted', () => {
  const place = slug => json(`setups-data/${slug}.json`).engine?.position;
  assert.equal(place('alpine-a110-1-8-1973'), 'rear');
  assert.equal(place('lancia-stratos'), 'mid');
  assert.equal(place('audi-quattro-gr4-1981'), 'front');
});

// Drive round 110: the underside of each car's body, read from the game's own body mesh
// (Deformable/SK_Body and its panels, tools/body_mesh.py): body.underside, in the body's frame. Round
// 111 draws the floor and measures ride height from it (bodyFloor, below). The clearance: the lowest point of the centre strip (|x| < 0.3 m) between the axles,
// above the ground at the design position (baseY - the first compound's tyre radius, the lower axle).
const underside = slug => {
  const { underside: u } = json(`setups-data/${slug}.json`).body, game = json(`setups-data/${slug}.game.json`).car;
  const zf = game.wheelbase * (1 - game.frontWeight), zr = -game.wheelbase * game.frontWeight;
  const first = Object.values(game.compounds)[0];
  const ground = Math.min(game.baseY.front - first.front.tyre.radius, game.baseY.rear - first.rear.tyre.radius);
  const low = Math.min(...u.profile.filter(r => r[0] >= zr && r[0] <= zf && r[2] !== null).map(r => r[2]));
  return { u, clearanceMm: (low - ground) * 1000 };
};

test('drive round 110: every car has body.underside: its extents and a profile every 0.1 m, rising, without a gap, from its rear to its front', () => {
  for (const slug of cars) {
    const { u } = underside(slug);
    assert.deepEqual(Object.keys(u ?? {}).sort(),
      ['boardHalfWidth', 'halfWidth', 'lanes', 'profile', 'step', 'zFront', 'zRear'], slug);
    assert.equal(u.step, 0.1, slug);
    assert.ok(u.zRear < 0 && u.zFront > 0, `${slug}: ${u.zRear} .. ${u.zFront}`);
    assert.ok(u.halfWidth > 0.65 && u.halfWidth < 1, `${slug}: half width ${u.halfWidth}`);
    // drive rounds 126 and 127: the board between the wheels and its five lanes
    assert.equal(u.lanes, 5, slug);
    assert.ok(u.boardHalfWidth >= 0.3 && u.boardHalfWidth <= u.halfWidth, `${slug}: board ${u.boardHalfWidth}`);
    const num = y => y === null || Number.isFinite(y);
    for (const r of u.profile) {
      assert.ok(r.length === 5 && Number.isFinite(r[0]) && Number.isFinite(r[1]) && num(r[2]) && num(r[3]),
        `${slug}: ${JSON.stringify(r)}`);
      assert.ok(r[2] === null || r[2] >= r[1], `${slug}: the strip below the full width at ${r[0]}`);
      assert.ok(r[3] === null || r[2] === null || r[3] <= r[2], `${slug}: the board above the strip at ${r[0]}`);
      assert.ok(Array.isArray(r[4]) && r[4].length === 5 && r[4].every(num), `${slug}: the lanes at ${r[0]}`);
      const lanes = r[4].filter(y => y !== null);
      assert.equal(lanes.length ? Math.min(...lanes) : null, r[3], `${slug}: the least lane is the board at ${r[0]}`);
    }
    u.profile.slice(1).forEach((r, i) => assert.ok(Math.abs(r[0] - u.profile[i][0] - 0.1) < 1e-9, `${slug}: ${u.profile[i][0]} -> ${r[0]}`));
    assert.ok(u.profile[0][0] - 0.05 <= u.zRear && u.profile.at(-1)[0] + 0.05 >= u.zFront, `${slug}: the profile spans the body`);
  }
});

test('drive round 110: on every car the centre strip between the axles clears the ground at the design position by 60 to 190 mm', () => {
  for (const slug of cars) {
    const { clearanceMm } = underside(slug);
    assert.ok(clearanceMm >= 60 && clearanceMm <= 190, `${slug}: ${clearanceMm.toFixed(1)} mm`);
  }
});

test('drive round 110: the Stratos clears the ground by 78 mm, the Fulvia by 150, the Fabia by 107', () => {
  assert.equal(Math.round(underside('lancia-stratos').clearanceMm), 78);
  assert.equal(Math.round(underside('lancia-fulvia-coupe-hf-1970').clearanceMm), 150);
  assert.equal(Math.round(underside('skoda-fabia-rs-rally2-2022').clearanceMm), 107);
});

// Drive round 111: one floor and ride-height numbers on every car, from the body mesh's underside.
// The floor's plane (bodyFloor): fixed to the body, tilted by body.floorSlope, touching the lowest
// centre-strip point of the mesh between the axles. Drive round 124: no longer what ride height measures
// nor what is drawn (every car takes its real profile, below); it stays for the rake's tilt (floorSlope),
// the floor's extent (the brake lights; the rails' half width until round 129, which draws the lanes) and
// the figures.

test('drive round 111: bodyFloor on a hand-made body: the lowest centre value between the axles, less the slope, sets y0', () => {
  // axles at z = 1.2 (front) and -1.3 (rear): wheelbase 2.5, 52 % on the front
  const car = { wheelbase: 2.5, frontWeight: 0.52, baseY: { front: -0.05, rear: -0.04 } };
  assert.deepEqual(axleZ(car), { front: 2.5 * 0.48, rear: -2.5 * 0.52 });
  const slope = 0.02;
  const body = { floorSlope: slope, underside: { zRear: -2.1, zFront: 1.9, halfWidth: 0.8, step: 0.1, profile: [
    [-1.8, -0.6, -0.6], // behind the rear axle and the lowest of all: not counted
    [-1.2, -0.35, -0.3],
    [-0.5, -0.45, -0.32], // the lowest inside the wheelbase: -0.32 - 0.02 x -0.5 = -0.31
    [0.0, -0.4, null], // no centre value: not counted
    [0.6, -0.36, -0.29], // -0.29 - 0.012 = -0.302
    [1.6, -0.7, -0.5], // ahead of the front axle: not counted
  ] } };
  const floor = bodyFloor(body, car);
  assert.ok(Math.abs(floor.y0 - -0.31) < 1e-12, floor.y0);
  assert.deepEqual({ ...floor, y0: 0 }, { y0: 0, slope, zRear: -2.1, zFront: 1.9, halfWidth: 0.8 });
  // the plane at the axles, in the body's frame (drive round 124: ride height is no longer measured on it, rideRefOf is gone)
  assert.ok(Math.abs(floorAt(floor, 1.2) - (-0.31 + 0.024)) < 1e-12);
  assert.ok(Math.abs(floorAt(floor, -1.3) - (-0.31 - 0.026)) < 1e-12);
  // level when the body has no slope: the lowest centre value between the axles itself
  assert.equal(bodyFloor({ underside: body.underside }, car).y0, -0.32);
  assert.equal(bodyFloor({ underside: body.underside }, car).slope, 0);
});

test('drive round 111, fix 1: bodyFloor throws when no centre-strip row lies between the axles, rather than a floor at Infinity', () => {
  const car = { wheelbase: 2.5, frontWeight: 0.52, baseY: { front: -0.05, rear: -0.04 } };
  const of = profile => ({ underside: { zRear: -2.1, zFront: 1.9, halfWidth: 0.8, step: 0.1, profile } });
  const message = { message: 'bodyFloor: no centre-strip row between the axles' };
  // every centre value between the axles null (rows outside them do not count)
  assert.throws(() => bodyFloor(of([[-1.8, -0.6, -0.6], [-0.5, -0.4, null], [0.6, -0.4, null], [1.6, -0.7, -0.5]]), car), message);
  // the axles outside the profile
  assert.throws(() => bodyFloor(of([[1.5, -0.4, -0.3], [1.6, -0.4, -0.3]]), car), message);
  assert.throws(() => bodyFloor(of([]), car), message);
  // one row between them is enough
  assert.equal(bodyFloor(of([[-0.5, -0.4, null], [0.6, -0.4, -0.31]]), car).y0, -0.31);
});

test('drive round 111, fix 1: each floor point of press and lift gets the whole floor\'s stiffness and damping shared out as over 12 points', () => {
  // drive round 114: stiffer (2e6 and 3e4 before) so the hand's 7 x the weight presses the floor no more than a few
  // millimetres into the ground; the damping raised by about the square root of 5 with it, the same damping ratio
  assert.deepEqual([FLOOR_K, FLOOR_C, FLOOR_POINTS], [1e7, 6.7e4, 12]);
  assert.deepEqual(floorRates(4), { k: 1e7, c: 6.7e4 });
  assert.deepEqual(floorRates(0), { k: 1e7, c: 6.7e4 });
  assert.deepEqual(floorRates(12), { k: 1e7, c: 6.7e4 });
  const r80 = floorRates(80);
  assert.ok(Math.abs(r80.k - 1e7 * 12 / 80) < 1e-6 && Math.abs(r80.c - 6.7e4 * 12 / 80) < 1e-9, JSON.stringify(r80));
  // the simulation takes them for its floor
  const floor = n => Array.from({ length: n }, (_, i) => ({ x: i % 2 ? 0.7 : -0.7, z: 0, h0: 0.2 }));
  for (const n of [4, 12, 80]) {
    const sim = bodyOf('lancia-stratos', { floor: floor(n) });
    assert.deepEqual({ k: sim.floorK, c: sim.floorC }, floorRates(n), `${n} points`);
  }
});

test('drive round 129 fix 1: a floor of lanes shares the ground\'s stiffness over twice its largest lane\'s point count (ride points included), as the two rails of rounds 124 to 128; a floor without lanes over its point count, as before', () => {
  const lane = (k, n, ride = 0) => [...Array.from({ length: n }, (_, i) => ({ x: (k - 2) * 0.2, z: i / 10, h0: 0.2, lane: k })),
    ...Array.from({ length: ride }, (_, i) => ({ x: (k - 2) * 0.2, z: i ? -1.3 : 1.2, h0: 0.2, lane: k, ride: i ? 'rear' : 'front' }))];
  // five lanes of 9, 14 (12 hull points and its two ride points), 7, 3 and 1 points: 2 × 14
  const lanes = [...lane(0, 9), ...lane(1, 12, 2), ...lane(2, 7), ...lane(3, 3), ...lane(4, 1)];
  assert.equal(floorShareCount(lanes), 28);
  assert.equal(floorShareCount(lane(2, 4)), 8);
  // without lanes (hand-made floors), or with any point without one: every point, as before
  const plain = Array.from({ length: 30 }, (_, i) => ({ x: i % 2 ? 0.7 : -0.7, z: i / 10, h0: 0.2 }));
  assert.equal(floorShareCount(plain), 30);
  assert.equal(floorShareCount([...lane(1, 5), plain[0]]), 6);
  assert.equal(floorShareCount([]), 0);
  // the simulation takes it: a floor of lanes, each point floorRates' share over twice the largest lane
  const sim = bodyOf('lancia-stratos', { floor: lanes });
  assert.deepEqual({ k: sim.floorK, c: sim.floorC }, floorRates(28));
  // every shipped car's page floor: twice its largest lane, ride points included (fewer than all its points)
  for (const slug of cars) {
    const { sim: car } = pageSim(slug), per = Object.values(Object.groupBy(car.floor, q => q.lane)).map(l => l.length);
    assert.equal(per.length, 5, slug);
    assert.deepEqual({ k: car.floorK, c: car.floorC }, floorRates(2 * Math.max(...per)), slug);
  }
});

test('drive round 111, fix 1: a body resting on its floor sinks in as far, and the floor carries as much, with 12 points as with 84 over the same footprint', () => {
  // a flat floor 1.4 m wide and 3 m long, set 30 mm into the ground at the body's rest: two rows of 6 points, or of 42
  const floor = per => [-0.7, 0.7].flatMap(x => Array.from({ length: per }, (_, i) => ({ x, z: -1.5 + 3 * i / (per - 1), h0: -0.03 })));
  const rest = per => {
    const sim = bodyOf('lancia-stratos', { floor: floor(per) });
    for (let i = 0; i < 20; i++) sim.advance(0.05); // in the page's small steps (0.25 ms)
    const sink = sim.floor.map(q => -(q.h0 + sim.bodyAt(q.x, q.z)));
    return { n: sim.floor.length, sink: sink.reduce((a, b) => a + b, 0) / sink.length, force: sim.floorForce, weight: sim.weight };
  };
  const coarse = rest(6), fine = rest(42);
  assert.deepEqual([coarse.n, fine.n], [12, 84]);
  // it really rests on the floor: the floor lifts the body almost the whole 30 mm and sits a fraction of a millimetre
  // in, carrying a good share of the weight (on the Stratos 0.03 mm and 3186 N; 0.07 mm and 3174 N before drive round 114)
  assert.ok(coarse.sink > 1e-5 && coarse.sink < 0.001, `sinks ${coarse.sink}`);
  assert.ok(coarse.force > 0.2 * coarse.weight && coarse.force < coarse.weight, `carries ${coarse.force} of ${coarse.weight}`);
  assert.ok(Math.abs(fine.sink / coarse.sink - 1) < 0.03, `sinks ${fine.sink} against ${coarse.sink}`);
  assert.ok(Math.abs(fine.force / coarse.force - 1) < 0.03, `carries ${fine.force} against ${coarse.force}`);
});

test('drive round 124: the rectangle floor is gone: derived.js has no floorCorners, floorStops nor rideRefOf, page.js no PROFILE_FLOOR nor rideRefFor, view3d.js draws no rectangle', async () => {
  const derived = await import('../js/setups/derived.js');
  for (const gone of ['floorCorners', 'floorStops', 'rideRefOf']) assert.equal(derived[gone], undefined, gone);
  const page = readFileSync('js/setups/page.js', 'utf8'), view = readFileSync('js/setups/view3d.js', 'utf8');
  // rideRefOf as a whole word: rideRefOfLanes stays
  for (const gone of ['PROFILE_FLOOR', 'rideRefFor', 'floorStops', 'rideRefOf']) assert.ok(!new RegExp(`\\b${gone}\\b`).test(page), `page.js ${gone}`);
  for (const gone of ['floorCorners', 'floorAt']) assert.ok(!view.includes(gone), `view3d.js ${gone}`);
});

// ------------------------------------------------------------------ drive round 121: the floor follows the real body along the car

test('drive round 129 fix 1: rideLanes on a hand-made body: per lane and axle the lane\'s values, each the least of its row and the rows next to it (a null ignored), on the line between the two around the axle, less BaseY; a lane high at a row between two low rows reads the low; a lane not reaching the axle has none; rideRefOfLanes, the table\'s, the least lane\'s', () => {
  // axles at z = 1.2 (front) and -1.3 (rear), BaseY -0.05 and -0.04; b = 0.6, the lanes' x -0.48, -0.24, 0, 0.24, 0.48
  const car = { wheelbase: 2.5, frontWeight: 0.52, baseY: { front: -0.05, rear: -0.04 } };
  const rear = [-0.30, -0.30, -0.28, -0.36, -0.30];
  const body = { underside: { zRear: -1.5, zFront: 1.4, halfWidth: 0.8, boardHalfWidth: 0.6, lanes: 5, step: 0.1, profile: [
    [-1.45, -0.5, -0.3, -0.36, rear], [-1.35, -0.5, -0.3, -0.36, rear], [-1.25, -0.5, -0.3, -0.36, rear], [-1.15, -0.5, -0.3, -0.36, rear],
    [1.05, -0.5, -0.3, -0.32, [-0.30, -0.32, -0.29, -0.31, -0.30]],
    [1.15, -0.5, -0.3, -0.31, [-0.30, 0.10, -0.29, -0.31, -0.30]], // lane 1 high for one row, next to the front axle
    [1.25, -0.5, -0.3, -0.33, [-0.30, -0.33, null, -0.31, -0.30]], // the middle lane ends before the front axle
    [1.35, -0.5, -0.3, -0.31, [-0.30, -0.31, null, -0.31, -0.30]],
  ] } };
  const got = rideLanes(body, car), near = (a, b) => Math.abs(a - b) < 1e-12;
  const want = { front: [[-0.48, 0, -0.25], [-0.24, 1, -0.28], [0.24, 3, -0.26], [0.48, 4, -0.25]],
    rear: [[-0.48, 0, -0.26], [-0.24, 1, -0.26], [0, 2, -0.24], [0.24, 3, -0.32], [0.48, 4, -0.26]] };
  for (const w of ['front', 'rear']) {
    assert.deepEqual(got[w].map(l => Object.keys(l).sort()), got[w].map(() => ['lane', 'x', 'y']), w);
    assert.deepEqual(got[w].map(l => l.lane), want[w].map(([, k]) => k), w);
    got[w].forEach((l, i) => assert.ok(near(l.x, want[w][i][0]) && near(l.y, want[w][i][2]), `${w} lane ${l.lane}: ${l.x}, ${l.y}`));
  }
  // lane 1 at the front: 0.10 at 1.15 between -0.32 and -0.33: both rows around the axle read -0.33 (unsmoothed the line
  // would cross the axle at -0.115)
  const ref = rideRefOfLanes(got);
  assert.ok(near(ref.front, -0.28) && near(ref.rear, -0.32), JSON.stringify(ref));
  // the least lane's, whatever lane it is
  assert.deepEqual(rideRefOfLanes({ front: [{ x: 0, lane: 2, y: -0.1 }, { x: 0.2, lane: 3, y: -0.3 }], rear: [{ x: -0.2, lane: 1, y: 0.05 }] }), { front: -0.3, rear: 0.05 });
  // no lane reaching an axle: no ride height there
  assert.throws(() => rideRefOfLanes({ front: [], rear: [{ x: 0, lane: 2, y: -0.1 }] }), { message: 'rideRefOfLanes: no lane reaches the front axle' });
});

// ------------------------------------------------------------------ drive round 129: the floor in five lanes between the wheels

test('drive round 129: floorLanes on a hand-made body: five lanes, lane 0 first, x the lane\'s centre ((k − 2) × 0.4 × b, the middle exactly 0); a null cell gives no point; the values as they are (a row high between two low ones stays high); an all-null lane is empty', () => {
  const b = 0.61;
  const body = { underside: { zRear: -1, zFront: 1, halfWidth: 0.8, boardHalfWidth: b, lanes: 5, step: 0.1, profile: [
    [-0.2, -0.5, -0.3, -0.31, [-0.30, -0.31, -0.30, null, null]],
    [-0.1, -0.5, -0.3, -0.33, [0.40, -0.33, -0.30, -0.29, null]], // lane 0 high between two low rows: kept high
    [0.0, -0.5, -0.3, -0.34, [-0.34, null, -0.31, -0.28, null]],
  ] } };
  const got = floorLanes(body);
  assert.equal(got.length, 5);
  assert.deepEqual(got.map(l => l.x), [0, 1, 2, 3, 4].map(k => (k - 2) * 0.4 * b));
  assert.ok(Object.is(got[2].x, 0), 'the middle lane at exactly 0');
  assert.ok(got[0].x < 0 && got[4].x > 0, 'lane 0 on the right (x < 0), lane 4 on the left');
  assert.deepEqual(got.map(l => l.profile.map(q => [q.z, q.y])), [
    [[-0.2, -0.30], [-0.1, 0.40], [0.0, -0.34]],
    [[-0.2, -0.31], [-0.1, -0.33]],
    [[-0.2, -0.30], [-0.1, -0.30], [0.0, -0.31]],
    [[-0.1, -0.29], [0.0, -0.28]],
    [],
  ]);
  assert.deepEqual(got.flatMap(l => l.profile.map(q => Object.keys(q).sort())), got.flatMap(l => l.profile.map(() => ['y', 'z'])));
  // every shipped car: its own rows, lane by lane
  for (const slug of cars) {
    const u = json(`setups-data/${slug}.json`).body.underside, lanes = floorLanes({ underside: u });
    lanes.forEach((l, k) => {
      assert.equal(l.x, (k - 2) * 0.4 * u.boardHalfWidth, `${slug} ${k}`);
      assert.deepEqual(l.profile, u.profile.filter(r => r[4][k] !== null).map(r => ({ z: r[0], y: r[4][k] })), `${slug} ${k}`);
    });
  }
});

test('drive round 129: boardHalfWidth of every car is, from its own game data, the smaller over the two axles of half the track less half the widest tyre over all compounds, to 4 decimals', () => {
  for (const slug of cars) {
    const game = json(`setups-data/${slug}.game.json`).car, u = json(`setups-data/${slug}.json`).body.underside;
    const at = w => game.track[w] / 2 - Math.max(...Object.values(game.compounds).map(c => c[w].tyre.width)) / 2;
    assert.equal(u.boardHalfWidth, Math.round(Math.min(at('front'), at('rear')) * 1e4) / 1e4, slug);
  }
});

test('drive round 121 (round 129 fix 1: the lowest lane of each row): on every car the floor between the axles is no more than 0.5 m above the floor\'s plane (no hole left), and its lowest point there is on the plane or under it', () => {
  const wrong = [];
  for (const slug of cars) {
    const data = json(`setups-data/${slug}.json`), game = json(`setups-data/${slug}.game.json`).car;
    const floor = bodyFloor(data.body, game), z = axleZ(game);
    const lowest = data.body.underside.profile.filter(r => r[4].some(y => y !== null)).map(r => ({ z: r[0], y: Math.min(...r[4].filter(y => y !== null)) }));
    const inside = lowest.filter(p => p.z >= z.rear && p.z <= z.front).map(p => p.y - floorAt(floor, p.z));
    if (!inside.length) { wrong.push(`${slug}: no point between the axles`); continue; }
    if (!(Math.max(...inside) <= 0.5)) wrong.push(`${slug}: ${(Math.max(...inside) * 1000).toFixed(0)} mm above the plane`);
    if (!(Math.min(...inside) <= 1e-12)) wrong.push(`${slug}: the lowest point ${(Math.min(...inside) * 1000).toFixed(3)} mm above the plane`);
  }
  assert.deepEqual(wrong, []);
});

/** Whether every point of `pts` ({ z, y }) is on or above the polyline `hull` (rear to front). */
const aboveHull = (pts, hull) => pts.every(p => {
  const i = hull.findIndex((q, k) => k > 0 && q.z >= p.z - 1e-12), a = hull[Math.max(0, i - 1)], b = hull[Math.max(1, i)];
  return p.y >= a.y + (b.y - a.y) * (p.z - a.z) / (b.z - a.z) - 1e-12;
});

test('drive round 121: floorHull, the lower convex hull of the profile, rear to front: a dip on it, a bump and the points above a straight run off it, a rising tail on it', () => {
  const profile = [[-2, -0.05], [-1.6, -0.2], [-1.2, -0.33], [-0.8, -0.4], [-0.4, -0.36], [0, -0.22], [0.4, -0.37], [0.8, -0.39], [1.2, -0.38], [1.6, -0.36]]
    .map(([z, y]) => ({ z, y }));
  const hull = floorHull(profile);
  // the tail rising to the rear end, the dip at -0.8, then straight to 0.8 over the bump, and the nose rising
  assert.deepEqual(hull.map(p => [p.z, p.y]), [[-2, -0.05], [-1.6, -0.2], [-1.2, -0.33], [-0.8, -0.4], [0.8, -0.39], [1.2, -0.38], [1.6, -0.36]]);
  assert.ok(aboveHull(profile, hull));
  // three points in a straight line: the middle one is not needed
  assert.deepEqual(floorHull([{ z: 0, y: 0 }, { z: 1, y: 0.1 }, { z: 2, y: 0.2 }]).map(p => p.z), [0, 2]);
  // one or two points are their own hull
  assert.deepEqual(floorHull([{ z: 0, y: 0 }]), [{ z: 0, y: 0 }]);
  assert.deepEqual(floorHull([{ z: 0, y: 0 }, { z: 1, y: 5 }]), [{ z: 0, y: 0 }, { z: 1, y: 5 }]);
  // every car, every lane (round 129 fix 1; the board's profile before): its first and last point kept, every point on or
  // above the hull
  for (const slug of cars) {
    for (const { profile: p } of floorLanes(json(`setups-data/${slug}.json`).body)) {
      const h = floorHull(p);
      assert.ok(h[0] === p[0] && h.at(-1) === p.at(-1), slug);
      assert.ok(h.length >= 2 && h.every((q, i) => i === 0 || q.z > h[i - 1].z), slug);
      assert.ok(aboveHull(p, h), slug);
    }
  }
});

// ------------------------------------------------------------------ drive round 122: on the 306, ride height is its real floor at each axle

test('drive round 122: floorProfileAt, the profile\'s height at z: on a point its own, between two on the straight line through them, before the first or after the last that point\'s', () => {
  const profile = [{ z: -1, y: -0.3 }, { z: 0, y: -0.4 }, { z: 1, y: -0.2 }];
  const near = (a, b) => Math.abs(a - b) < 1e-12;
  // on a point
  for (const p of profile) assert.equal(floorProfileAt(profile, p.z), p.y, `${p.z}`);
  // between two points
  assert.ok(near(floorProfileAt(profile, -0.25), -0.375), `${floorProfileAt(profile, -0.25)}`);
  assert.ok(near(floorProfileAt(profile, 0.5), -0.3), `${floorProfileAt(profile, 0.5)}`);
  assert.ok(near(floorProfileAt(profile, 0.9), -0.22), `${floorProfileAt(profile, 0.9)}`);
  // before the first point, after the last
  assert.equal(floorProfileAt(profile, -3), -0.3);
  assert.equal(floorProfileAt(profile, 2.5), -0.2);
  // one point: its height everywhere
  assert.equal(floorProfileAt([{ z: 0.4, y: -0.31 }], -2), -0.31);
  assert.equal(floorProfileAt([{ z: 0.4, y: -0.31 }], 2), -0.31);
});

test('drive round 122 fix 1 (round 129 fix 1: on every lane): floorProfileAt on every point of every car\'s lanes gives that point\'s own y exactly', () => {
  const wrong = [];
  for (const slug of cars) {
    for (const [k, { profile }] of floorLanes(json(`setups-data/${slug}.json`).body).entries()) {
      for (const q of profile) {
        const y = floorProfileAt(profile, q.z);
        if (y !== q.y) wrong.push(`${slug} lane ${k} z ${q.z}: ${y}, not ${q.y}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('drive round 122 (round 129 fix 1: the least of the lanes): on the 306 ride height is measured -246.9 mm from the wheel centre at the front (lanes 1 and 3, the plane\'s) and -174.5 mm at the rear (lane 3, 76.4 mm over the plane\'s); every car\'s lane values as rideLanes\' rule gives them', () => {
  const data = json(`setups-data/${P306}.json`), game = json(`setups-data/${P306}.game.json`).car;
  const lanes = rideLanes(data.body, game), got = rideRefOfLanes(lanes);
  assert.ok(Math.abs(got.front * 1000 - -246.9) < 0.1, `front ${(got.front * 1000).toFixed(2)} mm`);
  // round 129 on the board's profile: the same; rounds 122 to 128 on the centre strip: -173.9 mm, 77.0 mm over the plane
  assert.ok(Math.abs(got.rear * 1000 - -174.5) < 0.1, `rear ${(got.rear * 1000).toFixed(2)} mm`);
  assert.deepEqual(lanes.front.filter(l => l.y === got.front).map(l => l.lane), [1, 3]);
  assert.deepEqual(lanes.rear.filter(l => l.y === got.rear).map(l => l.lane), [3]);
  // the front sits on the plane's lowest point, the rear well above the plane
  const plane = planeRef(bodyFloor(data.body, game), game);
  assert.ok(Math.abs(got.front - plane.front) < 1e-12);
  assert.ok(Math.abs((got.rear - plane.rear) * 1000 - 76.4) < 0.1, `rear ${((got.rear - plane.rear) * 1000).toFixed(2)} mm over the plane`);
  // every car: each lane's value at each axle worked out here on its own: the two rows around the axle, each the least of
  // it and the rows next to it in that lane, on the line between them, less BaseY; a lane with a null on either row none
  // (no shipped car has a lane that stops between two rows around an axle)
  const wrong = [];
  for (const slug of cars) {
    const d = json(`setups-data/${slug}.json`), g = json(`setups-data/${slug}.game.json`).car, rows = d.body.underside.profile, z = axleZ(g);
    const mine = rideLanes(d.body, g);
    for (const w of ['front', 'rear']) {
      const i = rows.findIndex(r => r[0] > z[w]), want = [];
      for (let k = 0; k < 5; k++) {
        const v = j => rows[j]?.[4][k] ?? null, least = j => Math.min(...[v(j - 1), v(j), v(j + 1)].filter(y => y !== null));
        if (v(i - 1) === null || v(i) === null) continue;
        const a = least(i - 1), b = least(i);
        want.push({ lane: k, y: a + (b - a) * (z[w] - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0]) - g.baseY[w] });
      }
      const have = mine[w];
      if (have.length !== want.length || have.some((l, j) => l.lane !== want[j].lane || Math.abs(l.y - want[j].y) > 1e-12 || l.x !== floorLanes(d.body)[l.lane].x)) {
        wrong.push(`${slug} ${w}: ${JSON.stringify(have)} against ${JSON.stringify(want)}`);
      }
      if (rideRefOfLanes(mine)[w] !== Math.min(...have.map(l => l.y))) wrong.push(`${slug} ${w}: not the least lane`);
    }
  }
  assert.deepEqual(wrong, []);
});

/**
 * A car's scene as the page builds it at rest (useGame, compute), on its default setup for `surface`; with `atMax`
 * (drive round 114), that setup with every AdjusterRing and every SpringStiffness at its largest legal value on that
 * surface (the range the page gives it there, page.js paramsFor), each value checked as the page checks it; with
 * `ringsAtMin` (drive round 121), every AdjusterRing at its smallest; with `name` (drive round 124), the shipped setup of
 * that name in place of the surface's first.
 */
function sceneAtRest(slug, surface = 'Tarmac', atMax = false, ringsAtMin = false, name = null) {
  const data = json(`setups-data/${slug}.json`), game = json(`setups-data/${slug}.game.json`).car;
  game.floor = bodyFloor(data.body, game);
  game.floorSlope = game.floor.slope;
  // drive round 129: as useGame sets it: the floor's five lanes (drawn, stopped on, red), and (fix 1) ride height per lane
  // at each axle and the least of them
  game.floorLanes = floorLanes(data.body);
  game.rideLanes = rideLanes(data.body, game);
  game.rideRef = rideRefOfLanes(game.rideLanes);
  game.boxes = data.body.boxes;
  const setup = name ? data.setups.find(s => s.name === name) : data.setups.find(s => s.surface === surface);
  assert.ok(setup && setup.surface === surface, `${slug}: ${name ?? surface} on ${surface}`);
  const v = { ...setup.values };
  if (atMax) {
    for (const p of data.params.map(q => (q.bySurface?.[surface] ? { ...q, ...q.bySurface[surface] } : q))) {
      if (!/^Suspensions\.\w+\.(AdjusterRing|SpringStiffness)$/.test(p.id)) continue;
      const ok = check(p, p.max);
      assert.ok(ok.ok && ok.value === p.max, `${slug} ${surface} ${p.id}: ${p.max} is legal`);
      v[p.id] = p.max;
    }
  }
  if (ringsAtMin) {
    // drive round 121: every AdjusterRing at its smallest legal value on that surface
    for (const p of data.params.map(q => (q.bySurface?.[surface] ? { ...q, ...q.bySurface[surface] } : q))) {
      if (!/^Suspensions\.\w+\.AdjusterRing$/.test(p.id)) continue;
      const ok = check(p, p.min);
      assert.ok(ok.ok && ok.value === p.min, `${slug} ${surface} ${p.id}: ${p.min} is legal`);
      v[p.id] = p.min;
    }
  }
  const comp = game.compounds[data.defaultCompound[surface]] ?? Object.values(game.compounds)[0];
  const axles = {};
  for (const w of ['front', 'rear']) {
    const axle = new Axle(game, w), tyre = comp[w].tyre;
    const stiffness = tyre.stiffnessDeflated + (tyre.stiffnessPerPsi || 0) * (v[`Wheels.${cap(w)}.TyrePressure`] ?? tyre.pressureIdeal ?? 25);
    const loadedRadius = tyre.radius - (axle.load + axle.unsprungMass * 9.81) / stiffness;
    axles[w] = { axle, m: axle.measure(given(v, w), loadedRadius), tyre, disc: null, loadedRadius, stiffness };
  }
  return { car: game, axles, data, values: v };
}

/** The floor's segments: what the scene draws that it does not draw without a floor. */
function floorSegs(scene) {
  const key = s => JSON.stringify([s.kind, s.width, s.a, s.b]);
  const without = new Map();
  for (const s of buildScene({ ...scene, car: { ...scene.car, floor: null } })) without.set(key(s), (without.get(key(s)) ?? 0) + 1);
  return buildScene(scene).filter(s => {
    const n = without.get(key(s));
    if (n) { without.set(key(s), n - 1); return false; }
    return true;
  });
}

/**
 * Drive round 129: the floor as the view should draw it from the car's lanes (car.floorLanes), at rest with nothing on the
 * ground: per lane with points, its line through them (one piece per pair of neighbours), and the lines across at the first
 * row with a board value, the last and every fifth between, each through the lanes with a point at that row, in lane order.
 * -> { lines: [[x, z0, z1]], across: [[x0, x1, z]] }
 */
function expectedFloor(car) {
  const lanes = car.floorLanes.filter(l => l.profile.length);
  const lines = lanes.flatMap(l => l.profile.slice(1).map((q, i) => [l.x, l.profile[i].z, q.z]));
  const rows = [...new Set(lanes.flatMap(l => l.profile.map(q => q.z)))].sort((a, b) => a - b);
  const across = rows.flatMap((z, i) => {
    if (i % 5 && i !== rows.length - 1) return [];
    const xs = lanes.filter(l => l.profile.some(q => q.z === z)).map(l => l.x);
    return xs.slice(1).map((x, j) => [xs[j], x, z]);
  });
  return { lines, across };
}

test('drive round 111 (round 124, round 129 and its fix 1): every car at rest on its Tarmac default: four ride-height labels, 50 to 250 mm, the lower of each axle\'s two its measured ride height; the floor its five lanes, a line along each and the lines across', () => {
  for (const slug of cars) {
    const scene = sceneAtRest(slug), { car } = scene, u = json(`setups-data/${slug}.json`).body.underside;
    const labels = rideLabels(scene);
    assert.equal(labels.length, 4, slug);
    for (const lab of labels) {
      // drive round 129: measured on the board's profile (fix 1: on the lanes, the same range), from 58 mm (the Mini's front) to 241 mm (the 208's rear); round
      // 124 on the centre strip, 58 to 313 mm (the Fulvia's rear, 219 mm on the board); 35 to 185 mm on the plane before
      const [, n] = lab.text.match(/^(\d+) mm$/) ?? [];
      assert.ok(n !== undefined && Number(n) >= 50 && Number(n) <= 250, `${slug}: ${lab.text}`);
    }
    // drive round 129 fix 1: the lower of each axle's two labels is its measured ride height (each reads its own side's
    // lanes and the middle one; the Fiat 124's front labels differ, below)
    for (const w of ['front', 'rear']) {
      const two = labels.filter(l => l.axle === w).map(l => Number(l.text.replace(' mm', '')));
      assert.equal(Math.min(...two), Math.round(scene.axles[w].m.rideHeight * 1000), `${slug} ${w}`);
    }
    assert.deepEqual(labels.map(l => [l.axle, l.side]), [['front', 1], ['front', -1], ['rear', 1], ['rear', -1]], slug);
    // the markers: one dashed line from the ground and a tick per wheel
    assert.equal(buildScene(scene).filter(s => s.kind === 'mark').length, 8, slug);
    // the floor's plane spans the body as the mesh does (the brake lights' place)
    assert.deepEqual([car.floor.zRear, car.floor.zFront, car.floor.halfWidth], [u.zRear, u.zFront, u.halfWidth], slug);
    // drive round 129: the lanes drawn, a line along each and the lines across, all grey, all the floor's
    const segs = floorSegs(scene), { lines, across } = expectedFloor(car);
    assert.equal(segs.length, lines.length + across.length, slug);
    assert.ok(segs.every(s => s.kind === 'chassis' && s.width === 0.8 && s.floor === true), slug);
    assert.ok(across.length >= 5, `${slug}: ${across.length} pieces across`);
  }
});

test('drive round 124 (round 129 fix 1: the least of the lanes): on every car and every shipped setup the ride height at rest is the lowest lane\'s height over the ground at each axle (the wheel centre\'s height plus the lane\'s ride value, rideLanes), the lower label of each axle reads it, and the two labels differ only where the lanes of the two sides do: the Fiat 124\'s front, the Fulvia\'s and the 306\'s rear', () => {
  let n = 0;
  const differ = [];
  for (const slug of cars) {
    const data = json(`setups-data/${slug}.json`);
    for (const setup of data.setups) {
      const scene = sceneAtRest(slug, setup.surface, false, false, setup.name), { car, axles } = scene;
      const labels = rideLabels(scene);
      for (const w of ['front', 'rear']) {
        // the body frame's origin sits -BaseY over the wheel centre, which is (loaded radius less travel) over the ground
        const centre = axles[w].loadedRadius - axles[w].m.travel, least = Math.min(...car.rideLanes[w].map(l => l.y));
        assert.ok(Math.abs(axles[w].m.rideHeight - (centre + least)) < 1e-12, `${slug} ${setup.name} ${w}: ${axles[w].m.rideHeight}, not ${centre + least}`);
        // each label the lowest of its side's lanes and the middle one, at rest the body level across the axle
        const side = sd => centre + Math.min(...car.rideLanes[w].filter(l => l.x === 0 || Math.sign(l.x) === sd).map(l => l.y));
        const two = labels.filter(l => l.axle === w);
        two.forEach(l => assert.equal(l.text, `${Math.round(side(l.side) * 1000)} mm`, `${slug} ${setup.name} ${w} ${l.side}`));
        // the lower of the two is the table's ride height
        assert.equal(`${Math.min(...two.map(l => Number(l.text.replace(' mm', ''))))} mm`, `${Math.round(axles[w].m.rideHeight * 1000)} mm`, `${slug} ${setup.name} ${w}`);
        if (two[0].text !== two[1].text) differ.push(`${slug} ${setup.name} ${w}: left ${(side(1) * 1000).toFixed(1)}, right ${(side(-1) * 1000).toFixed(1)}`);
      }
      n++;
    }
  }
  assert.equal(n, 44, 'every shipped setup');
  // the Fiat 124's front: its lane 1 (right) 3.5 mm under lanes 2 and 3; the Fulvia's rear: lane 3 (left) 14.5 mm under
  // lane 0 (right), its middle lane high; the 306's rear: lane 3 (left) 16.3 mm under the middle lane
  assert.deepEqual(differ, [
    'fiat-124-abarth-rally-16v-1974 Tarmac · Balanced front: left 81.5, right 78.0',
    'fiat-124-abarth-rally-16v-1974 Gravel · Balanced front: left 151.7, right 148.2',
    'lancia-fulvia-coupe-hf-1970 Tarmac · Balanced rear: left 219.4, right 233.9',
    'lancia-fulvia-coupe-hf-1970 Gravel · Balanced rear: left 281.8, right 296.3',
    'peugeot-306-ii-maxi-1997 Tarmac · Balanced rear: left 139.7, right 156.0',
    'peugeot-306-ii-maxi-1997 Gravel · Balanced rear: left 184.8, right 201.0']);
});

test('drive round 129 (fix 1): page.js useGame gives every car its lanes (floorLanes) in one place, game.floorLanes, its ride values per lane, game.rideLanes (rideLanes), and ride height the least of them (rideRefOfLanes); floorProfileFor, floorProfile and rideRefOfProfile are gone; the tests\' cars as the page\'s', async () => {
  const useGame = pageSource.slice(pageSource.indexOf('\nfunction useGame('), pageSource.indexOf('\n}\n', pageSource.indexOf('\nfunction useGame(')));
  assert.match(useGame, /\n {2}game\.floorLanes = floorLanes\(body\);\n/);
  assert.match(useGame, /\n {2}game\.rideLanes = rideLanes\(body, game\);\n {2}game\.rideRef = rideRefOfLanes\(game\.rideLanes\);\n/);
  assert.ok(!/\bfloorProfileFor\b/.test(pageSource), 'no floorProfileFor');
  assert.ok(!/\bfloorProfile\b|\brideRefOfProfile\b/.test(pageSource), 'no floorProfile, no rideRefOfProfile');
  const derived = await import('../js/setups/derived.js');
  for (const gone of ['floorProfile', 'rideRefOfProfile']) assert.equal(derived[gone], undefined, gone);
  // the imports only the fallback used are gone (SIM.axleZ, the simulation's own, stays)
  const imports = pageSource.match(/\nimport \{([^}]*)\} from '\.\/derived\.js';/)[1];
  for (const gone of ['axleZ', 'floorAt']) assert.ok(!new RegExp(`\\b${gone}\\b`).test(imports), `page.js imports ${gone}`);
  assert.ok(!/\bfloorAt\(/.test(pageSource) && !/[^.]\baxleZ\(/.test(pageSource), 'nor calls them');
  for (const slug of cars) {
    const data = json(`setups-data/${slug}.json`), game = json(`setups-data/${slug}.game.json`).car;
    const lanes = rideLanes(data.body, game), want = rideRefOfLanes(lanes);
    assert.deepEqual(sceneAtRest(slug).car.floorLanes, floorLanes(data.body), slug);
    assert.deepEqual(sceneAtRest(slug).car.rideLanes, lanes, slug);
    assert.deepEqual(sceneAtRest(slug).car.rideRef, want, slug);
    assert.deepEqual(load(slug).game.rideRef, want, slug);
    assert.deepEqual(load(slug).axles.rear.rideRef, want.rear, slug);
  }
});

/** page.js measureRows' own rake (the Measurements table), run from its source on a scene at rest. */
function pageRake(scene) {
  const m = readFileSync('js/setups/page.js', 'utf8').match(/\n {2}const bodyAt = w => [^\n]*;\n {2}const rake = [^\n]*;\n/);
  assert.ok(m, 'page.js measureRows has its rake');
  return new Function('M', 'S', `${m[0]}\nreturn rake;`)(scene.axles, { game: scene.car });
}

test('drive round 122 (round 129 fix 1: per lane): the 306 at rest on its defaults: ride height is its floor at each axle, 62.2 / 139.7 mm on Tarmac and 99.0 / 184.8 mm on Gravel; the labels read them, the rear right one its own side\'s lanes, 16 mm higher; rake is the plane\'s tilt as before', () => {
  // mm, front / rear; the labels, front both sides, rear left and right (rounds 122 to 128 on the centre strip: 62.2 / 140.2
  // and 99.0 / 185.3 mm; round 129 on the board: both rear labels the left's, 140 and 185 mm)
  const want = { Tarmac: [[62.2, 139.7], ['62 mm', '140 mm', '156 mm']], Gravel: [[99.0, 184.8], ['99 mm', '185 mm', '201 mm']] };
  for (const [surface, [mm, texts]] of Object.entries(want)) {
    const scene = sceneAtRest(P306, surface), { car, axles } = scene;
    ['front', 'rear'].forEach((w, i) => assert.ok(Math.abs(axles[w].m.rideHeight * 1000 - mm[i]) <= 0.2,
      `${surface} ${w}: ${(axles[w].m.rideHeight * 1000).toFixed(2)} mm, not ${mm[i]}`));
    const labels = rideLabels(scene);
    assert.deepEqual(labels.map(l => [l.axle, l.text, l.grounded]),
      [['front', texts[0], false], ['front', texts[0], false], ['rear', texts[1], false], ['rear', texts[2], false]], surface);
    // rake as it was before this round: the plane's (bodyFloor) height at the rear axle less at the front, each the wheel
    // centre's height (loaded radius less travel) plus the plane over the wheel centre there (planeRef)
    const data = json(`setups-data/${P306}.json`), plane = planeRef(bodyFloor(data.body, car), car);
    const at = w => axles[w].loadedRadius - axles[w].m.travel + plane[w];
    const rake = pageRake(scene);
    assert.ok(Math.abs(rake - (at('rear') - at('front'))) < 1e-12, `${surface}: rake ${(rake * 1000).toFixed(3)} mm`);
    // and not the ride heights' difference any more: the board is 76.4 mm over the plane at the rear axle (77.0 mm on the
    // centre strip before round 129)
    assert.ok(Math.abs((axles.rear.m.rideHeight - axles.front.m.rideHeight - rake) * 1000 - 76.4) < 0.1, surface);
  }
});

test('drive round 124: rake does not change on any car: on every shipped setup of every car the page\'s rake is what it was at 44c6fcd, the plane\'s height at the rear axle less at the front (the body\'s tilt between the axles, 0 = level)', () => {
  let n = 0;
  for (const slug of cars) {
    const data = json(`setups-data/${slug}.json`);
    for (const setup of data.setups) {
      const scene = sceneAtRest(slug, setup.surface, false, false, setup.name), { car, axles } = scene;
      // before: the ride heights measured on the plane (planeRef), the rear's less the front's (on the 306 since round
      // 122 the same plane's tilt)
      const plane = planeRef(bodyFloor(data.body, car), car), before = w => axles[w].loadedRadius - axles[w].m.travel + plane[w];
      const rake = pageRake(scene);
      assert.ok(Math.abs(rake - (before('rear') - before('front'))) < 1e-12, `${slug} ${setup.name}: rake ${(rake * 1000).toFixed(3)} mm`);
      n++;
    }
  }
  assert.equal(n, 44, 'every shipped setup');
});

// Drive round 112: in press and lift the body stops on the drawn floor, so neither the floor nor the ride heights go
// through the ground. Drive round 113: only on its plane at the two axles, not on the drawn rectangle's ends. Drive round
// 121 (the 306), round 124 (every car): on its real profile's hull at both sides, over the whole body (page.js floorPoints).
// Drive round 129: on each of its five lanes' hulls, at that lane's x.

/** page.js's own floorPoints, run from its source with the car as useGame leaves it (S.game.floorLanes, S.game.baseY). */
function pageFloorPoints(S, L) {
  const at = pageSource.indexOf('\nfunction floorPoints(');
  assert.ok(at > 0, 'page.js has floorPoints');
  const fn = pageSource.slice(at, pageSource.indexOf('\n}\n', at) + 2);
  return new Function('S', 'floorHull', `${fn}\nreturn floorPoints;`)(S, floorHull)(L);
}

/** page.js's own floorContact (drive round 121), run from its source. */
function pageFloorContact(touch, z) {
  const at = pageSource.indexOf('\nfunction floorContact(');
  assert.ok(at > 0, 'page.js has floorContact');
  const fn = pageSource.slice(at, pageSource.indexOf('\n}\n', at) + 2);
  return new Function(`${fn}\nreturn floorContact;`)()(touch, z);
}

/**
 * The body simulation of a car as page.js buildSim builds it (not welded, its tyres, its floor), on sceneAtRest's setup.
 * Drive round 129 fix 1: `floor` false, as buildSim with the Floor checkbox unticked: no floor points.
 */
function pageSim(slug, surface = 'Tarmac', atMax = false, ringsAtMin = false, floor = true) {
  const scene = sceneAtRest(slug, surface, atMax, ringsAtMin), { car, axles, data, values: v } = scene, sims = {}, tyres = {};
  for (const w of ['front', 'rear']) {
    const A = cap(w);
    sims[w] = new AxleSim(axles[w].axle, { ring: v[`Suspensions.${A}.AdjusterRing`], k: v[`Suspensions.${A}.SpringStiffness`], toe: v[`Wheels.${A}.Toe`] ?? 0,
      slowBump: v[`Dampers.${A}.SlowBump`], slowRebound: v[`Dampers.${A}.SlowRebound`], fastBump: v[`Dampers.${A}.FastBump`], fastRebound: v[`Dampers.${A}.FastRebound`],
      arb: v[`Axles.${A}.ARBStiffness`] ?? car.arb?.[w] ?? 0 }, axles[w].m.travel);
    tyres[w] = { stiffness: axles[w].stiffness, damping: axles[w].tyre.damping || 450 };
  }
  const L = layout(scene);
  const points = floor ? pageFloorPoints({ game: car, data }, L) : [];
  return { scene, L, sim: new BodySim(car, sims, { zf: L.zf, zr: L.zr }, { welded: false, tyres, floor: points }) };
}

/**
 * A car pressed down on its centre line at z with the hand at its lowest (drive round 114: pull of minus
 * HAND_REACH_DOWN, the page's deepest; before, a pull of −1 m with the hand at its old cap), held in the page's small
 * steps: drive round 124, 4 s (2 s before), then half a second more, `drift` how far the body moved at either axle over
 * that half second (m). Then: `hand`, the hand's force over the whole weight (negative: down); `labels`, the ride-height
 * labels the view draws (rideLabels, with each wheel's body height as page.js simFrame hands it over from the snapshot);
 * `touch` (BodySim.floorTouch), `snap` (snapshot), `scene`, `L` and (drive round 129) `sim`. Drive round 129 fix 1: `floor`
 * false, the Floor checkbox unticked (pageSim).
 */
function pressedFloor(slug, where, surface = 'Tarmac', atMax = false, floor = true) {
  const { scene, L, sim } = pageSim(slug, surface, atMax, false, floor);
  const z = { rear: L.zr, front: L.zf, middle: (L.zr + L.zf) / 2, cg: 0 }[where];
  sim.grab(0, z);
  sim.pull(-HAND_REACH_DOWN);
  for (let i = 0; i < 80; i++) sim.advance(0.05);
  const before = [L.zr, L.zf].map(zz => sim.bodyAt(0, zz));
  for (let i = 0; i < 10; i++) sim.advance(0.05);
  const drift = Math.max(...[L.zr, L.zf].map((zz, i) => Math.abs(sim.bodyAt(0, zz) - before[i])));
  return { scene, L, sim, drift, hand: sim.grabForce() / (sim.grabMax / 3), labels: pageLabels(scene, L, sim), touch: sim.floorTouch(), snap: sim.snapshot() };
}

/**
 * The ride-height labels the view draws for the simulation's moment, as page.js simFrame hands it over: each wheel's body
 * height from the snapshot (the static height moved by what the simulation did since its rest) and, since drive round
 * 121, the floor's contact (floorContact): which labels are grounded and the deepest floor point's depth under the ground.
 */
function pageLabels(scene, L, sim) {
  const snap = sim.snapshot(), axles = {}, contact = pageFloorContact(sim.floorTouch(), { front: L.zf, rear: L.zr });
  for (const w of ['front', 'rear']) {
    const M = scene.axles[w], heights = {};
    // round 121 fix 1: the body's rise from where it rests on its suspension alone, as the floor's points are measured
    for (const c of snap.filter(q => q.w === w)) heights[c.side] = M.loadedRadius - M.m.travel + c.rise;
    axles[w] = { ...M, heights, grounded: contact.grounded[w] };
  }
  // round 121 fix 1: the scene a per-label give (contact.give), next to grounded
  return rideLabels({ car: scene.car, axles: Object.fromEntries(['front', 'rear'].map(w => [w, { ...axles[w], give: contact.give[w] }])) });
}

test('drive round 121 fix 1: the Fabia with rings and springs at max (its rest outside the 1 mm tables) pressed at the front axle: a label\'s height and its floor point\'s agree, both measured from where the body rests on its suspension alone', () => {
  for (const surface of ['Tarmac', 'Gravel']) {
    const { scene, L, sim } = pageSim('skoda-fabia-rs-rally2-2022', surface, true);
    // the simulation's own rest is a fraction of a millimetre off the static solution there (round 121 fix 1 found 0.65 mm)
    assert.ok(Math.abs(sim.restPose.y) > 1e-4, `${surface}: rest ${sim.restPose.y}`);
    sim.grab(0, L.zf); sim.pull(-HAND_REACH_DOWN);
    for (let i = 0; i < 40; i++) sim.advance(0.05);
    const snap = sim.snapshot(), { car } = scene;
    // drive round 124: no hull point sits at the axle (they are around it), so the label is set against a point of ride
    // height at the axle (round 129 fix 1: the lowest lane's ride point, as floorPoints works it out, h0) moved as the
    // simulation moves them (floorHeight); the Fabia's lanes are level at the front axle, so either side's label reads it
    const h0 = L.bodyY(L.zf) + car.rideRef.front;
    for (const c of snap.filter(q => q.w === 'front')) {
      const M = scene.axles.front, label = M.loadedRadius - M.m.travel + c.rise + car.rideRef.front;
      const point = sim.floorHeight({ x: c.side * car.track.front / 2, z: L.zf, h0 });
      assert.ok(Math.abs(label - point) < 1e-9, `${surface} ${c.side}: the label ${(label * 1000).toFixed(3)} mm, the point ${(point * 1000).toFixed(3)} mm`);
    }
  }
});

test('drive round 121 fix 1: BodySim.tableRest, where the body rests on its suspension alone, the floor left out; snapshot rise, the body at each corner above it', () => {
  // a floor clear of the ground: the rest is the same, and rise is the move since the rest
  const { sim } = pageSim('skoda-fabia-rs-rally2-2022', 'Tarmac', true);
  assert.deepEqual(sim.tableRest, sim.restPose);
  for (const c of sim.snapshot()) assert.ok(Math.abs(c.rise - (c.wheelFromRest - c.fromRest)) < 1e-12, `${c.w} ${c.side}`);
  // the Lancia 037 on Gravel with its rings at the smallest rests on its floor: lifted off its own rest by it. Drive round
  // 124: on its real profile it rests on its nose (hull points at z = 1.65 to 2.05, ahead of its front axle at 1.39, 8.6 mm
  // under the ground at its static heights), so the front rises about 7 mm (0.5 to 1 mm on the plane, stopped at the axle).
  // Drive round 129: on its lanes 1 to 3 at z = 1.75 to 1.95, 8.2 mm under the ground at its static heights: 7.1 mm
  const r = pageSim('lancia-037-evoluzione-2-1984', 'Gravel', false, true);
  assert.ok(r.sim.floorForce > 0, 'on its floor');
  const front = r.sim.snapshot().filter(c => c.w === 'front');
  assert.ok(front.every(c => c.rise > 0.006 && c.rise < 0.008), JSON.stringify(front.map(c => c.rise)));
});

test('drive round 121 fix 1 (round 124: on the real profile; round 129: on its lanes): the simulation at rest reads red where the static rule does: the Lancia 037 on Gravel with its rings at the smallest red at the front in both, 6 mm and 7 mm, its rear off the ground in both', () => {
  const { scene, L, sim } = pageSim('lancia-037-evoluzione-2-1984', 'Gravel', false, true);
  sim.advance(1 / 60); // the frame the page draws once the simulation is built
  const live = pageLabels(scene, L, sim), still = restLabels(sceneAtRest('lancia-037-evoluzione-2-1984', 'Gravel', false, true)).labels;
  // drive round 124: it rests on its nose, ahead of the front axle (z = 1.65 to 2.05, the axle at 1.39), so the front
  // reads its real floor at the axle over the ground in red: 6 mm in the simulation, 7 mm in the static rule, which
  // raises the whole body by the nose's depth (8.6 mm) where the simulation lifts the nose and pivots. On the plane both
  // read 0 mm: it stopped exactly at the axle. Drive round 129: on its lanes 1 to 3 at z = 1.75 to 1.95, 8.2 mm deep, the
  // same readings at the front
  const fronts = labels => labels.filter(l => l.axle === 'front').map(l => [l.text, l.grounded]);
  assert.deepEqual(fronts(live), [['6 mm', true], ['6 mm', true]]);
  assert.deepEqual(fronts(still), [['7 mm', true], ['7 mm', true]]);
  // the rear is off the ground in both: the simulation pivots on the nose and the rear stays at its static 59 mm, the
  // static rule raises it by the nose's whole depth, 68 mm (round 121 on the plane: 8 and 9 mm, within 1 mm; rounds 124 to
  // 128 on the centre strip: 62 and 70 mm; round 129: the board at the rear axle is 2.6 mm lower)
  const rears = labels => labels.filter(l => l.axle === 'rear').map(l => [l.text, l.grounded]);
  assert.deepEqual(rears(live), [['59 mm', false], ['59 mm', false]]);
  assert.deepEqual(rears(still), [['68 mm', false], ['68 mm', false]]);
});

// drive round 121 fix 1: and at the centre of gravity (the body frame's origin), off the middle on every car
const PRESSES = ['rear', 'front', 'middle', 'cg'];

/** The steering rod's length change a setup's toe gives on this axle, as Axle.measure works it out. */
const rodOf = (axle, g) => (axle.hasToe ? axle.rodSign * (axle.values(g).toe || 0) : 0);

/**
 * Drive round 116: whether `travel` is a rest of this axle on setup `g` (given(): ring, k, toe): the spring and stops hold
 * the load there (|wheel force − load| at most 0.1 % of the load), or it is a real end of travel (the links reach no
 * further, so forces() throws just past it). -> true / false
 */
function restHolds(axle, travel, g, load = axle.load + axle.springExtra) {
  const v = axle.values(g), rod = rodOf(axle, g);
  const off = axle.forces(travel, rod, v.ring, v.k).wheel - load;
  if (Math.abs(off) <= 1e-3 * Math.abs(load)) return true;
  for (const d of [-1e-4, 1e-4]) {
    try { axle.forces(travel + d, rod, v.ring, v.k); } catch { return true; }
  }
  return false;
}

/**
 * Drive round 114: the setups the press test runs, per car: the Tarmac and Gravel defaults, and each with every ring and
 * spring at its max. A setup whose rest the model does not find is left out and listed (`skipped`): one where the
 * spring and stops at the rest travel do not hold the corner's load (restHolds). Round 114 left out three (the i20's
 * front on Tarmac, the Fabia's front and rear on both surfaces, ring at its max: Axle.staticTravel searched only
 * ±150 mm and their rest is deeper in droop); since drive round 116 the search finds them, and none is left out.
 */
function pressSetups() {
  const run = [], skipped = [];
  for (const slug of cars) {
    for (const surface of ['Tarmac', 'Gravel']) {
      for (const atMax of [false, true]) {
        const { axles, values } = sceneAtRest(slug, surface, atMax), name = `${slug} ${surface} ${atMax ? 'rings and springs at max' : 'default'}`;
        const lost = ['front', 'rear'].filter(w => !restHolds(axles[w].axle, axles[w].m.travel, given(values, w)));
        if (lost.length) skipped.push(`${name}: no rest found at the ${lost.join(' and ')} axle`);
        else run.push({ slug, surface, atMax, name });
      }
    }
  }
  return { run, skipped };
}

test('drive round 112, 114, 124 and 129 (fix 1): on every car, both surfaces, the default setups and every ring and spring at its max, pressed with the hand at its lowest at the rear axle, the front axle, between them or (round 121 fix 1) at the centre of gravity: it settles, no NaN, the body reaches the ground (the pressed axle\'s labels red; between the axles one axle\'s) on its lanes\' hull points and ride points only, no point more than 10 mm into it but the Subaru\'s middle lane pressed at the rear axle (to 14.3 mm); a label is red exactly when one of its own points is on the ground, no label reads under 0 mm, a red label reads its side\'s lowest ride point\'s simulated height plus its give, and the largest red reading is the Fulvia\'s 91 mm', () => {
  const { run, skipped } = pressSetups();
  // drive round 116: none left out (round 114 left out three, whose rest the search did not reach)
  assert.deepEqual(skipped, []);
  assert.equal(run.length, 20 * 4);
  const wrong = { weak: [], unsettled: [], nan: [], notDown: [], offHull: [], deep: [], redRule: [], negative: [], redReading: [] }, red = [];
  const mmOf = text => Number(text.replace('−', '-').replace(' mm', '')); // the page's minus sign is U+2212
  let deepest = { depth: 0 };
  // drive round 129 fix 1: 10 mm again (round 129: 22 mm), the ground's stiffness per point shared as over two rails
  // (floorShareCount)
  const DEEP_MM = 10;
  // reported, not tuned (fix 1): the Subaru pressed at its rear axle rests on its middle lane alone there, the lowest
  // across its rear by 21 mm, so one lane carries what the two rails shared (round 129: 21.2 mm; rounds 124 to 128: 7.8 mm
  // on the Stratos)
  const DEEP = ['Tarmac default 11.8', 'Tarmac rings and springs at max 13.8', 'Gravel default 12.7', 'Gravel rings and springs at max 14.3']
    .map(c => `subaru-impreza-555-s3-1993 ${c.replace(/ [\d.]+$/, '')} pressed at the rear axle: lane 2 at z -1.65 ${c.match(/[\d.]+$/)[0]} mm into the ground`);
  // drive round 129: the cases that do not reach the ground at a whole axle. The Alfa pressed between the axles rolls onto
  // its front left and rear right (its lanes are not the same left and right) and reads red there alone; the 306 with
  // rings and springs at max pressed at the rear axle rolls onto its rear left, its rear right not on the ground. Fix 1:
  // the same cases, the readings now its own side's lanes (round 129: the Alfa's '32 mm red, −17 mm, 55 mm, 6 mm red' on
  // Tarmac and '29 mm red, −17 mm, 58 mm, 8 mm red' on Gravel; the 306's '186 mm, 141 mm, 38 mm red, −7 mm')
  const NOT_DOWN = [...['Tarmac', 'Gravel'].flatMap(surface => ['default', 'rings and springs at max'].flatMap(setup => ['middle', 'centre of gravity'].map(place =>
    `alfa-romeo-gta-1300-junior-1972 ${surface} ${setup} pressed at the ${place}: ${surface === 'Tarmac' ? '8 mm red, 5 mm, 30 mm, 30 mm red' : '7 mm red, 4 mm, 33 mm, 30 mm red'}`))),
  'peugeot-306-ii-maxi-1997 Tarmac rings and springs at max pressed at the rear axle: 169 mm, 154 mm, 23 mm red, 31 mm'];
  for (const { slug, surface, atMax, name } of run) {
    const data = json(`setups-data/${slug}.json`), lanes = floorLanes(data.body), hulls = lanes.map(l => new Set(floorHull(l.profile).map(q => q.z)));
    for (const where of PRESSES) {
      const h = pressedFloor(slug, where, surface, atMax), place = { middle: 'middle', cg: 'centre of gravity' }[where] ?? `${where} axle`;
      const at = `${name} pressed at the ${place}`, z = { front: h.L.zf, rear: h.L.zr }, car = h.scene.car;
      // round 114 fix 1: the hand at its lowest pushes with its whole force, so a shorter reach fails here
      if (!(Math.abs(h.hand + HAND_FORCE_DOWN) < 1e-6 * HAND_FORCE_DOWN)) wrong.weak.push(`${at}: the hand ${h.hand.toFixed(4)} × the weight, not −${HAND_FORCE_DOWN}`);
      // drive round 124: it settles. Pressed on a few hull points a long way from the axles, the slowest takes a few seconds:
      // the Stratos with its rings and springs at their largest, pressed at an axle, moves 6.7 mm over the half second after
      // 2 s held, 2.2 mm after 3 s, 0.9 mm after 4 s (and as slowly on the plane's four stops before)
      if (!(h.drift < 0.0015)) wrong.unsettled.push(`${at}: still moving ${(h.drift * 1000).toFixed(2)} mm in half a second`);
      if (!h.snap.every(c => Object.values(c).every(v => typeof v !== 'number' || Number.isFinite(v))) || !h.touch.every(q => Number.isFinite(q.depth))) wrong.nan.push(at);
      assert.equal(h.labels.length, 4, at);
      const on = h.touch.filter(q => q.depth > 0);
      // drive round 129: the body rests on its lanes' hulls (the points the page stops it on), each at its lane's x, and
      // (fix 1) on its ride points, one per lane and axle at the axle (rideLanes); no point is pushed more than 10 mm into
      // the ground
      const ridePoint = q => ['front', 'rear'].some(w => q.z === z[w] && car.rideLanes[w].some(l => l.lane === q.lane));
      for (const q of on) {
        if (!(hulls[q.lane]?.has(q.z) || ridePoint(q)) || q.x !== lanes[q.lane].x) wrong.offHull.push(`${at}: a point at z ${q.z}, x ${q.x}, lane ${q.lane} on the ground`);
        if (!(q.depth <= DEEP_MM / 1000)) wrong.deep.push(`${at}: lane ${q.lane} at z ${q.z} ${(q.depth * 1000).toFixed(1)} mm into the ground`);
        if (q.depth > deepest.depth) deepest = { depth: q.depth, at: `${at}: lane ${q.lane} at z ${q.z}` };
      }
      const grounded = w => h.labels.filter(l => l.axle === w).every(l => l.grounded);
      if (where === 'front' || where === 'rear' ? !grounded(where) : !grounded('front') && !grounded('rear')) wrong.notDown.push(`${at}: ${h.labels.map(l => `${l.text}${l.grounded ? ' red' : ''}`).join(', ')}`);
      const contact = pageFloorContact(h.touch, z);
      for (const l of h.labels) {
        const other = l.axle === 'front' ? 'rear' : 'front', side = l.side > 0 ? 'left' : 'right';
        // round 121: a label's own points, on its side (round 129: or in the middle lane, x = 0) and nearer its axle than the other
        const own = on.filter(q => (q.x === 0 || Math.sign(q.x) === l.side) && Math.abs(q.z - z[l.axle]) < Math.abs(q.z - z[other]));
        if (!/^(\d+|−\d+) mm$/.test(l.text)) wrong.nan.push(`${at}: the ${l.axle} label ${side} reads ${l.text}`);
        if (l.grounded !== own.length > 0) wrong.redRule.push(`${at}: the ${l.axle} label ${side} ${l.grounded ? 'red' : 'not red'}, ${own.length} of its points on the ground`);
        // drive round 129 fix 1: no label reads under 0 mm, red or not (round 129: 52 red ones did, to −32 mm): it reads a
        // point the body stops on, and its give covers that point's depth
        if (/^−/.test(l.text)) wrong.negative.push(`${at}: the ${l.axle} label ${side} reads ${l.text}${l.grounded ? ' red' : ''}`);
        if (l.grounded) {
          red.push({ mm: mmOf(l.text), at: `${at}: the ${l.axle} label ${side}` });
          // round 129 fix 1 (C3): a red label reads its side's lowest ride point (its own side's lanes and the middle one,
          // floorPoints' h0 there, moved as the simulation moves a floor point) over the ground plus its give (the deepest of
          // its own points), within 1 mm
          const zz = z[l.axle], mine = car.rideLanes[l.axle].filter(e => e.x === 0 || Math.sign(e.x) === l.side);
          const lowest = Math.min(...mine.map(e => h.sim.floorHeight({ x: e.x, z: zz, h0: h.L.bodyY(zz) + e.y })));
          const want = (lowest + contact.give[l.axle][l.side]) * 1000;
          if (!(Math.abs(mmOf(l.text) - want) <= 1)) wrong.redReading.push(`${at}: the ${l.axle} label ${side} reads ${l.text}, its lowest ride point ${want.toFixed(2)} mm`);
        }
      }
    }
  }
  assert.deepEqual(wrong.notDown.filter(n => NOT_DOWN.includes(n)), NOT_DOWN);
  wrong.notDown = wrong.notDown.filter(n => !NOT_DOWN.includes(n));
  assert.deepEqual(wrong.deep, DEEP);
  wrong.deep = [];
  assert.deepEqual(wrong, { weak: [], unsettled: [], nan: [], notDown: [], offHull: [], deep: [], redRule: [], negative: [], redReading: [] });
  // the deepest point of all the presses: the Subaru on Gravel with rings and springs at max pressed at the rear axle, its
  // middle lane at z -1.65, 14.3 mm (round 129: 21.2 mm, the same point; rounds 124 to 128: 7.8 mm, the Stratos)
  assert.equal((deepest.depth * 1000).toFixed(1), '14.3');
  assert.equal(deepest.at, 'subaru-impreza-555-s3-1993 Gravel rings and springs at max pressed at the rear axle: lane 2 at z -1.65');
  // a red label does not read exactly 0 mm (round 121 fix 1 on the four stops at the axles): the body rests on points near
  // an axle, not at it, and the label reads its lowest ride point at the axle. Largest: the Fulvia on its Gravel default
  // (and with rings and springs at max) pressed in the middle, its rear right label 91 mm (round 129: 93 mm, its rear left
  // on Tarmac; rounds 124 to 128: 171 mm on the centre strip)
  const top = Math.max(...red.map(r => r.mm));
  assert.equal(top, 91);
  assert.deepEqual(red.filter(r => r.mm === top).map(r => r.at), [
    'lancia-fulvia-coupe-hf-1970 Gravel default pressed at the middle: the rear label right',
    'lancia-fulvia-coupe-hf-1970 Gravel rings and springs at max pressed at the middle: the rear label right']);
});

// ------------------------------------------------------------------ drive round 129 fix 1: the Floor checkbox unticked

test('drive round 129 fix 1: with the Floor checkbox unticked the simulation has no floor points, and the contact is empty at rest and pressed: nothing touching, no label red, every give 0; ticked again, the floor is back and the same press stops where it did', () => {
  const empty = pageFloorContact([], { front: 1, rear: -1 });
  assert.deepEqual(empty, { depth: 0, grounded: { front: { 1: false, [-1]: false }, rear: { 1: false, [-1]: false } }, give: { front: { 1: 0, [-1]: 0 }, rear: { 1: 0, [-1]: 0 } }, touching: [] });
  for (const slug of ['lancia-037-evoluzione-2-1984', P306]) {
    // at rest: the 037 on Gravel with its rings at the smallest rests on its floor when it is there (above), not without
    const off = pageSim(slug, 'Gravel', false, true, false), on = pageSim(slug, 'Gravel', false, true, true);
    assert.deepEqual(off.sim.floor, []);
    assert.deepEqual(off.sim.floorTouch(), []);
    assert.equal(off.sim.floorForce, 0);
    assert.ok(on.sim.floor.length > 40, `${slug}: the floor there when ticked`);
    // pressed at the rear axle: nothing of the floor on the ground, no label red, none raised
    const pressed = pressedFloor(slug, 'rear', 'Tarmac', false, false);
    assert.deepEqual(pressed.touch, []);
    assert.deepEqual(pageFloorContact(pressed.touch, { front: pressed.L.zf, rear: pressed.L.zr }), empty);
    assert.ok(pressed.labels.every(l => !l.grounded), slug);
    // ticked again: a new simulation with the floor, the same press stopping where it did
    const a = pressedFloor(slug, 'rear', 'Tarmac', false, true), b = pressedFloor(slug, 'rear', 'Tarmac', false, true);
    assert.ok(a.sim.floorForce > 0, `${slug}: on its floor`);
    assert.deepEqual(b.snap, a.snap);
    assert.deepEqual(b.labels, a.labels);
    assert.ok(pressed.sim.bodyAt(0, pressed.L.zr) < a.sim.bodyAt(0, a.L.zr) - 0.02, `${slug}: lower without the floor`);
  }
});

test('drive round 129 fix 1: with the floor out of press and lift, every car on both surfaces\' default setups pressed at the middle with the hand at its lowest goes lower than on its floor (which stopped it on every one), sits on its bump stop at every corner, and no label is red; each reads its floor\'s height, under the ground and so under 0 mm at least once on every car', () => {
  const wrong = [];
  let n = 0;
  for (const slug of cars) for (const surface of ['Tarmac', 'Gravel']) {
    const on = pressedFloor(slug, 'middle', surface, false, true), off = pressedFloor(slug, 'middle', surface, false, false), at = `${slug} ${surface}`;
    const zm = (on.L.zr + on.L.zf) / 2, drop = on.sim.bodyAt(0, zm) - off.sim.bodyAt(0, zm);
    if (!(on.sim.floorForce > 0)) wrong.push(`${at}: not on its floor with it ticked`);
    if (!(drop > 0.02)) wrong.push(`${at}: only ${(drop * 1000).toFixed(1)} mm lower`);
    if (off.touch.length || off.sim.floorForce !== 0) wrong.push(`${at}: the floor in the contact`);
    if (off.labels.some(l => l.grounded)) wrong.push(`${at}: a red label`);
    if (!(Math.abs(off.hand + HAND_FORCE_DOWN) < 1e-6 * HAND_FORCE_DOWN)) wrong.push(`${at}: the hand ${off.hand}`);
    // the floor's points (as the page has them) under the ground: a label reading under 0 mm
    const under = pageFloorPoints({ game: off.scene.car, data: off.scene.data }, off.L).filter(q => off.sim.floorHeight(q) < 0);
    if (under.length && !off.labels.some(l => /^−\d+ mm$/.test(l.text))) wrong.push(`${at}: ${under.length} floor points under the ground, no label under 0 mm`);
    if (!under.length) wrong.push(`${at}: its floor not under the ground`);
    // on the bump stop at every corner (the rubber pushing: snapshot stops.bump)
    for (const c of off.snap) {
      if (!(c.stops.bump > 0)) {
        const st = off.scene.axles[c.w].axle.stopTravels();
        wrong.push(`${at} ${c.w} ${c.side > 0 ? 'left' : 'right'}: not on its bump stop, ${((st.bump - c.travel) * 1000).toFixed(1)} mm of travel left to it, ${(c.force / 1000).toFixed(2)} kN at the wheel`);
      }
    }
    n++;
  }
  assert.equal(n, 40);
  assert.deepEqual(wrong, []);
});

test('drive round 114: the hand\'s resolution is as before: the whole weight per 80 mm of the hand\'s distance, linear up to 3 × the weight up and 7 × down; the page lets it reach 0.5 m up and 0.9 m down', () => {
  assert.deepEqual([HAND_REACH_DOWN, HAND_FORCE_DOWN], [0.9, 7]);
  for (const slug of ['mini-cooper-s-1964', 'audi-quattro-gr4-1981', 'lancia-delta-s4-1986']) {
    const { sim, L } = pageSim(slug);
    const weight = (sim.mass + sim.corners.reduce((a, c) => a + c.m, 0)) * 9.81;
    assert.ok(Math.abs(sim.grabK - weight / 0.08) < 1e-9 * sim.grabK, `${slug}: grabK ${sim.grabK}`);
    assert.ok(Math.abs(sim.grabMax - 3 * weight) < 1e-9 * weight, `${slug}: up to 3 × the weight`);
    assert.ok(Math.abs(sim.grabMaxDown - 7 * weight) < 1e-9 * weight, `${slug}: down to 7 × the weight`);
    // at rest, so no speed: the force is grabK × the hand's distance, cut at the two caps
    sim.grab(0, (L.zr + L.zf) / 2);
    for (let d = -1; d <= 0.6 + 1e-9; d += 0.02) {
      sim.pull(d);
      const want = Math.max(-7 * weight, Math.min(3 * weight, weight / 0.08 * d));
      assert.ok(Math.abs(sim.grabForce() - want) < 1e-6 * weight, `${slug} ${d.toFixed(2)} m: ${sim.grabForce()} N, not ${want}`);
    }
  }
  // the page: the hand's distance cut to 0.9 m down and 0.5 m up, the drag's pixels per metre as before (view3d.js)
  const page = readFileSync('js/setups/page.js', 'utf8');
  const m = page.match(/\n {2}view\.onPull = (lift => SIM\.sim\?\.pull\([^\n]*\));\n/);
  assert.ok(m, 'onPull');
  const pulled = [];
  const onPull = new Function('SIM', 'HAND_REACH_DOWN', `return ${m[1]};`)({ sim: { pull: d => pulled.push(d) } }, HAND_REACH_DOWN);
  for (const d of [-2, -0.9, -0.5, 0, 0.3, 0.5, 2]) onPull(d);
  assert.deepEqual(pulled, [-0.9, -0.9, -0.5, 0, 0.3, 0.5, 0.5]);
  assert.match(readFileSync('js/setups/view3d.js', 'utf8'), /const ppm = a && b \? Math\.max\(40, Math\.hypot\(a\[0\] - b\[0\], a\[1\] - b\[1\]\) \/ 0\.1\) : 300;/);
});

/**
 * A car lifted on its centre line at one axle by the page's largest lift (0.5 m; drive round 121: or `by`) and left to
 * settle, from a fresh simulation built as the page builds it: { sim, rest, now, lifted, L }, rest and now each wheel's tyre
 * load (N) by `${w} ${side}`, lifted how far the grabbed point of the body is above its rest after the settle (m), L its layout.
 */
function liftedAt(slug, end, by = 0.5) {
  const { L, sim } = pageSim(slug);
  const load = () => Object.fromEntries(sim.snapshot().map(c => [`${c.w} ${c.side}`, c.tyre]));
  const rest = load();
  const z = end === 'rear' ? L.zr : L.zf, r = sim.restPose;
  sim.grab(0, z);
  sim.pull(by);
  for (let i = 0; i < 80; i++) sim.advance(0.05); // 4 s in the page's small steps
  return { sim, rest, now: load(), lifted: sim.bodyAt(0, z) - (r.y + r.p * z), L };
}

test('drive round 113, 124 and 129: every car lifted 0.5 m at the rear axle or at the front axle leaves the ground there and pivots on its other axle\'s tyres, and where its far end reaches the ground on that end too: one station beyond the other axle, each point on its lane\'s hull (its nose lifted at the rear, its tail at the front); with nothing on the floor those tyres carry within 1 % of their load at rest, with the end on it less', () => {
  // drive round 124: every car stops on its real profile, nose and tail included (round 121: the 306 alone), so a car
  // whose nose or tail is low enough, or reaches far enough beyond the axle, puts it on the ground before the hand's 0.5 m
  const wrong = [], ends = [];
  for (const slug of cars) {
    // drive round 129: each lane's hull, at that lane's x
    const lanes = floorLanes(json(`setups-data/${slug}.json`).body), hulls = lanes.map(l => new Set(floorHull(l.profile).map(q => q.z)));
    for (const [end, other] of [['rear', 'front'], ['front', 'rear']]) {
      const { sim, rest, now, lifted, L } = liftedAt(slug, end), at = `${slug} lifted at the ${end}`;
      // fix 1: the lift really happened (the hand's spring sags under the load: 0.45 m at the least)
      if (!(lifted > 0.3)) wrong.push(`${at}: the body only ${(lifted * 1000).toFixed(0)} mm above its rest there`);
      const on = sim.floorTouch().filter(q => q.depth > 0), stations = [...new Set(on.map(q => q.z))];
      const beyond = z => (end === 'rear' ? z > L.zf : z < L.zr);
      if (!stations.length) {
        if (sim.floorForce !== 0) wrong.push(`${at}: ${(sim.floorForce / 9.81).toFixed(1)} kg on the floor, no point touching`);
      } else {
        ends.push(`${slug} ${end === 'rear' ? 'nose' : 'tail'}`);
        // drive round 129: one station, each point on its own lane's hull at that lane's x (rounds 124 to 128: both sides)
        if (stations.length !== 1 || !on.every(q => hulls[q.lane].has(q.z) && q.x === lanes[q.lane].x) || !beyond(stations[0]) || !(sim.floorForce > 0)) {
          wrong.push(`${at}: ${(sim.floorForce / 9.81).toFixed(1)} kg on the floor at z ${stations.join(', ')} (${on.length} points)`);
        }
      }
      for (const side of [1, -1]) {
        const k = `${other} ${side}`, r = rest[k], n = now[k];
        if (stations.length ? !(n < r) : !(Math.abs(n / r - 1) <= 0.01)) {
          wrong.push(`${at}: the ${other} ${side > 0 ? 'left' : 'right'} tyre ${(n / 9.81).toFixed(1)} kg, at rest ${(r / 9.81).toFixed(1)} kg`);
        }
      }
    }
  }
  assert.deepEqual(wrong, []);
  // on its Tarmac default: nine noses reach the ground lifted at the rear, one tail lifted at the front. Drive round 129: the
  // Alfa's and the Mini's noses and the Fiat 124's tail no longer do (rounds 124 to 128: eleven noses and two tails): what
  // reached the ground there was outside the room between the wheels, which the lanes leave out
  assert.deepEqual(ends, ['alpine-a110-1-8-1973 nose', 'alpine-a110-1-8-1973 tail', 'citroen-xsara-wrc-2003 nose',
    'hyundai-i20-rally2-2021 nose', 'lancia-037-evoluzione-2-1984 nose', 'lancia-stratos nose',
    'peugeot-206-wrc-1999 nose', 'peugeot-306-ii-maxi-1997 nose', 'skoda-fabia-rs-rally2-2022 nose', 'volkswagen-polo-gti-r5-2018 nose']);
});

// ------------------------------------------------------------------ drive round 121: the 306 stops on its real profile

test('drive round 121 (round 129: on its lanes): the 306 lifted at the rear pivots on its front tyres up to 0.30 m, and from about 0.37 m puts its nose on the ground: at 0.45 m and 0.5 m the floor touches at the lanes\' foremost row only (z 1.75, the last point of lanes 1 to 3); lifted at the front it never touches', () => {
  // its floor stops are its lanes, nose and tail included (round 124: as on every car, the general rule above), and the
  // nose is only about 100 mm over the ground at rest, 0.81 m ahead of the front axle. A rear lift of about 0.37 m (about
  // 8 degrees) puts it on the ground, as it would the real car
  const lanes = floorLanes(json(`setups-data/${P306}.json`).body), last = Math.max(...lanes.map(l => l.profile.at(-1).z));
  assert.equal(last, 1.75);
  const wrong = [];
  for (const by of [0.1, 0.2, 0.3]) {
    const { sim, rest, now } = liftedAt(P306, 'rear', by);
    if (sim.floorForce !== 0) wrong.push(`rear ${by} m: ${(sim.floorForce / 9.81).toFixed(1)} kg on the floor`);
    for (const side of [1, -1]) {
      if (!(Math.abs(now[`front ${side}`] / rest[`front ${side}`] - 1) <= 0.01)) wrong.push(`rear ${by} m: the front ${side} tyre ${(now[`front ${side}`] / 9.81).toFixed(1)} kg`);
    }
  }
  for (const by of [0.45, 0.5]) {
    const { sim, lifted } = liftedAt(P306, 'rear', by);
    if (!(lifted > by - 0.06)) wrong.push(`rear ${by} m: the body only ${(lifted * 1000).toFixed(0)} mm up`);
    const on = sim.floorTouch().filter(q => q.depth > 0), at = [...new Set(on.map(q => q.z))];
    if (!(sim.floorForce > 0) || at.length !== 1 || at[0] !== last) wrong.push(`rear ${by} m: ${(sim.floorForce / 9.81).toFixed(1)} kg on the floor at z ${at.join(', ')}`);
    // each point its lane's last
    if (!on.every(q => lanes[q.lane].profile.at(-1).z === q.z)) wrong.push(`rear ${by} m: a point not at its lane's end`);
  }
  for (const by of [0.1, 0.2, 0.3, 0.4, 0.5]) {
    const { sim } = liftedAt(P306, 'front', by);
    if (sim.floorForce !== 0 || sim.floorTouch().some(q => q.depth > 0)) wrong.push(`front ${by} m: ${(sim.floorForce / 9.81).toFixed(1)} kg on the floor`);
  }
  assert.deepEqual(wrong, []);
});

test('drive round 129 (fix 1): on every car the floor points (page.js floorPoints) are each on one lane\'s x at a point of that lane\'s hull (floorHull), lane 0 first, each with its lane and its height over the ground as before, then (fix 1) its ride points, one per lane and axle with a ride value, at the axle, as high as the label reads; every lane with a point has at least one, nose and tail included; the lines drawn along the car are at the lanes\' x', () => {
  for (const slug of cars) {
    const scene = sceneAtRest(slug), { car, data } = scene, L = layout(scene), lanes = floorLanes(data.body);
    const all = pageFloorPoints({ game: car, data }, L), pts = all.filter(p => !p.ride);
    const baseY = z => car.baseY.rear + (car.baseY.front - car.baseY.rear) * (z - L.zr) / (L.zf - L.zr);
    const want = lanes.flatMap((l, lane) => floorHull(l.profile).map(({ z, y }) => ({ x: l.x, y, z, lane })));
    assert.equal(pts.length, want.length, slug);
    assert.deepEqual(all.slice(0, pts.length), pts, `${slug}: the hull's points first`);
    pts.forEach((p, i) => {
      assert.deepEqual([p.x, p.z, p.lane], [want[i].x, want[i].z, want[i].lane], `${slug} ${i}`);
      assert.ok(Math.abs(p.h0 - (L.bodyY(p.z) - baseY(p.z) + want[i].y)) < 1e-12, `${slug} ${i}: h0 ${p.h0}`);
    });
    // fix 1: the ride points, the front axle's lanes then the rear's, each at its lane's x and the axle's z, h0 the body's
    // static height there plus the lane's ride value (from the wheel centre): what the label of its side reads at rest
    const rides = all.slice(pts.length), wantRides = ['front', 'rear'].flatMap(w => car.rideLanes[w].map(l => ({ ...l, w, z: w === 'front' ? L.zf : L.zr })));
    assert.ok(wantRides.length >= 8, `${slug}: ${wantRides.length} ride points`);
    assert.equal(rides.length, wantRides.length, slug);
    rides.forEach((p, i) => {
      const r = wantRides[i];
      assert.deepEqual([p.x, p.z, p.lane, p.ride], [lanes[r.lane].x, r.z, r.lane, r.w], `${slug} ride ${i}`);
      assert.ok(Math.abs(p.h0 - (L.bodyY(r.z) + r.y)) < 1e-12, `${slug} ride ${i}: h0 ${p.h0}`);
    });
    lanes.forEach((l, k) => {
      const own = pts.filter(p => p.lane === k);
      if (!l.profile.length) { assert.equal(own.length, 0, `${slug} lane ${k}`); return; }
      assert.ok(own.length >= 1 && own.every(p => p.x === l.x), `${slug} lane ${k}`);
      // its first and last point: the nose and the tail of that lane
      assert.deepEqual([own[0].z, own.at(-1).z], [l.profile[0].z, l.profile.at(-1).z], `${slug} lane ${k}`);
    });
    // drawn: every piece along the car at one lane's x, as many at each as that lane has points less one
    const along = floorSegs(scene).filter(s => s.a[0] === s.b[0]);
    for (const l of lanes.filter(q => q.profile.length)) assert.equal(along.filter(s => s.a[0] === l.x).length, l.profile.length - 1, `${slug} ${l.x}`);
    assert.equal(along.length, lanes.reduce((n, l) => n + Math.max(0, l.profile.length - 1), 0), slug);
  }
});

test('drive round 129: floorContact: each touching point carries its lane; a point of the middle lane (x = 0) makes both sides\' labels of its nearer axle red, a point of lane 0 only the right side\'s (x < 0), of lane 4 only the left\'s', () => {
  const z = { front: 1.2, rear: -1.3 }, b = 0.6, x = k => (k - 2) * 0.4 * b;
  const none = { 1: false, [-1]: false };
  const one = (lane, at, depth) => pageFloorContact([{ x: x(lane), z: at, lane, depth }, { x: x(lane), z: 0, lane, depth: 0 }], z);
  // the middle lane near the front axle, 3 mm deep: both front labels red, each raised by its depth; the rear by the deepest
  const mid = one(2, 1.0, 0.003);
  assert.deepEqual(mid.grounded, { front: { 1: true, [-1]: true }, rear: none });
  assert.deepEqual(mid.give, { front: { 1: 0.003, [-1]: 0.003 }, rear: { 1: 0.003, [-1]: 0.003 } });
  assert.deepEqual(mid.touching, [{ x: 0, z: 1.0, side: 0, lane: 2 }]);
  // lane 0 near the rear axle: the right side's rear label only; lane 4: the left side's only
  const right = one(0, -1.0, 0.002), left = one(4, -1.0, 0.002);
  assert.deepEqual(right.grounded, { front: none, rear: { 1: false, [-1]: true } });
  assert.deepEqual(right.touching, [{ x: x(0), z: -1.0, side: -1, lane: 0 }]);
  assert.deepEqual(left.grounded, { front: none, rear: { 1: true, [-1]: false } });
  assert.deepEqual(left.touching, [{ x: x(4), z: -1.0, side: 1, lane: 4 }]);
  // lanes 1 and 3 likewise for their own side
  assert.deepEqual(one(1, 1.1, 0.001).grounded, { front: { 1: false, [-1]: true }, rear: none });
  assert.deepEqual(one(3, 1.1, 0.001).grounded, { front: { 1: true, [-1]: false }, rear: none });
  // a middle point as far from one axle as from the other counts for no label, as any point there
  assert.deepEqual(one(2, -0.05, 0.001).grounded, { front: none, rear: none });
});

test('drive round 129: a body rolled onto its left side touches on the left side\'s lanes only (x > 0), only the left labels turn red and only those lanes\' lines are red; rolled onto its right, the right\'s', () => {
  for (const slug of ['lancia-stratos', P306, 'mini-cooper-s-1964']) {
    const scene = sceneAtRest(slug), { car, data } = scene, L = layout(scene), lanes = floorLanes(data.body);
    const pts = pageFloorPoints({ game: car, data }, L);
    // a hand-made roll of the body about its centre line (x = 0 stays where it is): the lowest outer point's height over
    // the ground at the lane's x sends that side down far enough for a part of its outer lanes to reach the ground
    const outer = car.floorLanes[4].x, reach = Math.max(...pts.map(p => p.h0)) / outer * 0.8;
    for (const side of [1, -1]) {
      const touch = pts.map(p => ({ x: p.x, z: p.z, lane: p.lane, depth: Math.max(0, -(p.h0 - side * reach * p.x)) }));
      const contact = pageFloorContact(touch, { front: L.zf, rear: L.zr });
      const what = `${slug} rolled to the ${side > 0 ? 'left' : 'right'}`;
      assert.ok(contact.touching.length > 0, what);
      assert.ok(contact.touching.every(q => Math.sign(q.x) === side && (side > 0 ? q.lane >= 3 : q.lane <= 1)), `${what}: ${JSON.stringify(contact.touching)}`);
      for (const w of ['front', 'rear']) assert.equal(contact.grounded[w][-side], false, `${what}: the other side's ${w} label`);
      assert.ok(contact.grounded.front[side] || contact.grounded.rear[side], what);
      // drawn: red only on the lines of the lanes that touch and across between two of them
      const red = buildScene({ ...scene, touching: contact.touching }).filter(s => s.kind === 'touch');
      const hit = new Set(contact.touching.map(q => lanes[q.lane].x));
      assert.ok(red.length > 0, what);
      assert.ok(red.every(s => hit.has(s.a[0]) && hit.has(s.b[0])), `${what}: a red piece off the lanes that touch`);
    }
  }
});

test('drive round 129: a replay (a drive loaded) draws the floor\'s lanes with no red segment, and its scene has no touching: no collision in a replay', () => {
  // drawMoment hands the view the car (its lanes) and a pose, never touching
  const at = pageSource.indexOf('\nfunction drawMoment('), dm = pageSource.slice(at, pageSource.indexOf('\n}\n', at));
  const set = dm.match(/\n {2}view\.set\((\{[^;]*\})\);\n/);
  assert.ok(set && /\bcar: S\.game\b/.test(set[1]) && /\bpose: mo\.pose\b/.test(set[1]), 'drawMoment sets the scene');
  assert.ok(!dm.includes('touching') && !dm.includes('floorContact') && !dm.includes('restContact'), 'no contact in a replay');
  // a moment's scene as drawMoment builds it, the body put 0.3 m into the ground by its pose: the floor drawn, nothing red
  const sink = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0.4, -0.3, -1] };
  for (const slug of cars) {
    const scene = sceneAtRest(slug), segs = buildScene({ ...scene, pose: sink });
    assert.equal(segs.filter(s => s.floor).length, floorSegs(scene).length, slug);
    assert.ok(segs.filter(s => s.floor).every(s => s.kind === 'chassis' && s.width === 0.8), slug);
    assert.equal(segs.filter(s => s.kind === 'touch').length, 0, slug);
  }
});

test('drive round 121: BodySim.floorTouch, per floor point after each advance: where it is and how deep it is under the ground, 0 when clear', () => {
  const floor = [{ x: -0.7, z: -1, h0: -0.03 }, { x: 0.7, z: -1, h0: -0.03 }, { x: -0.7, z: 1, h0: 0.2 }, { x: 0.7, z: 1, h0: 0.2 }];
  const sim = bodyOf('lancia-stratos', { floor });
  for (let i = 0; i < 4; i++) {
    sim.advance(0.05);
    const t = sim.floorTouch();
    assert.deepEqual(t.map(q => [q.x, q.z]), floor.map(q => [q.x, q.z]));
    // round 121 fix 1: h0 moved by the body's rise from where it rests on its suspension alone (tableRest)
    const T = sim.tableRest;
    t.forEach((q, k) => assert.equal(q.depth, Math.max(0, -(floor[k].h0 + (sim.bodyAt(q.x, q.z) - (T.y + T.p * q.z + T.r * q.x)))), `${i} ${k}`));
    assert.ok(t[0].depth > 0 && t[1].depth > 0, 'the rear two in the ground');
    assert.deepEqual([t[2].depth, t[3].depth], [0, 0], 'the front two clear');
  }
  // a copy: changing it changes nothing in the simulation
  sim.floorTouch()[0].depth = 5;
  assert.ok(sim.floorTouch()[0].depth < 0.01);
  assert.deepEqual(bodyOf('lancia-stratos').floorTouch(), []);
});

/**
 * The ride-height labels the view draws at rest, before the simulation runs, as page.js renderView hands them over: the
 * static heights, and (drive round 121) the floor's contact from its points at their static heights (restContact).
 */
function restLabels(scene) {
  const at = pageSource.indexOf('\nfunction restContact(');
  assert.ok(at > 0, 'page.js has restContact');
  const src = ['floorPoints', 'floorContact', 'restContact'].map(n => { const i = pageSource.indexOf(`\nfunction ${n}(`); return pageSource.slice(i, pageSource.indexOf('\n}\n', i) + 2); }).join('');
  const contact = new Function('S', 'floorHull', `${src}\nreturn restContact;`)({ game: scene.car }, floorHull)(layout(scene));
  const axles = Object.fromEntries(['front', 'rear'].map(w => [w, { ...scene.axles[w], grounded: contact.grounded[w], give: contact.give[w] }]));
  return { contact, labels: rideLabels({ car: scene.car, axles }) };
}

test('drive round 121: at rest the labels take the floor\'s contact from its points at their static heights: a car well clear reads its ride heights, nothing red', () => {
  const scene = sceneAtRest('lancia-stratos'), { contact, labels } = restLabels(scene);
  const zero = { front: { 1: 0, [-1]: 0 }, rear: { 1: 0, [-1]: 0 } };
  assert.deepEqual(contact, { depth: 0, grounded: { front: { 1: false, [-1]: false }, rear: { 1: false, [-1]: false } }, give: zero, touching: [] });
  // drive round 124: its ride heights on its real profile, 74 / 82 mm (68 / 67 mm on the plane)
  assert.deepEqual(labels.map(l => [l.text, l.grounded]), [['74 mm', false], ['74 mm', false], ['82 mm', false], ['82 mm', false]]);
  assert.deepEqual(labels, rideLabels(scene), 'as with no contact handed over');
});

test('drive round 121: at rest a floor under the ground reads as in round 120: the Lancia 037 on Gravel with its rings at the smallest reads 7 mm in red at the front, the 306 there 0 mm red at the front, and each rear raised by the same depth', () => {
  // drive round 124: the 037 stops on its real profile, deepest at its nose (z = 1.65 to 2.05, 8.6 mm under the ground,
  // its front axle at 1.39, its real floor there 1.3 mm under), so raised by that depth its front reads 7 mm and its rear
  // 62 + 8.6 = 70 mm (on the plane it stopped at the axles: 0 mm and 9 mm). Drive round 129: on its lanes, deepest at z =
  // 1.75 (lanes 1 and 3, 8.2 mm), the front 7 mm and the rear 59 + 8.2 = 68 mm. The 306: rounds 121 to 128 its deepest
  // point was the profile's at z = 1.05 and its front read 2 mm, its rear 121 mm (77 mm over the plane there); round 129:
  // its deepest are lanes 1 and 3 at z = 0.95, 46.1 mm under the ground, 0.01 m ahead of its front axle, where the board is
  // 45.9 mm under: raised by that depth the front reads 0 mm and the rear 73 + 46 = 119 mm. Fix 1: each rear label its own
  // side's lanes, the right 16 mm higher (lane 3, the lowest at its rear axle, is on its left): 119 and 135 mm. Rear left
  // first
  for (const [slug, front, rear] of [['lancia-037-evoluzione-2-1984', '7 mm', ['68 mm', '68 mm']], [P306, '0 mm', ['119 mm', '135 mm']]]) {
    const scene = sceneAtRest(slug, 'Gravel', false, true), { contact, labels } = restLabels(scene);
    const h = w => scene.axles[w].m.rideHeight;
    assert.ok(h('front') < 0 && contact.depth > 0, `${slug}: the plane ${(h('front') * 1000).toFixed(1)} mm at the front, depth ${contact.depth}`);
    for (const l of labels.filter(q => q.axle === 'front')) assert.deepEqual([l.text, l.grounded], [front, true], `${slug} front ${l.side}`);
    const R = scene.axles.rear, sideRef = sd => Math.min(...scene.car.rideLanes.rear.filter(l => l.x === 0 || Math.sign(l.x) === sd).map(l => l.y));
    for (const l of labels.filter(q => q.axle === 'rear')) {
      // not counted for any point: raised by the deepest overall
      assert.deepEqual([l.text, l.grounded], [`${Math.round((R.loadedRadius - R.m.travel + sideRef(l.side) + contact.depth) * 1000)} mm`, false], `${slug} rear ${l.side}`);
    }
    assert.deepEqual(labels.filter(q => q.axle === 'rear').map(l => l.text), rear, slug);
    assert.equal(Math.min(...labels.filter(q => q.axle === 'rear').map(l => Number(l.text.replace(' mm', '')))), Math.round((h('rear') + contact.depth) * 1000), slug);
  }
});

test('drive round 121: floorContact: the deepest floor point\'s depth, per axle and side whether a point touches that is on that side and nearer that axle, and (fix 1) each label\'s give: the deepest of those, else the deepest overall', () => {
  const z = { front: 1.2, rear: -1.3 };
  const none = { front: { 1: false, [-1]: false }, rear: { 1: false, [-1]: false } }, zero = { front: { 1: 0, [-1]: 0 }, rear: { 1: 0, [-1]: 0 } };
  // round 122: touching, the points on the ground with their side, for the view to draw red
  assert.deepEqual(pageFloorContact([], z), { depth: 0, grounded: none, give: zero, touching: [] });
  assert.deepEqual(pageFloorContact([{ x: 0.8, z: 1, lane: 4, depth: 0 }, { x: -0.8, z: -1, lane: 0, depth: 0 }], z), { depth: 0, grounded: none, give: zero, touching: [] });
  // left (x > 0) near the rear, 2 mm and 1 mm deep; right just ahead of the middle (-0.05), 5 mm deep
  // (round 129: each point with its lane, handed on to touching)
  assert.deepEqual(pageFloorContact([{ x: 0.8, z: -1.5, lane: 4, depth: 0.001 }, { x: 0.8, z: -1.2, lane: 4, depth: 0.002 }, { x: -0.8, z: -0.04, lane: 0, depth: 0.005 }, { x: 0.8, z: 1, lane: 4, depth: 0 }], z),
    { depth: 0.005, grounded: { front: { 1: false, [-1]: true }, rear: { 1: true, [-1]: false } },
      give: { front: { 1: 0.005, [-1]: 0.005 }, rear: { 1: 0.002, [-1]: 0.005 } },
      touching: [{ x: 0.8, z: -1.5, side: 1, lane: 4 }, { x: 0.8, z: -1.2, side: 1, lane: 4 }, { x: -0.8, z: -0.04, side: -1, lane: 0 }] });
});

/**
 * The 306 pressed on its centre line at the rear axle or at the centre of gravity with the hand going to its lowest, in
 * steps of 0.5 ms. `first`, when a floor point first touches the ground: the floor's height over the ground at the rear
 * and front axle (the lower side, as pressedFloor; round 122: the real floor there, as its ride height is measured) and
 * the labels the view draws; then, after 2 s held: the labels, and
 * the hand's force over the weight.
 */
function press306(where) {
  const { scene, L, sim } = pageSim(P306);
  const z = { rear: L.zr, cg: 0 }[where], r = sim.restPose; // the body frame's origin is the centre of gravity
  const plane = (zz, w) => Math.min(...[1, -1].map(s => scene.axles[w].m.rideHeight + sim.bodyAt(s * scene.car.track[w] / 2, zz) - (r.y + r.p * zz + r.r * s * scene.car.track[w] / 2)));
  sim.grab(0, z);
  sim.pull(-HAND_REACH_DOWN);
  let first = null;
  for (let t = 0; t < 2 && !first; t += 0.0005) {
    sim.advance(0.0005);
    if (sim.floorTouch().some(q => q.depth > 0)) first = { rear: plane(L.zr, 'rear'), front: plane(L.zf, 'front'), t, labels: pageLabels(scene, L, sim) };
  }
  for (let i = 0; i < 40; i++) sim.advance(0.05);
  return { first, labels: pageLabels(scene, L, sim), hand: sim.grabForce() / (sim.grabMax / 3), touch: sim.floorTouch(), scene, L };
}

test('drive round 121 (round 122, 129): the 306 pressed down at the rear axle touches the ground with its lanes 3 and 4 behind the rear axle, the floor at the rear axle a few millimetres up; held, it rolls onto its right: both rear labels red and over 0 mm (round 129: the right one −15 mm), the front ones not red', () => {
  const { first, labels, hand } = press306('rear');
  assert.ok(first, 'it touches');
  // drive round 129: the points that touch first are lanes 3 and 4 (left of the middle) at z = -2.05, 0.41 m behind the
  // rear axle: the body pitched nose up by then puts the board at the rear axle 6.8 mm up (rounds 122 to 128:
  // the centre strip at z = -1.75, about 5 mm up; round 121, on the plane: 73 mm under the ground)
  assert.ok(first.rear > 0.004 && first.rear < 0.01, `the floor at the rear axle ${(first.rear * 1000).toFixed(1)} mm when it first touches`);
  assert.ok(first.front > 0.05, `the front still ${(first.front * 1000).toFixed(1)} mm up`);
  // only the left lanes touch: the rear left label red, the rear right not; fix 1: each reads its own side's lanes, the
  // right 16 mm higher (round 129: both the board, 10 mm)
  assert.deepEqual(first.labels.map(l => [l.axle, l.side, l.text, l.grounded]),
    [['front', 1, '78 mm', false], ['front', -1, '78 mm', false], ['rear', 1, '10 mm', true], ['rear', -1, '26 mm', false]]);
  assert.ok(Math.abs(hand + HAND_FORCE_DOWN) < 1e-6 * HAND_FORCE_DOWN, `the hand at its full force: ${hand}`);
  // held: the body rolls onto its right (its lanes are not the same left and right: lane 3 is the lowest at the rear axle,
  // lane 1 0.13 m higher), and rests on points of lanes 0, 2, 3 and 4 (the next test). Both rear labels red, each reading
  // its own side's lanes and the middle one at their own heights, so neither under 0 mm. The front ones not red, the left
  // higher (round 129: front 95 / 65, rear 21 and −15 mm, the right reading lane 3 at the right wheel; rounds 122 to 128:
  // both rear 2 to 6 mm red)
  assert.deepEqual(labels.map(l => [l.axle, l.side, l.text, l.grounded]),
    [['front', 1, '82 mm', false], ['front', -1, '72 mm', false], ['rear', 1, '11 mm', true], ['rear', -1, '16 mm', true]]);
});

test('drive round 122 (round 129): the 306 pressed down at the rear axle: its floor points on the ground reach the scene (floorContact touching, as simFrame hands it over, with their lanes) and are drawn red on their own lanes', () => {
  const { touch, scene, L } = press306('rear');
  const { touching } = pageFloorContact(touch, { front: L.zf, rear: L.zr });
  assert.deepEqual(touching, touch.filter(q => q.depth > 0).map(q => ({ x: q.x, z: q.z, side: Math.sign(q.x), lane: q.lane })));
  // held: lane 0 (the right) at z = -1.25, -0.65 and -0.55, the middle lane at -1.45, lanes 3 and 4 (the left) at
  // -2.05 (rounds 122 to 128: the two hull points either side of the rear axle, at both sides)
  assert.deepEqual(touching.map(q => [q.lane, q.z, q.side]), [[0, -1.25, -1], [0, -0.65, -1], [0, -0.55, -1], [2, -1.45, 0], [3, -2.05, 1], [4, -2.05, 1]]);
  // drawn: each lane red 0.1 m each way of its own points (the rows 0.1 m apart): lane 0 two stretches, 2 and 3 pieces,
  // the middle lane 2 pieces, lanes 3 and 4 2 pieces each; no line across red (the rows drawn across, every fifth from
  // z = -2.35, lane 1's first, miss -2.05, where lanes 3 and 4 are both red) (rounds 122 to 128: 4 · 2 + 2)
  const red = buildScene({ ...scene, touching }).filter(s => s.kind === 'touch');
  assert.equal(red.length, 5 + 2 + 2 + 2);
  assert.deepEqual([...new Set(red.map(s => s.a[0].toFixed(2)))], ['-0.58', '0.00', '0.29', '0.58']);
  assert.ok(red.every(s => s.width === 2.4 && s.floor === true));
  // nothing on the ground at rest on its Tarmac default: none
  const rest = pageFloorContact(pageSim(P306).sim.floorTouch(), { front: L.zf, rear: L.zr });
  assert.deepEqual(rest.touching, []);
});

test('drive round 121 (round 129): the 306 pressed down at its centre of gravity lands on its lanes near the front axle: the front labels read 4 mm and red', () => {
  const { first } = press306('cg');
  assert.ok(first, 'it touches');
  // drive round 129: it lands on lanes 0, 1, 3 and 4 at z = 0.55, 0.39 m behind the front axle: the board at the front axle
  // 3 mm up then, and the front labels read it, 4 mm, red (rounds 121 to 128: on the centre strip's lowest point, 0 mm)
  for (const l of first.labels.filter(q => q.axle === 'front')) assert.deepEqual([l.text, l.grounded], ['4 mm', true], `front ${l.side}`);
  // round 121 fix 1: the rear has no point of its own on the ground: raised by the deepest overall, never negative by the give alone
  // round 122: it reads the floor at the rear axle (round 129: the board; fix 1: its own side's lanes), about 85 mm at the
  // left and 16 mm more at the right (round 129: 85 mm both; rounds 122 to 128: 83 mm; round 121: 6 mm)
  for (const [side, want] of [[1, 85], [-1, 101]]) {
    const l = first.labels.find(q => q.axle === 'rear' && q.side === side);
    assert.equal(l.grounded, false, `rear ${side}`);
    const [, n] = l.text.match(/^(\d+) mm$/) ?? [];
    assert.ok(n !== undefined && Math.abs(Number(n) - want) <= 2, `rear ${side}: ${l.text}`);
  }
});

// ------------------------------------------------------------------ drive round 116: the rest on a deep droop

/** Axle.staticTravel as it stood before drive round 116: one bisection between −0.15 and +0.15 m. */
function staticTravelBefore116(axle, ring, k, rod, load = axle.load + axle.springExtra) {
  const f = t => {
    try { return axle.forces(t, rod, ring, k).wheel - load; } catch { return t > 0 ? 1e12 : -1e12; }
  };
  let lo = -0.15, hi = 0.15, flo = f(lo);
  for (let i = 0; i < 44; i++) {
    const mid = (lo + hi) / 2, fm = f(mid);
    if ((fm < 0) === (flo < 0)) { lo = mid; flo = fm; } else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Every axle of every car on both surfaces: the default setup, and the default with its AdjusterRing at its min and max
 * and its SpringStiffness at its min and max (the four pairs), on the range the page gives each on that surface (as
 * page.js paramsFor merges it). -> [{ name, axle, g, fresh, toe }], `fresh()` a new Axle of the same car and side: the
 * kinematics solver starts from its last solution, so a travel worked out on an axle that solved other travels before
 * can differ in its last bits (1e-14 m) from one worked out on a new one, and the comparison below uses new ones.
 * `toe`: the axle's Toe setting on that surface ({ min, max }), or undefined where the car has none (fix 1).
 */
function restSweep() {
  const out = [];
  for (const slug of cars) {
    const data = json(`setups-data/${slug}.json`), game = json(`setups-data/${slug}.game.json`).car;
    game.rideRef = rideRefOfLanes(rideLanes(data.body, game)); // drive round 124: as the page measures it (round 129 fix 1: the least lane)
    for (const surface of ['Tarmac', 'Gravel']) {
      const params = data.params.map(q => (q.bySurface?.[surface] ? { ...q, ...q.bySurface[surface] } : q));
      const v = data.setups.find(x => x.surface === surface).values;
      for (const w of ['front', 'rear']) {
        const axle = new Axle(game, w), A = cap(w), fresh = () => new Axle(game, w);
        const ring = params.find(q => q.id === `Suspensions.${A}.AdjusterRing`), k = params.find(q => q.id === `Suspensions.${A}.SpringStiffness`);
        const toe = params.find(q => q.id === `Wheels.${A}.Toe`);
        out.push({ name: `${slug} ${surface} ${w} default`, axle, g: given(v, w), fresh, toe });
        for (const [rn, rv] of ring ? [['min', ring.min], ['max', ring.max]] : [['car', undefined]]) {
          for (const [kn, kv] of k ? [['min', k.min], ['max', k.max]] : [['car', undefined]]) {
            out.push({ name: `${slug} ${surface} ${w} ring ${rn} spring ${kn}`, axle, g: { ...given(v, w), ring: rv, k: kv }, fresh, toe });
          }
        }
      }
    }
  }
  return out;
}

let sweepDone;
/**
 * Drive round 116 fix 1: restSweep() worked out once, for the tests below to share (each case as before, none left
 * out). Per case, in this order, as the tests did it one by one: `shared` and `again`, two calls in a row on the axle
 * the case shares with the others of its car, surface and side (as the page asks); `alone`, the same on a new axle;
 * `before`, staticTravelBefore116 on another new axle. -> [{ name, axle, g, fresh, toe, shared, again, alone, before }]
 */
function sweepResults() {
  if (sweepDone) return sweepDone;
  sweepDone = restSweep().map(c => {
    const v = c.axle.values(c.g), rod = rodOf(c.axle, c.g);
    const shared = c.axle.staticTravel(v.ring, v.k, rod), again = c.axle.staticTravel(v.ring, v.k, rod);
    const alone = c.fresh().staticTravel(v.ring, v.k, rod), before = staticTravelBefore116(c.fresh(), v.ring, v.k, rod);
    return { ...c, shared, again, alone, before };
  });
  return sweepDone;
}

test('drive round 116: on the three setups whose rest lies deeper in droop than 150 mm, the rest balances the load and the car stands above the ground', () => {
  const want = [
    ['hyundai-i20-rally2-2021', 'Tarmac', ['front']],
    ['skoda-fabia-rs-rally2-2022', 'Tarmac', ['front', 'rear']],
    ['skoda-fabia-rs-rally2-2022', 'Gravel', ['front', 'rear']],
  ];
  const wrong = [];
  for (const [slug, surface, deep] of want) {
    const { axles, values } = sceneAtRest(slug, surface, true);
    for (const w of deep) {
      const { axle, m } = axles[w], g = given(values, w), v = axle.values(g);
      const load = axle.load + axle.springExtra, off = axle.forces(m.travel, rodOf(axle, g), v.ring, v.k).wheel - load;
      const at = `${slug} ${surface} rings and springs at max, ${w}`;
      // deeper than the old search reached, so the old one could not have found it
      if (!(m.travel < -0.15)) wrong.push(`${at}: travel ${(m.travel * 1000).toFixed(1)} mm, not below −150 mm`);
      if (!(Math.abs(off) <= 1e-3 * load)) wrong.push(`${at}: the spring and stops hold ${(off / load * 100).toFixed(2)} % more than the load`);
      // the ride height a car this high on its springs has: well above the ground (round 114 found −60 to −67 mm)
      if (!(m.rideHeight > 0.15 && m.rideHeight < 0.35)) wrong.push(`${at}: ride height ${(m.rideHeight * 1000).toFixed(1)} mm`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('drive round 116: every car, both surfaces, every axle with its ring and spring at their min and max and on the default: the rest found holds the load or is a real end of travel', () => {
  const sweep = sweepResults();
  // 20 cars x 2 surfaces x 2 axles, each its default and the four ring and spring ends (one pair where a car has no
  // ring setting or no spring setting on an axle)
  assert.equal(sweep.length, 372);
  const wrong = [];
  for (const { name, axle, g, shared: t } of sweep) {
    const v = axle.values(g);
    if (!restHolds(axle, t, g)) {
      const off = axle.forces(t, rodOf(axle, g), v.ring, v.k).wheel - (axle.load + axle.springExtra);
      wrong.push(`${name}: travel ${(t * 1000).toFixed(1)} mm, ${off.toFixed(0)} N off the load`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('drive round 116: wherever the old ±150 mm search found the rest (every default among them), the new one gives exactly the same travel', () => {
  let same = 0;
  const changed = [], defaults = [];
  for (const { name, axle, g, before, alone: now } of sweepResults()) {
    // both on new axles (sweepResults)
    if (!restHolds(axle, before, g)) continue;
    if (name.endsWith(' default')) defaults.push(name);
    if (now === before) same++;
    else changed.push(`${name}: ${before} m before, ${now} m now`);
  }
  assert.deepEqual(changed, []);
  assert.equal(defaults.length, 20 * 2 * 2, 'every default had its rest found before');
  assert.ok(same > 300, `${same} cases the same`);
});

test('drive round 116: the rest found does not depend on what the axle solved before (the Alpine\'s front, ring and spring at max, found its rest only every other time)', () => {
  // on one axle, one case after another as the page asks: each the same, to the last bit, as on a new axle
  const differ = [];
  for (const { name, shared, again, alone } of sweepResults()) {
    if (shared !== alone || again !== alone) differ.push(`${name}: ${shared}, then ${again}, on a new axle ${alone}`);
  }
  assert.deepEqual(differ, []);
  // the case that showed it: before, the second of two calls in a row gave 150 mm of bump
  const { axles, values } = sceneAtRest('alpine-a110-1-8-1973', 'Gravel', true), { axle } = axles.front;
  const g = given(values, 'front'), v = axle.values(g);
  const runs = [0, 1, 2].map(() => axle.staticTravel(v.ring, v.k, rodOf(axle, g)));
  assert.ok(runs.every(t => t === runs[0] && restHolds(axle, t, g)), JSON.stringify(runs));
});

test('drive round 116 fix 1: every rest outside the old ±150 mm window balances the load with the toe at either end of its range, on the axle as the page uses it and on a new one, and the walk past the window gives the same travel wherever the solver was left', () => {
  const out = sweepResults().filter(c => Math.abs(c.alone) > 0.15);
  assert.equal(out.length, 7, out.map(c => c.name).join('; '));
  // the three setups' five axles (rings and springs at max) are among them
  for (const n of ['hyundai-i20-rally2-2021 Tarmac front', 'skoda-fabia-rs-rally2-2022 Tarmac front', 'skoda-fabia-rs-rally2-2022 Tarmac rear',
    'skoda-fabia-rs-rally2-2022 Gravel front', 'skoda-fabia-rs-rally2-2022 Gravel rear']) {
    assert.ok(out.some(c => c.name === `${n} ring max spring max`), n);
  }
  const wrong = [], tried = [];
  for (const { name, axle, g, fresh, toe } of out) {
    if (!toe || !axle.hasToe) continue;
    for (const [tn, tv] of [['min', toe.min], ['max', toe.max]]) {
      const gt = { ...g, toe: tv }, v = axle.values(gt), rod = rodOf(axle, gt), at = `${name} toe ${tn} (${tv})`;
      tried.push(at);
      // on the shared axle, right after the default toe's search (so the solver starts wherever that one left it)
      axle.staticTravel(v.ring, v.k, rodOf(axle, g));
      const alone = fresh();
      for (const [where, ax] of [['shared', axle], ['new', alone]]) {
        // the force checked on the axle that found the rest, right after (its solver at that travel), and here the
        // load itself: these rests all lie where the force crosses it, not at an end of travel
        const t = ax.staticTravel(v.ring, v.k, rod), load = ax.load + ax.springExtra;
        let off;
        try { off = ax.forces(t, rod, v.ring, v.k).wheel - load; } catch { off = NaN; }
        if (!(Math.abs(off) <= 1e-3 * load)) wrong.push(`${at}, ${where} axle: travel ${(t * 1000).toFixed(1)} mm, ${off.toFixed(0)} N off the load`);
      }
    }
  }
  assert.ok(tried.length >= 10, tried.join('; '));
  assert.deepEqual(wrong, []);
  // the walk past the window starts the geometry from the design position as the window's search does, whatever the
  // axle solved last (the window's search leaves it 300 mm away): the same travel, to the last bit, from each
  const moved = [];
  for (const { name, g, fresh, alone } of out) {
    for (const pre of [0.149, 0, -0.149, -0.2]) {
      const ax = fresh(), v = ax.values(g), rod = rodOf(ax, g);
      try { ax.forces(pre, rod, v.ring, v.k); } catch { continue; }
      const t = ax.restBeyond(alone < 0 ? -0.15 : 0.15, alone < 0 ? -1 : 1, rod, v.ring, v.k, ax.load + ax.springExtra);
      if (t !== alone) moved.push(`${name}, the solver last at ${pre * 1000} mm: ${t}, not ${alone}`);
    }
  }
  assert.deepEqual(moved, []);
});
