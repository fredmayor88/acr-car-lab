// The setup a drive file holds, on the Setups page (js/setups/drivesetup.js): made into a setup of the page, and
// which setup opening the file puts on screen. With real car data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { driveSetupChoice, driveSetupKey, driveSetupOwn } from '../js/setups/drivesetup.js';
import { settle } from '../js/setups/model.js';

const load = slug => JSON.parse(readFileSync(new URL(`../setups-data/${slug}.json`, import.meta.url), 'utf8'));

/** What the page hands over (page.js paramsFor, compoundFor, the surfaces of the defaults and of the stages). */
function carOf(data, stageSurfaces = ['Tarmac', 'Gravel', 'Snow']) {
  const paramsFor = surface => data.params.map(p => (p.bySurface?.[surface ?? ''] ? { ...p, ...p.bySurface[surface ?? ''] } : p));
  return {
    params: data.params, setups: data.setups, compounds: data.compounds,
    surfaces: [...new Set([...data.setups.map(d => d.surface), ...stageSurfaces])],
    paramsFor, compoundFor: surface => data.defaultCompound[surface] ?? (surface === 'Snow' ? 'FullSnow' : data.compounds[0].id),
  };
}

const stratos = load('lancia-stratos');
const car = carOf(stratos);
const gravel = stratos.setups.find(d => d.surface === 'Gravel');
const tarmac = stratos.setups.find(d => d.surface === 'Tarmac');
// the page's list: the defaults as setupOf gives them, then an own setup
const mineValues = settle(car.paramsFor('Gravel'), { ...gravel.values, 'Suspensions.Front.SpringStiffness': 50000 });
const list = [
  ...stratos.setups.map(d => ({ src: { kind: 'default', key: d.name }, name: d.name, surface: d.surface, values: { ...d.values } })),
  { src: { kind: 'save', key: '1765000000000Loose' }, name: 'Loose', surface: 'Gravel', values: mineValues },
];
const file = (over = {}) => ({ name: gravel.name, surface: 'Gravel', values: { ...gravel.values }, compound: 'GravelHard', ...over });

test('the same name, surface and values as a game default: that default, with the file\'s tyres', () => {
  assert.deepEqual(driveSetupChoice(file(), car, list), { src: { kind: 'default', key: gravel.name }, compound: 'GravelHard' });
  assert.deepEqual(driveSetupChoice(file({ name: tarmac.name, surface: 'Tarmac', values: { ...tarmac.values }, compound: 'TarmacSoft' }), car, list),
    { src: { kind: 'default', key: tarmac.name }, compound: 'TarmacSoft' });
});

test('the same as an own setup of the list: that setup', () => {
  assert.deepEqual(driveSetupChoice(file({ name: 'Loose', values: { ...mineValues } }), car, list),
    { src: { kind: 'save', key: '1765000000000Loose' }, compound: 'GravelHard' });
});

test('a difference in one value: the file\'s own setup, of kind drive, with base values the page can show', () => {
  const values = { ...gravel.values, 'Suspensions.Front.SpringStiffness': 57500 };
  const c = driveSetupChoice(file({ values }), car, list);
  assert.equal(c.src.kind, 'drive');
  assert.equal(c.src.key, c.entry.key);
  assert.equal(c.compound, 'GravelHard');
  assert.deepEqual(c.entry, { key: c.entry.key, name: gravel.name, surface: 'Gravel', values: settle(car.paramsFor('Gravel'), values), compound: 'GravelHard' });
  // the name alone or the surface alone is not enough either
  assert.equal(driveSetupChoice(file({ name: 'Gravel · Balanced (2)' }), car, list).src.kind, 'drive');
  assert.equal(driveSetupChoice(file({ name: 'Loose', values: { ...mineValues, 'Dampers.Front.SlowBump': 3000 } }), car, list).src.kind, 'drive');
});

