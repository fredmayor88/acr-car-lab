// A link that holds a complete setup (js/setups/sharelink.js): written by Share setup, read through the checks a drive
// file's setup goes through (drivefile.js readDriveSetup, drivesetup.js driveSetupOwn). With real car data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SHARE_HASH_MAX, SHARE_KEYS, SHARE_RESERVED, decodeShare, encodeShare, optionCode, shareKey } from '../js/setups/sharelink.js';
import { readDriveSetup } from '../js/setups/drivefile.js';
import { driveSetupOwn } from '../js/setups/drivesetup.js';
import { allOptions, decimals, isNumeric } from '../js/setups/model.js';

const DATA = new URL('../setups-data/', import.meta.url);
const slugs = readdirSync(DATA).filter(f => /^[a-z0-9-]+\.json$/.test(f) && f !== 'replay-cars.json').map(f => f.slice(0, -5));
const load = slug => JSON.parse(readFileSync(new URL(`${slug}.json`, DATA), 'utf8'));

/** What the page hands over (page.js driveCar: paramsFor, compoundFor, the surfaces of the defaults and the stages). */
function carOf(data, stageSurfaces = ['Tarmac', 'Gravel', 'Snow']) {
  const paramsFor = surface => data.params.map(p => (p.bySurface?.[surface ?? ''] ? { ...p, ...p.bySurface[surface ?? ''] } : p));
  return {
    params: data.params, setups: data.setups, compounds: data.compounds,
    surfaces: [...new Set([...data.setups.map(d => d.surface), ...stageSurfaces])],
    paramsFor, compoundFor: surface => data.defaultCompound[surface] ?? (surface === 'Snow' ? 'FullSnow' : data.compounds[0].id),
  };
}

/** The page's acceptance of a link: decodeShare, then a drive file's setup's checks. -> the setup of the page, or null. */
function open(hash, data) {
  const got = decodeShare(hash, data.params);
  if (!got || got.error) return null;
  return driveSetupOwn(readDriveSetup(got), carOf(data));
}

/** The setup a default is on the page: its name as the list shows it, its values, the surface's tyres. */
const shown = (data, d) => ({ name: `${d.surface} · ${d.preset}`, surface: d.surface, values: { ...d.values }, compound: carOf(data).compoundFor(d.surface) });

/** The hash's pairs, as written (not decoded). */
const pairs = hash => hash.slice(1).split('&').map(kv => kv.split('='));

const stratos = load('lancia-stratos');
const tarmac = stratos.setups.find(d => d.surface === 'Tarmac');
const gravel = stratos.setups.find(d => d.surface === 'Gravel');

test('every default setup of every car comes back the same, in fewer than 500 characters', () => {
  assert.equal(slugs.length, 20);
  let n = 0;
  for (const slug of slugs) {
    const data = load(slug);
    const car = carOf(data);
    for (const d of data.setups) {
      const setup = shown(data, d);
      const hash = encodeShare(setup, data.params);
      const where = `${slug} ${d.name}`;
      assert.ok(hash.startsWith('#setup=1&n='), where);
      assert.ok(hash.length < 500, `${where}: ${hash.length}`);
      assert.ok(!/%2F/i.test(hash), where);
      const own = open(hash, data);
      assert.equal(own.name, setup.name, where);
      assert.equal(own.surface, setup.surface, where);
      assert.equal(own.compound, setup.compound, where);
      assert.deepEqual(own.values, setup.values, where);
      // the numbers: no exponent, no more decimals than the setting's step on that surface
      const params = car.paramsFor(d.surface);
      const byKey = new Map(params.map(p => [shareKey(p.id), p]));
      for (const [k, v] of pairs(hash)) {
        const p = byKey.get(k);
        if (!p || !isNumeric(p)) continue;
        assert.match(v, /^-?\d+(\.\d+)?$/, `${where} ${k}=${v}`);
        assert.doesNotMatch(v, /\.\d*0$|^-0$/, `${where} ${k}=${v}: the shortest form`);
        assert.ok((v.split('.')[1] ?? '').length <= decimals(p.step), `${where} ${k}=${v}`);
      }
      n++;
    }
  }
  assert.ok(n >= 40);
});

