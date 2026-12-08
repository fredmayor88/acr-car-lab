// The Setups tab runs on data shipped with the site: setups-data/<slug>.game.json, written by
// tools/build_setups_game.mjs from the local install. The page itself never reads game files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, openAsBlob, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const json = p => JSON.parse(readFileSync(p, 'utf8'));
const slugs = readdirSync('setups-data').filter(n => /^[a-z0-9-]+\.json$/.test(n) && n !== 'replay-cars.json').map(n => n.slice(0, -5));

test('every car with setups data ships its game data, for the same game version', () => {
  assert.ok(slugs.length >= 1);
  for (const slug of slugs) {
    const doc = json(`setups-data/${slug}.game.json`);
    assert.equal(doc.slug, slug);
    assert.equal(doc.gameVersion, json(`setups-data/${slug}.json`).gameVersion, slug);
    for (const key of ['mass', 'wheelbase', 'track', 'baseY', 'hub', 'suspension', 'compounds', 'discs']) {
      assert.ok(doc.car[key] !== undefined, `${slug}: ${key}`);
    }
  }
});

test('the stages: every one has a name and a surface, and every stage in a sample save is one of them', () => {
  for (const slug of slugs) {
    const { stages } = json(`setups-data/${slug}.game.json`);
    assert.ok(stages.length >= 10, slug);
    for (const s of stages) assert.ok(s.id && s.name && s.surfaces.length, JSON.stringify(s));
    const ids = new Set(stages.map(s => s.id));
    for (const id of ['MonteCarloS1Bollene', 'SwedenS1Vargasen', 'WalesS4HafrenSouth', 'Saverne', 'LivignoTestTrack01']) {
      assert.ok(ids.has(id), id);
    }
  }
});

test('every disc a setup can pick has its size in the game data', () => {
  for (const slug of slugs) {
    const data = json(`setups-data/${slug}.json`);
    const { car } = json(`setups-data/${slug}.game.json`);
    for (const id of data.params.filter(p => p.suffix === 'Disc').flatMap(p => p.options.map(o => o.id))) {
      assert.ok(car.discs[id]?.diameter > 0, `${slug}: ${id}`);
    }
  }
});

test('replay is offered on all 20 cars, with the name the game gives the car', () => {
  const offered = {
    'lancia-stratos': 'Lancia Stratos HF', 'skoda-fabia-rs-rally2-2022': 'Skoda Fabia RS Rally2',
    'fiat-131-abarth-1976': 'FIAT 131 Abarth', 'mini-cooper-s-1964': 'Mini Cooper S 1275',
    'peugeot-306-ii-maxi-1997': 'Peugeot 306 II Maxi Kit', 'peugeot-208-rally4': 'Peugeot 208 Rally4',
    'lancia-037-evoluzione-2-1984': 'Lancia 037', 'fiat-124-abarth-rally-16v-1974': 'FIAT Abarth 124 Rally',
    'lancia-delta-s4-1986': 'Lancia Delta S4', 'audi-quattro-gr4-1981': 'Audi Quattro Gr4',
    'lancia-delta-integrale-evoluzione-1992': 'Lancia Delta Integrale Evo', 'subaru-impreza-555-s3-1993': 'Subaru Impreza S3',
    'citroen-xsara-wrc-2003': 'Citroen Xsara WRC', 'lancia-delta-s4-evo2-italtecnica-2021': 'Lancia Delta S4',
    'hyundai-i20-rally2-2021': 'Hyundai i20N Rally2', 'peugeot-206-wrc-1999': 'Peugeot 206 WRC',
    'volkswagen-polo-gti-r5-2018': 'VW Polo GTI R5', 'alfa-romeo-gta-1300-junior-1972': 'Alfa_Romeo_GTA',
    'lancia-fulvia-coupe-hf-1970': 'Lancia Fulvia Coupé HF 1.6', 'alpine-a110-1-8-1973': 'Alpine_A110',
  };
  let without = 0;
  for (const slug of slugs) {
    const { car } = json(`setups-data/${slug}.game.json`);
    if (!offered[slug]) { assert.equal(car.replay, undefined, slug); without++; continue; }
    assert.deepEqual(car.replay, { carModel: offered[slug] });
    assert.equal(car.replay.carModel, car.name);
  }
  assert.equal(without, 0);
  // written by the tool that builds the file, from its table
  const tool = readFileSync('tools/build_setups_game.mjs', 'utf8');
  assert.match(tool, /const REPLAY = \{\s*'lancia-stratos': \{ carModel: 'Lancia Stratos HF' \},\s*'skoda-fabia-rs-rally2-2022': \{ carModel: 'Skoda Fabia RS Rally2' \},\s*'fiat-131-abarth-1976': \{ carModel: 'FIAT 131 Abarth' \},\s*'mini-cooper-s-1964': \{ carModel: 'Mini Cooper S 1275' \},\s*'peugeot-306-ii-maxi-1997': \{ carModel: 'Peugeot 306 II Maxi Kit' \},\s*'peugeot-208-rally4': \{ carModel: 'Peugeot 208 Rally4' \},\s*'lancia-037-evoluzione-2-1984': \{ carModel: 'Lancia 037' \},\s*'fiat-124-abarth-rally-16v-1974': \{ carModel: 'FIAT Abarth 124 Rally' \},\s*'lancia-delta-s4-1986': \{ carModel: 'Lancia Delta S4' \},\s*'audi-quattro-gr4-1981': \{ carModel: 'Audi Quattro Gr4' \},\s*'lancia-delta-integrale-evoluzione-1992': \{ carModel: 'Lancia Delta Integrale Evo' \},\s*'subaru-impreza-555-s3-1993': \{ carModel: 'Subaru Impreza S3' \},\s*'citroen-xsara-wrc-2003': \{ carModel: 'Citroen Xsara WRC' \},\s*'lancia-delta-s4-evo2-italtecnica-2021': \{ carModel: 'Lancia Delta S4' \},\s*'hyundai-i20-rally2-2021': \{ carModel: 'Hyundai i20N Rally2' \},\s*'peugeot-206-wrc-1999': \{ carModel: 'Peugeot 206 WRC' \},\s*'volkswagen-polo-gti-r5-2018': \{ carModel: 'VW Polo GTI R5' \},\s*'alfa-romeo-gta-1300-junior-1972': \{ carModel: 'Alfa_Romeo_GTA' \},\s*'lancia-fulvia-coupe-hf-1970': \{ carModel: 'Lancia Fulvia Coupé HF 1\.6' \},\s*'alpine-a110-1-8-1973': \{ carModel: 'Alpine_A110' \},\s*\};/);
});