test('a file\'s setup with a surface the car does not have: none', () => {
  for (const surface of ['Moon', '', 'gravel']) assert.equal(driveSetupChoice(file({ surface }), car, list), null, surface);
  assert.equal(driveSetupChoice(null, car, list), null);
  assert.equal(driveSetupOwn(file({ surface: 'Moon' }), car), null);
  // a surface of the stages with no default of its own: over the first default, as an own setup from the save file is
  const snow = driveSetupOwn(file({ surface: 'Snow', compound: 'Nope' }), car);
  assert.equal(snow.surface, 'Snow');
  assert.equal(snow.compound, 'FullSnow', 'no such tyres: the surface\'s own');
  const onlyDefaults = carOf(stratos, []);
  assert.equal(driveSetupOwn(file({ surface: 'Snow' }), onlyDefaults), null);
});

test('settled as an own setup: unknown ids dropped, missing ones and wrong types take the default\'s, options made legal', () => {
  const values = { ...gravel.values, 'Not.A.Setting': 5, 'Suspensions.Front.SpringStiffness': 'soft', 'Gearbox.GearboxMain.GearsSet': 3 };
  delete values['Dampers.Front.SlowBump'];
  // a disc whose calipers do not include the one in the file: the caliper becomes a legal one
  values['Brakes.Front.Disc'] = 'APLockheed_CP4448-81_267x28_Baffled_5x108_APLockheedDisc00';
  const own = driveSetupOwn(file({ values }), car);
  assert.ok(!('Not.A.Setting' in own.values));
  assert.equal(own.values['Dampers.Front.SlowBump'], gravel.values['Dampers.Front.SlowBump']);
  assert.equal(own.values['Suspensions.Front.SpringStiffness'], gravel.values['Suspensions.Front.SpringStiffness']);
  assert.equal(own.values['Gearbox.GearboxMain.GearsSet'], gravel.values['Gearbox.GearboxMain.GearsSet']);
  assert.equal(own.values['Brakes.Front.Caliper'], 'APLockheed_CP2279_4x44.5_APLockheedCaliper02');
  assert.equal(own.compound, 'GravelHard');
  // the same values once settled: the list setup (the file held an illegal caliper, settled the same way)
  const legal = { ...gravel.values, 'Brakes.Front.Disc': values['Brakes.Front.Disc'] };
  const mine = { src: { kind: 'save', key: 'k' }, name: 'Disc', surface: 'Gravel', values: settle(car.paramsFor('Gravel'), legal) };
  assert.deepEqual(driveSetupChoice(file({ name: 'Disc', values: legal }), car, [mine]).src, { kind: 'save', key: 'k' });
});

test('a surface\'s own ranges are the ones used (a car with gravel springs of their own)', () => {
  const i20 = load('hyundai-i20-rally2-2021'), c = carOf(i20);
  const g = i20.setups.find(d => d.surface === 'Gravel');
  const own = driveSetupOwn({ name: 'x', surface: 'Gravel', values: { ...g.values }, compound: 'GravelSoft' }, c);
  assert.deepEqual(own.values, settle(c.paramsFor('Gravel'), { ...g.values }));
});

test('the key: the same for the same setup, another for any difference, whatever the order of the values', () => {
  const a = { name: 'n', surface: 'Gravel', compound: 'GravelSoft', values: { x: 1, y: 'b' } };
  assert.equal(driveSetupKey(a), driveSetupKey({ ...a, values: { y: 'b', x: 1 } }));
  for (const b of [{ ...a, name: 'm' }, { ...a, surface: 'Tarmac' }, { ...a, compound: 'GravelHard' }, { ...a, values: { x: 2, y: 'b' } }, { ...a, values: { x: 1 } }]) {
    assert.notEqual(driveSetupKey(a), driveSetupKey(b));
  }
  assert.equal(driveSetupOwn(file(), car).key, driveSetupOwn(file(), car).key);
});

// ------------------------------------------------------------------ fix 1: a file's values held to the car's ranges

const valuesOf = over => driveSetupOwn(file({ values: { ...gravel.values, ...over } }), car).values;

test('fix 1: a value the page would not accept is dropped and takes the default\'s: far out of range, an unknown option', () => {
  const v = valuesOf({ 'Wheels.Front.TyrePressure': -1e6, 'Suspensions.Front.SpringStiffness': 1e308, 'Gearbox.GearboxMain.GearsSet': 'NoSuchSet',
    'Brakes.Front.Caliper': 'NoSuchCaliper' });
  for (const id of ['Wheels.Front.TyrePressure', 'Suspensions.Front.SpringStiffness', 'Gearbox.GearboxMain.GearsSet', 'Brakes.Front.Caliper']) {
    assert.equal(v[id], gravel.values[id], id);
  }
});

