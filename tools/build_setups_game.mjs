// The Setups tab's car data, read from the local game install: setups-data/<slug>.game.json.
//
// The same reader the page used to run in the player's browser (js/game/, Oodle through
// vendor/ooz-wasm), run once here instead, so the page needs no game files at all: mass,
// wheelbase, track, the hub data, the suspension hardpoints with their bump stops, and for every
// tyre type the tyre, rim and default disc, plus the size of every disc option; and the stages a
// setup can be saved for, with their names and surfaces (the save dialog's lists).
//
// Run after tools/build_setups_data.py (it reads that car's assets and disc options), on a machine
// with the game installed:
//
//   node tools/build_setups_game.mjs [slug ...] [--paks <Paks folder>]
//   node tools/build_setups_game.mjs --replay-cars
//
// With no slug, every car in setups-data/. Every run first writes setups-data/replay-cars.json (below), which
// needs neither the game nor a slug; `--replay-cars` writes only that file and stops, on a machine without the game.
import { existsSync, openAsBlob, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url);
const args = process.argv.slice(2);
const at = args.indexOf('--paks');
const PAKS = at >= 0 ? args.splice(at, 2)[1]
  : 'C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks';
const onlyIndex = args.includes('--replay-cars');

// The cars whose page offers the replay of a recorded drive, with the car's name as the game's
// recordings give it (`carModel`). Not read from the game: switched on per car once a recording of
// it has confirmed the page's model. The two Lancia Delta S4s share one `carModel`: the game sends
// the same name for both, so each page accepts a drive of either car.
const REPLAY = {
  'lancia-stratos': { carModel: 'Lancia Stratos HF' },
  'skoda-fabia-rs-rally2-2022': { carModel: 'Skoda Fabia RS Rally2' },
  'fiat-131-abarth-1976': { carModel: 'FIAT 131 Abarth' },
  'mini-cooper-s-1964': { carModel: 'Mini Cooper S 1275' },
  'peugeot-306-ii-maxi-1997': { carModel: 'Peugeot 306 II Maxi Kit' },
  'peugeot-208-rally4': { carModel: 'Peugeot 208 Rally4' },
  'lancia-037-evoluzione-2-1984': { carModel: 'Lancia 037' },
  'fiat-124-abarth-rally-16v-1974': { carModel: 'FIAT Abarth 124 Rally' },
  'lancia-delta-s4-1986': { carModel: 'Lancia Delta S4' },
  'audi-quattro-gr4-1981': { carModel: 'Audi Quattro Gr4' },
  'lancia-delta-integrale-evoluzione-1992': { carModel: 'Lancia Delta Integrale Evo' },
  'subaru-impreza-555-s3-1993': { carModel: 'Subaru Impreza S3' },
  'citroen-xsara-wrc-2003': { carModel: 'Citroen Xsara WRC' },
  'lancia-delta-s4-evo2-italtecnica-2021': { carModel: 'Lancia Delta S4' },
  'hyundai-i20-rally2-2021': { carModel: 'Hyundai i20N Rally2' },
  'peugeot-206-wrc-1999': { carModel: 'Peugeot 206 WRC' },
  'volkswagen-polo-gti-r5-2018': { carModel: 'VW Polo GTI R5' },
  'alfa-romeo-gta-1300-junior-1972': { carModel: 'Alfa_Romeo_GTA' },
  'lancia-fulvia-coupe-hf-1970': { carModel: 'Lancia Fulvia Coupé HF 1.6' },
  'alpine-a110-1-8-1973': { carModel: 'Alpine_A110' },
};

