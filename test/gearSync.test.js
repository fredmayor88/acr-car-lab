// The gearing the Gearing and Setups tabs share (js/gearSync.js): every car's default setups go
// through the Gearing state and come back the same, the Gearing tab's stock state lands on legal
// options, the tyres map both ways, and the storage layer merges, skips unchanged writes and
// survives blocked storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultState, parseHash, setPrimary, toHash } from '../js/state.js';
import { hasRatioSettings, matchingRow, primaryIndex } from '../js/gearing.js';
import { options } from '../js/setups/model.js';
import {
  GEARS_SET_ID, PRIMARY_LABEL, applyToGearing, applyToSetups, compoundForSurface, gearingKey,
  isGearingParam, keptInSaveOnly, mergeRecords, onChange, publish, read, readCurrent, recordChanges, sameGearing,
  recordFromGearing, recordFromSetups, surfaceOfCompound, writeCurrent,
} from '../js/gearSync.js';

const json = p => JSON.parse(readFileSync(p, 'utf8'));
const cars = json('data/index.json').cars.map(c => c.slug);
const gearingOf = slug => json(`data/${slug}.json`);
const setupsOf = slug => json(`setups-data/${slug}.json`);
const gearParams = params => params.filter(isGearingParam);
const startCompound = (data, surface) =>
  data.defaultCompound[surface] ?? (surface === 'Snow' ? 'FullSnow' : data.compounds[0].id);

test('all 20 cars have both data files', () => {
  assert.equal(cars.length, 20);
});

test('every default setup goes to the Gearing state and comes back with exactly its gearing values', () => {
  let checked = 0;
  for (const slug of cars) {
    const car = gearingOf(slug);
    const { params, setups } = setupsOf(slug);
    const gp = gearParams(params);
    for (const s of setups) {
      const rec = recordFromSetups(params, s.values, startCompound(setupsOf(slug), s.surface));
      const state = applyToGearing(car, defaultState(car), rec);
      const back = recordFromGearing(car, state);
      // start from other values on every gearing param, so the round trip has to move them all
      const other = { ...s.values };
      for (const p of gp) {
        const opts = options(p, other);
        other[p.id] = opts.find(o => o.id !== s.values[p.id])?.id ?? other[p.id];
      }
      const { values, changedIds } = applyToSetups(params, other, back);
      for (const p of gp) assert.equal(values[p.id], s.values[p.id], `${slug} ${s.name} ${p.id}`);
      for (const id of changedIds) assert.ok(gp.some(p => p.id === id), `${slug} ${id}`);
      checked++;
    }
  }
  assert.ok(checked >= 40, String(checked));
});

test('every gearing param of every car is named in the record, and the 208 has none', () => {
  for (const slug of cars) {
    const car = gearingOf(slug);
    const { params, setups } = setupsOf(slug);
    const rec = recordFromSetups(params, setups[0].values, 'TarmacSoft');
    const gs = params.find(p => p.id === GEARS_SET_ID);
    if (gs) assert.ok(Number.isInteger(rec.set) && rec.set < car.gear_sets.length, slug);
    else assert.equal(rec.set, undefined, slug);
    const labels = gearParams(params).filter(p => p.id !== GEARS_SET_ID).map(p => p.label).sort();
    assert.deepEqual(Object.keys(rec.ratios ?? {}).sort(), labels, slug);
    // the Gearing side names the same settings
    assert.deepEqual(Object.keys(recordFromGearing(car, defaultState(car)).ratios ?? {}).sort(), labels, slug);
  }
  assert.equal(gearParams(setupsOf('peugeot-208-rally4').params).length, 0);
});

