// The Setups tab runs on data shipped with the site: setups-data/<slug>.game.json, written by
// tools/build_setups_game.mjs from the local install. The page itself never reads game files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, openAsBlob, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const json = p => JSON.parse(readFileSync(p, 'utf8'));
const slugs = readdirSync('setups-data').filter(n => /^[a-z0-9-]+\.json$/.test(n)).map(n => n.slice(0, -5));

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

test('replay is offered on the Stratos alone, with the name the game gives the car', () => {
  for (const slug of slugs) {
    const { car } = json(`setups-data/${slug}.game.json`);
    if (slug !== 'lancia-stratos') { assert.equal(car.replay, undefined, slug); continue; }
    assert.deepEqual(car.replay, { carModel: 'Lancia Stratos HF' });
    assert.equal(car.replay.carModel, car.name);
  }
  // written by the tool that builds the file, from its table
  const tool = readFileSync('tools/build_setups_game.mjs', 'utf8');
  assert.match(tool, /const REPLAY = \{ 'lancia-stratos': \{ carModel: 'Lancia Stratos HF' \} \};/);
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
    // tool's own switch, not read from the game (the test above)
    const { replay, ...shipped } = json(`setups-data/${slug}.game.json`).car;
    assert.deepEqual(shipped, JSON.parse(JSON.stringify(car)),
      `${slug}: the install differs from the shipped data; run node tools/build_setups_game.mjs`);
    assert.deepEqual(json(`setups-data/${slug}.game.json`).stages, await loadStages(paks, schemas), `${slug}: stages`);
  }
});