test('a running weight measured on a recording: the Skoda and the eighteen cars measured after it alone', () => {
  const measured = {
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
    'alpine-a110-1-8-1973': { extraKg: 243.4, frontShare: 0.4069, springExtraN: { rear: 367 }, settleSeconds: 10, contactTrack: { front: 1.364, rear: 1.373 } },
  };
  for (const slug of slugs) {
    const { car } = json(`setups-data/${slug}.game.json`);
    if (measured[slug]) assert.deepEqual(car.running, measured[slug], slug);
    else assert.equal(car.running, undefined, slug);
  }
  const tool = readFileSync('tools/build_setups_game.mjs', 'utf8');
  assert.match(tool, /const RUNNING = \{\s*'skoda-fabia-rs-rally2-2022': \{ extraKg: 322\.8, frontShare: 0\.5557 \},\s*'fiat-131-abarth-1976': \{ extraKg: 268\.4, frontShare: 0\.5199 \},\s*'mini-cooper-s-1964': \{ extraKg: 193\.8, frontShare: 0\.6034 \},\s*'peugeot-306-ii-maxi-1997': \{ extraKg: 290\.0, frontShare: 0\.6279 \},\s*'peugeot-208-rally4': \{ extraKg: 254\.7, frontShare: 0\.5425 \},\s*'lancia-037-evoluzione-2-1984': \{ extraKg: 263\.8, frontShare: 0\.4454 \},\s*'fiat-124-abarth-rally-16v-1974': \{ extraKg: 203\.0, frontShare: 0\.5705 \},\s*'lancia-delta-s4-1986': \{ extraKg: 273\.8, frontShare: 0\.4437 \},\s*'audi-quattro-gr4-1981': \{ extraKg: 289\.3, frontShare: 0\.5983 \},\s*'lancia-delta-integrale-evoluzione-1992': \{ extraKg: 316\.1, frontShare: 0\.6018 \},\s*'subaru-impreza-555-s3-1993': \{ extraKg: 295\.1, frontShare: 0\.5867 \},\s*'citroen-xsara-wrc-2003': \{ extraKg: 288\.6, frontShare: 0\.5604 \},\s*'lancia-delta-s4-evo2-italtecnica-2021': \{ extraKg: 273\.8, frontShare: 0\.4722 \},\s*'hyundai-i20-rally2-2021': \{ extraKg: 316\.9, frontShare: 0\.5510 \},\s*'peugeot-206-wrc-1999': \{ extraKg: 286\.8, frontShare: 0\.5745 \},\s*'volkswagen-polo-gti-r5-2018': \{ extraKg: 314\.1, frontShare: 0\.5686 \},\s*'alfa-romeo-gta-1300-junior-1972': \{ extraKg: 246\.4, frontShare: 0\.5000 \},\s*'lancia-fulvia-coupe-hf-1970': \{ extraKg: 220\.5, frontShare: 0\.6467, springExtraN: \{ front: -47, rear: 90 \}, settleSeconds: 12 \},\s*'alpine-a110-1-8-1973': \{ extraKg: 243\.4, frontShare: 0\.4069, springExtraN: \{ rear: 367 \}, settleSeconds: 10,\s*contactTrack: \{ front: 1\.364, rear: 1\.373 \} \},\s*\};/);
});