test('Gear Set option i is the Gearing tab\'s gear set i, on every car', () => {
  let checked = 0;
  for (const slug of cars) {
    const car = gearingOf(slug);
    const { params, setups } = setupsOf(slug);
    const gs = params.find(p => p.id === GEARS_SET_ID);
    if (!gs) continue;
    const opts = options(gs, setups[0].values);
    assert.equal(opts.length, car.gear_sets.length, slug);
    opts.forEach((o, i) => {
      assert.ok(o.id.endsWith(`Set${i}`), `${slug} ${o.id}`);
      assert.equal(recordFromSetups(params, { ...setups[0].values, [GEARS_SET_ID]: o.id }).set, i, `${slug} ${o.id}`);
      const other = opts[(i + 1) % opts.length].id;
      assert.equal(applyToSetups(params, { ...setups[0].values, [GEARS_SET_ID]: other }, { set: i }).values[GEARS_SET_ID],
        o.id, `${slug} ${i}`);
    });
    checked++;
  }
  assert.ok(checked >= 18, String(checked));
  // one fixed pair: the Alpine's first default runs Set1
  const alpine = setupsOf('alpine-a110-1-8-1973');
  assert.equal(alpine.setups[0].values[GEARS_SET_ID], 'AlpineA1101800Set1');
  assert.equal(recordFromSetups(alpine.params, alpine.setups[0].values).set, 1);
});

test('the Gearing tab\'s stock state lands on legal Setups options only', () => {
  for (const slug of cars) {
    const car = gearingOf(slug);
    const { params, setups } = setupsOf(slug);
    const rec = recordFromGearing(car, defaultState(car));
    const { values, changedIds } = applyToSetups(params, setups[0].values, rec);
    for (const p of gearParams(params)) {
      assert.ok(options(p, values).some(o => o.id === values[p.id]), `${slug} ${p.id}`);
    }
    for (const id of changedIds) assert.notEqual(values[id], setups[0].values[id], `${slug} ${id}`);
    // and it lands where the Gearing tab is: the same record back
    const again = applyToGearing(car, defaultState(car), recordFromSetups(params, values, 'TarmacSoft'));
    assert.deepEqual(recordFromGearing(car, again), rec, slug);
  }
});

test('applying a record writes nothing that is not a legal option or a param of the car', () => {
  const { params, setups } = setupsOf('lancia-stratos');
  const v = setups[0].values;
  const { values, changedIds } = applyToSetups(params, v, {
    set: 99, ratios: { [PRIMARY_LABEL]: 'nope', 'Differential Ratio Rear': '1//1', 'Center Ratio to Rear': '65//19' },
  });
  assert.deepEqual(values, v);
  assert.deepEqual(changedIds, []);
  assert.deepEqual(applyToSetups(params, v, null), { values: v, changedIds: [] });
  // an unchanged value is not a change
  assert.deepEqual(applyToSetups(params, v, recordFromSetups(params, v, 'TarmacSoft')).changedIds, []);
});

test('the Gearing side ignores unknown names and out-of-range sets, as a link does', () => {
  const car = gearingOf('lancia-stratos');
  const base = defaultState(car);
  assert.deepEqual(applyToGearing(car, base, { set: 7, ratios: { [PRIMARY_LABEL]: 'x', 'Differential Ratio Rear': 'y' }, tyre: 'Moon' }), base);
  assert.deepEqual(applyToGearing(car, base, { set: 1.5, tyre: 3 }), base);
  assert.equal(applyToGearing(car, base, null), base);
  assert.equal(applyToGearing(car, base, { set: 2 }).set, 2);
});

