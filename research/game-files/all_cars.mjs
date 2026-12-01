// Every car's spring data and bump stop gaps, read from the local game install (read only).
//
//   node research/game-files/all_cars.mjs [--paks <Paks folder>]
//
// Per car: the hub data in its physics asset (spring, adjuster ring, rod length, rising-rate,
// packer and helper values, per axle) and, where the suspension assets sit at the usual path, the
// bump and droop stop types and gaps. FINDINGS.md -> "Every car's hub data" reads off this.
import { existsSync, openAsBlob, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url);
const at = process.argv.indexOf('--paks');
const PAKS = at >= 0 ? process.argv[at + 1]
  : 'C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks';
if (!existsSync(PAKS)) throw new Error(`No game install at ${PAKS}: pass --paks <the Paks folder>`);

const { decompress } = await import(new URL('vendor/ooz-wasm/index.js', ROOT));
const { Paks } = await import(new URL('js/game/gameData.js', ROOT));
const { decodeAsset } = await import(new URL('js/game/unversioned.js', ROOT));
const schemas = JSON.parse(readFileSync(new URL('js/game/schemas.json', ROOT), 'utf8'));
const paks = new Paks({ names: async () => readdirSync(PAKS), file: async n => openAsBlob(join(PAKS, n)) }, decompress);
await paks.load();

const f = (x, d = 3) => (x === undefined || x === null ? '-' : Number(x).toFixed(d));
// a car's physics asset: DA_<Name>.uasset directly inside a Data/Vehicles/<folder>/
const cand = [...paks.index.keys()].filter(p => /Data\/Vehicles\/[^/]+\/DA_[^/_]+\.uasset$/.test(p) && !/\/Common\//.test(p)).sort();
let n = 0;
for (const p of cand) {
  let car;
  try { car = decodeAsset(await paks.package(p), schemas, 'CarData'); } catch { continue; }
  const s = car.Suspensions;
  if (!s?.HubFront?.K) continue;
  n++;
  const name = /DA_([^/]+)\.uasset$/.exec(p)[1];
  const hub = h => `spring ${h.K} ring ${f(h.AdjusterRing)} (spring x ring ${f(h.K * (h.AdjusterRing || 0), 0)} N) rod ${f(h.RodLength)} `
    + `rising-rate ${f(h.ProgressiveK, 0)} packer ${f(h.PackerRange)} helper range ${f(h.HelperRange)} camber ${f(h.StaticCamber, 1)} toe ${f(h.ToeOut, 4)}`;
  console.log(`${name}: ${f(car.MassKG, 1)} kg, ${f(s.CgLocation * 100, 1)} % front`);
  console.log('  front', hub(s.HubFront));
  console.log('  rear ', hub(s.HubRear));
  for (const end of ['Front', 'Rear']) {
    const sp = p.replace(/DA_([^/]+)\.uasset$/, `DA_$1_Suspension_${end}.uasset`);
    if (!paks.has(sp)) { console.log(`  ${end.toLowerCase()} suspension asset: not at the usual path`); continue; }
    try {
      const su = decodeAsset(await paks.package(sp), schemas, 'CustomSuspension');
      // EBumpstopType: 0 Custom (also the unwritten default), 1 OnSpring, 2 OnDamper
      console.log(`  ${end.toLowerCase()} stops: bump type ${su.BpUpType ?? 0} gap ${f(su.BpUpDef?.Gap)} m, droop type ${su.BpDnType ?? 0} gap ${f(su.BpDnDef?.Gap)} m`);
    } catch (e) { console.log(`  ${end.toLowerCase()} suspension: ${e.message.slice(0, 70)}`); }
  }
}
console.log(`${n} cars`);
