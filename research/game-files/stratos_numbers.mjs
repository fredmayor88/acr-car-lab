// The Lancia Stratos numbers handed to the setup engineer skill
// (acr-setup-engineer: car-troubleshooting/lancia-stratos.md), from this site's game model.
//
//   node research/game-files/stratos_numbers.mjs
//
// Needs no game install: it reads setups-data/lancia-stratos*.json. Per axle: the force the spring
// carries at rest, the ring that puts each legal spring at the design height with the wheel rate
// and ride frequency there, the wheel travel to the stops and how stiff the corner turns on them,
// camber and toe against height; then where the two default setups sit.
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
const { Axle } = await import(new URL('js/setups/derived.js', ROOT));
const json = p => JSON.parse(readFileSync(new URL(p, ROOT), 'utf8'));
const data = json('setups-data/lancia-stratos.json');
const game = json('setups-data/lancia-stratos.game.json').car;
game.rideRef = { front: data.body.pickup.front[1] - game.baseY.front, rear: data.body.pickup.rear[1] - game.baseY.rear };
const axles = { front: new Axle(game, 'front'), rear: new Axle(game, 'rear') };
const cap = w => w[0].toUpperCase() + w.slice(1);
const f = (x, d = 1) => Number(x).toFixed(d);
const deg = r => r * 180 / Math.PI;
const T = data.setups.find(s => s.surface === 'Tarmac').values, G = data.setups.find(s => s.surface === 'Gravel').values;
// the floor (lowest collision box) against the game's ride-height point, per axle
const floorOff = { front: data.body.floorY - data.body.pickup.front[1], rear: data.body.floorY - data.body.pickup.rear[1] };
const loadedRadius = (compound, w, psi) => {
  const t = game.compounds[compound][w].tyre;
  return t.radius - (axles[w].load + axles[w].hub.Mass * 9.81) / (t.stiffnessDeflated + t.stiffnessPerPsi * psi);
};

for (const w of ['front', 'rear']) {
  const ax = axles[w], A = cap(w), F = ax.k0 * ax.ring0, mr = ax.motionRatio(0, 0), st = ax.stopTravels();
  console.log(`\n== ${w}: spring force at rest ${f(F)} N, load at the wheel ${f(ax.load)} N, motion ratio ${f(mr, 3)}, 1 mm of ring = ${f(1 / mr, 2)} mm at the wheel`);
  console.log(`   stops, wheel travel from the design height: bump at ${f(st.bump * 1000)} mm (rigid at ${f(st.bumpEnd * 1000)}), droop at ${f(-st.droop * 1000)} mm, ${f((st.bump - st.droop) * 1000)} mm between them`);
  const p = data.params.find(q => q.id === `Suspensions.${A}.SpringStiffness`);
  console.log('   spring | ring for the design height | ride height there (mm) | wheel rate (kN/m) | ride frequency (Hz)');
  for (let k = p.min; k <= p.max + 1; k += p.step) {
    const ring = Math.round(F / k * 1000) / 1000;
    const m = ax.measure({ ring, k, camber: 0, toe: 0 }, loadedRadius('TarmacSoft', w, T[`Wheels.${A}.TyrePressure`]));
    console.log(`   ${k} | ${f(ring, 3)} | ${f(m.rideHeight * 1000)} | ${f(m.wheelRate / 1000)} | ${f(m.frequency, 2)}`);
  }
  const rate = t => (ax.forces(t + 1e-4, 0, ax.ring0, ax.k0).wheel - ax.forces(t - 1e-4, 0, ax.ring0, ax.k0).wheel) / 2e-4;
  console.log(`   on the bump stop (default spring), wheel rate kN/m: just before ${f(rate(st.bump - 0.005) / 1000)}, 5 mm in ${f(rate(st.bump + 0.005) / 1000)}, 10 mm in ${f(rate(st.bump + 0.010) / 1000)}, 20 mm in ${f(rate(st.bump + 0.020) / 1000)}`);
  console.log(`   load at the wheel when the stop touches ${f(ax.forces(st.bump, 0, ax.ring0, ax.k0).wheel)} N (at rest ${f(ax.load)})`);
  console.log('   car higher (+) or lower (-) than the design height: camber change (deg, + = less negative), toe-in per wheel (deg)');
  for (const h of [40, 30, 20, 10, -10, -20]) {
    const s = ax.corner.solve(-h / 1000, 0);
    console.log(`   ${h > 0 ? '+' : ''}${h} mm: camber ${f(deg(s.camber - ax.design.camber), 2)}, toe-in ${f(deg(s.toeIn - ax.design.toeIn), 2)}`);
  }
  if (ax.hasToe) {
    const m = ax.measure({ ring: ax.ring0, k: ax.k0, camber: 0, toe: 0.001 }, 0.3);
    console.log(`   Toe +0.001 m = ${f(-m.toeSetting, 3)} deg of toe-in per wheel`);
  }
}

console.log('\n== the default setups');
for (const [tag, v, comp] of [['Tarmac', T, 'TarmacSoft'], ['Gravel', G, 'GravelSoft']]) for (const w of ['front', 'rear']) {
  const A = cap(w), ax = axles[w], st = ax.stopTravels();
  const m = ax.measure({ ring: v[`Suspensions.${A}.AdjusterRing`], k: v[`Suspensions.${A}.SpringStiffness`], camber: v[`Wheels.${A}.Camber`], toe: v[`Wheels.${A}.Toe`] ?? 0 },
    loadedRadius(comp, w, v[`Wheels.${A}.TyrePressure`]));
  const arb = v[`Axles.${A}.ARBStiffness`];
  console.log(`   ${tag} ${w}: ${f(-m.travel * 1000)} mm above the design height, floor ${f((m.rideHeight + floorOff[w]) * 1000)} mm, `
    + `${f((st.bump - m.travel) * 1000)} mm to the bump stop, ${f((m.travel - st.droop) * 1000)} mm to the droop stop, `
    + `camber ${f(m.camber, 2)} (setting ${v[`Wheels.${A}.Camber`]}), toe-in per wheel ${f(-m.toeOut, 2)}, `
    + `wheel rate ${f(m.wheelRate / 1000)} kN/m, ${f(m.frequency, 2)} Hz, anti-roll bar ${arb} N/m = ${f(2 * arb / 1000)} kN/m per wheel in roll`);
}