// What a recording of the running game measured about a car, written into it as `car.running`:
// `extraKg`, what the running car weighs over its data mass and its stored fuel; `frontShare`, the
// front axle's share of the sprung weight. Not read from the game. A car without an entry is taken
// to carry CREW_KG (js/setups/derived.js) and to split by its data's centre of gravity.
// The Skoda: the recorded wheel loads at six standstills on two surfaces (2026-12-08), less the
// hubs, over the cosine of the slope: 3348.7 N on each front spring and 2677.3 N on each rear one.
// The Fiat 131 Abarth and the Mini Cooper S: the same, from one standstill each on an Alsace
// tarmac stage (2026-12-08), on each car's untouched `Tarmac · Balanced` setup.
// The Peugeot 306 Maxi, the Peugeot 208 Rally4, the Lancia 037 and the Fiat 124 Abarth: the same
// recording date, one standstill each, the last two seconds of it, once the car had settled.
// The Lancia Delta S4, the Audi Quattro, the Lancia Delta Integrale, the Subaru Impreza and the
// Citroën Xsara WRC: the same again, on the same recording date, each on its untouched Tarmac default.
// The Lancia Delta S4 Evo2, the Hyundai i20 Rally2, the Peugeot 206 WRC and the VW Polo R5: the same
// again, on the same recording date, each on its untouched Tarmac default.
// The Alfa Romeo GTA: the same again (2026-12-08, its untouched Tarmac default). Its rear is a live
// axle, whose own body (50 kg) rides on the wheels: its `frontShare` is the front axle's share of the
// weight on the springs, the hubs and half that axle a side taken off (derived.js unsprungKg). With
// these numbers the page's rest is within 0.9 mm (front) and 0.4 mm (rear) of the recorded springs,
// so it needs no measured springExtra.
// The Lancia Fulvia: its second drive (2026-12-08, its untouched Tarmac default, an Alsace stage),
// standing 35 seconds. Its rear is a live axle too (30 kg), so `frontShare` means the same as on the
// Alfa. Two more keys, both measured on that standstill:
// - `springExtraN`: the force at the wheel (N, a side) that an axle's springs hold at rest more (+) or
//   less (-) than the weight on them, the hubs and half the live axle taken off. Measured as the
//   wheel force the page's own model needs for the recorded mean spring compression of the axle,
//   less that weight, over the last two seconds before the car moves. Front -47 N (the springs are
//   compressed 1.8 mm less than that weight explains), rear +90 N (4.9 mm more). It is a measured
//   difference, not a part: the page does not know what in the game makes it.
// - `settleSeconds`: how long the car takes to come to rest after the stage starts: the time after
//   which each axle's mean spring compression, averaged over a second, stays within 0.5 mm of the
//   settled rest (the second drive: from 10.6 s, so the second from 10.6 to 11.6 s; within 0.1 mm
//   from about 20 s): 12 s. A shorter standstill gets no verdict.
// The Alpine A110: the same (2026-12-08, its untouched Tarmac default, an Alsace stage, standing 28
// seconds). Its rear springs (swing axles) hold 367 N a side more than the weight on them (their
// compression is 5.8 mm more than that weight explains), measured as on the Fulvia; its front
// fits within 0.2 mm and has none. Its `settleSeconds`, 10, is the stricter reading: each axle's
// mean compression, averaged over a second, stays within 0.1 mm of the settled rest from 9.6 s
// (within 0.5 mm, the Fulvia's rule, from about 6 s). One more key:
// - `contactTrack`: how far apart (m) the recorded contact points of an axle's two wheels are, where
//   the replay puts their wheel centres in place of the data's track. On the Alpine they are 88 mm
//   (front) and 118 mm (rear) wider than its data's track (1.276 and 1.255 m): the median over the
//   drive's records with load on both wheels, 1.364 and 1.373 m (1.368 and 1.373 standing). The page
//   does not know what in the game puts them there; the rest of the page keeps the data's track.
const RUNNING = {
  'skoda-fabia-rs-rally2-2022': { extraKg: 322.8, frontShare: 0.5557 },
  'fiat-131-abarth-1976': { extraKg: 268.4, frontShare: 0.5199 },
  'mini-cooper-s-1964': { extraKg: 193.8, frontShare: 0.6034 },
  'peugeot-306-ii-maxi-1997': { extraKg: 290.0, frontShare: 0.6279 },
  'peugeot-208-rally4': { extraKg: 254.7, frontShare: 0.5425 },
  'lancia-037-evoluzione-2-1984': { extraKg: 263.8, frontShare: 0.4454 },
  'fiat-124-abarth-rally-16v-1974': { extraKg: 203.0, frontShare: 0.5705 },
  'lancia-delta-s4-1986': { extraKg: 273.8, frontShare: 0.4437 },
  'audi-quattro-gr4-1981': { extraKg: 289.3, frontShare: 0.5983 },
  'lancia-delta-integrale-evoluzione-1992': { extraKg: 316.1, frontShare: 0.6018 },
  'subaru-impreza-555-s3-1993': { extraKg: 295.1, frontShare: 0.5867 },
  'citroen-xsara-wrc-2003': { extraKg: 288.6, frontShare: 0.5604 },
  'lancia-delta-s4-evo2-italtecnica-2021': { extraKg: 273.8, frontShare: 0.4722 },
  'hyundai-i20-rally2-2021': { extraKg: 316.9, frontShare: 0.5510 },
  'peugeot-206-wrc-1999': { extraKg: 286.8, frontShare: 0.5745 },
  'volkswagen-polo-gti-r5-2018': { extraKg: 314.1, frontShare: 0.5686 },
  'alfa-romeo-gta-1300-junior-1972': { extraKg: 246.4, frontShare: 0.5000 },
  'lancia-fulvia-coupe-hf-1970': { extraKg: 220.5, frontShare: 0.6467, springExtraN: { front: -47, rear: 90 }, settleSeconds: 12 },
  'alpine-a110-1-8-1973': { extraKg: 243.4, frontShare: 0.4069, springExtraN: { rear: 367 }, settleSeconds: 10,
    contactTrack: { front: 1.364, rear: 1.373 } },
};