test('the Stratos: a primary and an option combine; a record with only one keeps the other', () => {
  const car = gearingOf('lancia-stratos');
  const fd = car.final_drive;
  const n = fd.options.length;
  const base = defaultState(car);
  const pi = Math.floor(base.fd / n), oi = base.fd % n;
  const both = applyToGearing(car, base, { ratios: { [PRIMARY_LABEL]: fd.primaries[5].name, 'Differential Ratio Rear': fd.options[1 - oi].name } });
  assert.equal(both.fd, 5 * n + (1 - oi));
  const onlyPrimary = applyToGearing(car, base, { ratios: { [PRIMARY_LABEL]: fd.primaries[0].name } });
  assert.equal(onlyPrimary.fd, 0 * n + oi);
  const onlyOption = applyToGearing(car, base, { ratios: { 'Differential Ratio Rear': fd.options[1 - oi].name } });
  assert.equal(onlyOption.fd, pi * n + (1 - oi));
  const rec = recordFromGearing(car, both);
  assert.equal(rec.ratios[PRIMARY_LABEL], fd.primaries[5].name);
  assert.equal(rec.ratios['Differential Ratio Rear'], fd.options[1 - oi].name);
});

test('averaged axles: front and rear apart keep both ratios, while fd falls back to the stock row', () => {
  const car = gearingOf('audi-quattro-gr4-1981');
  assert.ok(hasRatioSettings(car));
  const fd = car.final_drive;
  const front = fd.settings.find(s => s.key === 'dfr'), rear = fd.settings.find(s => s.key === 'drr');
  const base = defaultState(car);
  const f = front.steps.findIndex(st => st.name !== front.stock);
  const r = rear.steps.findIndex(st => st.name !== front.steps[f].name);
  const state = applyToGearing(car, base, { ratios: { 'Differential Ratio Front': front.steps[f].name, 'Differential Ratio Rear': rear.steps[r].name } });
  assert.equal(state.ratios.dfr, f);
  assert.equal(state.ratios.drr, r);
  assert.equal(matchingRow(fd, state.ratios), -1);
  const stockRow = fd.options.findIndex(o => o.name === fd.stock_option);
  assert.equal(state.fd, stockRow);
  const rec = recordFromGearing(car, state);
  assert.equal(rec.ratios['Differential Ratio Front'], front.steps[f].name);
  assert.equal(rec.ratios['Differential Ratio Rear'], rear.steps[r].name);
  // and the state round-trips through a link
  assert.deepEqual(parseHash(toHash(state, car), car).ratios, state.ratios);
});

test('averaged axles: settings that agree on a row put fd on that row, not the stock one', () => {
  let checked = 0;
  for (const slug of cars) {
    const car = gearingOf(slug);
    if (!hasRatioSettings(car)) continue;
    const fd = car.final_drive;
    const settingOf = k => fd.settings.find(s => s.key === k);
    const row = fd.options.findIndex(o => o.name !== fd.stock_option
      && fd.rows.every(k => settingOf(k).steps.some(st => st.name === o.name)));
    if (row < 0) continue;
    const name = fd.options[row].name;
    const base = defaultState(car);
    const ratios = Object.fromEntries(fd.rows.map(k => [settingOf(k).adjustment, name]));
    const state = applyToGearing(car, base, { ratios });
    assert.equal(matchingRow(fd, state.ratios), row, slug);
    assert.equal(state.fd, primaryIndex(car, base) * fd.options.length + row, slug);
    assert.notEqual(state.fd, base.fd, slug);
    checked++;
  }
  // the Audi, the Xsara, the Delta Integrale and the Impreza
  assert.ok(checked >= 4, String(checked));
});

test('the 206: the Primary Gear goes through setPrimary and the ratios hold', () => {
  const car = gearingOf('peugeot-206-wrc-1999');
  const fd = car.final_drive;
  const base = defaultState(car);
  const want = (primaryIndex(car, base) + 1) % fd.primaries.length;
  const state = applyToGearing(car, base, { ratios: { [PRIMARY_LABEL]: fd.primaries[want].name } });
  assert.equal(primaryIndex(car, state), want);
  assert.deepEqual(state.ratios, base.ratios);
  assert.equal(state.fd, setPrimary(car, base, want).fd);
});

