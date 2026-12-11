// The save file reader and writer. The round-trip checks run on the local save when there is
// one (read only: nothing is written to it). The rest needs no game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { addSetup, dateToTicks, fromSave, listSetups, parseSave, serializeSave, setupSurface, ticksToDate,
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

// ---- drive round 130: a saved setup that names no surface takes its stage's surface (read only)

/** A hand-made save: one car, setups [{ name, track, surfaces }] with one value each. */
function handSave(setups) {
  const mark = 'CarSetupsSaveGameData';
  const head = new Uint8Array(4 + mark.length + 1);
  new DataView(head.buffer).setInt32(0, mark.length + 1, true);
  head.set(new TextEncoder().encode(mark), 4);
  return serializeSave({ head, version: 3, cars: [{ id: 'LanciaStratosHF', setups: setups.map((s, i) => ({
    flags: 2, marker: 255, one: 1, name: s.name, author: 'a', ticks: dateToTicks(new Date(Date.UTC(2026, 11, 1 + i))),
    version: '0.7.0.1', car: 'LanciaStratosHF', track: s.track, surfaces: s.surfaces, weathers: [], extra: [],
    params: [['Wheels.Front.Toe', '0.000000']] })) }] });
}

test('setupSurface: the save\'s own surface, else the first of its stage\'s, else none', () => {
  const stages = [{ id: 'Hafren', surfaces: ['Gravel'] }, { id: 'Ice', surfaces: ['Gravel', 'Snow'] }, { id: 'Bare', surfaces: [] }];
  assert.equal(setupSurface({ surface: null, track: 'Hafren' }, stages), 'Gravel');
  assert.equal(setupSurface({ surface: 'Tarmac', track: 'Hafren' }, stages), 'Tarmac');
  assert.equal(setupSurface({ surface: null, track: 'Ice' }, stages), 'Gravel');
  assert.equal(setupSurface({ surface: null, track: 'Nowhere' }, stages), null);
  assert.equal(setupSurface({ surface: null, track: 'Bare' }, stages), null);
  assert.equal(setupSurface({ surface: null, track: 'Hafren' }, undefined), null);
  // from a hand-made save, as the page reads it
  const list = listSetups(parseSave(handSave([{ name: 'a', track: 'Hafren', surfaces: [] }, { name: 'b', track: 'Hafren', surfaces: ['Tarmac'] }])));
  assert.deepEqual(list.map(s => setupSurface(s, stages)), ['Gravel', 'Tarmac']);
});

test('a save with setups without a surface reads and writes back byte for byte', () => {
  const bytes = handSave([{ name: 'a', track: 'Hafren', surfaces: [] }, { name: 'b', track: 'Ice', surfaces: ['Snow'] }]);
  const save = parseSave(bytes);
  assert.deepEqual(serializeSave(save), bytes);
  // reading the surface the page's way changes nothing in what is written
  listSetups(save).forEach(s => setupSurface(s, [{ id: 'Hafren', surfaces: ['Gravel'] }]));
  assert.deepEqual(serializeSave(save), bytes);
  assert.deepEqual(save.cars[0].setups[0].surfaces, []);
});