test('every option of every choice of every car comes back as itself', () => {
  for (const slug of slugs) {
    const data = load(slug);
    for (const p of data.params.filter(x => allOptions(x).length)) {
      for (const o of allOptions(p)) {
        const got = decodeShare(encodeShare({ name: 'x', surface: 'Tarmac', values: { [p.id]: o.id }, compound: '' }, data.params), data.params);
        assert.equal(got.values[p.id], o.id, `${slug} ${p.id} ${o.id}`);
      }
    }
  }
});

// The table as it was first shipped: a key is never changed or used again.
const FIRST_KEYS = Object.freeze([
  ['Gearbox.GearboxMain.GearsSet', 'gs'], ['Gearbox.GearboxMain.GearPrimary', 'gp'],
  ['Suspensions.Front.AdjusterRing', 'far'], ['Suspensions.Rear.AdjusterRing', 'rar'],
  ['Suspensions.Front.SpringStiffness', 'fss'], ['Suspensions.Rear.SpringStiffness', 'rss'],
  ['Dampers.Front.SlowBump', 'fsb'], ['Dampers.Rear.SlowBump', 'rsb'],
  ['Dampers.Front.SlowRebound', 'fsr'], ['Dampers.Rear.SlowRebound', 'rsr'],
  ['Dampers.Front.FastBump', 'ffb'], ['Dampers.Rear.FastBump', 'rfb'],
  ['Dampers.Front.FastRebound', 'ffr'], ['Dampers.Rear.FastRebound', 'rfr'],
  ['Dampers.Front.BumpTransition', 'fbt'], ['Dampers.Rear.BumpTransition', 'rbt'],
  ['Dampers.Front.ReboundTransition', 'frt'], ['Dampers.Rear.ReboundTransition', 'rrt'],
  ['Axles.Front.ARBStiffness', 'farb'], ['Axles.Rear.ARBStiffness', 'rarb'],
  ['Differentials.Front.DifferentialRatio', 'fdr'], ['Differentials.Rear.DifferentialRatio', 'rdr'],
  ['Differentials.Front.LSDRamps', 'flr'], ['Differentials.Rear.LSDRamps', 'rlr'],
  ['Differentials.Front.LSDPreload', 'flp'], ['Differentials.Rear.LSDPreload', 'rlp'],
  ['Differentials.Front.LSDFrictionPlates', 'flf'], ['Differentials.Rear.LSDFrictionPlates', 'rlf'],
  ['Differentials.Centre.LSDRamps', 'clr'], ['Differentials.Centre.LSDPreload', 'clp'],
  ['Differentials.Centre.LSDFrictionPlates', 'clf'], ['Differentials.Centre.CentreDifferentialRatio', 'cdr'],
  ['Differentials.Centre.CentreRatioToRear', 'ctr'], ['Wheels.Front.TyrePressure', 'ftp'],
  ['Wheels.Rear.TyrePressure', 'rtp'], ['Wheels.Front.Camber', 'fc'],
  ['Wheels.Rear.Camber', 'rc'], ['Wheels.Front.Toe', 'ft'],
  ['Wheels.Rear.Toe', 'rt'], ['Brakes.Front.Disc', 'fbd'],
  ['Brakes.Rear.Disc', 'rbd'], ['Brakes.Front.Caliper', 'fbc'],
  ['Brakes.Rear.Caliper', 'rbc'], ['Brakes.Front.PadCompound', 'fbp'],
  ['Brakes.Rear.PadCompound', 'rbp'], ['Brakes.BrakesMain.ProportioningRatio', 'bpr'],
  ['Brakes.BrakesMain.FrontBias', 'bfb'], ['Brakes.BrakesMain.ProportioningPreload', 'bpp'],
  ['Brakes.BrakesMain.MasterCylinder', 'bmc'], ['Brakes.BrakesMain.MasterCylinderFront', 'bmf'],
  ['Brakes.BrakesMain.MasterCylinderRear', 'bmr'], ['Brakes.BrakesMain.HandbrakeForce', 'bhf'],
]);