test('tyres: each compound to its Gearing surface, TarmacSnow to none', () => {
  const expect = {
    TarmacSoft: 'Tarmac_Dry', TarmacMedium: 'Tarmac_Dry', TarmacHard: 'Tarmac_Dry', TarmacWet: 'Tarmac_Wet',
    TarmacWinter: 'Montecarlo', TarmacSnow: null, GravelSoft: 'Gravel', GravelMedium: 'Gravel',
    GravelHard: 'Gravel', FullSnow: 'Sweden',
  };
  for (const [c, s] of Object.entries(expect)) assert.equal(surfaceOfCompound(c), s, c);
  assert.equal(surfaceOfCompound('constructor'), null);
  const { params, setups } = setupsOf('lancia-stratos');
  assert.equal(recordFromSetups(params, setups[0].values, 'TarmacSnow').tyre, null);
  assert.equal(recordFromSetups(params, setups[0].values, 'GravelHard').tyre, 'Gravel');
  assert.equal('tyre' in recordFromSetups(params, setups[0].values), false);
  // no tyre, or null: the Gearing surface stays
  const car = gearingOf('lancia-stratos');
  const base = { ...defaultState(car), surface: 'Gravel' };
  assert.equal(applyToGearing(car, base, { tyre: null }).surface, 'Gravel');
  assert.equal(applyToGearing(car, base, { tyre: 'Montecarlo' }).surface, 'Montecarlo');
});

test('tyres: a surface to a compound, keeping the current one when it already fits', () => {
  const data = setupsOf('lancia-stratos');
  assert.equal(compoundForSurface(data, 'GravelSoft', 'Tarmac_Dry'), data.defaultCompound.Tarmac);
  assert.equal(compoundForSurface(data, 'TarmacHard', 'Tarmac_Dry'), 'TarmacHard');
  assert.equal(compoundForSurface(data, 'GravelMedium', 'Gravel'), 'GravelMedium');
  assert.equal(compoundForSurface(data, 'TarmacSoft', 'Gravel'), data.defaultCompound.Gravel);
  assert.equal(compoundForSurface(data, 'TarmacSoft', 'Sweden'), data.defaultCompound.Snow);
  assert.equal(compoundForSurface(data, 'TarmacSoft', 'Tarmac_Wet'), 'TarmacWet');
  assert.equal(compoundForSurface(data, 'TarmacSoft', 'Montecarlo'), 'TarmacWinter');
  // no surface (TarmacSnow published none), or one with no compound here: kept
  assert.equal(compoundForSurface(data, 'TarmacSnow', null), 'TarmacSnow');
  assert.equal(compoundForSurface(data, 'TarmacSnow', undefined), 'TarmacSnow');
  assert.equal(compoundForSurface(data, 'TarmacSoft', 'Moon'), 'TarmacSoft');
  const noWet = { ...data, compounds: data.compounds.filter(c => c.id !== 'TarmacWet') };
  assert.equal(compoundForSurface(noWet, 'TarmacSoft', 'Tarmac_Wet'), 'TarmacSoft');
});

test('tyres: a surface the car has no Gearing data for is ignored on the Gearing side', () => {
  const alpine = gearingOf('alpine-a110-1-8-1973');
  assert.equal('Sweden' in alpine.tyres, false);
  const a = defaultState(alpine);
  assert.equal(applyToGearing(alpine, a, { tyre: 'Sweden' }).surface, a.surface);
  assert.equal(applyToGearing(alpine, a, { tyre: 'Montecarlo' }).surface, 'Montecarlo');
  const fiat = gearingOf('fiat-124-abarth-rally-16v-1974');
  assert.equal('Gravel' in fiat.tyres, false);
  const f = defaultState(fiat);
  assert.equal(applyToGearing(fiat, f, { tyre: 'Gravel' }).surface, f.surface);
  // the Snow default's FullSnow still names Sweden, for the Setups side of another visit
  const { params, setups } = setupsOf('alpine-a110-1-8-1973');
  const snow = setups.find(s => s.surface === 'Snow');
  assert.equal(recordFromSetups(params, snow.values, startCompound(setupsOf('alpine-a110-1-8-1973'), 'Snow')).tyre, 'Sweden');
});

