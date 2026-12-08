// Share setup and a link's setup on the Setups page (js/setups/page.js). The page needs a browser to run; these tests
// run its functions themselves (taken from the source, as replayPage.test.js does) with the browser's parts stood in
// for, and real car data and modules for the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeShare, encodeShare } from '../js/setups/sharelink.js';
import { readDriveSetup } from '../js/setups/drivefile.js';
import { acceptedValues, driveSetupOwn } from '../js/setups/drivesetup.js';
import { changed, problems, settle } from '../js/setups/model.js';

const src = readFileSync(new URL('../js/setups/page.js', import.meta.url), 'utf8');
const data = JSON.parse(readFileSync(new URL('../setups-data/lancia-stratos.json', import.meta.url), 'utf8'));
const gravel = data.setups.find(d => d.surface === 'Gravel');
const tarmac = data.setups.find(d => d.surface === 'Tarmac');

/** A top-level function's source, from `function name(` to its closing brace at column 0. */
function body(name) {
  const m = new RegExp(`\\n(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `function ${name} exists`);
  return src.slice(m.index, src.indexOf('\n}\n', m.index) + 2);
}
/** A top-level const's line. */
function constant(name) {
  const m = new RegExp(`\\nconst ${name} = [^\\n]*\\n`).exec(src);
  assert.ok(m, `const ${name} exists`);
  return m[0];
}

// the page's elements as plain objects: { tag, attrs, kids }
const h = (tag, attrs = {}, ...kids) => ({ tag, attrs, kids: kids.flat().filter(k => k !== null && k !== undefined && k !== false) });
const text = n => (typeof n === 'object' ? n.kids.map(text).join('') : String(n));
const find = (n, ok) => (typeof n !== 'object' ? [] : [...(ok(n) ? [n] : []), ...n.kids.flatMap(k => find(k, ok))]);

const paramsFor = surface => data.params.map(p => (p.bySurface?.[surface ?? ''] ? { ...p, ...p.bySurface[surface ?? ''] } : p));
const compoundFor = s => data.defaultCompound[s] ?? (s === 'Snow' ? 'FullSnow' : data.compounds[0].id);

test('the wording, word for word', () => {
  for (const t of ['Share setup', 'Copied', 'From a link', 'From a link.', 'This link does not hold a setup for this car.']) {
    assert.ok(src.includes(`'${t}'`), t);
  }
  // the fallback's wording is not approved yet: one constant, used in one place
  assert.equal(src.split("'The link is in the address bar'").length, 2);
  assert.match(constant('SHARE_REFUSED'), /= 'The link is in the address bar';/);
  assert.equal(src.split('SHARE_REFUSED').length, 3, 'defined, and used once');
});

/** openLink, addLink and driveCar from the page, with the address bar, history and the rest stood in for. */
function linkPage({ hash, answer = true, current = { kind: 'default', key: tarmac.name } } = {}) {
  const calls = [], events = [], warned = [];
  const S = { data, links: [], linkMsg: '', current, compound: 'TarmacSoft' };
  const location = { hash, pathname: '/lancia-stratos/setups/', search: '?dev' };
  const history = { state: { a: 1 }, replaceState: (st, _, url) => calls.push(['replace', st, url]) };
  const pick = (src, opts) => { calls.push(['pick', src, opts]); if (!answer) return false; S.current = { ...src }; return true; };
  const fns = new Function('S', 'location', 'history', 'decodeShare', 'readDriveSetup', 'driveSetupOwn', 'paramsFor', 'compoundFor',
    'allSurfaces', 'pick', 'renderStatus', 'renderList', 'trackEvent', 'console', 'LINK_BAD',
    `${body('openLink')}\n${body('addLink')}\n${body('driveCar')}\nreturn { openLink, addLink };`)(
    S, location, history, decodeShare, readDriveSetup, driveSetupOwn, paramsFor, compoundFor, () => ['Snow'], pick,
    () => calls.push(['status']), () => calls.push(['list']), e => events.push(e), { warn: (...a) => warned.push(a) },
    'This link does not hold a setup for this car.');
  return { S, fns, calls, events, warned, location };
}

const edited = { ...gravel.values, 'Suspensions.Front.SpringStiffness': 57500 };
const goodHash = encodeShare({ name: 'Loose & fast', surface: 'Gravel', values: edited, compound: 'GravelHard' }, data.params);

test('opening a link: its setup into the list, picked with its tyres, the address cleaned, one event', () => {
  const t = linkPage({ hash: goodHash });
  assert.equal(t.fns.openLink(), true);
  assert.equal(t.S.links.length, 1);
  const entry = t.S.links[0];
  assert.equal(entry.name, 'Loose & fast');
  assert.equal(entry.surface, 'Gravel');
  assert.equal(entry.compound, 'GravelHard');
  assert.deepEqual(entry.values, settle(paramsFor('Gravel'), edited));
  assert.deepEqual(t.calls, [
    ['replace', { a: 1 }, '/lancia-stratos/setups/?dev'], // the path and the query stay; the history entry's state too
    ['pick', { kind: 'link', key: entry.key }, { compound: 'GravelHard' }],
  ]);
  assert.deepEqual(t.events, ['setups-open-link']);
  assert.equal(t.S.linkMsg, '');
  // the same link again: still one entry; another: first in the list
  t.fns.openLink();
  assert.equal(t.S.links.length, 1);
  t.location.hash = encodeShare({ name: 'Other', surface: 'Tarmac', values: tarmac.values, compound: 'TarmacSoft' }, data.params);
  t.fns.openLink();
  assert.deepEqual(t.S.links.map(e => e.name), ['Other', 'Loose & fast']);
  assert.deepEqual(t.events, ['setups-open-link', 'setups-open-link', 'setups-open-link']);
});

test('a link the page cannot use: the message, the address cleaned, nothing picked, no event', () => {
  for (const hash of [goodHash.replace('setup=1', 'setup=2'), goodHash.replace('&s=Gravel', '&s=Moon'), goodHash.replace(/&n=[^&]*/, ''),
    `${goodHash}&pad=${'x'.repeat(8000)}`]) {
    const t = linkPage({ hash });
    assert.equal(t.fns.openLink(), false);
    assert.equal(t.S.linkMsg, 'This link does not hold a setup for this car.');
    assert.deepEqual(t.calls, [['replace', { a: 1 }, '/lancia-stratos/setups/?dev'], ['status']], hash.slice(0, 40));
    assert.deepEqual(t.events, []);
    assert.deepEqual(t.S.links, []);
  }
  // no setup link at all: nothing, not even the address
  for (const hash of ['', '#s=Gravel&fd=2', '#x']) {
    const t = linkPage({ hash });
    assert.equal(t.fns.openLink(), false);
    assert.deepEqual([t.calls, t.events, t.S.linkMsg], [[], [], '']);
  }
});

test('a link opened while the setup on screen has unsaved changes and the player keeps them: listed, not counted', () => {
  const t = linkPage({ hash: goodHash, answer: false });
  assert.equal(t.fns.openLink(), false);
  assert.equal(t.S.links.length, 1, 'there to pick later');
  assert.equal(t.calls.at(-1)[0], 'list');
  assert.deepEqual(t.events, []);
});

test('the list: a link\'s setup first, with "From a link" under its name, and still there once another is picked', () => {
  const t = linkPage({ hash: goodHash });
  t.fns.openLink();
  const S = { ...t.S, data, mine: [], saveStatus: 'idle', comp: { state: 'idle' } };
  let out = null;
  const picked = [];
  const $ = sel => (sel === '#grid' ? { classList: { contains: () => false } } : { replaceChildren: (...k) => { out = k; } });
  const renderList = new Function('$', 'h', 'S', 'driveEntries', 'pick', 'trackEvent', 'settle', 'paramsFor', 'problems', 'valuesFromSave',
    'stageName', 'COMPANION', 'localStorage', `${body('renderList')}\nreturn renderList;`)(
    $, h, S, () => [], src => picked.push(src), () => {}, settle, paramsFor, problems, () => ({}), x => x, false, null);
  const listed = () => {
    renderList();
    const lists = out[1].kids;
    assert.equal(lists[0].tag, 'ul', 'the first thing in the list');
    return lists[0].kids.map(li => li.kids[0]);
  };
  const [btn] = listed();
  assert.equal(text(find(btn, n => n.attrs.class === 't')[0]), 'Loose & fast');
  assert.equal(text(find(btn, n => n.attrs.class === 's')[0]), 'From a link');
  assert.equal(btn.attrs['aria-current'], 'true', 'marked as the setup on screen');
  btn.attrs.onclick();
  assert.deepEqual(picked, [{ kind: 'link', key: t.S.links[0].key }]);
  // another setup on screen: the link's stays, first
  S.current = { kind: 'default', key: tarmac.name };
  const [again] = listed();
  assert.equal(text(find(again, n => n.attrs.class === 's')[0]), 'From a link');
  assert.equal(again.attrs['aria-current'], null);
  assert.equal(out[1].kids[1].tag, 'h3', 'then the game defaults');
});

test('a link\'s setup on screen comes back after a reload with its edits, and in the list', () => {
  let stored = null;
  const S = { data, mine: [], links: [], current: null, compound: null, notes: {}, errors: {}, saved: '', saveName: null };
  const fns = new Function('S', 'slug', 'writeCurrent', 'readDriveSetup', 'driveSetupOwn', 'acceptedValues', 'settle', 'paramsFor', 'compoundFor',
    'allSurfaces', 'setupOf', 'standIn', 'console',
    `${body('rememberCurrent')}\n${body('restoreCurrent')}\n${body('driveCar')}\n${body('driveSetupAsOwn')}\n${body('addLink')}\nreturn { rememberCurrent, restoreCurrent, driveSetupAsOwn, driveCar };`)(
    S, 'car', (_, v) => { stored = JSON.parse(JSON.stringify(v)); }, readDriveSetup, driveSetupOwn, acceptedValues, settle, paramsFor, compoundFor,
    () => ['Snow'], () => { throw new Error('setupOf is not for a link\'s setup'); }, null, console);
  const got = decodeShare(goodHash, data.params);
  const entry = driveSetupOwn(readDriveSetup(got), fns.driveCar());
  const own = fns.driveSetupAsOwn(entry);
  S.current = { kind: 'link', key: entry.key, ...own, base: { ...own.values }, values: { ...own.values, 'Suspensions.Rear.SpringStiffness': 50000 } };
  S.compound = 'GravelMedium';
  fns.rememberCurrent();
  assert.equal(stored.kind, 'link');
  assert.deepEqual(stored.setup, { name: 'Loose & fast', surface: 'Gravel', values: entry.values, compound: 'GravelHard' });
  // the reload
  S.current = null; S.compound = null; S.links = [];
  fns.restoreCurrent(stored);
  assert.equal(S.current.kind, 'link');
  assert.equal(S.current.key, entry.key);
  assert.equal(S.current.name, 'Loose & fast');
  assert.deepEqual(S.current.base, entry.values, 'reset goes back to the link\'s values');
  assert.equal(S.current.values['Suspensions.Rear.SpringStiffness'], 50000, 'the edit is back, as an edit');
  assert.equal(S.current.values['Suspensions.Front.SpringStiffness'], 57500, 'the link\'s own value');
  assert.equal(S.compound, 'GravelMedium');
  assert.deepEqual(S.links, [entry], 'in the list again');
  // kept edits the page would not take: the link's own value stays, the good edit too
  const bad = JSON.parse(JSON.stringify(stored));
  bad.values['Suspensions.Front.SpringStiffness'] = 1e308;
  bad.values['Gearbox.GearboxMain.GearsSet'] = 'NoSuchSet';
  fns.restoreCurrent(bad);
  assert.equal(S.current.values['Suspensions.Front.SpringStiffness'], 57500);
  assert.equal(S.current.values['Gearbox.GearboxMain.GearsSet'], entry.values['Gearbox.GearboxMain.GearsSet']);
  assert.equal(S.current.values['Suspensions.Rear.SpringStiffness'], 50000);
  assert.deepEqual(S.links, [entry], 'still once');
  // a kept link's setup that is not well formed: nothing is restored
  S.current = null; S.links = [];
  fns.restoreCurrent({ ...stored, setup: { ...stored.setup, surface: 'Moon' } });
  assert.deepEqual([S.current, S.links], [null, []]);
});

test('the save dialog\'s first name for a link\'s setup: its name as it is, cut to the limit', () => {
  const first = current => new Function('S', 'SAVE_NAME_MAX', `${body('defaultSaveName')}\nreturn defaultSaveName();`)({ current }, 40);
  assert.equal(first({ kind: 'link', name: 'Loose & fast' }), 'Loose & fast');
  assert.equal(first({ kind: 'link', name: 'n'.repeat(100) }), 'n'.repeat(40));
  assert.equal(first({ kind: 'link', name: `${'n'.repeat(39)} more` }), 'n'.repeat(39), 'no space at the end');
  // the others as before
  assert.equal(first({ kind: 'drive', name: 'Loose' }), 'Loose (edited)');
  assert.equal(first({ kind: 'default', name: 'Gravel · Balanced' }), 'Car Lab Gravel · Balanced');
});

/** shareClicked and shareHash from the page, with the clipboard, the address bar and the timer stood in for. */
function sharePage({ clipboard }) {
  const events = [], replaced = [], timers = [];
  const S = { data, current: { kind: 'default', name: 'Gravel · Balanced', surface: 'Gravel', values: { ...gravel.values, 'Dampers.Front.SlowBump': 3000 } },
    compound: 'GravelMedium' };
  const fn = new Function('S', 'navigator', 'location', 'history', 'setTimeout', 'trackEvent', 'encodeShare', 'SHARE_LABEL', 'SHARE_REFUSED',
    `${body('shareHash')}\n${body('shareClicked')}\nreturn shareClicked;`)(
    S, { clipboard }, { origin: 'https://site.test', pathname: '/lancia-stratos/setups/', search: '?dev' },
    { state: { b: 2 }, replaceState: (st, _, url) => replaced.push([st, url]) }, (f, ms) => timers.push([f, ms]), e => events.push(e), encodeShare,
    'Share setup', 'The link is in the address bar');
  const button = { textContent: 'Share setup', offsetWidth: 97, style: { minWidth: '' } };
  return { S, fn, button, events, replaced, timers };
}

test('Share setup: the link of the setup on screen, with its edits and tyres, to the clipboard; "Copied" for a moment', async () => {
  const copied = [];
  const t = sharePage({ clipboard: { writeText: async s => { copied.push(s); } } });
  await t.fn({ currentTarget: t.button });
  assert.deepEqual(t.events, ['setups-share']);
  assert.equal(copied.length, 1);
  const url = new URL(copied[0]);
  assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://site.test/lancia-stratos/setups/', 'no query');
  const got = decodeShare(url.hash, data.params);
  assert.deepEqual(got, { name: 'Gravel · Balanced', surface: 'Gravel', values: t.S.current.values, compound: 'GravelMedium' });
  assert.deepEqual(t.replaced, []);
  assert.equal(t.button.textContent, 'Copied');
  assert.equal(t.button.style.minWidth, '97px', 'not narrower meanwhile');
  assert.equal(t.timers.length, 1);
  assert.equal(t.timers[0][1], 1500, 'as long as the Gearing tab\'s Copied');
  t.timers[0][0]();
  assert.deepEqual([t.button.textContent, t.button.style.minWidth], ['Share setup', '']);
});

test('Share setup where the browser refuses the clipboard: the link into the address bar, and the button says so', async () => {
  for (const clipboard of [{ writeText: async () => { throw new Error('denied'); } }, undefined]) {
    const t = sharePage({ clipboard });
    await t.fn({ currentTarget: t.button });
    assert.deepEqual(t.events, ['setups-share'], 'counted too');
    assert.equal(t.replaced.length, 1);
    assert.deepEqual(t.replaced[0][0], { b: 2 });
    assert.ok(t.replaced[0][1].startsWith('#setup=1&n=Gravel+%C2%B7+Balanced&s=Gravel&t=GravelMedium&'));
    assert.equal(t.button.textContent, 'The link is in the address bar');
    t.timers[0][0]();
    assert.equal(t.button.textContent, 'Share setup');
  }
});

test('the status bar: Share setup next to Save setup…, with and without the companion app connected; the link\'s message', () => {
  const run = (connected, linkMsg = '') => {
    let out = null;
    const S = { current: { kind: 'default' }, mine: [], saveFile: null, saveStatus: 'idle', saved: '', saveError: '', linkMsg,
      comp: { state: connected ? 'connected' : 'idle' } };
    new Function('$', 'h', 'S', 'DEV', 'COMPANION', 'SAVE_FILE', 'SAVES_PATH', 'NO_SAVE', 'openSaveFile', 'closeSaveFile', 'saveClicked',
      'shareClicked', 'companionLine', 'SHARE_LABEL', `${body('renderStatus')}\nreturn renderStatus;`)(
      () => ({ replaceChildren: (...k) => { out = k; } }), h, S, false, true, 'f.sav', 'p', {}, () => {}, () => {}, () => {}, 'share!',
      saveAs => h('div', { class: 'companion' }, saveAs), 'Share setup')();
    const bar = h('div', {}, ...out);
    const saveAs = find(bar, n => n.attrs.class === 'saveas');
    assert.equal(saveAs.length, 1);
    const buttons = find(saveAs[0], n => n.tag === 'button');
    assert.deepEqual(buttons.map(b => [text(b), b.attrs.class]), [['Share setup', 'act'], ['Save setup…', 'act']]);
    assert.equal(buttons[0].attrs.onclick, 'share!');
    const msg = find(saveAs[0], n => n.attrs.id === 'link-msg')[0];
    assert.equal(msg.attrs.role, 'status');
    assert.equal(msg.attrs.class, 'savemsg bad');
    return text(msg);
  };
  assert.equal(run(true), '');
  assert.equal(run(false), '');
  assert.equal(run(false, 'This link does not hold a setup for this car.'), 'This link does not hold a setup for this car.');
});

test('picking a setup clears the link\'s message', () => {
  const S = { current: { kind: 'default', key: 'x', values: { a: 1 }, base: { a: 1 } }, compound: 'C', linkMsg: 'This link does not hold a setup for this car.' };
  const pick = new Function('S', 'P', 'changed', 'confirm', 'setupOf', 'compoundFor', 'renderAll', 'rememberCurrent', 'shareGearing',
    `${body('pick')}\nreturn pick;`)(S, () => [{ id: 'a' }], changed, () => true,
    () => ({ name: 'T', values: { a: 7 }, surface: 'Tarmac' }), () => 'TarmacSoft', () => {}, () => {}, () => {});
  pick({ kind: 'default', key: 'T' });
  assert.equal(S.linkMsg, '');
});

test('a link\'s setup as setupOf gives it: from the list of links, with its entry; one that is not there: none', () => {
  const entry = driveSetupOwn(readDriveSetup(decodeShare(goodHash, data.params)), { params: data.params, setups: data.setups,
    compounds: data.compounds, surfaces: ['Tarmac', 'Gravel', 'Snow'], paramsFor, compoundFor });
  const S = { data, mine: [], links: [entry] };
  const setupOf = new Function('S', 'driveEntries', 'settle', 'paramsFor', 'valuesFromSave',
    `${body('setupOf')}\n${body('driveSetupAsOwn')}\nreturn setupOf;`)(S, () => [], settle, paramsFor, () => ({}));
  const own = setupOf({ kind: 'link', key: entry.key });
  assert.deepEqual(own, { name: 'Loose & fast', values: entry.values, surface: 'Gravel', track: null, version: null, index: null, entry });
  assert.notEqual(own.values, entry.values, 'a copy: an edit does not change the link\'s values');
  assert.equal(setupOf({ kind: 'link', key: 'gone' }), null);
});