test('fix 1: just outside either end of a range is dropped, on the end is kept', () => {
  const S = 'Suspensions.Front.SpringStiffness', P = 'Wheels.Front.TyrePressure';
  assert.equal(valuesOf({ [S]: 35000 - 1 })[S], gravel.values[S]);
  assert.equal(valuesOf({ [S]: 80000 + 1 })[S], gravel.values[S]);
  assert.equal(valuesOf({ [S]: 35000 })[S], 35000);
  assert.equal(valuesOf({ [S]: 80000 })[S], 80000);
  assert.equal(valuesOf({ [P]: 9.999 })[P], gravel.values[P]);
  assert.equal(valuesOf({ [P]: 40.001 })[P], gravel.values[P]);
  assert.equal(valuesOf({ [P]: 10 })[P], 10);
  assert.equal(valuesOf({ [P]: 40 })[P], 40);
  // a whole-number setting with a fraction: refused, as typed
  const L = 'Differentials.Rear.LSDFrictionPlates';
  assert.equal(valuesOf({ [L]: 2.5 })[L], gravel.values[L]);
  assert.equal(valuesOf({ [L]: 4 })[L], 4);
});

test('fix 1: a value between two steps goes to the nearest step, as a typed one does (model.js check)', () => {
  const S = 'Suspensions.Front.SpringStiffness';
  assert.equal(valuesOf({ [S]: 36000 })[S], 35000);
  assert.equal(valuesOf({ [S]: 40000 })[S], 42500);
  assert.equal(valuesOf({ 'Wheels.Front.TyrePressure': 24.4 })['Wheels.Front.TyrePressure'], 24);
});

test('fix 1: the ranges are the surface\'s own', () => {
  const i20 = load('hyundai-i20-rally2-2021'), c = carOf(i20);
  const g = i20.setups.find(d => d.surface === 'Gravel'), t = i20.setups.find(d => d.surface === 'Tarmac');
  const S = 'Suspensions.Front.SpringStiffness';
  const tarmacOnly = i20.params.find(p => p.id === S).max; // legal on tarmac, above the gravel range
  assert.ok(tarmacOnly > i20.params.find(p => p.id === S).bySurface.Gravel.max);
  assert.equal(driveSetupOwn({ name: 'x', surface: 'Gravel', values: { ...g.values, [S]: tarmacOnly }, compound: 'GravelSoft' }, c).values[S], g.values[S]);
  assert.equal(driveSetupOwn({ name: 'x', surface: 'Tarmac', values: { ...t.values, [S]: tarmacOnly }, compound: 'TarmacSoft' }, c).values[S], tarmacOnly);
});

test('fix 1: every default setup of two cars, written to a drive file and read back, comes back unchanged', async () => {
  const { columns } = await import('../js/setups/telemetry.js');
  const { decodeDrive, encodeDrive } = await import('../js/setups/drivefile.js');
  const cols = columns(readFileSync(new URL('./fixtures/replay-drive.bin', import.meta.url)));
  for (const slug of ['lancia-stratos', 'hyundai-i20-rally2-2021']) {
    const data = load(slug), c = carOf(data);
    for (const d of data.setups) {
      const saved = { name: d.name, surface: d.surface, values: { ...d.values }, compound: c.compoundFor(d.surface) };
      const back = decodeDrive(encodeDrive({ cols, carModel: 'm', track: 't', started: new Date(0), setup: saved })).setup;
      const own = driveSetupOwn(back, c);
      assert.deepEqual(own.values, d.values, `${slug} ${d.name}`);
      assert.equal(own.compound, saved.compound);
      // and the list setup is found again
      const listed = data.setups.map(x => ({ src: { kind: 'default', key: x.name }, name: x.name, surface: x.surface, values: { ...x.values } }));
      assert.deepEqual(driveSetupChoice(back, c, listed).src, { kind: 'default', key: d.name }, `${slug} ${d.name}`);
    }
  }
});