test('the Gearing tab publishes only what changed', () => {
  const car = gearingOf('lancia-stratos');
  const a = recordFromGearing(car, defaultState(car));
  assert.equal(recordChanges(a, a), null);
  assert.deepEqual(recordChanges(a, { ...a, set: 2 }), { set: 2 });
  assert.deepEqual(recordChanges(a, { ...a, tyre: 'Gravel' }), { tyre: 'Gravel' });
  assert.deepEqual(recordChanges(a, { ...a, ratios: { ...a.ratios, 'Differential Ratio Rear': 'z' } }),
    { ratios: { 'Differential Ratio Rear': 'z' } });
  assert.deepEqual(recordChanges(null, a), a);
});

// --- storage ------------------------------------------------------------------------------------

function stubStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  const writes = [];
  const storage = {
    getItem: k => (items.has(k) ? items.get(k) : null),
    setItem: (k, v) => { writes.push([k, v]); items.set(k, String(v)); },
    removeItem: k => items.delete(k),
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  return { items, writes };
}

function blockStorage() {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get() { throw new Error('SecurityError'); },
  });
}

test('publish merges over the stored record, ratios label by label', () => {
  const { items } = stubStorage();
  assert.equal(publish('car', { set: 1, ratios: { a: 'x', b: 'y' }, tyre: 'Gravel' }), true);
  assert.equal(publish('car', { ratios: { b: 'z' } }), true);
  assert.deepEqual(read('car'), { set: 1, ratios: { a: 'x', b: 'z' }, tyre: 'Gravel' });
  assert.equal(publish('car', { tyre: null }), true);
  assert.deepEqual(read('car'), { set: 1, ratios: { a: 'x', b: 'z' }, tyre: null });
  assert.ok(items.has(gearingKey('car')));
  assert.equal(read('other'), null);
});

test('publish writes nothing when the record does not change', () => {
  const { writes } = stubStorage();
  publish('car', { set: 2, ratios: { a: 'x' } });
  assert.equal(writes.length, 1);
  assert.equal(publish('car', { set: 2 }), false);
  assert.equal(publish('car', { ratios: { a: 'x' } }), false);
  assert.equal(publish('car', { ratios: { a: 'x' }, set: 2 }), false);
  assert.equal(writes.length, 1);
  assert.deepEqual(mergeRecords({ ratios: { b: 1, a: 2 } }, {}), { ratios: { a: 2, b: 1 } });
});

test('bad JSON and blocked storage do not throw', () => {
  stubStorage({ [gearingKey('car')]: '{not json', 'acr-car-lab-current:car': '[1,2]' });
  assert.equal(read('car'), null);
  assert.equal(readCurrent('car'), null);
  assert.equal(publish('car', { set: 0 }), true);
  assert.deepEqual(read('car'), { set: 0 });
  blockStorage();
  assert.equal(read('car'), null);
  assert.equal(publish('car', { set: 1 }), false);
  assert.equal(readCurrent('car'), null);
  assert.equal(writeCurrent('car', { kind: 'default' }), false);
  const failing = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  Object.defineProperty(globalThis, 'localStorage', { value: failing, configurable: true, writable: true });
  assert.equal(publish('car', { set: 1 }), false);
  delete globalThis.localStorage;
});

test('the current setup is kept per car', () => {
  stubStorage();
  writeCurrent('car', { kind: 'default', key: 'Tarmac · Balanced', values: { a: 1 }, compound: 'TarmacSoft' });
  assert.deepEqual(readCurrent('car'), { kind: 'default', key: 'Tarmac · Balanced', values: { a: 1 }, compound: 'TarmacSoft' });
  assert.equal(readCurrent('other'), null);
  delete globalThis.localStorage;
});

