// Every car has a Setups tab, and the model that draws it holds for every one of them: the
// suspensions the game builds in ways the Stratos does not have (live axles, stops with mounting
// points of their own, droop straps, a rising-rate spring), each car's own loaded weight, the
// ranges that differ by surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { Axle, CREW_KG, WEIGHT_WINDOW_S, frontShare, frontShareAround, rubberForce, sprungLoads, springForce, travelBar, unsprungKg } from '../js/setups/derived.js';
import { AxleSim, BodySim } from '../js/setups/dynamics.js';
import { check } from '../js/setups/model.js';

const json = p => JSON.parse(readFileSync(p, 'utf8'));
const cars = json('data/index.json').cars.map(c => c.slug);
const load = slug => {
  const data = json(`setups-data/${slug}.json`), game = json(`setups-data/${slug}.game.json`).car;
  game.rideRef = data.body.pickup
    ? { front: data.body.pickup.front[1] - game.baseY.front, rear: data.body.pickup.rear[1] - game.baseY.rear } : null;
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

/** A body simulation of a car on its first setup, as the page builds it (positions from the data's front weight). */
function bodyOf(slug) {
  const { data, game, axles } = load(slug);
  const v = data.setups[0].values, sims = {};
  for (const w of ['front', 'rear']) {
    const A = cap(w), g = given(v, w);
    sims[w] = new AxleSim(axles[w], { ...g, slowBump: v[`Dampers.${A}.SlowBump`], slowRebound: v[`Dampers.${A}.SlowRebound`],
      fastBump: v[`Dampers.${A}.FastBump`], fastRebound: v[`Dampers.${A}.FastRebound`], arb: v[`Axles.${A}.ARBStiffness`] }, axles[w].measure(g, 0.3).travel);
  }
  const wb = game.wheelbase;
  return new BodySim(game, sims, { zf: wb * (1 - game.frontWeight), zr: -wb * game.frontWeight });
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
// shows the picker in the same place: under the Brakes section, the last one of every car's setup.
test('the tyre picker sits under the Brakes section, on every car', () => {
  for (const slug of cars) {
    assert.equal(json(`setups-data/${slug}.json`).params.at(-1).section, 'Brakes', slug);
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
  assert.ok(sections > 0 && picker > sections, 'after the setup\'s sections');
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