test('the page loads the shipped data and has no game-file reader of its own', () => {
  const src = readFileSync('js/setups/page.js', 'utf8');
  assert.match(src, /setups-data\/\$\{slug\}\.game\.json/);
  assert.doesNotMatch(src, /gameData\.js|ooz-wasm|schemas\.json|\.utoc|pakchunk/);
});

const PAKS = 'C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks';
test('the shipped game data is what the reader gets from the installed game', { skip: !existsSync(PAKS) && 'needs the game install' }, async () => {
  const { decompress } = await import('../vendor/ooz-wasm/index.js');
  const { Paks, loadCar, loadStages } = await import('../js/game/gameData.js');
  const schemas = json('js/game/schemas.json');
  const paks = new Paks({ names: async () => readdirSync(PAKS), file: async n => openAsBlob(join(PAKS, n)) }, decompress);
  for (const slug of slugs) {
    const data = json(`setups-data/${slug}.json`);
    const discs = data.params.filter(p => p.suffix === 'Disc').flatMap(p => p.options.map(o => o.id));
    const car = await loadCar(paks, schemas, { asset: data.asset, wheelsSet: data.wheelsSet, discs });
    // through JSON, as the file holds it: undefined fields drop out the same way. `replay` is the
    // tool's own switch and `running` what a recording measured, neither read from the game (the
    // tests above)
    const { replay, running, ...shipped } = json(`setups-data/${slug}.game.json`).car;
    assert.deepEqual(shipped, JSON.parse(JSON.stringify(car)),
      `${slug}: the install differs from the shipped data; run node tools/build_setups_game.mjs`);
    assert.deepEqual(json(`setups-data/${slug}.game.json`).stages, await loadStages(paks, schemas), `${slug}: stages`);
  }
});

test('drive round 77: setups-data/replay-cars.json holds every carModel of the REPLAY table with the pages that take it', () => {
  const raw = readFileSync('setups-data/replay-cars.json', 'utf8');
  assert.ok(raw.endsWith('}\n') && !raw.includes('\r'), 'LF, a final newline');
  const index = JSON.parse(raw);
  const keys = Object.keys(index);
  assert.deepEqual(keys, [...keys].sort(), 'keys sorted');
  const cars = json('data/index.json').cars;
  const expected = {};
  for (const { slug, name } of cars) {
    const file = `setups-data/${slug}.game.json`;
    if (!existsSync(file)) continue;
    const replay = json(file).car.replay;
    if (replay) (expected[replay.carModel] ??= []).push({ slug, name });
  }
  assert.deepEqual(index, expected);
  assert.equal(index['Lancia Delta S4'].length, 2);
  assert.deepEqual(index['Lancia Delta S4'].map(c => c.slug), ['lancia-delta-s4-1986', 'lancia-delta-s4-evo2-italtecnica-2021']);
  assert.ok(Object.keys(index).length >= 19);
});

test('drive round 77: the tool writes the index before it needs the game, and the car list leaves it out', () => {
  const tool = readFileSync('tools/build_setups_game.mjs', 'utf8');
  assert.ok(tool.includes('replay-cars.json'));
  assert.ok(tool.indexOf('replay-cars.json') < tool.indexOf('No game install at'), 'before the game folder is looked for');
  assert.ok(tool.includes("'--replay-cars'"), 'a flag that writes the index alone');
  assert.ok(!slugs.includes('replay-cars'));
});

test('drive round 77: --replay-cars rewrites the index alone, with no game install and no game file touched', () => {
  const before = readFileSync('setups-data/replay-cars.json', 'utf8');
  const gameFiles = readdirSync('setups-data').filter(n => n.endsWith('.game.json'));
  const stamps = gameFiles.map(n => statSync(`setups-data/${n}`).mtimeMs);
  const r = spawnSync(process.execPath, ['tools/build_setups_game.mjs', '--replay-cars', '--paks', 'no-such-folder'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync('setups-data/replay-cars.json', 'utf8'), before);
  assert.deepEqual(gameFiles.map(n => statSync(`setups-data/${n}`).mtimeMs), stamps);
  // a run for cars still needs the game
  const need = spawnSync(process.execPath, ['tools/build_setups_game.mjs', '--paks', 'no-such-folder'], { encoding: 'utf8' });
  assert.notEqual(need.status, 0);
  assert.match(need.stderr, /No game install at no-such-folder/);
  assert.equal(readFileSync('setups-data/replay-cars.json', 'utf8'), before);
});