test('the key table only grows: every first key unchanged, keys unique and none reserved, every setting has one', () => {
  assert.equal(FIRST_KEYS.length, 52);
  for (const [id, key] of FIRST_KEYS) assert.equal(SHARE_KEYS[id], key, id);
  assert.ok(Object.isFrozen(SHARE_KEYS));
  const keys = Object.values(SHARE_KEYS);
  assert.equal(new Set(keys).size, keys.length, 'unique');
  assert.deepEqual(SHARE_RESERVED, ['setup', 'n', 's', 't']);
  for (const k of keys) assert.ok(!SHARE_RESERVED.includes(k), k);
  for (const slug of slugs) for (const p of load(slug).params) assert.ok(Object.hasOwn(SHARE_KEYS, p.id), `${slug} ${p.id}`);
});

test('a setting with no key is written and read under its full id', () => {
  const extra = { id: 'Aero.Rear.WingAngle', kind: 'float', min: 0, max: 10, step: 0.5 };
  const params = [...stratos.params, extra];
  const hash = encodeShare({ ...shown(stratos, tarmac), values: { ...tarmac.values, [extra.id]: 2.5 } }, params);
  assert.ok(hash.endsWith('&Aero.Rear.WingAngle=2.5'), hash);
  assert.equal(decodeShare(hash, params).values[extra.id], 2.5);
  assert.equal(decodeShare('#setup=1&n=x&s=Tarmac&Aero.Rear.WingAngle=7', params).values[extra.id], 7, 'a hand-written one too');
});

test('a choice: a short id as it is, a long one as its code; both read back; an unknown one takes the default\'s place', () => {
  const rdr = stratos.params.find(p => p.id === 'Differentials.Rear.DifferentialRatio');
  const disc = stratos.params.find(p => p.id === 'Brakes.Front.Disc');
  const setup = shown(stratos, tarmac);
  const written = Object.fromEntries(pairs(encodeShare(setup, stratos.params)));
  assert.equal(written.rdr, tarmac.values[rdr.id], 'an id of 8 characters or fewer, / and all');
  assert.ok(tarmac.values[disc.id].length > 8);
  assert.equal(written.fbd, optionCode(tarmac.values[disc.id]));
  assert.match(written.fbd, /^[0-9a-z]{4}$/);
  // reading: the full id and the code
  const other = allOptions(disc).find(o => o.id !== tarmac.values[disc.id]).id;
  const base = '#setup=1&n=x&s=Tarmac&t=TarmacSoft';
  assert.equal(decodeShare(`${base}&fbd=${encodeURIComponent(other)}`, stratos.params).values[disc.id], other, 'the full id');
  assert.equal(decodeShare(`${base}&fbd=${optionCode(other)}`, stratos.params).values[disc.id], other, 'its code');
  // an unknown code or id: left out, and the page puts the surface's default in its place
  for (const v of ['zzzz', 'NoSuchDisc_250mm', '41//99']) {
    const key = v === '41//99' ? 'rdr' : 'fbd', id = v === '41//99' ? rdr.id : disc.id;
    const hash = `${base}&${key}=${encodeURIComponent(v)}`;
    assert.ok(!Object.hasOwn(decodeShare(hash, stratos.params).values, id), v);
    assert.equal(open(hash, stratos).values[id], tarmac.values[id], v);
  }
});

test('no two options of any setting of any car share a code, and no code is another option\'s id', () => {
  for (const slug of slugs) {
    for (const p of load(slug).params) {
      const all = allOptions(p);
      const codes = all.map(o => optionCode(o.id));
      assert.equal(new Set(codes).size, codes.length, `${slug} ${p.id}`);
      for (const c of codes) assert.ok(!all.some(o => o.id === c), `${slug} ${p.id} ${c}`);
    }
  }
});