test('onChange hears only this car\'s key, with the new record', () => {
  const listeners = [];
  const had = globalThis.addEventListener;
  globalThis.addEventListener = (type, fn) => listeners.push([type, fn]);
  globalThis.removeEventListener = (type, fn) => {
    const i = listeners.findIndex(l => l[0] === type && l[1] === fn);
    if (i >= 0) listeners.splice(i, 1);
  };
  try {
    const seen = [];
    const stop = onChange('car', rec => seen.push(rec));
    const fire = e => listeners.filter(l => l[0] === 'storage').forEach(l => l[1](e));
    fire({ key: gearingKey('other'), newValue: '{"set":1}' });
    fire({ key: gearingKey('car'), newValue: '{"set":2}' });
    fire({ key: gearingKey('car'), newValue: 'garbage' });
    assert.deepEqual(seen, [{ set: 2 }, null]);
    stop();
    fire({ key: gearingKey('car'), newValue: '{"set":3}' });
    assert.equal(seen.length, 2);
  } finally {
    globalThis.addEventListener = had;
    delete globalThis.removeEventListener;
  }
});

// --- page wiring --------------------------------------------------------------------------------

const source = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const bodyOf = (src, head) => {
  const start = src.indexOf(head);
  assert.ok(start >= 0, head);
  return src.slice(start, src.indexOf('\n}\n', start));
};