const read = p => JSON.parse(readFileSync(new URL(p, ROOT), 'utf8'));

// setups-data/replay-cars.json: for every `carModel` of REPLAY, the pages that take it (slug, and the site's name for
// the car from data/index.json), in that file's order; keys sorted. The page reads it to point a drive of another car to
// that car's page. It depends on REPLAY and data/index.json only, so it is written on every run before the game is
// looked for, and a run for it changes no <slug>.game.json.
const replayCars = {};
for (const { slug, name } of read('data/index.json').cars) {
  if (REPLAY[slug]) (replayCars[REPLAY[slug].carModel] ??= []).push({ slug, name });
}
writeFileSync(new URL('setups-data/replay-cars.json', ROOT),
  JSON.stringify(Object.fromEntries(Object.keys(replayCars).sort().map(k => [k, replayCars[k]])), null, 1) + '\n');
console.log(`setups-data/replay-cars.json: ${Object.keys(replayCars).length} carModels`);
if (onlyIndex) process.exit(0);

if (!existsSync(PAKS)) throw new Error(`No game install at ${PAKS}: pass --paks <the Paks folder>`);
const slugs = args.length ? args
  : readdirSync(new URL('setups-data/', ROOT)).filter(n => /^[a-z0-9-]+\.json$/.test(n) && n !== 'replay-cars.json').map(n => n.slice(0, -5));

const { decompress } = await import('../vendor/ooz-wasm/index.js');
const { Paks, loadCar, loadStages } = await import('../js/game/gameData.js');
const schemas = read('js/game/schemas.json');
const source = { names: async () => readdirSync(PAKS), file: async n => openAsBlob(join(PAKS, n)) };
const paks = new Paks(source, decompress);
const stages = await loadStages(paks, schemas);

for (const slug of slugs) {
  const data = read(`setups-data/${slug}.json`);
  // every disc a setup can pick, so the page can size whichever one is chosen
  const discs = data.params.filter(p => p.suffix === 'Disc').flatMap(p => p.options.map(o => o.id));
  const car = await loadCar(paks, schemas, { asset: data.asset, wheelsSet: data.wheelsSet, discs });
  if (RUNNING[slug]) car.running = RUNNING[slug];
  if (REPLAY[slug]) car.replay = REPLAY[slug];
  // the game version is the one build_setups_data.py read from this same install
  const doc = { slug, gameVersion: data.gameVersion, car, stages };
  writeFileSync(new URL(`setups-data/${slug}.game.json`, ROOT), JSON.stringify(doc, null, 1) + '\n');
  console.log(`${slug}: ${car.name}, ${Object.keys(car.compounds).length} tyre types, ${Object.keys(car.discs).length} discs, ${stages.length} stages`);
}
