// The save file reader and writer. The round-trip checks run on the local save when there is
// one (read only: nothing is written to it). The rest needs no game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { addSetup, dateToTicks, fromSave, listSetups, parseSave, serializeSave, ticksToDate,
  toSave, valuesFromSave } from '../js/setups/savefile.js';
import { problems } from '../js/setups/model.js';

const DIR = join(process.env.LOCALAPPDATA || '', 'acr/Saved/SaveGames');
const SAVE = join(DIR, 'CarSetupsDataSaveSlot.sav');
const have = existsSync(SAVE);
const data = JSON.parse(readFileSync('setups-data/lancia-stratos.json', 'utf8'));
const P = id => data.params.find(p => p.id === id);
const saves = () => [SAVE, ...(existsSync(join(DIR, 'Backups'))
  ? readdirSync(join(DIR, 'Backups')).map(f => join(DIR, 'Backups', f)) : [])];

test('every local save reads and writes back byte for byte', { skip: !have && 'no local save' }, () => {
  for (const f of saves()) {
    const u8 = new Uint8Array(readFileSync(f));
    assert.deepEqual(serializeSave(parseSave(u8)), u8, f);
  }
});

test('the Stratos setups in the local save are legal for the Stratos', { skip: !have && 'no local save' }, () => {
  const all = listSetups(parseSave(new Uint8Array(readFileSync(SAVE))));
  const mine = all.filter(s => s.car === 'LanciaStratosHF' && s.version.startsWith('0.7'));
  assert.ok(mine.length > 0);
  for (const s of mine) {
    const v = valuesFromSave(data.params, s.raw);
    assert.deepEqual(problems(data.params, v), [], s.name);
  }
});

test('adding a setup changes nothing else in the file', { skip: !have && 'no local save' }, () => {
  const u8 = new Uint8Array(readFileSync(SAVE));
  const save = parseSave(u8);
  const before = listSetups(save);
  const tarmac = data.setups.find(s => s.surface === 'Tarmac').values;
  const next = addSetup(save, data.params, { ...tarmac, 'Wheels.Front.Toe': 0.0003 },
    { name: 'car lab test', track: 'Saverne', surface: 'Tarmac', carId: 'LanciaStratosHF', version: '0.7.0.109370' },
    new Date('2026-11-28T12:00:00Z'));
  const bytes = serializeSave(next);
  const after = listSetups(parseSave(bytes));
  assert.equal(after.length, before.length + 1);
  // every setup that was there is still there, unchanged
  const key = s => JSON.stringify([s.car, s.name, s.time.getTime(), s.raw]);
  assert.deepEqual(after.filter(s => s.name !== 'car lab test').map(key), before.map(key));
  const added = after.find(s => s.name === 'car lab test');
  assert.equal(added.raw['Wheels.FrontLeft.Toe'], '0.000300');
  assert.equal(added.raw['Wheels.FrontRight.Toe'], '0.000300');
  assert.equal(added.raw['Brakes.FrontLeft.Disc'], `(Discs:${tarmac['Brakes.Front.Disc']})`);
  assert.equal(added.time.toISOString(), '2026-11-28T12:00:00.000Z');
  assert.ok('Wheels.Steering.FFBPlayerMultiplier' in added.raw);
  // the original bytes are a prefix-preserving edit: the header is untouched
  assert.deepEqual(bytes.slice(0, save.head.length), save.head);
});

test('values convert to the game\'s strings and back', () => {
  assert.equal(toSave(P('Suspensions.Front.AdjusterRing'), 0.057), '0.057000');
  assert.equal(toSave(P('Differentials.Rear.LSDFrictionPlates'), 3), '3');
  assert.equal(toSave(P('Differentials.Rear.LSDRamps'), '50_65'), '(LSDRampAngles:50_65)');
  assert.equal(fromSave(P('Differentials.Rear.LSDRamps'), '(LSDRampAngles:50_65)'), '50_65');
  assert.equal(fromSave(P('Suspensions.Front.AdjusterRing'), '0.057000'), 0.057);
});

test('FDateTime ticks round-trip', () => {
  const d = new Date('2026-11-24T21:22:00Z');
  assert.equal(ticksToDate(dateToTicks(d)).getTime(), d.getTime());
});