test('two options with the same code are both written with their full id, and read back', () => {
  const [a, b] = ['MadeUpCaliper_5188', 'MadeUpCaliper_10032'];
  assert.equal(optionCode(a), optionCode(b), 'a made-up pair that shares a code');
  const third = 'MadeUpCaliper_0';
  const p = { id: 'Brakes.Front.Caliper', kind: 'option', options: [{ id: a, label: 'A' }, { id: b, label: 'B' }, { id: third, label: 'C' }] };
  const write = v => Object.fromEntries(pairs(encodeShare({ name: 'x', surface: 'Tarmac', values: { [p.id]: v }, compound: '' }, [p]))).fbc;
  assert.equal(write(a), a);
  assert.equal(write(b), b);
  assert.equal(write(third), optionCode(third), 'the others keep their code');
  for (const v of [a, b, third]) {
    assert.equal(decodeShare(encodeShare({ name: 'x', surface: 'Tarmac', values: { [p.id]: v }, compound: '' }, [p]), [p]).values[p.id], v);
  }
  // the shared code itself names neither
  assert.ok(!Object.hasOwn(decodeShare(`#setup=1&n=x&s=Tarmac&fbc=${optionCode(a)}`, [p]).values, p.id));
  // a long id whose code is another option's id is written in full too
  const q = { id: 'Brakes.Rear.Caliper', kind: 'option', options: [{ id: third, label: 'C' }, { id: optionCode(third), label: 'D' }] };
  assert.equal(Object.fromEntries(pairs(encodeShare({ name: 'x', surface: 'Tarmac', values: { [q.id]: third }, compound: '' }, [q]))).rbc, third);
});

test('reading: unknown keys are ignored; a number the page would not take, or not a number, gives the default', () => {
  const base = '#setup=1&n=x&s=Gravel&t=GravelSoft';
  const fss = 'Suspensions.Front.SpringStiffness', rlf = 'Differentials.Rear.LSDFrictionPlates';
  const p = stratos.params.find(x => x.id === fss);
  assert.deepEqual(decodeShare(`${base}&zz=1&foo=bar&fss=50000`, stratos.params).values, { [fss]: 50000 });
  for (const v of [String(p.max + p.step * 10), String(p.min - 1), 'abc', '', '0x10', 'Infinity', '1,5', 'NaN']) {
    assert.equal(open(`${base}&fss=${v}`, stratos).values[fss], gravel.values[fss], v);
  }
  // a whole number only: a fraction is not taken; between two steps becomes the nearest, as a typed value does
  assert.equal(open(`${base}&rlf=2.5`, stratos).values[rlf], gravel.values[rlf]);
  assert.equal(open(`${base}&fss=${p.min + p.step * 2 + p.step * 0.1}`, stratos).values[fss], p.min + p.step * 2);
});

test('reading: a number too large to be finite (1e400) is left out, and the rest of the link is still read', () => {
  const fss = 'Suspensions.Front.SpringStiffness', rss = 'Suspensions.Rear.SpringStiffness', rlf = 'Differentials.Rear.LSDFrictionPlates';
  for (const v of ['1e400', '-1e400', '1E400']) {
    const hash = `#setup=1&n=Big&s=Gravel&t=GravelHard&fss=${v}&rss=50000&rlf=3`;
    assert.deepEqual(decodeShare(hash, stratos.params).values, { [rss]: 50000, [rlf]: 3 }, v);
    const own = open(hash, stratos);
    assert.ok(own, `${v}: the link still holds a setup`);
    assert.equal(own.name, 'Big');
    assert.equal(own.compound, 'GravelHard');
    assert.equal(own.values[fss], gravel.values[fss], `${v}: the default in its place`);
    assert.equal(own.values[rss], 50000);
    assert.equal(own.values[rlf], 3);
  }
});

