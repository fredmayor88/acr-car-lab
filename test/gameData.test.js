// Runs the in-browser game reader on the local install, when there is one, and checks it against
// the Python decode of the same files (research/game-files/stratos/). Skipped without the game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, openAsBlob } from 'node:fs';
import { join } from 'node:path';

const PAKS = 'C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks';
const have = existsSync(PAKS) && existsSync('research/game-files/stratos/car.json');
const json = p => JSON.parse(readFileSync(p, 'utf8'));

test('the browser reader decodes the Stratos exactly as the Python tools do', { skip: !have && 'needs the game install and the local research decode' }, async () => {
  const { decompress } = await import('../vendor/ooz-wasm/index.js');
  const { Paks, loadCar } = await import('../js/game/gameData.js');
  const schemas = json('js/game/schemas.json');
  const data = json('setups-data/lancia-stratos.json');
  const source = { names: async () => readdirSync(PAKS), file: async n => openAsBlob(join(PAKS, n)) };
  const car = await loadCar(new Paks(source, decompress), schemas, { asset: data.asset, wheelsSet: data.wheelsSet });

  const py = json('research/game-files/stratos/car.json');
  assert.equal(car.name, 'Lancia Stratos HF');
  assert.equal(car.mass, py.MassKG);
  assert.equal(car.wheelbase, py.Suspensions.Wheelbase);
  assert.deepEqual(car.hub.front, py.Suspensions.HubFront);
  // the decode, less the bump stops the reader resolves on top of it
  const plain = susp => {
    const c = structuredClone(susp);
    delete c.BpUpDef.stop; delete c.BpDnDef.stop; delete c.asset;
    return c;
  };
  assert.deepEqual(plain(car.suspension.front), json('research/game-files/stratos/suspension_front.json'));
  assert.deepEqual(plain(car.suspension.rear), json('research/game-files/stratos/suspension_rear.json'));
  assert.equal(car.suspension.front.BpUpDef.stop.asset, 'DA_Bumpstop_17');
  assert.equal(car.suspension.rear.BpUpDef.stop.asset, 'DA_Bumpstop_18');
  assert.equal(car.suspension.front.BpDnDef.stop.asset, 'DA_Bumpstop_08');
  assert.equal(Math.round(car.suspension.front.BpUpDef.stop.Length * 1000), 30);
  assert.equal(car.compounds.TarmacSoft.rear.tyre.code, '315/35R15');
  assert.equal(Math.round(car.compounds.TarmacSoft.rear.tyre.width * 1000), 315);
  assert.equal(Math.round(car.compounds.GravelSoft.front.tyre.width * 1000), 175);
  assert.equal(Math.round(car.discs['Girling_271mm_Type1_271x22_Planar_5x108_GirlingDisc00'].diameter * 1000), 271);
});

test('sizes spelt in part ids and tyre codes, for values the game files leave at the default', async () => {
  const { discSize, tyreSize } = await import('../js/game/gameData.js');
  assert.deepEqual(discSize('Girling_271mm_Type2_271x20_Planar_5x108_GirlingDisc01'), { diameter: 0.271, thickness: 0.02 });
  assert.deepEqual(discSize('ATE_240109-01011_267x9dot5_4x108_ATEDisc00'), { diameter: 0.267, thickness: 0.0095 });
  const t = tyreSize('195/60R14');
  assert.equal(t.width, 0.195);
  assert.equal(Math.round(t.radius * 1000), 295);
});