test('app.js: showing and taking gearing share nothing and count nothing; only a pasted link shares on load', () => {
  const src = source('js/app.js');
  for (const head of ['function show() {', 'function takeShared(rec) {']) {
    const body = bodyOf(src, head);
    assert.doesNotMatch(body, /publishGearing|commit\(|track\(/, head);
  }
  const main = bodyOf(src, 'async function main() {');
  assert.match(main, /const own = !hash \|\| history\.state\?\.gearSync === 1;/);
  assert.match(main, /if \(!own\) publishGearing\(slug, shared\);/);
  assert.match(main, /if \(!ownEntry\) publishGearing\(slug, shared\);/);
  assert.equal((main.match(/publishGearing\(/g) || []).length, 2);
  assert.doesNotMatch(main, /track\(/);
});

test('setups/page.js: applying gearing shares nothing and counts nothing; boot shares only after applying', () => {
  const src = source('js/setups/page.js');
  for (const head of ['function applyGearing(rec) {', 'function takeGearing(rec) {', 'function restoreCurrent(kept) {']) {
    const body = bodyOf(src, head);
    assert.doesNotMatch(body, /shareGearing\(|publishGearing\(|trackEvent\(/, head);
  }
  const boot = bodyOf(src, 'async function boot() {');
  const applied = boot.indexOf('applyGearing(readSharedGearing(slug))');
  assert.ok(applied >= 0);
  assert.equal(boot.indexOf('shareGearing('), boot.lastIndexOf('shareGearing('));
  assert.ok(boot.indexOf('shareGearing(') > applied);
  assert.ok(boot.indexOf('restoreCurrent(') < applied);
});

test('keptInSaveOnly: true only when the kept setup is a save setup that is not the one on screen', () => {
  const d = { kind: 'default', key: 'A' };
  assert.equal(keptInSaveOnly(null, d), false);
  assert.equal(keptInSaveOnly('text', d), false);
  assert.equal(keptInSaveOnly({ kind: 'default', key: 'A' }, { kind: 'default', key: 'B' }), false);
  assert.equal(keptInSaveOnly({ kind: 'save', key: '1x' }, d), true);
  assert.equal(keptInSaveOnly({ kind: 'save', key: '1x' }, { kind: 'save', key: '1x' }), false);
  assert.equal(keptInSaveOnly({ kind: 'save', key: '1x' }, { kind: 'save', key: '2y' }), true);
  assert.equal(keptInSaveOnly({ kind: 'save', key: '1x' }, null), true);
  assert.equal(keptInSaveOnly({ kind: 'save' }, d), false);
  assert.equal(keptInSaveOnly({ kind: 'other', key: 'k' }, d), false);
});

test('sameGearing: the same set, tyre and ratios, in any key order', () => {
  const r = { set: 1, ratios: { 'Primary Gear': 'a', 'Differential Ratio Rear': 'b' }, tyre: 'Gravel' };
  const copy = () => JSON.parse(JSON.stringify(r));
  assert.equal(sameGearing(r, copy()), true);
  assert.equal(sameGearing(r, { set: 1, tyre: 'Gravel', ratios: { 'Differential Ratio Rear': 'b', 'Primary Gear': 'a' } }), true);
  assert.equal(sameGearing(r, { ...copy(), set: 2 }), false);
  assert.equal(sameGearing(r, { ...copy(), tyre: 'Tarmac_Dry' }), false);
  assert.equal(sameGearing(r, { ...copy(), ratios: { ...r.ratios, 'Primary Gear': 'z' } }), false);
  assert.equal(sameGearing(r, { ...copy(), ratios: { ...r.ratios, 'Differential Ratio Front': 'c' } }), false);
  assert.equal(sameGearing(r, { set: 1, tyre: 'Gravel' }), false);
  assert.equal(sameGearing({ set: 1 }, { set: 1 }), true);
  assert.equal(sameGearing({}, {}), true);
  assert.equal(sameGearing(null, null), false);
  assert.equal(sameGearing(r, null), false);
  assert.equal(sameGearing(r, 'text'), false);
});

test('setups/page.js: a default setup standing in for the kept save setup applies and writes no gearing', () => {
  const src = source('js/setups/page.js');
  assert.match(src, /\nlet standIn = null;/);
  const boot = bodyOf(src, 'async function boot() {');
  const restored = boot.indexOf('restoreCurrent(kept)'), check = boot.indexOf('keptInSaveOnly(kept, S.current)'), applied = boot.indexOf('applyGearing(readSharedGearing(slug))');
  assert.ok(restored >= 0 && check > restored && applied > check, 'restore, then the check, then the gearing');
  assert.match(boot, /standIn = \{ rec: readSharedGearing\(slug\) \};/);
  // the stand-in branch skips apply, remember and share
  const branch = boot.slice(check, applied);
  assert.doesNotMatch(branch, /rememberCurrent\(|shareGearing\(|applyGearing\(/);
  // and the three calls sit in the else: the stand-in case runs none of them
  assert.match(boot, /keptInSaveOnly\(kept, S\.current\)\) \{[^}]*standIn = \{[^}]*\};\s*\} else \{\s*applyGearing\(readSharedGearing\(slug\)\);\s*rememberCurrent\(\);\s*shareGearing\(\);\s*\}/);
  assert.match(bodyOf(src, 'function rememberCurrent() {'), /if \(!S\.current\) return;\s*standIn = null;/);
  const apply = bodyOf(src, 'function applyGearing(rec) {');
  const guard = apply.indexOf('if (standIn && sameGearing(rec, standIn.rec)) return null;');
  assert.ok(guard > 0 && guard < apply.indexOf('applyToSetups('), 'returns before applying');
  const load = bodyOf(src, 'async function connectOnLoad(kept) {');
  const r = load.indexOf('restoreCurrent(kept);'), s = load.indexOf('standIn = null;'), a = load.indexOf('applyGearing(');
  assert.ok(r > 0 && s > r && a > s, 'cleared after restoring, before applying');
  assert.match(load, /if \(S\.current === shown\.current\) \{[^\n]*\n\s*if \(standIn\) \{ rememberCurrent\(\); shareGearing\(\); \}\s*return;/);
  assert.match(src, /import \{[^}]*\bkeptInSaveOnly\b[^}]*\bsameGearing\b[^}]*\} from '\.\.\/gearSync\.js'|import \{[^}]*\bsameGearing\b[^}]*\bkeptInSaveOnly\b[^}]*\} from '\.\.\/gearSync\.js'/);
});
