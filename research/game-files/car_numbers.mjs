// Every car's suspension numbers, as the setup engineer skill's car-troubleshooting files hold
// them (acr-setup-engineer: car-troubleshooting/<slug>.md, "## Suspension numbers"), from this
// site's game model (js/setups/derived.js).
//
//   node research/game-files/car_numbers.mjs <out dir>      one <slug>.section.md per car
//   node research/game-files/car_numbers.mjs --print <slug>
//
// Needs no game install: it reads setups-data/. The Lancia Stratos's file in the skill is written
// by hand around the same numbers (stratos_numbers.mjs), so no section is written for it.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
const { Axle, CREW_KG } = await import(new URL('js/setups/derived.js', ROOT));
const json = p => JSON.parse(readFileSync(new URL(p, ROOT), 'utf8'));
const cap = w => w[0].toUpperCase() + w.slice(1);
const f = (x, d = 0) => Number(x).toFixed(d);
const deg = r => r * 180 / Math.PI;
const mm = x => f(x * 1000);
const code = x => '`' + x + '`';

function section(slug) {
  const data = json(`setups-data/${slug}.json`), game = json(`setups-data/${slug}.game.json`).car;
  game.rideRef = null;
  const ax = { front: new Axle(game, 'front'), rear: new Axle(game, 'rear') };
  const P = id => data.params.find(p => p.id === id);
  const given = (v, w) => ({ ring: v[`Suspensions.${cap(w)}.AdjusterRing`], k: v[`Suspensions.${cap(w)}.SpringStiffness`],
    camber: v[`Wheels.${cap(w)}.Camber`], toe: v[`Wheels.${cap(w)}.Toe`] });
  const mr = { front: ax.front.motionRatio(0, 0), rear: ax.rear.motionRatio(0, 0) };
  const F = { front: ax.front.load / mr.front, rear: ax.rear.load / mr.rear };
  const st = { front: ax.front.stopTravels(), rear: ax.rear.stopTravels() };
  const out = [];
  const say = (...l) => out.push(...l);
  const both = fn => `${fn('front')} | ${fn('rear')}`;

  say('## Suspension numbers', '',
    'The per-car figures `setup-tuning-principles.md` → *Ride height and travel* asks for. **Worked',
    'out from the game\'s own suspension geometry, data and code (ACR 0.7), not measured in the',
    'running game.** The car\'s weight includes the crew allowance measured on the Lancia Stratos.', '');
  const kind = n => (n.retainer ? 'a strap' : n.mount === 'damper' ? 'rubber on the damper' : 'a rubber block');
  say('| | Front | Rear |', '|---|---|---|',
    `| **F**, the force each spring carries at rest | ${both(w => `${f(Math.round(F[w] / 10) * 10)} N`)} |`,
    `| Ride height gained per \`0.001\` of ring | ${both(w => `${f(1 / mr[w], 1)} mm`)} |`,
    `| Room before the bump stop, at the design height | ${both(w => `${mm(st[w].bump)} mm`)} |`,
    `| Room before the droop stop, at the design height | ${both(w => `${mm(-st[w].droop)} mm`)} |`,
    `| Wheel travel between the two stops (fixed) | ${both(w => `${mm(st[w].bump - st[w].droop)} mm`)} |`,
    `| Bump stop / droop stop | ${both(w => `${kind(ax[w].stops.up)} / ${kind(ax[w].stops.down)}`)} |`, '',
    '"Room" is wheel travel. A car sitting `h` mm above the design height has `h` mm more room before',
    'the bump stop and `h` mm less before the droop stop.', '');

  // the springs
  for (const w of ['front', 'rear']) {
    const A = cap(w), p = P(`Suspensions.${A}.SpringStiffness`), ring = P(`Suspensions.${A}.AdjusterRing`);
    if (!p) continue;
    const ranges = [['', p], ...Object.entries(p.bySurface ?? {}).map(([s, r]) => [s, { ...p, ...r }])];
    for (const [surface, r] of ranges) {
      say(`**${A} springs${surface ? ` on ${surface}` : Object.keys(p.bySurface ?? {}).length ? ' (every other surface)' : ''}**`, '',
        `| ${A} spring | Ring for the design height | Rate at the wheel | Ride frequency |`, '|---|---|---|---|');
      for (let i = 0; r.min + i * r.step <= r.max + 1e-6; i++) {
        const k = r.min + i * r.step, need = F[w] / k;
        const m = ax[w].measure({ ring: need, k }, 0.3);
        const legal = !ring || (need >= ring.min - 5e-4 && need <= ring.max + 5e-4);
        say(`| ${code(k)} | ${code(f(need, 3))}${legal ? '' : ' (outside the ring\'s range)'} | ${f(m.springRate / 1000, 1)} kN/m | ${f(Math.sqrt(m.springRate / ax[w].sprungMass) / (2 * Math.PI), 2)} Hz |`);
      }
      say('');
    }
  }
  const hasSpring = ['front', 'rear'].filter(w => P(`Suspensions.${cap(w)}.SpringStiffness`));
  const hasRing = ['front', 'rear'].filter(w => P(`Suspensions.${cap(w)}.AdjusterRing`));
  if (hasSpring.length) {
    say('The ring is `F ÷ spring`, already worked out. The ride frequency is the one number that can be',
      'compared front to rear; the spring numbers cannot. To use a table: find the setup\'s spring, take',
      '`the setup\'s Adjuster Ring − the table\'s ring`, and multiply by the "ride height gained" figure',
      'above times 1000: that many mm above (+) or below (−) the design height.', '');
  } else {
    const fixed = w => `${f(ax[w].measure({}, 0.3).springRate / 1000, 1)} kN/m at the wheel, ${f(Math.sqrt(ax[w].measure({}, 0.3).springRate / ax[w].sprungMass) / (2 * Math.PI), 2)} Hz`;
    say(`This car has no \`Spring Stiffness\` setting. Its springs are fixed: front ${fixed('front')}; rear ${fixed('rear')}.`,
      hasRing.length ? 'Only the ring moves the height: by the "ride height gained" figure above.' : 'It has no `Adjuster Ring` setting either: its ride height cannot be changed.', '');
  }

  // where the defaults sit
  say('### Where the default setups sit', '',
    '| Default | Front, against the design height | Front room: bump / droop | Rear, against the design height | Rear room: bump / droop |', '|---|---|---|---|---|');
  const onStop = [];
  for (const d of data.setups) {
    const cells = ['front', 'rear'].map(w => {
      const m = ax[w].measure(given(d.values, w), 0.3), h = -m.travel * 1000;
      if (m.bump.compression > 0) onStop.push(`${d.name}: the ${w} rests on its bump stop (the rubber carries ${f(m.bump.share * 100)} % of that corner's weight).`);
      const where = Math.abs(h) < 1.5 ? 'at it' : `${f(Math.abs(h))} mm ${h > 0 ? 'above' : 'below'}`;
      return `${where} | ${f(Math.max(0, m.bump.freeAtWheel) * 1000)} / ${f(Math.max(0, m.droop.freeAtWheel) * 1000)} mm`;
    });
    say(`| ${d.name} | ${cells.join(' | ')} |`);
  }
  say('');
  if (onStop.length) say(...onStop.map(l => `- ${l}`), "- This follows from the car's weight alone. **It is not checked in the running game**: say so when you use it.", '');

  // the bump stops
  say('### The bump stops', '');
  for (const w of ['front', 'rear']) {
    const a = ax[w], rate = t => (a.forces(t + 1e-4, 0, a.ring0, a.k0).wheel - a.forces(t - 1e-4, 0, a.ring0, a.k0).wheel) / 2e-4;
    const b = st[w].bump, extra = a.forces(b, 0, a.ring0, a.k0).wheel - a.forces(0, 0, a.ring0, a.k0).wheel;
    say(`- ${cap(w)}: on its bump stop the corner goes from ${f(rate(b - 0.003) / 1000)} kN/m to about ${f(Math.round(rate(b + 0.005) / 5000) * 5)} kN/m within 5 mm, and about ${f(Math.round(rate(b + 0.010) / 5000) * 5)} kN/m at 10 mm. From the design height a wheel reaches it with about ${f(Math.round(extra / 50) * 50)} N more load than at rest (the car's own springs).`);
  }
  say('');

  // camber and toe against height
  const toeAxles = ['front', 'rear'].filter(w => ax[w].hasToe);
  const head = ['The car sits', 'Front camber', 'Front toe, per wheel', 'Rear camber', 'Rear toe, per wheel'];
  say('### Camber and toe against height', '',
    'The `Camber` and `Toe` settings are what the wheel has at the design height. Add this table for',
    'any other height:', '', `| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`);
  const camberText = x => (Math.abs(x) < 0.05 ? 'no change' : `${f(Math.abs(x), 1)}° ${x > 0 ? 'less' : 'more'} negative`);
  const toeText = x => (Math.abs(x) < 0.03 ? 'no change' : `${f(Math.abs(x), 2)}° toe-${x > 0 ? 'in' : 'out'}`);
  for (const h of [40, 20, 10, 0, -10, -20]) {
    if (!h) { say('| at the design height | as set | as set | as set | as set |'); continue; }
    const cells = ['front', 'rear'].flatMap(w => {
      const s = ax[w].corner.solve(-h / 1000, 0);
      return [camberText(deg(s.camber - ax[w].design.camber)), toeText(deg(s.toeIn - ax[w].design.toeIn))];
    });
    say(`| ${Math.abs(h)} mm ${h > 0 ? 'higher' : 'lower'} | ${cells.join(' | ')} |`);
  }
  ax.front.corner.solve(0, 0); ax.rear.corner.solve(0, 0);
  say('');
  for (const w of ['front', 'rear']) {
    const p = P(`Wheels.${cap(w)}.Toe`);
    if (!p || !ax[w].hasToe) continue;
    const perStep = -ax[w].measure({ toe: 0.001 }, 0.3).toeSetting; // degrees of toe-in per +0.001
    say(`- \`Toe ${cap(w)}\`: \`0.0001\` = ${f(Math.abs(perStep) / 10, 2)}° per wheel. The whole range, ±\`${p.max}\`, is ±${f(Math.abs(perStep) * p.max / 0.001, 2)}°. Positive = toe-in.`);
  }
  for (const w of ['front', 'rear']) if (!P(`Wheels.${cap(w)}.Camber`)) say(`- The car has no \`Camber ${cap(w)}\` setting: the ${w} wheels have ${f(ax[w].hub.StaticCamber ?? 0, 1)}° at the design height.`);
  if (ax.rear.corner.axle) say('- The rear is a live axle: both wheels sit on one beam, so camber and toe do not change when the car is raised or lowered, and they have no setting.');
  say('');

  // anti-roll bars and weight
  say('### Anti-roll bars', '', 'In roll each bar adds twice its value to each wheel\'s rate:');
  for (const w of ['front', 'rear']) {
    const p = P(`Axles.${cap(w)}.ARBStiffness`);
    const def = (data.setups.find(s => s.surface === 'Tarmac') ?? data.setups[0]).values[`Axles.${cap(w)}.ARBStiffness`];
    const spring = f(ax[w].measure(given((data.setups.find(s => s.surface === 'Tarmac') ?? data.setups[0]).values, w), 0.3).springRate / 1000, 1);
    say(p ? `- ${cap(w)}: \`${def}\` (Tarmac default) adds ${f(2 * def / 1000, 1)} kN/m to the spring's ${spring}. \`${p.max}\` (the maximum) adds ${f(2 * p.max / 1000, 1)}.`
      : `- ${cap(w)}: no setting. The car's own bar adds ${f(2 * (game.arb?.[w] ?? 0) / 1000, 1)} kN/m to the spring's ${spring}.`);
  }
  const fuel = game.fuel.litres * game.fuel.density, total = game.mass + fuel + CREW_KG;
  say('', '### Weight', '',
    `In a stage the car weighs about ${f(total)} kg in all: ${f(game.mass)} kg of car, ${fuel ? `${f(fuel)} kg of fuel (${f(game.fuel.litres)} litres)` : 'the fuel (its starting amount is not in the car\'s data)'} and about ${f(CREW_KG)} kg of crew and equipment. The springs carry that, not the dry weight.`, '');
  return out.join('\n');
}

const slugs = readdirSync(new URL('setups-data/', ROOT)).filter(n => n.endsWith('.game.json')).map(n => n.replace('.game.json', ''));
if (process.argv[2] === '--print') {
  console.log(section(process.argv[3]));
} else {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node research/game-files/car_numbers.mjs <out dir> | --print <slug>');
  mkdirSync(dir, { recursive: true });
  for (const slug of slugs) {
    if (slug === 'lancia-stratos') continue;
    writeFileSync(`${dir}/${slug}.section.md`, section(slug) + '\n');
    console.log(slug);
  }
}