test('a link the page cannot use, and a hash that is no setup link', () => {
  const ok = encodeShare(shown(stratos, gravel), stratos.params);
  assert.ok(open(ok, stratos));
  for (const bad of [ok.replace('setup=1', 'setup=2'), ok.replace('setup=1', 'setup='), ok.replace(/&n=[^&]*/, ''), ok.replace(/&n=[^&]*/, '&n='),
    ok.replace(/&s=[^&]*/, '')]) {
    assert.deepEqual(decodeShare(bad, stratos.params), { error: true }, bad);
  }
  // a surface the car does not have: as far as the module can tell, a setup; the page's check refuses it
  const moon = ok.replace('&s=Gravel', '&s=Moon');
  assert.equal(decodeShare(moon, stratos.params).surface, 'Moon');
  assert.equal(open(moon, stratos), null);
  // longer than 8,000 characters: not read at all
  const long = `${ok}&pad=${'x'.repeat(SHARE_HASH_MAX)}`;
  assert.deepEqual(decodeShare(long, stratos.params), { error: true });
  assert.ok(decodeShare(`${ok}&pad=${'x'.repeat(SHARE_HASH_MAX - ok.length - 4)}`, stratos.params).name, 'at 8,000 still read');
  // no setup key: not a setup link, the Gearing tab's kind of hash too
  for (const none of ['', '#', '#s=Gravel&fd=2', '#n=x&s=Gravel', `#pad=${'x'.repeat(SHARE_HASH_MAX)}`, undefined, null]) {
    assert.equal(decodeShare(none, stratos.params), null, String(none).slice(0, 30));
  }
  // tyres the car does not have, or none: the surface's own
  assert.equal(open(ok.replace('&t=GravelSoft', '&t=MoonTyres'), stratos).compound, 'GravelSoft');
  assert.equal(open(ok.replace('&t=GravelSoft', ''), stratos).compound, 'GravelSoft');
  assert.equal(open(ok.replace('&t=GravelSoft', `&t=${'x'.repeat(150)}`), stratos).compound, 'GravelSoft');
  assert.equal(open(ok.replace('&t=GravelSoft', '&t=GravelHard'), stratos).compound, 'GravelHard');
});

test('reading: only own keys; __proto__ and constructor do nothing', () => {
  const got = decodeShare('#setup=1&n=x&s=Gravel&__proto__=1&constructor=2&toString=3&hasOwnProperty=4&__proto__%5Bx%5D=5', stratos.params);
  assert.deepEqual(Object.keys(got.values), []);
  assert.equal(Object.getPrototypeOf(got.values), Object.prototype);
  assert.equal(({}).x, undefined);
  assert.ok(open('#setup=1&n=x&s=Gravel&__proto__=1&constructor=2', stratos));
});

test('the name: cut to 100 characters, and every character comes back', () => {
  // written as a query string writes it: a space as +
  assert.ok(encodeShare(shown(stratos, gravel), stratos.params).startsWith('#setup=1&n=Gravel+%C2%B7+Balanced&s=Gravel&t=GravelSoft&'));
  const long = 'a'.repeat(300);
  assert.equal(decodeShare(`#setup=1&n=${long}&s=Gravel`, stratos.params).name, 'a'.repeat(100));
  for (const name of ['Fast & loose = 1 #2 + more é 🚗', 'a/b\\c?d%e', ' spaces ', '+++', "it's (mine)!~*"]) {
    const hash = encodeShare({ ...shown(stratos, gravel), name }, stratos.params);
    assert.ok(!/[ #]/.test(hash.slice(1)), hash);
    assert.equal(decodeShare(hash, stratos.params).name, name, name);
    assert.equal(open(hash, stratos).name, name, name);
  }
  // a name cut in the middle of an emoji is still written
  const cut = `${'b'.repeat(99)}🚗`.slice(0, 100);
  assert.doesNotThrow(() => encodeShare({ ...shown(stratos, gravel), name: cut }, stratos.params));
});

test('the module and its tests hold no replacement character, only its escape', () => {
  for (const path of ['../js/setups/sharelink.js', './shareLink.test.js', './shareLinkPage.test.js']) {
    assert.ok(!readFileSync(new URL(path, import.meta.url), 'utf8').includes(String.fromCharCode(0xfffd)), path);
  }
  assert.ok(readFileSync(new URL('../js/setups/sharelink.js', import.meta.url), 'utf8').includes("'" + String.fromCharCode(92) + "uFFFD'"));
});
