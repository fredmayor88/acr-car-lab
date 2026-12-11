// The Setups page's texts (js/setups/page.js), from the page's own functions: each function is taken
// from the source and run with the browser's parts stood in for, as replayPage.test.js and
// shareLinkPage.test.js do. Each test gives every shape of text the function can build, in English
// (what the page shows today, word for word); the last ones put a made-up table in force.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as i18n from '../js/i18n.js';
import { rangeTip, check, decimals, isNumeric, format, options, step, parse } from '../js/setups/model.js';
import { CompanionError, refusalText } from '../js/setups/companion.js';
import { rideLanes, rideRefOfLanes } from '../js/setups/derived.js';
import { charUnits } from '../js/svg.js';

const src = readFileSync(new URL('../js/setups/page.js', import.meta.url), 'utf8');

/** A top-level function's source, from `function name(` to its closing brace at column 0. */
function body(name) {
  const m = new RegExp(`\\n(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `function ${name} exists`);
  return src.slice(m.index, src.indexOf('\n}\n', m.index) + 2);
}
/** A top-level const's whole statement: one line, or up to the `};` or `);` that closes it at column 0. */
function constant(name) {
  const m = new RegExp(`\\nconst ${name} = `).exec(src);
  assert.ok(m, `const ${name} exists`);
  const line = src.indexOf('\n', m.index + 1);
  const first = src.slice(m.index, line);
  if (/;$/.test(first)) return `${first}\n`;
  const close = src.slice(line).search(/\n[}\]]\)?;\n/);
  return `${src.slice(m.index, line + close + 4)}\n`;
}

// what page.js takes from js/i18n.js, handed to every function run here (the old code ignores them)
const I18N = ['tr', 'sentences', 'withNodes', 'dateLocale', 'isWide', 'gameText'];
const i18nValues = () => I18N.map(n => i18n[n]);

/** Runs `code` (function sources, then a `return`) with `names` bound to `values`, and the i18n names. */
function run(names, values, code) {
  return new Function(...names, ...I18N, code)(...values, ...i18nValues());
}

// the page's elements as plain objects: { tag, attrs, kids }
const h = (tag, attrs = {}, ...kids) => ({ tag, attrs, kids: kids.flat().filter(k => k !== null && k !== undefined && k !== false) });
const text = n => (n === null || n === undefined || n === false ? '' : typeof n === 'object' ? (n.kids ?? []).map(text).join('') : String(n));
/** An element as a short string: its text, each element inside it marked with its tag and class. */
const ser = n => (typeof n !== 'object' || n === null ? String(n ?? '')
  : `<${n.tag}${n.attrs?.class ? `.${n.attrs.class.replace(/ /g, '.')}` : ''}>${(n.kids ?? []).map(ser).join('')}</${n.tag}>`);
const find = (n, ok) => (typeof n !== 'object' || n === null ? [] : [...(ok(n) ? [n] : []), ...(n.kids ?? []).flatMap(k => find(k, ok))]);

const signed = run([], [], `${constant('signed')}return signed;`);
const mm = run([], [], `${constant('mm')}return mm;`);
const cap = run([], [], `${constant('cap')}return cap;`);

// ------------------------------------------------------------------ the save file and the save dialog

test('openSaveFile: another file than the game\'s setups file says which it is and where the right one is', async () => {
  const S = { saved: 'x' };
  const events = [];
  const open = run(['S', 'pickFiles', 'SAVE_FILE', 'SAVES_PATH', 'useSave', 'keepSave', 'trackEvent', 'renderAll'],
    [S, async () => [{ name: 'Other.sav' }], 'CarSetupsDataSaveSlot.sav', '%LOCALAPPDATA%\\acr\\Saved\\SaveGames',
      () => {}, () => {}, e => events.push(e), () => {}], `${body('openSaveFile')}\nreturn openSaveFile;`);
  await open();
  assert.equal(S.saveStatus, 'error');
  assert.equal(S.saveError, 'That is Other.sav. The setups are in CarSetupsDataSaveSlot.sav, in %LOCALAPPDATA%\\acr\\Saved\\SaveGames.');
  assert.deepEqual(events, ['setups-open-save-error']);
});

/** saveToGame and needsApp, with the companion's state and the values' problems given. */
function saveToGameRun({ connected = true, companion = true, state, bad = 0 } = {}) {
  const said = [], saved = [];
  const S = { current: { values: {} }, comp: { state: state ?? (connected ? 'connected' : 'idle') } };
  const fn = run(['S', 'COMPANION', 'paramsFor', 'problems', 'say', 'saveDirect', 'NO_SAVE'],
    [S, companion, () => [], () => Array.from({ length: bad }, (_, i) => ({ id: `p${i}` })),
      (el, t, b) => said.push([t, b]), async args => { saved.push(args); return true; },
      run(['COMPANION'], [companion], `${constant('NO_SAVE')}return NO_SAVE;`)],
    `${body('needsApp')}\n${body('saveToGame')}\nreturn saveToGame;`);
  return { fn, said, saved };
}

test('saveToGame: what is missing, one problem and several, and why the page cannot save', async () => {
  const say = async (opts, args) => {
    const t = saveToGameRun(opts);
    assert.equal(await t.fn({ name: 'N', track: 'T', surface: 'Gravel', ...args }, {}), false);
    return t.said;
  };
  assert.deepEqual(await say({}, { name: '' }), [['Give the setup a name.', true]]);
  assert.deepEqual(await say({ bad: 1 }), [['Fix 1 value first.', true]]);
  assert.deepEqual(await say({ bad: 3 }), [['Fix 3 values first.', true]]);
  assert.deepEqual(await say({}, { track: '' }), [['Pick a stage.', true]]);
  assert.deepEqual(await say({ connected: false }),
    [['Saving a setup needs the companion app. Get the app, start it, then press Connect.', true]]);
  assert.deepEqual(await say({ state: 'blocked' }),
    [['Saving a setup needs the companion app connected: see the line at the top.', true]]);
  assert.deepEqual(await say({ companion: false }), [['Development mode reads the save file but never writes it.', true]]);
  const ok = saveToGameRun();
  assert.equal(await ok.fn({ name: 'N', track: 'T', surface: 'Gravel' }, {}), true);
  assert.equal(ok.saved.length, 1);
});

test('saveClicked: without the app, the reason beside the button, as a notice', () => {
  const S = { saved: '', comp: { state: 'idle' } };
  const flashed = [];
  const fn = run(['S', 'COMPANION', 'trackEvent', 'renderStatus', '$', 'openSaveDialog', 'NO_SAVE'],
    [S, true, () => {}, () => {}, () => ({ classList: { add: c => flashed.push(c) } }), () => assert.fail('no dialog'),
      run(['COMPANION'], [true], `${constant('NO_SAVE')}return NO_SAVE;`)],
    `${body('needsApp')}\n${body('saveClicked')}\nreturn saveClicked;`);
  fn();
  assert.equal(S.saved, 'Saving a setup needs the companion app. Get the app, start it, then press Connect.');
  assert.deepEqual(flashed, ['flash']);
});

/** saveDirect with the save stood in for: `fail` is the error the save throws, if any. */
async function saveDirectRun(fail) {
  const S = { comp: {}, saved: '' };
  const said = [];
  const fn = run(['S', 'saveThrough', 'companion', 'parseSave', 'withSetup', 'templateIn', 'useSave', 'showSaved', 'trackEvent',
    'renderAll', 'renderStatus', 'loseCompanion', 'say', 'refusalText', 'SAVE_FILE'],
  [S, async () => { if (fail) throw fail; return { bytes: new Uint8Array(1), etag: 'e' }; }, {}, () => ({}), () => null, () => null,
    () => {}, () => {}, () => {}, () => {}, () => {}, async () => {}, (el, t, b) => said.push([t, b]), refusalText, 'f.sav'],
  `let compRun = 0;\n${body('saveDirect')}\nreturn saveDirect;`);
  const ok = await fn({ name: 'Loose', track: 'T', surface: 'Gravel', params: [] }, {});
  return { ok, S, said };
}

test('saveDirect: the line after a save, and the refusal\'s sentence in the dialog', async () => {
  const done = await saveDirectRun(null);
  assert.equal(done.ok, true);
  assert.equal(done.S.saved,
    'Saved "Loose" into the game. Start the game to use it. The companion app kept the file from before as a backup.');
  const refused = await saveDirectRun(new CompanionError('game-running'));
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.said, [['Not saved: the game is running. Close the game and press Save again.', true]]);
  assert.equal(refused.S.saved, '');
});

// ------------------------------------------------------------------ the companion app's line

/** companionLine's elements for a state of the companion. */
function companionLineRun(comp, saveAs = null) {
  const S = { comp: { gameRunning: false, hasSave: true, problem: '', ...comp } };
  return run(['S', 'h', 'GET_APP', 'STOPPED', 'trackEvent', 'disconnectCompanion', 'connectCompanion'],
    [S, h, 'https://get', run([], [], `${constant('STOPPED')}return STOPPED;`), () => {}, () => {}, () => {}],
    `${body('companionLine')}\nreturn companionLine;`)(saveAs);
}

test('companionLine: every state\'s sentence, its style, and the buttons', () => {
  const line = comp => ser(companionLineRun(comp));
  const intro = 'The companion app saves your setups straight into the game and records your drives, so you can replay and analyse them here. It is free.';
  const tail = '<a.act>Get the app</a><span.hint>·</span><button.linkbtn>Connect</button></div>';
  assert.equal(line({ state: 'idle' }), `<div.conn><span>${intro}</span>${tail}`);
  assert.equal(line({ state: 'connecting' }), `<div.conn><span>${intro}</span>${tail}`);
  assert.equal(line({ state: 'asking' }),
    `<div.conn><span>Your browser is asking if this page may reach apps on this PC. Allow it, then press Connect again.</span>${tail}`);
  assert.equal(line({ state: 'missing' }),
    `<div.conn><span.bad>The companion app did not answer. Start acr-car-lab-companion.exe, then press Connect again.</span>${tail}`);
  assert.equal(line({ state: 'blocked' }),
    `<div.conn><span.bad>Your browser is blocking this page from reaching apps on this PC. Allow it in the site settings (the icon left of the address), then press Connect again.</span>${tail}`);
  assert.equal(line({ state: 'lost' }),
    `<div.conn><span.bad>The companion app stopped answering. Start it again, then press Connect.</span>${tail}`);
  assert.equal(line({ state: 'old' }), `<div.conn><span.bad>This companion app is too old for this page. Get the current one.</span>${tail}`);
  const on = '<div.conn><span.ok>●</span>';
  const off = '<button.linkbtn>Disconnect</button></div>';
  assert.equal(line({ state: 'connected' }), `${on}Companion app connected. Setups are read from the game and saved into it.${off}`);
  assert.equal(line({ state: 'connected', gameRunning: true }),
    `${on}Companion app connected. The game is running: close it before you save a setup.${off}`);
  assert.equal(line({ state: 'connected', hasSave: false }),
    `${on}Companion app connected, but the game has no setups file yet. Save one setup in the game first.${off}`);
  assert.equal(line({ state: 'connected', problem: 'P' }), `${on}<span.bad>P</span>${off}`);
});

test('applyCompanion: the app\'s problem and a file the page cannot read, said on the companion line', () => {
  const apply = (got, useSave = () => {}) => {
    const S = { comp: {} };
    run(['S', 'useSave', 'SAVE_FILE'], [S, useSave, 'f.sav'], `${body('applyCompanion')}\nreturn applyCompanion;`)(got);
    return S.comp.problem;
  };
  assert.equal(apply({ failed: { reason: 'disk full', message: 'm' } }), 'Companion app connected, but it reported a problem: disk full');
  assert.equal(apply({ failed: { message: 'The companion app could not read the save' } }),
    'Companion app connected, but it reported a problem: The companion app could not read the save');
  assert.equal(apply({ status: { save: { modified: 0 } }, file: { bytes: 1, etag: 'e' } }, () => { throw new Error('Bad file'); }),
    'Companion app connected, but this page cannot read the game\'s setups file: Bad file');
});

// ------------------------------------------------------------------ the status bar and the list

/** renderStatus's elements: one `div` per line. */
function statusRun(S0, { dev = false, companion = true, line = () => h('div', { class: 'companion' }) } = {}) {
  let out = null;
  const S = { current: { kind: 'default' }, mine: [], saveFile: null, saveStatus: 'idle', saved: '', saveError: '', linkMsg: '',
    comp: { state: 'idle' }, ...S0 };
  run(['$', 'h', 'S', 'DEV', 'COMPANION', 'SAVE_FILE', 'SAVES_PATH', 'NO_SAVE', 'openSaveFile', 'closeSaveFile', 'saveClicked',
    'shareClicked', 'companionLine', 'SHARE_LABEL'],
  [() => ({ replaceChildren: (...k) => { out = k; } }), h, S, dev, companion, 'CarSetupsDataSaveSlot.sav', 'P:\\Saves',
    run(['COMPANION'], [companion], `${constant('NO_SAVE')}return NO_SAVE;`), () => {}, () => {}, () => {}, () => {}, line, 'Share setup'],
  `${body('renderStatus')}\nreturn renderStatus;`)();
  return out;
}

test('renderStatus: the file picker\'s hint, the file\'s line in its four forms, the error, the save\'s message and its style', () => {
  const idle = statusRun({}, { companion: false });
  assert.equal(ser(idle[0]).replace(/<span\.saveas>.*<\/span>/, ''),
    '<div.conn><button.act>Open save file</button><span.hint>To list your setups: use the companion app, or open '
    + '<b>CarSetupsDataSaveSlot.sav</b> in <code.path>P:\\Saves</code>.</span></div>');
  assert.equal(find(idle[0], n => n.tag === 'code')[0].attrs.title, 'Copy, then paste into the file dialog\'s address bar');
  const time = new Date(2026, 11, 7, 14, 5);
  const when = time.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const ready = (n, withTime, dev = false) => ser(statusRun({ saveStatus: 'ready', mine: Array(n).fill({}),
    saveFile: withTime ? { time } : null }, { dev, companion: false })[0]).replace(/<span\.saveas>.*<\/span>/, '');
  const buttons = '<button.linkbtn>Open again</button><button.linkbtn>Close</button></div>';
  assert.equal(ready(1, false), `<div.conn><span.ok>●</span> Save file: 1 setup of this car${buttons}`);
  assert.equal(ready(2, false), `<div.conn><span.ok>●</span> Save file: 2 setups of this car${buttons}`);
  assert.equal(ready(1, true), `<div.conn><span.ok>●</span> Save file: 1 setup of this car (file from ${when})${buttons}`);
  assert.equal(ready(0, true), `<div.conn><span.ok>●</span> Save file: 0 setups of this car (file from ${when})${buttons}`);
  assert.equal(ready(3, true, true), '<div.conn><span.ok>●</span> Save file: 3 setups of this car</div>', 'development mode: no time');
  const closeBtn = find(statusRun({ saveStatus: 'ready', saveFile: { time } }, { companion: false })[0], n => text(n) === 'Close')[0];
  assert.equal(closeBtn.attrs.title, 'Stop using this file; the page forgets it');
  assert.equal(ser(statusRun({ saveStatus: 'error', saveError: 'E' }, { companion: false })[0]).replace(/<span\.saveas>.*<\/span>/, ''),
    '<div.conn><button.act>Open save file</button><span.bad>E</span></div>');
  // the buttons and the message beside them
  const saveAs = S => find(statusRun(S, { companion: false })[0], n => n.attrs.class === 'saveas')[0];
  assert.equal(ser(saveAs({})), '<span.saveas><button.act>Share setup</button><button.act>Save setup…</button>'
    + '<span.savemsg></span><span.savemsg.bad></span></span>');
  const msg = S => find(saveAs(S), n => n.attrs.id === 'save-msg')[0].attrs.class;
  assert.equal(msg({ saved: 'Development mode reads the save file but never writes it.', savedKind: 'need' }), 'savemsg need');
  assert.equal(msg({ saved: 'Saved "x" into the game.', savedKind: 'done' }), 'savemsg good');
  assert.equal(msg({ saved: 'The link is in the address bar.', savedKind: 'link' }), 'savemsg good');
});

/** renderList's body, with own setups given as [{ name, version, bad }] (bad: how many values are not legal). */
function listRun(mine, S0 = {}, { companion = false, stage = id => `Stage ${id}`, pick = () => {} } = {}) {
  let out = null;
  const time = new Date(2026, 11, 7, 14, 5);
  const S = { data: { gameVersion: '0.7', setups: [{ name: 'Tarmac · Balanced', surface: 'Tarmac', preset: 'Balanced', values: {} }], params: [] },
    current: null, links: [], saveStatus: 'ready', comp: { state: 'idle' },
    mine: mine.map(m => ({ name: m.name, version: m.version, track: 'st', surface: 'Gravel', time, raw: m.bad ?? 0 })), ...S0 };
  const collapsed = S0.collapsed ?? false;
  const $ = sel => (sel === '#grid' ? { classList: { contains: () => collapsed } } : { replaceChildren: (...k) => { out = k; } });
  run(['$', 'h', 'S', 'driveEntries', 'pick', 'trackEvent', 'settle', 'paramsFor', 'problems', 'valuesFromSave', 'stageName',
    'COMPANION', 'localStorage'],
  [$, h, S, () => [], pick, () => {}, (p, v) => v, () => [], (ps, v) => Array(v.bad ?? 0).fill({}),
    (ps, raw) => ({ bad: raw }), stage, companion, null],
  `${body('shownName')}\n${body('renderList')}\nreturn renderList;`)();
  return { out, date: time.toLocaleDateString() };
}

test('renderList: the toggle, the headings, an own setup\'s line and its warning in every form, the hints', () => {
  const { out, date } = listRun([{ name: 'A', version: '0.7.1.0' }, { name: 'B', version: '0.7.1.0', bad: 1 },
    { name: 'C', version: '0.7.1.0', bad: 2 }, { name: 'D', version: '0.6.3.0' }, { name: 'E', version: '0.6.3.0', bad: 1 },
    { name: 'F', version: '0.6.3.0', bad: 4 }]);
  assert.equal(text(out[0]), '‹ Hide');
  assert.equal(listRun([], { collapsed: true }).out[0].kids[0], 'Setups ›');
  const heads = find(out[1], n => n.tag === 'h3').map(text);
  assert.deepEqual(heads, ['Game defaults', 'Your setups']);
  const items = find(out[1], n => n.tag === 'button').map(b => find(b, n => n.tag === 'span').map(text));
  assert.deepEqual(items, [
    ['Tarmac · Balanced', 'Game default · ACR 0.7'],
    ['A', `Stage st · Gravel · ${date}`],
    ['B', `Stage st · Gravel · ${date}`, '1 value not legal'],
    ['C', `Stage st · Gravel · ${date}`, '2 values not legal'],
    ['D', `Stage st · Gravel · ${date}`, 'Made in ACR 0.6'],
    ['E', `Stage st · Gravel · ${date}`, 'Made in ACR 0.6: 1 value no longer legal'],
    ['F', `Stage st · Gravel · ${date}`, 'Made in ACR 0.6: 4 values no longer legal'],
  ]);
  const hint = (S0, opts) => text(find(listRun([], S0, opts).out[1], n => n.attrs.class === 'hint')[0]);
  assert.equal(hint({}), 'None for this car yet.');
  assert.equal(hint({ saveStatus: 'idle' }), 'Open your save file above to list them.');
  assert.equal(hint({ saveStatus: 'idle' }, { companion: true }), 'Connect the companion app, or open your save file above, to list them.');
  assert.equal(hint({ saveStatus: 'idle', comp: { state: 'connected', problem: '' } }, { companion: true }), 'None for this car yet.');
  assert.equal(hint({ saveStatus: 'idle', comp: { state: 'connected', problem: 'x' } }, { companion: true }),
    'Not listed: see the line at the top.');
});

// ------------------------------------------------------------------ the measurements, their tips and the warnings

const tipsRun = () => run(['h'], [h], `${constant('lead')}${constant('TIPS')}${constant('APPROX')}return { TIPS, APPROX };`);

test('TIPS and APPROX: every paragraph, the bold lead-ins and what follows them', () => {
  const { TIPS, APPROX } = tipsRun();
  const para = l => [].concat(l).map(ser).join('');
  const all = Object.fromEntries(Object.entries(TIPS).map(([k, v]) => [k, Array.isArray(v) ? v.map(para)
    : Object.fromEntries(Object.entries(v).map(([kk, vv]) => [kk, vv.map(para)]))]));
  assert.deepEqual(all, {
    bump: [
      'A rubber block the suspension meets when it compresses far enough. It pushes back harder the more it is squashed, so the suspension never hits metal.',
      '<b>… mm of wheel travel free:</b> how far the wheel can still go up from ride height before it touches the rubber.',
      '<b>Touching, carries …% of the weight:</b> the car already sits on the rubber at rest. Over bumps that corner is much stiffer than its spring alone.',
    ],
    droop: [
      'The limit on how far the suspension can extend, for example a wheel hanging in a dip or lifted off the ground.',
      '<b>… mm of wheel travel free:</b> how far the wheel can still drop from ride height before it reaches the droop stop.',
      '<b>Topped out, pulls down … N:</b> the spring pushes up harder than the car weighs, so the suspension sits fully extended and the stop holds the body down with that force. That wheel cannot drop any further into a dip.',
    ],
    rideHeight: ['How far the body can drop at each axle before its floor touches the ground. The floor\'s shape comes from the game\'s own model of the car. Mud flaps and suspension arms can hang lower. The tyres\' squash under the car\'s weight is included.'],
    wheelRate: ['How stiff the suspension is at the wheel. Think about it as an effective spring rate after taking into account the levers.'],
    motionRatio: ['How far the spring moves for each millimetre of wheel movement. 0.58 means 5.8 mm of spring for 10 mm of wheel. Wheel rate = spring rate × motion ratio².'],
    rake: ['How much the body is tilted nose-down or nose-up, measured between the two axles. 0 mm: the body is level. A positive number: the rear is higher than the front.'],
    camber: ['The camber the wheel really has where the car rests with this setup. The Camber setting is exact only at the height the car was designed to sit at. Higher or lower than that, the suspension arms tilt the wheel a little, so this number can differ from the setting.'],
    toe: ['The toe each wheel really has where the car rests with this setup. The degrees shown next to the Toe setting are for the height the car was designed to sit at. Higher or lower than that, the suspension turns the wheel in or out a little, so the two numbers can differ slightly.'],
    frequency: ['How many times per second the car would bounce on that axle\'s springs, without the dampers. Higher means a firmer, busier ride; lower means softer, with more body movement.'],
  });
  // drive round 113 (the owner's ask): the line without its first half
  assert.equal(APPROX, 'If the car drives fine, don\'t worry about it.');
});

/** One axle's measures for the harnesses; `over` replaces any part. */
const axleM = over => ({
  m: { toeOut: 0, toeSetting: 0, bump: null, droop: null, rideHeight: 0.123, travel: 0.01, wheelRate: 60000,
    springRate: 50000, motionRatio: 0.58, frequency: 1.7, camber: -2.5, ...over.m },
  loadedRadius: 0.3, tyre: { code: '205/65 R15', width: 0.205, radius: 0.325 }, stiffness: 250000, squash: 0.0094,
  disc: { diameter: 0.3, thickness: 0.028 }, ...over.top,
});
const measuresS = (front, rear, game = {}) => ({
  measures: { front: axleM(front), rear: axleM(rear) },
  axles: { front: { cornerMass: 300, sprungMass: 280 }, rear: { cornerMass: 250, sprungMass: 230 } },
  game: { baseY: { front: 0, rear: 0 }, floorSlope: 0, wheelbase: 2.5, ...game },
  current: { values: {} },
});

/** measureRows's rows, each as [the head as a string, then each cell as a string]; tips as the paragraphs they get. */
function rowsRun(S, tips = []) {
  const rows = run(['S', 'h', 'tip', 'TIPS', 'signed', 'mm'],
    [S, h, (...lines) => { tips.push(lines); return h('tip'); }, tipsRun().TIPS, signed, mm],
    `${body('measureRows')}\nreturn measureRows;`)();
  return rows.map(r => r.kids.map(ser));
}

test('measureRows: every row, with a stop touched and topped out, the ride height in its one form, the rake each way', () => {
  const touching = { m: { bump: { compression: 0.002, share: 0.3, force: 1234, freeAtWheel: 0, mount: 'damper' },
    droop: { compression: 0, freeAtWheel: 0.04, retainer: true }, toeOut: 0.1 } };
  const topped = { m: { bump: { compression: 0, freeAtWheel: 0.03, mount: 'spring' },
    droop: { compression: 0.001, force: 500, freeAtWheel: 0, retainer: true }, toeOut: -0.2, travel: -0.002 } };
  // the three cells with a dim part inside a sentence: the space between the two is part of the sentence's key
  // now, so it sits before the dim span instead of inside it; the text is the same, word for word
  const cells = rowsRun(measuresS(touching, topped));
  const plainText = cell => cell.replace(/<[^>]*>/g, '');
  assert.deepEqual([cells[3][1], cells[5][1], cells[7][1]].map(plainText), ['touching: carries 30% of the weight 1234 N, 2.0 mm into the rubber',
    '60.0 kN/m with the bump stop spring alone 50.0 kN/m', '1.70 Hz with the bump stop spring alone 2.13 Hz']);
  assert.deepEqual(cells, [
    ['<th>Weight on the axle<span.mnote>1100 kg in all with fuel and crew</span></th>', '<td>600 kg (55 %)</td>', '<td>500 kg (45 %)</td>'],
    ['<th>Ride height<tip></tip></th>', '<td>123 mm</td>', '<td>123 mm</td>'],
    ['<th>Rake<tip></tip><span.mnote>body tilt between the axles, 0 = level</span></th>', '<td>+12 mm<span.dim> (rear higher, 0.28°)</span></td>'],
    ['<th>Bump stop<tip></tip></th>', '<td><span.bad>touching: carries 30% of the weight <span.dim>1234 N, 2.0 mm into the rubber</span></span></td>',
      '<td>30 mm (100%) of wheel travel free</td>'],
    ['<th>Droop stop<tip></tip><span.mnote>a strap</span></th>', '<td>40 mm (100%) of wheel travel free</td>',
      '<td><span.bad>topped out: pulls down 500 N</span></td>'],
    ['<th>Wheel rate<tip></tip><span.mnote>spring × motion ratio²</span></th>',
      '<td><span>60.0 kN/m with the bump stop <span.dim>spring alone 50.0 kN/m</span></span></td>', '<td>50.0 kN/m</td>'],
    ['<th>Motion ratio<tip></tip></th>', '<td>0.58</td>', '<td>0.58</td>'],
    ['<th>Ride frequency<tip></tip></th>', '<td><span>1.70 Hz with the bump stop <span.dim>spring alone 2.13 Hz</span></span></td>',
      '<td>2.35 Hz</td>'],
    ['<th>Camber at ride height<tip></tip></th>', '<td>-2.50°</td>', '<td>-2.50°</td>'],
    ['<th>Toe per wheel<tip></tip><span.mnote>at ride height</span></th>', '<td>0.10° out</td>', '<td>0.20° in</td>'],
    ['<th>Tyre</th>', '<td><span>205/65 R15<span.dim> 205 wide, 650 tall</span></span></td>',
      '<td><span>205/65 R15<span.dim> 205 wide, 650 tall</span></span></td>'],
    ['<th>Tyre stiffness<span.mnote>the game\'s carcass rate plus a gain per psi</span></th>',
      '<td><span>250 kN/m<span.dim> squashed 9.4 mm at rest</span></span></td>', '<td><span>250 kN/m<span.dim> squashed 9.4 mm at rest</span></span></td>'],
    ['<th>Brake disc</th>', '<td>300 × 28 mm</td>', '<td>300 × 28 mm</td>'],
  ]);
  // no stops, no disc; the rake the other way, then level. Drive round 111: the ride height has one form on every
  // car, the floor's height in mm with no note, its help and the rake's from TIPS
  const plain = { m: { rideHeight: 0.0874 }, top: { disc: null } };
  const tips = [];
  const rows = rowsRun(measuresS(plain, { ...plain, m: { ...plain.m, rideHeight: 0.1416, travel: 0.03 } }), tips);
  assert.deepEqual(rows[1], ['<th>Ride height<tip></tip></th>', '<td>87 mm</td>', '<td>142 mm</td>']);
  // the first two tips (Weight on the axle has none): the Ride height row's, then the Rake row's
  assert.deepEqual(tips[0], tipsRun().TIPS.rideHeight);
  assert.deepEqual(tips[1], tipsRun().TIPS.rake);
  assert.deepEqual(rows[2], ['<th>Rake<tip></tip><span.mnote>body tilt between the axles, 0 = level</span></th>',
    '<td>−20 mm<span.dim> (front higher, 0.46°)</span></td>']);
  assert.deepEqual(rows.slice(3, 5).map(r => r.slice(1)), [['<td>—</td>', '<td>—</td>'], ['<td>—</td>', '<td>—</td>']]);
  assert.deepEqual(rows[9].slice(1), ['<td>0.00°</td>', '<td>0.00°</td>']);
  assert.deepEqual(rows[12].slice(1), ['<td>—</td>', '<td>—</td>']);
  assert.deepEqual(rowsRun(measuresS(plain, plain))[2].slice(1), ['<td>±0 mm<span.dim> (level)</span></td>']);
  // the stops' notes: one kind on both axles, else none
  const note = (f, r) => rowsRun(measuresS({ m: { bump: f } }, { m: { bump: r } }))[3][0];
  const free = { compression: 0, freeAtWheel: 0.02 };
  assert.equal(note({ ...free, mount: 'damper' }, { ...free, mount: 'damper' }), '<th>Bump stop<tip></tip><span.mnote>rubber on the damper</span></th>');
  assert.equal(note({ ...free, mount: 'spring' }, { ...free, mount: 'spring' }), '<th>Bump stop<tip></tip><span.mnote>rubber on the spring</span></th>');
  assert.equal(note(free, free), '<th>Bump stop<tip></tip><span.mnote>a rubber block</span></th>');
  assert.equal(note(free, null), '<th>Bump stop<tip></tip><span.mnote>a rubber block</span></th>');
});

test('stopWarnings, renderWarnings and renderMeasures: the axle that sits on a stop, said for the front and the rear', () => {
  const on = { m: { bump: { compression: 0.002, share: 0.31, force: 1, freeAtWheel: 0 }, droop: { compression: 0.001, force: 1 } } };
  const S = measuresS(on, on);
  const warnings = run(['S', 'cap'], [S, cap], `${body('stopWarnings')}\nreturn stopWarnings;`)();
  assert.deepEqual(warnings, ['Front sits on its bump stop: 31% of the weight', 'Front topped out on its droop stop',
    'Rear sits on its bump stop: 31% of the weight', 'Rear topped out on its droop stop']);
  // the box under the 3D view: the stops, a value that is not legal, then the approximation line
  let box = null;
  const boxEl = { replaceChildren: (...k) => { box = k; } };
  run(['S', 'h', '$', 'problems', 'P', 'stopWarnings', 'APPROX'],
    [{ ...S, data: { params: [{ id: 'a', label: 'Toe Front' }] } }, h, () => boxEl, () => [{ id: 'a' }, { id: 'zz' }], () => [],
      () => warnings.slice(0, 1), tipsRun().APPROX], `${body('renderWarnings')}\nreturn renderWarnings;`)();
  assert.deepEqual(box.map(ser), ['<p>Front sits on its bump stop: 31% of the weight</p>', '<p>Toe Front: not a legal value</p>',
    '<p>zz: not a legal value</p>', '<p.approx>If the car drives fine, don\'t worry about it.</p>']);
  // the Measurements panel: its head, the lines for an axle on its bump stop, the table's heads
  const panel = S0 => {
    let out = null;
    run(['S', 'h', '$', 'measureRows', 'stopWarnings', 'APPROX', 'setPinMeasures', 'cap'],
      [S0, h, () => ({ replaceChildren: (...k) => { out = k; } }), () => [], () => ['x'], tipsRun().APPROX, () => {}, cap],
      `${body('renderMeasures')}\nreturn renderMeasures;`)();
    return out;
  };
  assert.deepEqual(panel({ measures: null }).map(ser), ['<h2>Measurements</h2>', '<p.cap>Loading…</p>']);
  const full = panel(measuresS(on, { m: {} }));
  assert.deepEqual(full.map(ser), [
    '<div.mhead><h2>Measurements</h2><label.exag.pinbox><input></input>Pin</label></div>',
    '<p.cap>Worked out from the car\'s geometry in the game files.</p>',
    '<p.cap.axlewarn>Front: sits on its bump stop. The rubber carries 31% of the corner\'s weight, so over bumps the front is much stiffer than its spring alone: 60 kN/m at the wheel instead of 50 kN/m.</p>',
    '<p.cap>If the car drives fine, don\'t worry about it.</p>',
    '<div.mwrap><table.mtable><thead><tr><th></th><th>Front</th><th>Rear</th></tr></thead><tbody></tbody></table></div>',
  ]);
  assert.equal(full[0].kids[1].attrs.title, 'Keep the measurements in view beside the setup values');
  const rear = panel(measuresS({ m: {} }, on));
  assert.equal(ser(rear[2]), '<p.cap.axlewarn>Rear: sits on its bump stop. The rubber carries 31% of the corner\'s weight, so over bumps the rear is much stiffer than its spring alone: 60 kN/m at the wheel instead of 50 kN/m.</p>');
});

// ------------------------------------------------------------------ the editor

/** hintFor's hint for a setting of the front axle, with the front's measures given. */
function hintRun(frontM, p, values = {}) {
  const S = measuresS({ m: frontM }, {});
  S.current.values = values;
  return ser(run(['S', 'h', 'signed', 'mm'], [S, h, signed, mm], `${body('hintFor')}\nreturn hintFor;`)({ axle: 'Front', id: 'x', ...p }));
}

test('hintFor: every hint, the ride height with and without the bump stop, toe each way', () => {
  const stop = { bump: { compression: 0.001 } };
  // drive round 111: the ring's hint in its one form, on every car
  assert.equal(hintRun({}, { suffix: 'AdjusterRing' }), '123 mm ride height');
  assert.equal(hintRun(stop, { suffix: 'AdjusterRing' }), '<span>123 mm ride height, <span.onstop>on the bump stop</span></span>');
  assert.equal(hintRun({ rideHeight: 0.0416 }, { suffix: 'AdjusterRing' }), '42 mm ride height');
  // the forms that served the cars without ride-height points are gone
  for (const gone of ['rideKind', 'rideChange', 'against the Tarmac default']) assert.ok(!src.includes(gone), gone);
  assert.equal(hintRun({}, { suffix: 'SpringStiffness' }), '50.0 kN/m at the wheel · 2.13 Hz');
  assert.equal(hintRun({}, { suffix: 'Camber' }, { x: -2.5 }), '');
  assert.equal(hintRun({}, { suffix: 'Camber' }, { x: -2 }), '-2.50° at ride height');
  assert.equal(hintRun({ toeSetting: 0 }, { suffix: 'Toe' }), 'no toe');
  assert.equal(hintRun({ toeSetting: 0.1 }, { suffix: 'Toe' }), '0.10° out per wheel, 0.20° total');
  assert.equal(hintRun({ toeSetting: -0.15 }, { suffix: 'Toe' }), '0.15° in per wheel, 0.30° total');
  assert.equal(hintRun({}, { suffix: 'Disc' }), '300 mm × 28 mm');
  assert.equal(hintRun({}, { suffix: 'Other' }), '');
  assert.equal(hintRun({}, { suffix: 'Toe', axle: 'Both' }), '');
});

test('drive round 121 (round 129: per lane; fix 1: and the ride points): floorPoints is each lane\'s hull (S.game.floorLanes) at that lane\'s x, over the whole body, lane 0 first, each point with its lane; a lane without a point gives none; then one ride point per lane and axle with a ride value (S.game.rideLanes), front first', async () => {
  const { floorHull } = await import('../js/setups/derived.js');
  // a nose and a tail far behind and ahead of the axles; a bump at 0 off the middle lane's hull; lane 1 one point; lane 4 none
  const mid = [{ z: -2, y: -0.2 }, { z: -1, y: -0.38 }, { z: 0, y: -0.3 }, { z: 1, y: -0.4 }, { z: 1.5, y: -0.25 }];
  const lanes = [{ x: -0.48, profile: [{ z: -1, y: -0.3 }, { z: 1, y: -0.31 }] }, { x: -0.24, profile: [{ z: 0.5, y: -0.36 }] },
    { x: 0, profile: mid }, { x: 0.24, profile: [{ z: -1.5, y: -0.25 }, { z: -0.5, y: -0.2 }, { z: 0.5, y: -0.33 }] }, { x: 0.48, profile: [] }];
  // fix 1: ride values (from the wheel centre) for lanes 0 and 2 at the front, lane 3 at the rear
  const rides = { front: [{ x: -0.48, lane: 0, y: -0.2 }, { x: 0, lane: 2, y: -0.25 }], rear: [{ x: 0.24, lane: 3, y: -0.19 }] };
  const S = { game: { floorLanes: lanes, rideLanes: rides, baseY: { front: -0.1, rear: -0.06 } } };
  const L = { zf: 1.2, zr: -1.3, bodyY: z => 0.3 + 0.01 * z };
  const pts = run(['S', 'floorHull'], [S, floorHull], `${body('floorPoints')}\nreturn floorPoints;`)(L);
  const baseY = z => -0.06 + (-0.1 + 0.06) * (z + 1.3) / 2.5;
  const want = [[-0.48, -1, 0, -0.3], [-0.48, 1, 0, -0.31], [-0.24, 0.5, 1, -0.36],
    ...[-2, -1, 1, 1.5].map(z => [0, z, 2, mid.find(q => q.z === z).y]), [0.24, -1.5, 3, -0.25], [0.24, 0.5, 3, -0.33]];
  const hull = pts.slice(0, want.length);
  assert.deepEqual(hull.map(p => [p.x, p.z, p.lane, p.ride]), want.map(([x, z, lane]) => [x, z, lane, undefined]));
  hull.forEach((p, i) => assert.ok(Math.abs(p.h0 - (L.bodyY(p.z) - baseY(p.z) + want[i][3])) < 1e-12, `${i}: ${p.h0}`));
  // the ride points: at the lane's x and the axle's z, the body's static height there plus the ride value
  const ride = pts.slice(want.length);
  assert.deepEqual(ride.map(p => [p.x, p.z, p.lane, p.ride]), [[-0.48, 1.2, 0, 'front'], [0, 1.2, 2, 'front'], [0.24, -1.3, 3, 'rear']]);
  [-0.2, -0.25, -0.19].forEach((y, i) => assert.ok(Math.abs(ride[i].h0 - (L.bodyY(ride[i].z) + y)) < 1e-12, `ride ${i}: ${ride[i].h0}`));
  // no plane's four stops, no profile of its own: the lanes alone
  assert.ok(!src.includes('PROFILE_FLOOR') && !src.includes('floorStops') && !src.includes('floorProfileFor'));
  assert.match(body('useGame'), /\n {2}game\.floorLanes = floorLanes\(body\);\n/);
});

test('drive round 122 (round 129 fix 1: per lane): useGame measures ride height once, per lane at the axles (rideLanes) and the least of them (rideRefOfLanes), after the lanes are set', () => {
  const useGame = body('useGame');
  const lanesAt = useGame.indexOf('\n  game.floorLanes = '), refAt = useGame.indexOf('\n  game.rideLanes = rideLanes(body, game);\n  game.rideRef = rideRefOfLanes(game.rideLanes);\n');
  assert.ok(lanesAt > 0 && refAt > lanesAt, 'rideRef set from the lanes\' ride values after the lanes');
  assert.equal(useGame.match(/game\.rideRef = /g).length, 1);
  assert.ok(!src.includes('rideRefFor') && !src.includes('rideRefOf('));
});

test('drive round 121: simFrame hands the view the floor\'s contact: each axle\'s grounded sides next to its heights, and the deepest point\'s depth', () => {
  const frame = body('simFrame');
  assert.match(frame, /\n {2}const contact = floorContact\(SIM\.sim\.floorTouch\(\), SIM\.axleZ\);\n/);
  // round 121 fix 1: each label's give next to its grounded, and the scene no depth of its own; the body's height at the
  // wheel from where it rests on its suspension alone, as the floor's points are measured
  assert.match(frame, /\n {6}heights\[c\.side\] = M\.loadedRadius - M\.m\.travel \+ c\.rise;\n/);
  assert.match(frame, /axles\[w\] = \{ [^\n]*heights, grounded: contact\.grounded\[w\], give: contact\.give\[w\], [^\n]*\};\n/);
  // round 122: and the touching points (the test below)
  assert.match(frame, /\n {2}view\.set\(\{ car: S\.game, axles, body: \{ y: s\.y, p: s\.p, r: s\.r \}, touching: contact\.touching \}\);\n/);
  assert.match(body('buildSim'), /\n {2}SIM\.axleZ = \{ front: L\.zf, rear: L\.zr \};[^\n]*\n/);
});

test('drive round 121: renderView, at rest before the simulation runs, hands the view the floor\'s contact from its points at their static heights (restContact, through floorContact)', () => {
  const rest = body('restContact');
  // round 129: each point with its lane
  assert.match(rest, /floorContact\(floorPoints\(L\)\.map\(q => \(\{ x: q\.x, z: q\.z, lane: q\.lane, depth: Math\.max\(0, -q\.h0\) \}\)\), \{ front: L\.zf, rear: L\.zr \}\)/);
  const view = body('renderView');
  // round 129 fix 1: only while the floor is in the contact (floorInContact); else none
  assert.match(view, /\n {2}const L = viewLayout\(\{ car: S\.game, axles: S\.measures \}\);\n {2}const contact = floorInContact\(\) \? restContact\(L\) : floorContact\(\[\], \{ front: L\.zf, rear: L\.zr \}\);\n/);
  // round 122: and the touching points
  assert.match(view, /loadedRadius: S\.measures\[w\]\.loadedRadius, grounded: contact\.grounded\[w\], give: contact\.give\[w\] \}\]\)\), touching: contact\.touching \}\);\n/);
});

test('drive round 122: the scene gets the floor points on the ground (floorContact touching) in press and lift and at rest, never in a replay', () => {
  for (const fn of ['simFrame', 'renderView']) assert.equal(body(fn).match(/touching: contact\.touching/g)?.length, 1, fn);
  assert.match(body('floorContact'), /\n {2}return \{ depth, grounded, give, touching \};\n/);
  // the replay's frame hands none
  assert.ok(!body('drawMoment').includes('touching'), 'drawMoment');
});

test('drive round 129 fix 1: the Floor checkbox decides, read in one place (floorInContact), whether the floor is in press and lift: buildSim hands the simulation its points only then, and the simulation is rebuilt when it changes as for a changed value; at rest the contact is worked out only then; showFloor is the drawing', () => {
  // read in one place: the checkbox, as #weld is (round 129 had it read nowhere but the drawing)
  assert.equal(src.match(/\$\('#floorbox'\)/g).length, 2, 'floorInContact and where the view starts');
  assert.match(src, /\nconst floorInContact = \(\) => \$\('#floorbox'\)\?\.checked \?\? true;\n/);
  // part of what the simulation is built for, so a change rebuilds it as a changed value does
  assert.match(src, /\nconst SIM_KEYS = \['values', 'weld', 'compound', 'floor'\];\n/);
  assert.match(src, /\nconst simKey = \(\) => \(\{ values: S\.current\.values, weld: \$\('#weld'\)\.checked, compound: S\.compound, floor: floorInContact\(\) \}\);\n/);
  assert.match(src, /\nconst simCurrent = \(\) => SIM\.sim && SIM\.built && SIM_KEYS\.every\(k => SIM\.built\[k\] === simKey\(\)\[k\]\);\n/);
  assert.match(body('simFrame'), /if \(!SIM\.pending \|\| SIM_KEYS\.some\(k => SIM\.pending\[k\] !== key\[k\]\)\) \{/);
  const build = body('buildSim');
  assert.match(build, /\n {2}const key = simKey\(\), axles = \{\};\n/);
  assert.match(build, /\{ welded: key\.weld, tyres, floor: key\.floor \? floorPoints\(L\) : \[\] \}\);\n/);
  assert.match(build, /\n {2}SIM\.built = key;\n/);
  // what decides it: floorInContact alone (buildSim through the key, renderView); nothing else reads the box
  for (const fn of ['useGame', 'floorPoints', 'floorContact', 'restContact', 'buildSim', 'simFrame', 'drawMoment', 'startSim']) {
    assert.ok(!/showFloor|floorbox|FLOOR_KEY|floorInContact/.test(body(fn)), fn);
  }
  assert.ok(!/showFloor|floorbox|FLOOR_KEY/.test(body('renderView')) && /floorInContact\(\)/.test(body('renderView')), 'renderView');
  assert.equal(src.match(/floorInContact\(\)/g).length, 2, 'simKey and renderView');
  // the box: kept, the drawing, then the view at rest again (renderView) and the drawing at once
  assert.match(src, /id: 'floorbox', checked: localStorage\.getItem\(FLOOR_KEY\) !== 'hidden',\s*onchange: e => \{\s*localStorage\.setItem\(FLOOR_KEY, e\.target\.checked \? 'shown' : 'hidden'\);\s*view\.showFloor = e\.target\.checked;\s*renderView\(\);\s*view\.draw\(\);\s*\} \}\), tr\('Floor'\)\)/);
  assert.equal(src.match(/showFloor/g).length, 2, 'set by the checkbox and when the view starts');
  const view = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const fnOf = name => { const at = view.indexOf(`\nexport function ${name}(`); return view.slice(at, view.indexOf('\n}\n', at)); };
  for (const fn of ['buildScene', 'rideLabels']) assert.ok(fnOf(fn).length > 100 && !fnOf(fn).includes('showFloor'), fn);
  assert.equal(view.match(/this\.showFloor/g).length, 2, 'set in the constructor, read in draw()');
});

test('drive round 129 fix round 1: the view at rest drawn while the simulation is not current (renderView: the Floor box unticked, another tyre) gives way to the simulation as soon as it is current again, also without a rebuild (changed back within 300 ms); a changed value changed back is rebuilt', () => {
  const boxes = { floorbox: { checked: true }, weld: { checked: false }, viewempty: { hidden: false } };
  const clock = { now: 1000 }, drawn = [];
  const S = { current: { values: {} }, compound: 'tarmac', replay: null, game: {},
    measures: { front: { m: {} }, rear: { m: {} } }, axles: { front: {}, rear: {} } };
  const sim = { atRest: () => true, advance() {}, snapshot: () => [], floorTouch: () => [{}], grabForce: () => 0, s: { y: 0, p: 0, r: 0 } };
  const SIM = { on: true, sim, built: null, pending: null, changedAt: 0, dirty: false, axleZ: {}, corners: {} };
  const view = { set: scene => drawn.push(scene.touching[0]) };
  const fns = ['floorInContact', 'SIM_KEYS', 'simKey', 'simCurrent'].map(constant).join('') + body('renderView') + body('simFrame');
  const page = new Function('$', 'S', 'SIM', 'view', 'clock', `
    const performance = { now: () => clock.now }, requestAnimationFrame = () => 1;
    const tr = t => t, cap = t => t, drawReadout = () => {};
    const viewLayout = () => ({ zf: 1, zr: -1 });
    const contactOf = what => ({ grounded: { front: [], rear: [] }, give: { front: 0, rear: 0 }, touching: [what] });
    const restContact = () => contactOf('rest');
    const floorContact = (pts, axleZ) => contactOf(axleZ === SIM.axleZ ? 'sim' : pts.length ? 'rest' : 'none');
    const buildSim = () => { SIM.built = simKey(); };
    ${fns}
    return { renderView, simFrame };`)(sel => boxes[sel.slice(1)], S, SIM, view, clock);
  const frames = ms => { for (let t = 0; t < ms; t += 16) { clock.now += 16; page.simFrame(clock.now); } };
  SIM.built = { values: S.current.values, weld: false, compound: 'tarmac', floor: true };
  frames(100);
  assert.deepEqual(drawn, [], 'at rest and drawn: nothing to draw');
  // the Floor box unticked and ticked again within 300 ms (Floor's onchange: renderView, then view.draw)
  boxes.floorbox.checked = false; page.renderView();
  assert.deepEqual(drawn, ['none'], 'the view at rest without the floor\'s contact stands in');
  frames(100);
  boxes.floorbox.checked = true; page.renderView();
  frames(100);
  assert.deepEqual(drawn, ['none', 'sim'], 'ticked again: the simulation, still current, draws its own moment');
  frames(500);
  assert.equal(drawn.length, 2, 'then at rest again');
  // another tyre and back (the select's renderAll calls renderView)
  S.compound = 'gravel'; page.renderView(); frames(100);
  S.compound = 'tarmac'; page.renderView(); frames(100);
  assert.deepEqual(drawn.slice(2), ['rest', 'sim']);
  // a value changed and changed back: a new values object each time, so not current until rebuilt
  S.current.values = { a: 1 }; page.renderView(); frames(100);
  S.current.values = {}; page.renderView(); frames(100);
  assert.deepEqual(drawn.slice(4), ['rest', 'rest'], 'not current: the view at rest');
  frames(400);
  assert.deepEqual(drawn.slice(4), ['rest', 'rest', 'sim'], 'rebuilt, then drawn');
});

test('drive round 129 fix 1: the Crew checkbox is the drawing only: nothing of the simulation, the contact, the labels or the numbers reads it; view3d.js reads showCrew in draw() alone, through crewSegs\' people', () => {
  for (const fn of ['useGame', 'floorPoints', 'floorContact', 'restContact', 'buildSim', 'simFrame', 'renderView', 'drawMoment', 'startSim', 'centreOfMassZ', 'measureRows']) {
    assert.ok(!/showCrew|crewbox|CREW_KEY/.test(body(fn)), fn);
  }
  assert.equal(src.match(/showCrew/g).length, 2, 'set by the checkbox and when the view starts');
  assert.equal(src.match(/crewbox/g).length, 2, 'the checkbox and where the view starts');
  const view = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const fnOf = name => { const at = view.indexOf(`\nexport function ${name}(`); return view.slice(at, view.indexOf('\n}\n', at)); };
  for (const fn of ['buildScene', 'rideLabels', 'crewSegs', 'partIcons']) assert.ok(fnOf(fn).length > 100 && !fnOf(fn).includes('showCrew'), fn);
  assert.equal(view.match(/this\.showCrew/g).length, 2, 'set in the constructor, read in draw()');
  assert.match(view, /for \(const s of crewSegs\(this\.scene, this\.showParts, this\.showCrew\)\) \{/);
});

/** control's element for a setting. */
function controlRun(p, { locked = false, values = { [p.id]: p.min ?? 'a' } } = {}) {
  const S = { current: { values, base: values }, errors: {}, notes: {} };
  return run(['S', 'h', 'setupLocked', 'options', 'decimals', 'step', 'parse', 'setValue', 'renderEditor', 'rangeTip', 'scrubbable',
    'isNumeric', 'requestAnimationFrame', 'document'],
  [S, h, () => locked, options, decimals, step, parse, () => {}, () => {}, rangeTip, () => {}, isNumeric, () => {}, {}],
  `${body('control')}\nreturn control;`)(p);
}

test('control: the names of the − and + buttons and the number, the bar\'s tooltip, the option list\'s name', () => {
  const spring = { id: 'k', label: 'Spring Stiffness Front', kind: 'float', min: 35000, max: 80000, step: 2500, unit: 'N/m' };
  const c = controlRun(spring);
  const [minus, wrap, plus] = c.kids;
  assert.deepEqual([minus.attrs['aria-label'], plus.attrs['aria-label']], ['Decrease Spring Stiffness Front', 'Increase Spring Stiffness Front']);
  assert.equal(wrap.kids[0].attrs['aria-label'], 'Spring Stiffness Front, N/m');
  assert.equal(wrap.kids[1].attrs.title, '35000 to 80000 N/m. Click or drag to set.');
  assert.equal(controlRun(spring, { locked: true }).kids[1].kids[1].attrs.title, '35000 to 80000 N/m.');
  assert.equal(controlRun({ ...spring, unit: '' }).kids[1].kids[0].attrs['aria-label'], 'Spring Stiffness Front');
  const pads = { id: 'pads', label: 'Pads Front', kind: 'option', options: [{ id: 'a', label: 'Soft' }, { id: 'b', label: 'Hard' }] };
  const sel = controlRun(pads);
  assert.equal(sel.tag, 'select');
  assert.equal(sel.attrs['aria-label'], 'Pads Front');
  assert.deepEqual(sel.kids.map(text), ['Soft', 'Hard']);
});

/** renderEditor's elements for the setup on screen. */
function editorRun(current, { params, locked = false, gameVersion = '0.7', setups = [], control = () => h('ctl') } = {}) {
  let out = null;
  const S = { current, data: { gameVersion, compounds: [{ id: 'TS', label: 'Tarmac Soft' }], setups }, compound: 'TS', errors: {}, notes: {} };
  const changedIds = (ps, v, b) => new Set(ps.filter(p => v[p.id] !== b[p.id]).map(p => p.id));
  run(['S', 'h', '$', 'P', 'changed', 'problems', 'document', 'setupLocked', 'isNumeric', 'check', 'decimals', 'format', 'control',
    'hintFor', 'setValue', 'rememberCurrent', 'shareGearing', 'renderAll'],
  [S, h, () => ({ replaceChildren: (...k) => { out = k; }, classList: { toggle: () => {} } }), () => params, changedIds, () => [],
    { activeElement: null, getElementById: () => null }, () => locked, isNumeric, check, decimals, format, control,
    () => '', () => {}, () => {}, () => {}, () => {}],
  `${body('shownName')}\n${body('tyrePicker')}\n${body('renderEditor')}\nreturn renderEditor;`)();
  return out;
}

test('renderEditor: the head for each kind of setup, locked and not, the changed line, the ranges, reset, the tyres', () => {
  const ring = { id: 'r', label: 'Adjuster Ring Front', section: 'Suspensions', kind: 'float', min: 0, max: 0.25, step: 0.001, unit: 'm' };
  const plates = { id: 'pl', label: 'Plates Number Rear', section: 'Differentials', kind: 'int', min: 2, max: 8, step: 0, unit: '' };
  const bias = { id: 'b', label: 'Front Bias', section: 'Brakes', kind: 'float', min: 50, max: 70, step: 0.5, unit: '' };
  const toe = { id: 't', label: 'Toe Front', section: 'Wheels', kind: 'float', min: -1, max: 1, step: 0, unit: '°' };
  const gear = { id: 'g', label: 'Gear Set', section: 'Gearbox', kind: 'option', options: [{ id: 'G1', label: '1' }, { id: 'G2', label: '2' }] };
  const params = [ring, plates, bias, toe, gear];
  const base = { r: 0.1, pl: 4, b: 60, t: 0, g: 'G1' };
  const head = (current, opts) => editorRun({ name: 'N', base, values: base, ...current }, { params, ...opts })[0].kids.map(ser);
  const how = ' Type a value or use − and + (Shift for ten steps, arrow keys in a field).';
  assert.deepEqual(head({ kind: 'default' }), ['<h2>N</h2>', `<p.cap>The game's default setup, ACR 0.7.${how}</p>`, '<p.cap.changedline></p>']);
  assert.deepEqual(head({ kind: 'drive' }).slice(1, 2), [`<p.cap>From the drive file.${how}</p>`]);
  assert.deepEqual(head({ kind: 'link' }).slice(1, 2), [`<p.cap>From a link.${how}</p>`]);
  assert.deepEqual(head({ kind: 'save', track: 'Hafren', version: '0.7.1.0' }).slice(1, 2),
    [`<p.cap>Your setup for Hafren, made in ACR 0.7.1.0.${how}</p>`]);
  assert.deepEqual(head({ kind: 'default' }, { locked: true }), ['<h2>N</h2>', '<p.cap>The game\'s default setup, ACR 0.7.</p>',
    '<p.cap.lockline>The setup is locked while a drive is loaded. Close the drive to change it.</p>', '<p.cap.changedline></p>']);
  assert.equal(head({ kind: 'default', values: { ...base, r: 0.12 } }).at(-1), '<p.cap.changedline>1 value changed.</p>');
  assert.equal(head({ kind: 'default', values: { ...base, r: 0.12, g: 'G2' } }).at(-1), '<p.cap.changedline>2 values changed.</p>');
  // the ranges in the labels' tooltips, and reset's
  const out = editorRun({ kind: 'default', name: 'N', base, values: { ...base, r: 0.12, g: 'G2' } }, { params });
  const labels = find({ kids: out }, n => n.tag === 'label' && n.attrs.class === 'plabel').map(l => [text(l), l.attrs.title]);
  assert.deepEqual(labels, [['Adjuster Ring Front', '0.000 to 0.250 m, steps of 0.001'], ['Plates Number Rear', '2.000 to 8.000'],
    ['Front Bias', '50.0 to 70.0, steps of 0.5'], ['Toe Front', '-1.000 to 1.000 °'], ['Gear Set', '']]);
  const resets = find({ kids: out }, n => n.attrs?.class === 'reset').map(r => [text(r), r.attrs.title]);
  assert.deepEqual(resets, [['reset', 'Back to 0.100'], ['reset', 'Back to 1']]);
  const sections = find({ kids: out }, n => n.tag === 'h3').map(text);
  assert.deepEqual(sections, ['Suspensions', 'Differentials', 'Brakes', 'Wheels', 'Gearbox']);
  const tyres = out[1]; // right after the head, before the first section
  assert.equal(ser(tyres), '<div.ctl.tyrectl><label>Tyres fitted</label><select><option>Tarmac Soft</option></select>'
    + '<span.hint>Picked per stage in the game, not part of the setup.</span></div>');
});

test('the boot error: the message of what failed, after the tab\'s own words', async () => {
  const statement = src.slice(src.lastIndexOf('\nboot().catch('));
  let shown = null;
  run(['boot', 'console', 'root', 'h'], [async () => { throw new Error('setups-data/x.json: 404'); }, { error: () => {} },
    { replaceChildren: (...k) => { shown = k; } }, h], statement);
  await new Promise(done => setTimeout(done, 0));
  assert.deepEqual(shown.map(ser), ['<p.bad>The Setups tab could not start: setups-data/x.json: 404</p>']);
});

// ------------------------------------------------------------------ the details' table of the panel over the 3D view

/** One corner as the simulation or a replay gives it. */
const corner = (w, side, { fromRest = 0, tyre = 1800, squash = 0.0094, bump = 0, droop = 0, airborne, slip } = {}) =>
  ({ w, side, fromRest, tyre, squash, stops: { bump, droop }, ...(airborne === undefined ? {} : { airborne }), ...(slip === undefined ? {} : { slip }) });

/** Drive round 102: what the details' table shows (the panel's details open): its columns' widths, its heads, each row's
 *  cells (the stops cell with its class), and the anti-roll bars' line under it. */
function detailsView(page) {
  const details = page.parts().details, table = details.kids[0];
  const part = tag => find(table, k => k.tag === tag)[0];
  return {
    widths: part('colgroup').kids.map(c => c.attrs.style),
    heads: part('thead').kids[0].kids.map(text),
    rows: part('tbody').kids.map(r => r.kids.map((c, i) => (i === 4 ? `${text(c)} [${c.attrs.class}]` : text(c)))),
    arb: text(details.kids[1]),
  };
}

test('drive round 102 (the old table\'s cases on the details): a wheel on its bump stop, one topped out, one in the air, in kg and in kN; the widths never change', async () => {
  const page = await panelPage();
  page.details(true);
  page.draw();
  const rest = detailsView(page);
  assert.deepEqual(rest.heads, ['', 'Spring', 'Stiffness', 'Tyre: load, squash', 'Stops', 'Spin / lock']);
  assert.deepEqual(rest.rows.map(r => r[0]), ['Front left', 'Front right', 'Rear left', 'Rear right']);
  assert.equal(rest.arb, 'Anti-roll bars: front 0 kg, rear 0 kg');
  for (const r of rest.rows) {
    assert.match(r[1], /^\d+ kg$/);
    assert.match(r[3], /^\d+ kg, \d+\.\d mm$/);
    assert.equal(r[5], '—', 'no drive: the dash');
  }
  // press and lift: one wheel on its bump stop, one topped out, one with a few N that touch nothing
  const pushed = [corner('front', 1, { fromRest: 0.048, tyre: 5200, squash: 0.0121, bump: 1180 }),
    corner('front', -1, { fromRest: -0.015, tyre: 700, squash: 0.003, droop: 600 }),
    corner('rear', 1, { fromRest: 0.0004 }), corner('rear', -1, { fromRest: -0.0004, bump: 4 })];
  page.draw(pushed, { front: 1234, rear: -56 });
  const lift = detailsView(page);
  assert.deepEqual(lift.rows.map(r => [r[3], r[4]]), [['530 kg, 12.1 mm', 'bump 120 kg [onstop]'], ['71 kg, 3.0 mm', 'droop 61 kg [onstop]'],
    ['183 kg, 9.4 mm', '— [dim]'], ['183 kg, 9.4 mm', '— [dim]']]);
  assert.equal(lift.arb, 'Anti-roll bars: front 126 kg, rear 6 kg');
  // a replay in kN: a wheel in the air, one on its bump stop
  page.set({ S: page.pageS({ replay: { check: { state: 'fits' }, cols: {} } }) });
  page.now.kN = true;
  const air = [corner('front', 1, { airborne: true, tyre: 0, slip: NaN }), corner('front', -1, { bump: 11660, tyre: 12000, squash: 0.05, slip: 0.35 }),
    corner('rear', 1, { airborne: false, slip: -1 }), corner('rear', -1, { airborne: false, slip: 0 })];
  page.draw(air, { front: 0, rear: 0 }, 0.25, 0.5);
  const played = detailsView(page);
  assert.deepEqual(played.rows.map(r => [r[3], r[4], r[5]]), [['in the air', '— [dim]', 'in the air'], ['12.00 kN, 50.0 mm', 'bump 11.66 kN [onstop]', 'spin 35%'],
    ['1.80 kN, 9.4 mm', '— [dim]', 'lock 100%'], ['1.80 kN, 9.4 mm', '— [dim]', '0%']]);
  for (const r of played.rows) assert.match(r[1], /^\d+\.\d\d kN$/);
  assert.equal(played.arb, 'Anti-roll bars: front 0.00 kN, rear 0.00 kN');
  for (const v of [lift, played]) assert.deepEqual(v.widths, rest.widths, 'the same widths in kg and kN, at rest, pushed and in a replay');
});

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');
const cssRules = () => [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
/** Every declaration of `prop` the style sheet gives `sel` (in a rule naming it among others too). */
const decls = (sel, prop) => cssRules().filter(([s]) => s.split(',').map(x => x.trim()).includes(sel))
  .map(([, b]) => b.match(new RegExp(`(?:^|;)\\s*${prop}:([^;]+)`))?.[1].trim()).filter(Boolean);

/** How wide a cell's content is, in ch: its texts by charUnits, and the fixed places it holds at their widths. */
let cellFixed = null; // the fixed places' widths, read from the style sheet once
async function cellUnits(cell) {
  const { charUnits } = await import('../js/svg.js');
  const fixed = cellFixed ??= { sq: Number(decls('.simtable .sq', 'width')[0].replace('ch', '')) };
  const units = n => (typeof n !== 'object' ? charUnits(n) : fixed[n.attrs.class] ?? n.kids.reduce((a, k) => a + units(k), 0));
  return cell.kids.reduce((a, k) => a + units(k), 0);
}

/** The corners of many moments: every force from nothing to 12 kN, on a stop or not, in the air or not, squashed up
 *  to 99.9 mm, travelling up to 100 mm each way, spinning and locking up to past the most the column writes. */
const manyMoments = () => {
  const out = [];
  for (const [k, f] of [0, 4, 9.81, 99.4, 999, 1499.9, 6543.2, 9999.6, 11999.9].entries()) {
    out.push([corner('front', 1, { tyre: f, bump: f, squash: k * 0.0111, fromRest: (k - 4) * 0.025, slip: (k - 4) * 3 }),
      corner('front', -1, { tyre: f, droop: f, squash: 0.0999, fromRest: -0.1, slip: -k / 8 }),
      corner('rear', 1, { airborne: true, tyre: 0, fromRest: 0.1, slip: NaN }), corner('rear', -1, { tyre: f, droop: f * 0.5, slip: 20 })]);
  }
  return out;
};

test('the details\' table: laid out by the browser, so no head, row name or cell is ever cut, and its numbers right-aligned', () => {
  // no fixed layout and no fixed width: a text wider than its column widens the column instead of being cut
  assert.deepEqual(decls('.simtable', 'table-layout'), []);
  assert.deepEqual(decls('.simtable', 'width'), []);
  for (const sel of ['.simtable th', '.simtable td', '.simtable thead th', '.simtable tbody th', '.simtable td:nth-child(n+2)']) {
    assert.deepEqual([...decls(sel, 'overflow'), ...decls(sel, 'text-overflow'), ...decls(sel, 'max-width')], [], sel);
  }
  assert.ok(!cssRules().some(([s, b]) => /simtable/.test(s) && /overflow|text-overflow|max-width/.test(b)), 'nothing of it clips');
  // each text stays on its one line, so its whole width is its column's least
  assert.deepEqual(decls('.simtable th', 'white-space'), ['nowrap']);
  assert.deepEqual(decls('.simtable td', 'white-space'), ['nowrap']);
  // the value columns are right-aligned, heads and values: the numbers of a column stand under each other
  assert.deepEqual(decls('.simtable td:nth-child(n+2)', 'text-align'), ['right']);
  assert.deepEqual(decls('.simtable thead th:nth-child(n+2)', 'text-align'), ['right']);
  // drive round 102: the old table's Suspension head rule, and the panel's rule that undid it for the details, are gone
  assert.deepEqual(decls('.simtable thead th:nth-child(2)', 'text-align'), []);
  assert.ok(!/readdetails \.simtable thead/.test(css));
});

/** Drive round 102: the details drawn at every one of many moments, in kg and in kN, on one page: what each draw shows. */
async function everyDetail() {
  const page = await panelPage();
  page.set({ S: page.pageS({ replay: { check: { state: 'fits' }, cols: {} } }) });
  page.details(true);
  const draws = [];
  for (const kN of [false, true]) {
    page.now.kN = kN;
    for (const snap of manyMoments()) {
      for (const share of [undefined, 0, 0.5, 1, null]) {
        page.draw(snap, { front: snap[0].tyre, rear: -snap[3].tyre }, share, share);
        const table = page.parts().details.kids[0];
        draws.push({ widths: find(table, k => k.tag === 'col').map(c => c.attrs.style),
          heads: find(table, k => k.tag === 'thead')[0].kids[0].kids, rows: find(table, k => k.tag === 'tbody')[0].kids });
      }
    }
  }
  return draws;
}

/** Drive round 102: every head and every value cell of the details fits its column's least width with its 1.5ch of gap,
 *  at every draw, and the widths are the same at every draw. -> the number of cells looked at */
async function detailsFit(draws) {
  assert.equal(new Set(draws.map(d => JSON.stringify(d.widths))).size, 1, 'one set of widths for every draw');
  const least = draws[0].widths.map(w => Number(w.match(/^width:([\d.]+)ch$/)[1]));
  let cells = 0;
  for (const { heads, rows } of draws) {
    for (const [i, head] of heads.entries()) if (i >= 1) assert.ok(await cellUnits(head) + 1.5 <= least[i], `head ${text(head)}`);
    for (const row of rows) {
      for (const i of [1, 2, 3, 4, 5]) {
        cells++;
        assert.ok(await cellUnits(row.kids[i]) + 1.5 <= least[i], `${text(row.kids[i])}: ${await cellUnits(row.kids[i])} + 1.5 > ${least[i]}`);
      }
    }
  }
  return cells;
}

test('the details\' table: no value makes a column wider, so it does not jump while a drive plays', async () => {
  const cells = await detailsFit(await everyDetail());
  assert.ok(cells > 1000, `${cells} cells`);
});

// ------------------------------------------------------------------ with a made-up table in force

/** Runs `fn` with `entries` in force as the language 'ja', then English again. */
async function withTable(entries, fn) {
  i18n._useTable('ja', entries);
  try {
    return await fn();
  } finally {
    i18n._useTable(null);
  }
}

test('in another language: the plural form\'s own key, and the reasons the page cannot save, translated', () => withTable({
  'Fix {0} value first.': '値を{0}個直す（一つ）。',
  'Fix {0} values first.': '値を{0}個直す（複数）。',
  'Saving a setup needs the companion app.': 'アプリが必要。',
  'Get the app, start it, then press Connect.': '入手して接続。',
}, async () => {
  const say = async (opts, args) => {
    const t = saveToGameRun(opts);
    await t.fn({ name: 'N', track: 'T', surface: 'Gravel', ...args }, {});
    return t.said[0][0];
  };
  assert.equal(await say({ bad: 1 }), '値を1個直す（一つ）。');
  assert.equal(await say({ bad: 2 }), '値を2個直す（複数）。');
  assert.equal(await say({ connected: false }), 'アプリが必要。入手して接続。', 'no space after a Japanese sentence');
}));

test('in another language: the status bar moves its elements where the translation puts them, dates in that language, the notice told by its kind', () => withTable({
  'To list your setups: use the companion app, or open {0} in {1}.': '一覧：{1}の{0}を開く。',
  'Save file: {0} setup of this car (file from {1})': 'ファイル：{0}件（{1}）',
  'Saving a setup needs the companion app connected: see the line at the top.': '接続が必要。',
}, () => {
  const idle = statusRun({}, { companion: false });
  assert.equal(ser(find(idle[0], n => n.attrs?.class === 'hint')[0]),
    '<span.hint>一覧：<code.path>P:\\Saves</code>の<b>CarSetupsDataSaveSlot.sav</b>を開く。</span>');
  const time = new Date(2026, 11, 7, 14, 5);
  const when = time.toLocaleString('ja', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const ready = statusRun({ saveStatus: 'ready', mine: [{}], saveFile: { time } }, { companion: false })[0];
  assert.equal(ready.kids[1], ` ファイル：1件（${when}）`);
  // the translated reason is a notice, by its kind: nothing compares its words
  const msg = find(statusRun({ saved: '接続が必要。', savedKind: 'need' }, { companion: false })[0], n => n.attrs?.id === 'save-msg')[0];
  assert.deepEqual([msg.attrs.class, msg.kids[0]], ['savemsg need', '接続が必要。']);
}));

test('in another language: an own setup\'s date in that language, its warning\'s plural form', () => withTable({
  '{0} value not legal': '不正な値 {0}（一つ）',
  '{0} values not legal': '不正な値 {0}（複数）',
}, () => {
  const { out } = listRun([{ name: 'B', version: '0.7.1.0', bad: 1 }, { name: 'C', version: '0.7.1.0', bad: 3 }]);
  const date = new Date(2026, 11, 7, 14, 5).toLocaleDateString('ja');
  const items = find(out[1], n => n.tag === 'button').map(b => find(b, n => n.tag === 'span').map(text)).slice(1);
  assert.deepEqual(items, [['B', `Stage st · Gravel · ${date}`, '不正な値 1（一つ）'], ['C', `Stage st · Gravel · ${date}`, '不正な値 3（複数）']]);
}));

test('in another language: each axle\'s own sentence, the notes after a value and the bold lead-ins without a space after a wide character', () => withTable({
  'Front sits on its bump stop: {0}% of the weight': 'フロント接触 {0}%',
  'Rear topped out on its droop stop': 'リア伸び切り',
  '(rear higher, {0}°)': '（リア高 {0}°）',
  '{0} wide, {1} tall': 'W{0}×H{1}',
  'touching: carries {0}% of the weight {1}': '{1}：接触 {0}%',
  '{0} N, {1} mm into the rubber': '{0} N／{1} mm',
  '… mm of wheel travel free:': '余裕 … mm：',
  'how far the wheel can still go up from ride height before it touches the rubber.': '上がれる量。',
  'The setup is locked while a drive is loaded.': 'ロック中。',
  'Close the drive to change it.': '走行を閉じる。',
}, () => {
  const bump = { m: { bump: { compression: 0.002, share: 0.31, force: 1234, freeAtWheel: 0 } } };
  const droop = { m: { droop: { compression: 0.001, force: 1 } } };
  const warnings = run(['S', 'cap'], [measuresS(bump, droop), cap], `${body('stopWarnings')}\nreturn stopWarnings;`)();
  assert.deepEqual(warnings, ['フロント接触 31%', 'リア伸び切り']);
  const rows = rowsRun(measuresS(bump, { m: { travel: -0.002 } }));
  assert.equal(rows[2][1], '<td>+12 mm<span.dim>（リア高 0.28°）</span></td>', 'no space before a note that starts with a wide character');
  assert.equal(rows[10][1], '<td><span>205/65 R15<span.dim> W205×H650</span></span></td>', 'a space before one that does not');
  assert.equal(rows[3][1], '<td><span.bad><span.dim>1234 N／2.0 mm</span>：接触 31%</span></td>', 'the dim part where the translation puts it');
  const lead = tipsRun().TIPS.bump[1];
  assert.deepEqual([ser(lead[0]), lead[1]], ['<b>余裕 … mm：</b>', '上がれる量。']);
  const head = editorRun({ kind: 'default', name: 'N', base: {}, values: {} }, { params: [], locked: true })[0].kids.map(ser);
  assert.equal(head[2], '<p.cap.lockline>ロック中。走行を閉じる。</p>');
}));

test('in another language: the ride height hint with its bump stop span where the translation puts it', () => withTable({
  '{0} ride height, {1}': '{1}（車高 {0}）',
  'on the bump stop': 'バンプストップ',
}, () => {
  assert.equal(hintRun({ bump: { compression: 0.001 } }, { suffix: 'AdjusterRing' }),
    '<span><span.onstop>バンプストップ</span>（車高 123 mm）</span>');
}));

test('in another language: the refused clipboard\'s line is Share setup\'s by its kind, so the next change takes it away', () => withTable({
  'The link is in the address bar.': 'リンクはアドレスバー。',
}, async () => {
  const S = { data: { params: [] }, current: { name: 'N', values: {} }, compound: 'C', saved: '' };
  const location = { origin: 'o', pathname: '/p', search: '', hash: '' };
  const history = { state: null, replaceState: (st, _, url) => { location.hash = url.startsWith('#') ? url : ''; } };
  const fns = run(['S', 'navigator', 'location', 'history', 'setTimeout', 'trackEvent', 'encodeShare', '$', 'renderStatus'],
    [S, { clipboard: undefined }, location, history, () => {}, () => {}, () => '#setup', () => null, () => {}],
    `let sharedInAddress = null;\n${constant('SHARE_LABEL')}${constant('SHARE_REFUSED')}${body('shareHash')}\n${body('shareClicked')}\n`
    + `${body('forgetShareFallback')}\nreturn { shareClicked, forgetShareFallback };`);
  await fns.shareClicked();
  assert.deepEqual([S.saved, S.savedKind], ['リンクはアドレスバー。', 'link']);
  fns.forgetShareFallback();
  assert.equal(S.saved, '');
  // a save's message is not Share setup's to take away
  S.saved = '保存しました。'; S.savedKind = 'done';
  fns.forgetShareFallback();
  assert.equal(S.saved, '保存しました。');
}));

// ------------------------------------------------------------------ round 88: the 3D view, the table over it and the replay

/** An element that keeps what is set on it, for the functions that set texts on elements they look up. */
const keeper = () => {
  const e = { attrs: {}, kids: null, textContent: '', title: '', classes: {} };
  e.setAttribute = (k, v) => { e.attrs[k] = String(v); };
  e.getAttribute = k => e.attrs[k] ?? null;
  e.replaceChildren = (...k) => { e.kids = k; };
  e.classList = { toggle: (c, on) => { e.classes[c] = on; }, contains: c => Boolean(e.classes[c]) };
  return e;
};
/** Elements by id, made as they are asked for. */
const keepers = () => {
  const els = {};
  return { els, get: id => (els[id] ??= keeper()) };
};

/**
 * `code` of page.js run with `given` names, the i18n functions, and every other free name a stand-in that is
 * anything (callable, any property is itself): for the functions that reach for many of the page's parts, of
 * which a test looks at a few. Returns what `ret` evaluates to.
 */
function scoped(code, given, ret) {
  const any = new Proxy(function () {}, {
    get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : k === Symbol.iterator ? function* () {} : k === 'length' ? 0 : any),
    apply: () => any, construct: () => any, set: () => true,
  });
  const names = { h, ...Object.fromEntries(I18N.map(n => [n, i18n[n]])), ...given };
  const scope = new Proxy(names, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : any),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) {\n${code}\nreturn (${ret});\n}`)(scope);
}

/**
 * Drive round 94: drawMoment run on stand-ins, a drive of one record loaded. checked: the checkboxes the page looks up
 * by id, { id: ticked } (any other id is not on the page). -> { scenes: what the view was given, grounds: the
 * arguments of each ground() call }
 */
function momentRun(checked = {}) {
  const scenes = [], grounds = [], readouts = [];
  const R = { time: 0, states: ['states'], replay: { at: () => ({ index: 0, pose: 'pose', wheels: [] }) },
    cols: { n: 1, t: [0], gas: [0.3], brake: [0.1], gear: [2], speedKmh: [50], rpms: [5000] } };
  scoped(`${constant('GROUND_BESIDE_M')}${body('drawMoment')}`, {
    S: { replay: R, measures: { front: {}, rear: {} }, axles: {}, current: { values: {} }, game: 'game' },
    RP: { corners: {} }, view: { set: sc => scenes.push(sc) },
    ground: (...args) => { grounds.push(args); return { lines: 'the ground' }; },
    drawReadout: (...args) => { readouts.push(args); }, frontShareAround: () => 0.57, leftShareAround: () => 0.5, // round 98: drawReadout
    document: { getElementById: id => (id in checked ? { checked: checked[id] } : null) },
  }, 'drawMoment()');
  return { scenes, grounds, readouts, R };
}

test('drive round 94: the moment drawn asks ground() for the ground beside the tracks, GROUND_BESIDE_M (0.75 m), and hands it to the view', () => {
  const { scenes, grounds, R } = momentRun({ roadbox: true });
  assert.equal(scenes.length, 1);
  assert.deepEqual(grounds, [[R.cols, 0, { states: R.states, beside: 0.75 }]]);
  assert.equal(grounds[0][0], R.cols);
  assert.deepEqual(scenes[0].ground, { lines: 'the ground' });
  assert.equal(scenes[0].pose, 'pose', 'the moment\'s scene');
});

/** layout run on stand-ins with this storage: the Road label and its checkbox, and RP. */
function roadLayout(kept) {
  const root = keeper(), RP = {};
  const localStorage = { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v); } };
  scoped(`${src.match(/\nconst ROAD_KEY = [^\n]*\n/)[0]}${body('layout')}`, { root, h: hListening, localStorage, RP }, 'layout()');
  const [label] = find({ kids: root.kids }, n => n.attrs?.id === 'roadwrap');
  assert.ok(label, 'the Road label is built');
  const [box] = find(label, n => n.tag === 'input');
  return { label, box, RP };
}

test('drive round 94: a Road checkbox first in the row (round 102: the Pedals checkbox gone), hidden outside a replay, ticked at first, its choice kept, a change drawn at once', () => {
  const kept = {};
  const { label, box, RP } = roadLayout(kept);
  assert.equal(label.tag, 'label');
  assert.deepEqual(label.attrs, { class: 'exag', id: 'roadwrap', hidden: true }, 'hidden at first, no title');
  assert.equal(text(label), 'Road');
  assert.equal(box.attrs.type, 'checkbox');
  assert.equal(box.attrs.id, 'roadbox');
  assert.equal(box.attrs.checked, true, 'ticked by default');
  // first in the row, Arrows after it (round 117), then Wheels welded
  const root = keeper();
  scoped(body('layout'), { root, h: hListening, localStorage: { getItem: () => null, setItem() {} }, RP: {} }, 'layout()');
  const [row] = find({ kids: root.kids }, n => n.attrs?.class === 'viewrow' && find(n, k => k.attrs?.id === 'roadwrap').length);
  const ids = row.kids.filter(k => k.tag === 'label').map(k => k.attrs.id ?? text(k));
  assert.deepEqual(ids.slice(0, 3), ['roadwrap', 'arrowswrap', 'weldbox']);
  // unticked: stored under its own key, and the moment marked to be drawn again (also while paused)
  box.attrs.onchange({ target: { checked: false } });
  assert.deepEqual(kept, { 'acr-car-lab-road': 'hidden' });
  assert.equal(RP.dirty, true);
  // a reload: the checkbox comes back unticked; ticked again, it comes back ticked
  const again = roadLayout(kept);
  assert.equal(again.box.attrs.checked, false);
  again.box.attrs.onchange({ target: { checked: true } });
  assert.equal(kept['acr-car-lab-road'], 'shown');
  assert.equal(again.RP.dirty, true);
  assert.equal(roadLayout(kept).box.attrs.checked, true);
  // anything but 'hidden' kept is ticked
  assert.equal(roadLayout({ 'acr-car-lab-road': 'x' }).box.attrs.checked, true);
});

test('drive round 94: Road is shown only while a drive is loaded, by renderAll, and app.css lets `hidden` hide it (round 102: no Pedals checkbox)', () => {
  const shownWith = replay => {
    const p = keepers();
    scoped(body('renderAll'), { S: { data: {}, measures: {}, replay }, $: sel => p.get(sel.slice(1)) }, 'renderAll()');
    return { road: p.els.roadwrap.hidden, pedals: 'pedalwrap' in p.els };
  };
  assert.deepEqual(shownWith(null), { road: true, pedals: false });
  assert.deepEqual(shownWith({}), { road: false, pedals: false });
  // .viewctl .exag{display:flex} would win over the browser's own [hidden] rule
  assert.deepEqual(decls('.viewctl #roadwrap[hidden]', 'display'), ['none']);
  assert.ok(!css.includes('pedalwrap'), 'the Pedals checkbox\'s rule gone with it');
});

test('drive round 94: Road unticked, the view gets no ground at all and ground() is not asked; ticked, it gets one; the numbers table alike', () => {
  const on = momentRun({ roadbox: true }), off = momentRun({ roadbox: false }), none = momentRun({});
  assert.deepEqual(on.scenes[0].ground, { lines: 'the ground' });
  assert.equal(on.grounds.length, 1);
  for (const run of [off, none]) {
    assert.equal(run.scenes.length, 1, 'the moment is drawn');
    assert.equal(run.scenes[0].ground, null, 'no road');
    assert.equal(run.grounds.length, 0, 'not worked out');
  }
  // everything else in the scene, and the numbers table, as with the road
  const { ground: _g, ...rest } = on.scenes[0], { ground: _o, ...restOff } = off.scenes[0];
  assert.deepEqual(Object.keys(restOff), Object.keys(rest));
  assert.equal(off.readouts.length, 1);
  assert.deepEqual(off.readouts, on.readouts);
  // the timeline's marks are built without it
  assert.ok(!body('rebuildReplay').includes('roadbox'));
  assert.equal(src.split("'roadbox'").length, 3, 'the checkbox and drawMoment only');
});

/** Drive round 117: layout run on stand-ins with this storage: the Arrows label and its checkbox, and RP. */
function arrowsLayout(kept) {
  const root = keeper(), RP = {};
  const localStorage = { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v); } };
  scoped(`${src.match(/\nconst ARROWS_KEY = [^\n]*\n/)?.[0] ?? ''}${body('layout')}`, { root, h: hListening, localStorage, RP }, 'layout()');
  const [label] = find({ kids: root.kids }, n => n.attrs?.id === 'arrowswrap');
  assert.ok(label, 'the Arrows label is built');
  const [box] = find(label, n => n.tag === 'input');
  return { label, box, RP };
}

test('drive round 117: an Arrows checkbox right after Road, hidden outside a replay as Road is, unticked at first, its choice kept, a change drawn at once', () => {
  const kept = {};
  const { label, box, RP } = arrowsLayout(kept);
  assert.equal(label.tag, 'label');
  assert.deepEqual(label.attrs, { class: 'exag', id: 'arrowswrap', hidden: true }, 'hidden at first, no title');
  assert.equal(text(label), 'Arrows');
  assert.equal(box.attrs.type, 'checkbox');
  assert.equal(box.attrs.id, 'arrowsbox');
  assert.equal(box.attrs.checked, false, 'unticked when nothing is kept');
  // ticked: kept under its own key, as the row's other kept choices are ('shown' / 'hidden'), and the moment drawn again
  box.attrs.onchange({ target: { checked: true } });
  assert.deepEqual(kept, { 'acr-car-lab-arrows': 'shown' });
  assert.equal(RP.dirty, true);
  const again = arrowsLayout(kept);
  assert.equal(again.box.attrs.checked, true, 'a reload: ticked');
  again.box.attrs.onchange({ target: { checked: false } });
  assert.equal(kept['acr-car-lab-arrows'], 'hidden');
  assert.equal(again.RP.dirty, true);
  assert.equal(arrowsLayout(kept).box.attrs.checked, false);
  // only 'shown' kept is ticked
  assert.equal(arrowsLayout({ 'acr-car-lab-arrows': 'x' }).box.attrs.checked, false);
  assert.ok(src.includes("const ARROWS_KEY = 'acr-car-lab-arrows';"));
  // shown and hidden with the mode as Road is: by renderAll, while a drive is loaded; app.css lets `hidden` hide it
  const shownWith = replay => {
    const p = keepers();
    scoped(body('renderAll'), { S: { data: {}, measures: {}, replay }, $: sel => p.get(sel.slice(1)) }, 'renderAll()');
    return [p.els.roadwrap.hidden, p.els.arrowswrap?.hidden];
  };
  assert.deepEqual(shownWith(null), [true, true]);
  assert.deepEqual(shownWith({}), [false, false]);
  assert.deepEqual(decls('.viewctl #arrowswrap[hidden]', 'display'), ['none']);
  // its words in Spanish and Japanese
  const lang = l => JSON.parse(readFileSync(new URL(`../lang/${l}.json`, import.meta.url), 'utf8'));
  assert.equal(lang('es').Arrows, 'Flechas');
  assert.equal(lang('ja').Arrows, '矢印');
  // the README lists it with the view's options
  assert.ok(readFileSync(new URL('../README.md', import.meta.url), 'utf8').includes('**Arrows**'));
});

test('drive round 117: Arrows ticked, the view is told to draw the arrows; unticked or not on the page, not; the rest of the scene and the numbers table alike', () => {
  const on = momentRun({ arrowsbox: true }), off = momentRun({ arrowsbox: false }), none = momentRun({});
  assert.equal(on.scenes[0].arrows, true);
  for (const run of [off, none]) {
    assert.equal(run.scenes.length, 1, 'the moment is drawn');
    assert.equal(run.scenes[0].arrows, false, 'no arrows');
  }
  // the direction of travel and the g still handed over (the view leaves them out), everything else as with the arrows
  const { arrows: _a, ...rest } = on.scenes[0], { arrows: _o, ...restOff } = off.scenes[0];
  assert.deepEqual(Object.keys(restOff), Object.keys(rest));
  assert.ok('travel' in restOff && 'accel' in restOff);
  assert.deepEqual(off.readouts, on.readouts);
  assert.equal(src.split("'arrowsbox'").length, 3, 'the checkbox and drawMoment only');
});

const TABLE_WORDS = {
  'Front left': 'フロント左', 'Front right': 'フロント右', 'Rear left': 'リア左', 'Rear right': 'リア右',
  Suspension: 'サスペンション', Spring: 'スプリング', Stiffness: '剛性', 'Tyre: load, squash': 'タイヤ：荷重、つぶれ量', Stops: 'ストッパー',
  'in the air': '浮いている', 'bump {0}': 'バンプ {0}', 'droop {0}': 'ドループ {0}',
  "Share of the car's weight on the rear tyres and on the front tyres.": '前後の割合。', 'The thin mark is the share at rest.': '印は静止時。',
  'Anti-roll bars: front {0}, rear {1}': 'ARB：前 {0}、後 {1}',
};

test('in another language: the details\' row names, heads, a wheel in the air and on a stop, the anti-roll bars, a weight bar\'s words', () => withTable(TABLE_WORDS, async () => {
  const page = await panelPage();
  page.details(true);
  page.draw();
  const rest = detailsView(page);
  assert.deepEqual(rest.heads, ['', 'スプリング', '剛性', 'タイヤ：荷重、つぶれ量', 'ストッパー', 'Spin / lock']);
  assert.deepEqual(rest.rows.map(r => r[0]), ['フロント左', 'フロント右', 'リア左', 'リア右']);
  assert.equal(rest.arb, 'ARB：前 0 kg、後 0 kg');
  const long = page.svg().kids.filter(k => k.tag === 'g')[4];
  assert.equal(long.attrs['aria-label'], '前後の割合。印は静止時。', 'no space after a Japanese sentence');
  // the widths from the translated words, counted with charUnits (a wide character is two): the names 0.8 of フロント左
  // (10), rounded up; Spring's column スプリング (10), Stiffness its longest value (11), the tyre's its head (22), Stops'
  // ドループ 00.00 kN (17), Spin / lock its head (11); each with its 1.5ch of gap
  assert.deepEqual(rest.widths, ['width:8ch', 'width:11.5ch', 'width:12.5ch', 'width:23.5ch', 'width:18.5ch', 'width:12.5ch']);
  // a replay in kN: a wheel in the air, one on its droop stop
  page.set({ S: page.pageS({ replay: { check: { state: 'fits' }, cols: {} } }) });
  page.now.kN = true;
  const air = [corner('front', 1, { airborne: true, tyre: 0 }), corner('front', -1, { droop: 800 }), corner('rear', 1), corner('rear', -1)];
  page.draw(air, { front: 0, rear: 0 }, null, null);
  const played = detailsView(page);
  assert.deepEqual(played.rows.slice(0, 2).map(r => [r[0], r[3], r[4]]), [['フロント左', '浮いている', '— [dim]'], ['フロント右', '1.80 kN, 9.4 mm', 'ドループ 0.80 kN [onstop]']]);
  assert.deepEqual(played.widths, rest.widths, 'the same widths in kN, in a replay');
}));

test('in another language: no cell of the details\' table is cut, and no value makes a column wider', () => withTable(TABLE_WORDS, async () => {
  assert.ok(await detailsFit(await everyDetail()) > 1000);
}));

test('in another language: the panel\'s and the 3D view\'s help panels, their sentences joined as Japanese writes them', () => withTable({
  'In a replay the game recorded two of these values: how far each spring is compressed, and the load on each tyre.': '記録値。',
  'The rest is worked out from them with the setup selected here: the travel from rest, the spring force, the stops and the anti-roll bars.': '残りは計算。',
  'They are right only with the setup you drove.': '走ったセットアップでのみ正しい。',
  'That is why it is very important to select the correct setup.': '大事。',
  'Suspension: how far the wheel has moved from where it rests.': 'サスペンション：動き。',
  '+ means compressed, − means extended.': '+ は縮み。',
  'Drag to turn the view, right-drag to move it, scroll to zoom, double-click to reset.': 'ドラッグで回転。',
  'Click the view to play or pause.': 'クリック。',
  'Keys: W A S D turn the view, Q zooms out, E zooms in.': 'キー：W A S D。',
  'Blue arrow: the direction the car moves in.': '青の矢印：進む方向。',
}, () => {
  const p = keepers();
  scoped(`let readoutHelpMode = null;\n${body('readoutHelpLines')}\n${body('helpNode')}\n${body('syncReadoutHelp')}`, { S: { replay: {} }, $: sel => p.get(sel.slice(1)) }, 'syncReadoutHelp()');
  const lines = p.els['readout-help'].kids.map(text);
  // fix 1 of round 98: the bold sentence after a wide character, with no space
  assert.deepEqual(lines.slice(0, 4), ['記録値。', '残りは計算。走ったセットアップでのみ正しい。大事。', 'Main panel', 'サスペンション：動き。+ は縮み。']);
  assert.deepEqual(find(p.els['readout-help'].kids[1], n => n.tag === 'strong').map(text), ['大事。']);
  assert.equal(lines[4], 'The bar next to the number: where the wheel is in its whole travel, droop stop at the bottom, bump stop at the top. The bright line is the wheel now, the thin mark is where it rests.',
    'a line the table does not have stays English, its sentences joined with a space');
  scoped(body('showHelp'), { S: { replay: {} }, $: sel => p.get(sel.slice(1)) }, 'showHelp(true)');
  const view = p.els.simhelp.kids.map(text);
  assert.equal(view[0], 'ドラッグで回転。クリック。キー：W A S D。');
  assert.equal(view.find(l => l.startsWith('青')), "青の矢印：進む方向。The number at its tip is the slide angle: the angle between where the car points and where it moves.");
}));

/** h for the functions that also listen on what they build (the timeline's canvas, layout's boxes). */
const hListening = (...args) => Object.assign(h(...args), { addEventListener() {} });

test('in another language: the map\'s help panel, built by layout, its sentences joined as Japanese writes them', () => withTable({
  'Map colours: red where the car slows down, green where it speeds up.': '色：減速は赤、加速は緑。',
  'Orange edge on the line: the best slides of the drive, 7 at most.': 'オレンジの縁：ベストスライド。',
  "The stronger the colour, the higher that slide's score.": '濃いほど高得点。',
  'Slides: this checkbox shows or hides the orange edge.': 'スライド：縁の表示。',
  'Click the line on the map to jump to that place.': 'クリックで移動。',
  'Scroll over the map to zoom in and out.': 'スクロールでズーム。',
  'Drag with the right mouse button to move the map.': '右ドラッグで移動。',
  'Double-click an empty place on the map to put the car back in the middle.': 'ダブルクリックで中央へ。',
}, () => {
  const root = keeper();
  scoped(body('layout'), { root, h: hListening, localStorage: { getItem: () => null, setItem() {} } }, 'layout()');
  const [panel] = find({ kids: root.kids }, n => n.attrs?.id === 'map-help');
  assert.ok(panel, 'the map\'s panel is built');
  assert.deepEqual(panel.kids.map(text), ['色：減速は赤、加速は緑。', 'オレンジの縁：ベストスライド。濃いほど高得点。', 'スライド：縁の表示。',
    'クリックで移動。', 'スクロールでズーム。', '右ドラッグで移動。', 'ダブルクリックで中央へ。']);
}));

test('in another language: the timeline\'s help panel, its sentences joined as Japanese writes them, the swatches kept', () => withTable({
  'The timeline is the whole drive, from start to end.': 'タイムラインは走行全体。',
  'The vertical line is the time shown now.': '縦線は現在。',
  'Grey shape: how far the suspension is pressed in, for the wheel that is pressed in the most.': '灰色：縮み量。',
  'Higher means further in.': '高いほど縮む。',
  'Along the top: a wheel is in the air.': '上端：浮いている。',
  'Along the bottom: a wheel is on its bump stop, with the setup selected here.': '下端：バンプストップ。',
  'Orange: the best slides of the drive, the same as on the map.': 'オレンジ：ベストスライド。',
  'The Slides checkbox on the map turns them on.': 'マップで表示。',
  'Scroll over the timeline to zoom in and out.': 'スクロールでズーム。',
  'Shift and scroll moves it, and so does a drag with the right mouse button.': 'Shift+スクロールで移動。',
}, () => {
  const bar = Object.assign(keeper(), { contains: () => false });
  const R = { dir: 1, playing: false, time: 0, speed: 1, cols: { t: [0] }, replay: { duration: 1 }, drive: { track: 'Stage' } };
  scoped(body('renderReplayBar'), {
    $: sel => (sel === '#replaybar' ? bar : null), h: hListening, COMPANION: false, REPLAY_SPEEDS: [1], RP: { help: true }, RL: {},
    S: { data: {}, game: { replay: {} }, comp: {}, replay: R }, replayLines: () => [], distanceText: () => '', document: { activeElement: null },
  }, 'renderReplayBar()');
  const [panel] = find({ kids: bar.kids }, n => n.attrs?.id === 'replay-help');
  assert.ok(panel, 'the timeline\'s panel is built');
  assert.deepEqual(panel.kids.map(ser), ['<p>タイムラインは走行全体。縦線は現在。</p>', '<p>灰色：縮み量。高いほど縮む。</p>',
    '<p><span.swatch.air></span>上端：浮いている。</p>', '<p><span.swatch.bump></span>下端：バンプストップ。</p>',
    '<p><span.swatch.slide></span>オレンジ：ベストスライド。マップで表示。</p>', '<p>スクロールでズーム。Shift+スクロールで移動。</p>']);
}));

test('in another language: the replay\'s line with the check\'s span after it, no space after a Japanese sentence', () => {
  const lines = check => scoped(`${body('checkText')}\n${body('shownName')}\n${body('replayLines')}`, {
    S: { replay: { check: { state: check } }, data: { compounds: [{ id: 'G', label: 'Gravel Hard' }] }, compound: 'G', current: { name: 'N', values: {}, base: {} } },
    DF: { saveError: '' }, P: () => [], changed: () => new Set() }, 'replayLines()')[0];
  // round 96: with the warning, which says what to select, the older sentence is left out; without it, the line as before
  const english = lines('off');
  assert.deepEqual(english.kids.map(k => (typeof k === 'object' ? ser(k) : k)),
    ['Drawn with the setup and tyres selected here: "N", Gravel Hard.', ' ',
      '<span.bad>This is most likely not the setup you drove. The replay may not be exact. Select the setup you drove in the list on the left.</span>']);
  assert.deepEqual(lines('fits').kids, ['Drawn with the setup and tyres selected here: "N", Gravel Hard. Select what you drove in this run.']);
  assert.deepEqual(lines('unchecked').kids, ['Drawn with the setup and tyres selected here: "N", Gravel Hard. Select what you drove in this run.']);
  return withTable({
    'Drawn with the setup and tyres selected here: "{0}", {1}.': '「{0}」、{1}で描画。',
    'Select what you drove in this run.': '走ったものを選択。',
    'This is most likely not the setup you drove.': 'おそらく違うセットアップ。',
    'The replay may not be exact.': '不正確かも。',
    'Select the setup you drove in the list on the left.': '左で選択。',
  }, () => {
    assert.deepEqual(lines('off').kids.map(k => (typeof k === 'object' ? ser(k) : k)), ['「N」、Gravel Hardで描画。', '<span.bad>おそらく違うセットアップ。不正確かも。左で選択。</span>']);
    assert.deepEqual(lines('fits').kids, ['「N」、Gravel Hardで描画。走ったものを選択。']);
  });
});

test('drive round 96: the panel\'s warning, open and folded, is the three sentences, in English and in Japanese; the columns\' widths stay', async () => {
  // the page's own checkText, and the panel drawn with what it says
  const checkText = c => scoped(body('checkText'), {}, 'checkText')(c);
  const snap = [corner('front', 1), corner('front', -1), corner('rear', 1), corner('rear', -1)];
  const draw = async () => {
    const page = await panelPage();
    page.set({ S: page.pageS({ replay: { check: { state: 'off' }, cols: {} } }) });
    page.details(true);
    const warn = checkText({ state: 'off' });
    const shown = () => {
      const box = page.draw(snap, { front: 0, rear: 0 }, 0.5, 0.5);
      return { warn: box.kids.filter(k => k.attrs?.class === 'readwarn bad').map(text), widths: detailsView(page).widths };
    };
    page.now.warn = warn;
    const open = shown();
    page.now.warn = '';
    const plain = shown();
    page.now.warn = warn;
    page.set({ open: false });
    const folded = page.draw(snap, {}, 0.5, 0.5).kids.map(k => [k.attrs.class, ...k.kids.map(text)]);
    return { warn, open, plain, folded };
  };
  const en = await draw();
  const EN = 'This is most likely not the setup you drove. The replay may not be exact. Select the setup you drove in the list on the left.';
  assert.equal(en.warn, EN);
  assert.equal(checkText({ state: 'fits' }), '');
  assert.deepEqual(en.open.warn, [EN]);
  assert.deepEqual(en.plain.warn, []);
  assert.deepEqual(en.folded, [['readbar', 'Suspension', EN]]);
  assert.deepEqual(en.open.widths, en.plain.widths, 'the warning is not part of the width estimate');
  // in Japanese (the language file, wide characters): the same, with the sentences joined without spaces
  const ja = JSON.parse(readFileSync(new URL('../lang/ja.json', import.meta.url), 'utf8'));
  await withTable(ja, async () => {
    const j = await draw();
    const JA = 'これはおそらく、走ったときのセットアップではありません。リプレイは正確でない可能性があります。左のリストから、走ったときのセットアップを選んでください。';
    assert.equal(j.warn, JA);
    assert.deepEqual(j.open.warn, [JA]);
    assert.deepEqual(j.folded, [['readbar', ja.Suspension, JA]]);
    assert.deepEqual(j.open.widths, j.plain.widths, 'the warning is not part of the width estimate');
  });
});

test('in another language: the dash\'s lateral g as {0} L and {0} R, looked up again only when it changed', () => withTable({
  '{0} L': '左 {0}', '{0} R': '右 {0}',
}, () => {
  const latText = scoped(`${constant('latLast')}${body('latText')}`, {}, 'latText');
  assert.deepEqual([0.64, 0.64, -0.64, 0.004, 1.2345, -0.004].map(latText), ['左 0.64', '左 0.64', '右 0.64', '0.00', '左 1.23', '0.00']);
}));

/** tr as the page has it, counting its lookups: -> { tr, keys } (the keys looked up, in order). */
const countingTr = () => {
  const keys = [];
  return { keys, tr: (key, ...values) => { keys.push(key); return i18n.tr(key, ...values); } };
};

test('the dash\'s lateral g looks its words up once per value shown: the same value again, none; a changed value or the other side, one', () => {
  const t = countingTr();
  const latText = scoped(`${constant('latLast')}${body('latText')}`, { tr: t.tr }, 'latText');
  const lookups = v => { const before = t.keys.length; const text = latText(v); return [text, t.keys.length - before]; };
  assert.deepEqual(lookups(0.64), ['0.64 L', 1], 'the first value');
  assert.deepEqual(lookups(0.64), ['0.64 L', 0], 'the same value: the text kept');
  assert.deepEqual(lookups(0.6401), ['0.64 L', 0], 'the same hundredths');
  assert.deepEqual(lookups(-0.64), ['0.64 R', 1], 'the other side, the same figure');
  assert.deepEqual(lookups(0.64), ['0.64 L', 1], 'back to the first side');
  assert.deepEqual(lookups(0.65), ['0.65 L', 1], 'a changed value');
  assert.deepEqual(lookups(0.001), ['0.00', 0], 'nothing either way: no word');
  assert.deepEqual(t.keys, ['{0} L', '{0} R', '{0} L', '{0} L']);
});

test('the play buttons\' five labels are looked up once, however often the controls are updated', () => {
  const t = countingTr();
  const p = keepers();
  const R = { dir: 1, playing: false, time: 0, cols: { t: [0] }, replay: { duration: 1 } };
  const update = scoped(`let playWords = null;\n${body('playLabels')}\n${body('updateReplayControls')}`,
    { tr: t.tr, document: { getElementById: p.get }, S: { replay: R }, RP: {} }, 'updateReplayControls');
  update();
  assert.deepEqual(t.keys, ['Pause (Space)', 'Play backwards (Space)', 'Play backwards (Shift+Space)', 'Play (Space)', 'Play (Shift+Space)']);
  for (const [dir, playing] of [[1, true], [-1, true], [-1, false], [1, false], [1, true]]) {
    for (let i = 0; i < 20; i++) { R.dir = dir; R.playing = playing; R.time = i / 20; update(); }
  }
  assert.equal(t.keys.length, 5, 'no lookup after the first');
  assert.equal(p.els['replay-play'].title, 'Pause (Space)', 'the labels still follow the state');
});

test('in another language: the play buttons\' and the size buttons\' labels picked by the state, the table\'s fold', () => withTable({
  'Pause (Space)': '一時停止（Space）', 'Play (Space)': '再生（Space）', 'Play (Shift+Space)': '再生（Shift+Space）',
  'Play backwards (Space)': '逆再生（Space）', 'Play backwards (Shift+Space)': '逆再生（Shift+Space）',
  'Make the chart smaller': '小さく', 'Make the chart bigger': '大きく', 'Hide the table': '表を隠す', 'Show the table': '表を表示',
}, () => {
  const labels = (playing, dir) => {
    const p = keepers();
    scoped(`let playWords = null;\n${body('playLabels')}\n${body('updateReplayControls')}`, {
      document: { getElementById: p.get }, S: { replay: { dir, playing, time: 0, cols: { t: [0] }, replay: { duration: 1 } } }, RP: {} }, 'updateReplayControls()');
    return [p.els['replay-rev'].title, p.els['replay-play'].title, p.els['replay-play'].attrs['aria-label']];
  };
  assert.deepEqual(labels(false, 1), ['逆再生（Shift+Space）', '再生（Space）', '再生（Space）']);
  assert.deepEqual(labels(true, 1), ['逆再生（Shift+Space）', '一時停止（Space）', '一時停止（Space）']);
  assert.deepEqual(labels(true, -1), ['一時停止（Space）', '再生（Shift+Space）', '再生（Shift+Space）']);
  const p = keepers();
  scoped(`${body('setGGSize')}\n${body('setSlideSize')}`, { document: { getElementById: p.get }, localStorage: { setItem() {} } }, 'setGGSize(true)');
  assert.deepEqual([p.els.ggsize.title, p.els.ggsize.attrs['aria-label']], ['小さく', '小さく']);
  scoped(body('setReadoutOpen'), { document: { getElementById: p.get }, localStorage: { setItem() {} }, readoutOpen: true }, 'setReadoutOpen(false)');
  assert.deepEqual([p.els['readout-fold'].title, p.els['readout-fold'].attrs['aria-label']], ['表を表示', '表を表示']);
}));

/** drawSlide on a chart W px wide: the words drawn under its base line, measured 6 px per unit of charUnits. */
async function slideWordsDrawn(W) {
  const { charUnits } = await import('../js/svg.js');
  const drawn = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k === 'measureText' ? s => ({ width: 6 * charUnits(s) }) : k === 'fillText' ? (s, x, y) => drawn.push([s, t.textAlign, t.font]) : k in t ? t[k] : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const canvas = { clientWidth: W, clientHeight: 150, width: W, height: 150, offsetParent: {}, getContext: () => ctx };
  scoped(`let turnWordsSeen = null;\n${constant('CANVAS_FONT')}${body('turnWords')}\n${body('drawSlide')}`, {
    document: { getElementById: id => (id === 'replayslide' ? canvas : null), createElement: () => ({ getContext: () => ctx }) }, window: { devicePixelRatio: 1 },
    getComputedStyle: () => ({ getPropertyValue: () => '' }), RP: { slide: { pts: { side: [0], ahead: [1] }, seen: [0], index: 0, W, H: 150, edge: 20, score: null } },
    S: { replay: { cols: {} } }, slideXY: () => [1, 1], slideAt: () => ({}), slideRing: () => 10 }, 'drawSlide()');
  return drawn.filter(([, align]) => align === 'left' || align === 'right');
}

test('in another language: the sideways chart measures the translated words, and draws them in the font that has them', () => withTable({
  'Left turn': '左側のコーナー', 'Right turn': '右側のコーナー', Left: '左', Right: '右',
}, async () => {
  // 左側のコーナー is 14 units, 84 px here: whole beside a chart 200 px wide (half of it 100 px, less the car's 14 px),
  // the short words beside one of 180 px (76 px), where the English words (60 px) would still fit
  assert.deepEqual((await slideWordsDrawn(200)).map(([s, align]) => [s, align]), [['左側のコーナー', 'left'], ['右側のコーナー', 'right']]);
  assert.deepEqual((await slideWordsDrawn(180)).map(([s, align]) => [s, align]), [['左', 'left'], ['右', 'right']]);
  const font = (await slideWordsDrawn(200))[0][2];
  assert.match(font, /"Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif$/);
}));

test('the sideways chart in English measures its own words the same way', async () => {
  // Left turn is 9 units, 54 px: whole at 150 px (75 - 14 = 61), short at 120 px (60 - 14 = 46)
  assert.deepEqual((await slideWordsDrawn(150)).map(([s]) => s), ['Left turn', 'Right turn']);
  assert.deepEqual((await slideWordsDrawn(120)).map(([s]) => s), ['Left', 'Right']);
  assert.deepEqual((await slideWordsDrawn(180)).map(([s]) => s), ['Left turn', 'Right turn']);
});

test('the press and lift words over the 3D view take a font constant with the Japanese fonts before the generic family', () => {
  const v3 = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  assert.ok(v3.includes(`\nconst WORD_FONT = '12px "SF Mono",Menlo,Consolas,"Hiragino Sans","Yu Gothic UI","Meiryo",monospace';\n`));
  const lift = v3.slice(v3.indexOf('ctx.font = WORD_FONT;'));
  assert.ok(lift.length > 0 && lift.indexOf("tr('press {0} N ({1} kg)'") > 0 && lift.indexOf("tr('press {0} N ({1} kg)'") < 300, 'set just before the words are drawn');
  assert.equal([...v3.matchAll(/ctx\.font = /g)].length, 2, 'the other font draws numbers only');
});

// ------------------------------------------------------------------ round 98: the graphical panel, on the Stratos

/** Round 98: a stand-in element, for the html parts (h) and the svg's (document.createElementNS): attributes, kids and
 *  text as a browser keeps them, each attribute or text written counted (writes). */
function panelEl(tag, attrs = {}, ...kids) {
  const n = { tag, attrs: {}, kids: [], writes: 0, hidden: false, title: '', classes: new Set(),
    get textContent() { return n.kids.map(k => (typeof k === 'object' ? k.textContent : String(k))).join(''); },
    set textContent(t) { n.kids = [String(t)]; n.writes++; },
    getAttribute: k => (k in n.attrs ? n.attrs[k] : null),
    setAttribute: (k, v) => { n.attrs[k] = String(v); n.writes++; },
    append: (...k) => { n.kids.push(...k); },
    replaceChildren: (...k) => { n.kids = k; n.replaced = (n.replaced ?? 0) + 1; },
  };
  n.classList = { toggle: (c, on) => (on ? n.classes.add(c) : n.classes.delete(c)), contains: c => n.classes.has(c) };
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'hidden') n.hidden = v; else if (k.startsWith('on')) n[k] = v; else n.attrs[k] = v;
  }
  n.kids = kids.flat().filter(k => k !== null && k !== undefined && k !== false);
  return n;
}

/** Round 98: the Stratos as the page holds it, on its first stored setup; `values` changed over the setup's. */
function stratosS(values = {}, replay = null) {
  const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
  const data = json('setups-data/lancia-stratos.json'), game = json('setups-data/lancia-stratos.game.json').car;
  game.rideLanes = rideLanes(data.body, game); // drive round 124: on the real profile, as useGame measures it (round 129 fix 1: per lane)
  game.rideRef = rideRefOfLanes(game.rideLanes);
  return { game, values: { ...data.setups[0].values, ...values }, replay };
}

/**
 * Round 98: the page's values box on stand-ins: the graphical panel (the round 98 section of page.js, as it stands), its
 * help and its words, for the car `given` (stratosS, carS). -> { draw(args), set: { S, open }, box, help, kept, profiles:
 * the axles the stiffness was worked out for, details(open) }
 */
async function panelPage(given = stratosS(), stored = {}) {
  const derived = await import('../js/setups/derived.js');
  const tele = await import('../js/setups/telemetry.js');
  const replayJs = await import('../js/setups/replay.js');
  const { WHEELS } = replayJs;
  const { charUnits } = await import('../js/svg.js');
  const profiles = [], worked = [];
  const stiffnessProfile = (axle, s, ends) => { profiles.push(axle.which ?? axle); return derived.stiffnessProfile(axle, s, ends); };
  // round 100: the weight trail's points, each time they are worked out
  const weightPoints = (cols, window) => { worked.push(window); return tele.weightPoints(cols, window); };
  const box = panelEl('div', { id: 'readout' }), help = panelEl('div', { id: 'readout-help' });
  const now = { kN: false, warn: '', theme: '', outReads: false }, kept = { ...stored };
  const $ = sel => ({ '#readout': box, '#readout-help': help, '#units': { checked: now.kN } })[sel] ?? null;
  // round 100: the offscreen canvases the weight trail makes, each a recording one (trailCanvas)
  const made = [];
  const document = { createElementNS: (ns, tag) => Object.assign(panelEl(tag), { ns }), createElement: () => { const c = trailCanvas(); made.push(c); return c; } };
  const localStorage = { setItem: (k, v) => { kept[k] = v; }, getItem: k => kept[k] ?? null };
  const RP = { weight: null, dirty: false };
  const section = src.slice(src.indexOf('// ------------------------------------------------------------------ round 98: the graphical panel'),
    src.indexOf('/**\n * Called by a ResizeObserver'));
  const names = ['$', 'h', 'document', 'localStorage', 'WHEELS', 'charUnits', 'signed', 'checkText', 'fitHelps', 'stiffnessProfile',
    ...['travelBar', 'travelEnds', 'frontShare', 'leftShare', 'stepZones', 'heldWidths', 'springWidth', 'stopWidth', 'stiffnessAt'],
    'RP', 'window', 'getComputedStyle', 'weightPoints', 'ggSpan', 'WEIGHT_WINDOW_S', 'GG_DOT', 'wheelForces'];
  // round 100: the weight trail's canvas a recording one
  // fix 1: in the page while the box holds it
  const el = (tag, ...rest) => {
    if (tag !== 'canvas') return panelEl(tag, ...rest);
    const c = Object.assign(panelEl(tag, ...rest), trailCanvas());
    return Object.defineProperty(c, 'isConnected', { get: () => find(box, k => k === c).length > 0 });
  };
  // the page's colours, the theme's (`now.theme` before each name); an element out of the page has none, as a browser's
  const style = e => ({ getPropertyValue: k => ((e.isConnected === false && !now.outReads) || now.theme === null ? '' : `${now.theme}${k}`) });
  const values = [$, el, document, localStorage, WHEELS, charUnits, signed, () => now.warn, () => {}, stiffnessProfile,
    ...['travelBar', 'travelEnds', 'frontShare', 'leftShare', 'stepZones', 'heldWidths', 'springWidth', 'stopWidth', 'stiffnessAt'].map(n => derived[n]),
    RP, { devicePixelRatio: 1 }, style, weightPoints, tele.ggSpan, derived.WEIGHT_WINDOW_S, 1.5, replayJs.wheelForces];
  const api = run(names, values,
    `let lastReadout = [];\nlet S, readoutOpen = true;\n${constant('cap')}${body('axleValues')}\n${body('rodOf')}\n`
    + `${constant('SPRING')}${body('springForce')}\n${body('springShown')}\n`
    + `${body('travelText')}\n${body('shareTexts')}\n`
    + `${body('readoutHelpLines')}\n${body('helpNode')}\nlet readoutHelpMode = null;\n${body('syncReadoutHelp')}\n${section}\n`
    + 'return { draw: (...a) => drawReadout(...a), details: open => setReadoutDetails(open), parts: () => readoutKept, bar: w => standingBar(w),'
    + ' set: o => { if ("S" in o) S = o.S; if ("open" in o) readoutOpen = o.open; },'
    + ' moment: R => trailMoment(R), clear: () => clearTrail(), dblclick: e => trailDoubleClick(e), state: () => RP.weight,'
    + ' theme: () => { if (RP.weight) RP.weight.stale = RP.weight.cloudStale = true; if (readoutKept) drawTrail(readoutKept); } };');
  // the page's state for a setup: its axles kept while the car is the same, its measures worked out as compute() does
  const axles = { front: new derived.Axle(given.game, 'front'), rear: new derived.Axle(given.game, 'rear') };
  const pageS = ({ values: v = given.values, replay = given.replay, same = axles } = {}) => {
    const S = { axles: same, current: { values: v }, replay, measures: {} };
    for (const w of ['front', 'rear']) {
      const A = w[0].toUpperCase() + w.slice(1);
      S.measures[w] = { squash: 0.0094, m: same[w].measure({ ring: v[`Suspensions.${A}.AdjusterRing`], k: v[`Suspensions.${A}.SpringStiffness`],
        camber: v[`Wheels.${A}.Camber`], toe: v[`Wheels.${A}.Toe`] }, 0.3) };
    }
    return S;
  };
  api.set({ S: pageS() });
  return { ...api, box, help, kept, profiles, now, pageS, axles, RP, worked, made,
    draw: (...a) => { api.draw(...a); return box; }, svg: () => api.parts()?.svg, top: () => api.parts()?.top };
}

/** Round 100: a stand-in canvas whose 2D context records its calls ([name, ...args], and ['=', property, value]). */
function trailCanvas() {
  const log = [], state = {};
  const ctx = new Proxy(state, { get: (s, k) => (k in s ? s[k] : (...a) => log.push([k, ...a])), set: (s, k, v) => { s[k] = v; log.push(['=', k, v]); return true; } });
  return { width: 0, height: 0, log, getContext: () => ctx };
}

/** Round 98: every element under n (n included) with this class. */
const withClass = (n, cls) => find(n, k => (k.attrs?.class ?? '').split(' ').includes(cls));
/** Round 98: the help panel's lines, as text. */
const helpLines = help => help.kids.map(text);
/** Round 98: the four moving corners of a moment, the front left one further compressed. */
const panelSnap = (frontLeft = 0.02) => [corner('front', 1, { fromRest: frontLeft }), corner('front', -1), corner('rear', 1), corner('rear', -1)];

/** Drive round 102: the slugs of every car of the site. */
const ALL_CARS = JSON.parse(readFileSync(new URL('../data/index.json', import.meta.url), 'utf8')).cars.map(c => c.slug);

test('drive round 102: every car has the graphical panel: no switch, no table, one way of drawing the box and its help', async () => {
  for (const gone of ['NEW_PANEL_CARS', 'newPanel', 'renderReadout', 'renderPanel', 'readoutWords', 'readoutLook', 'syncPanelHelp', 'suspOn']) {
    assert.ok(!new RegExp(`\\b${gone}\\b`).test(src), gone);
  }
  assert.ok(!/until the owner approves|the cars of NEW_PANEL_CARS|on a panel car|the other cars keep/.test(src));
  // everything draws the box through drawReadout, the help with it
  const calls = name => [...src.matchAll(new RegExp(`\\b${name}\\(`, 'g'))].length;
  assert.equal(calls('syncReadoutHelp'), 2, 'defined, and called by drawReadout');
  assert.match(body('drawReadout'), /\n {2}syncReadoutHelp\(\);\n {2}const look = panelWords\(\);\n/);
  assert.doesNotMatch(body('drawReadout'), /classList\.toggle\('panel'/);
  assert.match(body('readoutHelpLines'), /^\nfunction readoutHelpLines\(mode\) \{/);
  assert.match(src, /\n {2}setReadoutDetails\(localStorage\.getItem\(READOUT_DETAILS_KEY\) === 'open', false\);\n/);
  // the panel's styles apply in the values' box, or to the panel's own parts; no rule asks for a .panel box any more
  for (const [sel] of cssRules().filter(([s]) => /readpanel|readmain|readsvg|readmore|readdetails/.test(s))) {
    assert.ok(sel.split(',').every(s => /\.readout(\.offsetup)?(:has\(> \.readpanel\))? |^\.readsvg |^\.readout:has\(> \.readpanel\)$/.test(s.trim())), sel);
  }
  assert.ok(!/\.readout\.panel/.test(css));
  assert.equal(ALL_CARS.length, 20);
  for (const slug of ALL_CARS) {
    const page = await panelPage(carS(slug));
    const box = page.draw();
    assert.equal(box.kids.length, 1, slug);
    assert.equal(box.kids[0].attrs.class, 'readpanel', `${slug}: the panel`);
    assert.equal(find(box, k => k.tag === 'table').length, 0, `${slug}: details closed: no table at all`);
    const help = helpLines(page.help);
    assert.ok(help.some(l => l.includes('droop stop at the bottom, bump stop at the top.')), slug);
    assert.ok(!help.some(l => l.includes('droop stop on the left')), slug);
  }
});
/** Round 98: the half widths an svg path's H commands reach either side of x = mid, in px. */
const reach = (path, mid) => Math.max(...[...path.attrs.d.matchAll(/H([\d.]+)/g)].map(m => Math.abs(Number(m[1]) - mid)));
/** Fix 1 of round 98: the page's PANEL, as it stands. */
const panelConst = () => run([], [], `${constant('PANEL')}return PANEL;`);

test('drive round 98: the main panel on the Stratos: four bars standing in two layers, the car with its dot, the two weight bars, in an svg of a fixed size', async () => {
  const page = await panelPage();
  page.draw(panelSnap(), { front: 10, rear: 20 });
  const svg = page.svg();
  assert.deepEqual(svg.attrs, { class: 'readsvg', width: '336', height: '122', viewBox: '0 0 336 122' });
  const groups = svg.kids.filter(k => k.tag === 'g');
  assert.deepEqual(groups.map(g => g.attrs['aria-label']), ['Front left', 'Front right', 'Rear left', 'Rear right',
    "Share of the car's weight on the rear tyres and on the front tyres. The thin mark is the share at rest.",
    "Share of the car's weight on the left tyres and on the right tyres. The thin mark is the share at rest.",
    "Weight: the dot in the car shows where the car's weight is."]);
  for (const g of groups) {
    assert.equal(g.attrs.role, 'img');
    assert.equal(text(g.kids[0]), g.attrs['aria-label'], 'its title: the same words');
  }
  // each bar, from the bottom: the track, the zones faintly, the stops' layer under the spring's, the marks over them
  for (const g of groups.slice(0, 4)) {
    assert.deepEqual(g.kids.slice(1).map(k => k.attrs.class), ['rtrack', 'droopzone', 'bumpzone', 'rdroopadd', 'rbumpadd', 'rspring', 'rrest', 'rnow']);
    const zone = g.kids.find(k => k.attrs.class === 'bumpzone');
    assert.equal(zone.attrs.width, '18', 'the zone: faintly over the whole width');
  }
  // round 100: the car's cross at rest, dashed lines and dot in the layer over the drawing (and the weight trail's canvas)
  assert.deepEqual(groups[6].kids.slice(1).map(k => k.attrs.class), ['rwheel', 'rwheel', 'rwheel', 'rwheel', 'rbody', 'rglass']);
  // round 103: under them, each wheel's spin and lock fill, its clip in the defs first
  assert.deepEqual(page.top().kids.map(k => k.tag === 'defs' ? 'defs' : k.attrs.class), ['defs', 'rslip', 'rslip', 'rslip', 'rslip', 'rglow', 'rcross', 'rdash', 'rdash', 'rdot']);
  // the widths: the spring's at most 0.4 of the bar (18 px), reached by the stiffest of the four; spring and stop together at most all of it
  const mids = { front: 267 + 9, rear: 51 + 9 }, bars = groups.slice(0, 4), w = ['front', 'front', 'rear', 'rear'];
  const springs = bars.map((g, i) => reach(withClass(g, 'rspring')[0], mids[w[i]]));
  assert.ok(springs.every(r => r <= 3.6 + 1e-9 && r >= 0.03 * 9 - 1e-9), springs.join());
  assert.ok(Math.abs(Math.max(...springs) - 3.6) < 0.01, 'the stiffest spring: 0.4 of the bar');
  // in proportion: the front's widest over the rear's widest is the front's stiffest spring over the rear's
  const { stiffnessProfile, travelEnds } = await import('../js/setups/derived.js');
  const v = stratosS().values, most = {};
  for (const W of ['Front', 'Rear']) {
    const ax = page.axles[W.toLowerCase()], rest = page.pageS().measures[W.toLowerCase()].m.travel;
    const p = stiffnessProfile(ax, { ring: v[`Suspensions.${W}.AdjusterRing`], k: v[`Suspensions.${W}.SpringStiffness`],
      rod: ax.hasToe ? ax.rodSign * (v[`Wheels.${W}.Toe`] || 0) : 0 }, travelEnds(ax.stopTravels(), rest));
    most[W] = Math.max(...p.spring);
  }
  assert.ok(Math.abs(springs[0] / springs[2] - most.Front / most.Rear) < 0.01, `${springs[0] / springs[2]} against ${most.Front / most.Rear}`);
  const bumps = bars.map((g, i) => reach(withClass(g, 'rbumpadd')[0], mids[w[i]]));
  assert.ok(bumps.every((r, i) => r > springs[i] && r <= 9 + 1e-9), bumps.join());
  assert.ok(Math.abs(Math.max(...bumps) - 9) < 0.01, 'the most a bump stop adds: 0.6 of the bar outside the spring');
  // symmetric about the bar's middle line
  for (const [i, g] of bars.entries()) {
    const hs = [...withClass(g, 'rspring')[0].attrs.d.matchAll(/H([\d.]+)/g)].map(m => Number(m[1]) - mids[w[i]]);
    assert.ok(Math.abs(Math.max(...hs) + Math.min(...hs)) < 0.02, 'as far left as right');
  }
  // the numbers: each bar's travel, then the shares at the weight bars' ends
  assert.deepEqual(withClass(svg, 'rnum').map(text), ['+20 mm', '0 mm', '0 mm', '0 mm', '50%', '50%', '50%', '50%']);
});

test('drive round 98 fix 1, round 103 (A9, A10): no band over the bars: they start at the top; open, the fold button in the box\'s top left corner and the ? in its bottom left corner, the rear bars\' numbers clear between them', async () => {
  const P = panelConst();
  const page = await panelPage();
  page.draw(panelSnap());
  const svg = page.svg(), tracks = svg.kids.filter(k => k.tag === 'g').slice(0, 4).map(g => withClass(g, 'rtrack')[0].attrs);
  // the bars keep their size, the top pair at the top (round 103: 2 px lower, the drawing 2 px taller)
  assert.equal(P.top, 2);
  assert.deepEqual(tracks.map(t => [t.y, t.width, t.height]), [['2', '18', '48'], ['58', '18', '48'], ['2', '18', '48'], ['58', '18', '48']]);
  // A9: no column of the buttons' own: the drawing starts at the box's padding, 24 px narrower, everything 24 px left
  assert.deepEqual([P.left, P.W, P.rearX, P.carX, P.latX, P.frontX], [0, 336, 51, 81, 243, 267]);
  const xs = find(svg, k => k.tag === 'rect').map(k => Number(k.attrs.x)).filter(Number.isFinite);
  assert.equal(Math.min(...xs), P.rearX, 'the rear bars first');
  // the box in the wrapper (which is as tall as it): its 1 px border, its padding 6 px 9 px, so the drawing at (10, 7);
  // closed details and no warning, 1 + 6 + H + 6 + 1 px tall
  const cssOf = (sel, prop) => decls(sel, prop).at(-1), px = v => Number.parseFloat(v);
  assert.equal(cssOf('.readout', 'padding'), '6px 9px');
  assert.match(decls('.readout', 'border')[0], /^1px solid /);
  const border = 1, at = { x: border + 9, y: border + 6 }, boxH = 2 * at.y + P.H;
  // A10: open, the fold button's top and left on the box's inner edges, its own 2 px corner the box's; folded, as before
  const fold = { left: px(cssOf('.readout:has(> .readpanel) ~ #readout-fold', 'left')), top: px(cssOf('.readout:has(> .readpanel) ~ #readout-fold', 'top')),
    w: px(cssOf('#readout-fold', 'width')), h: px(cssOf('#readout-fold', 'height')) };
  assert.deepEqual(fold, { left: border, top: border, w: 18, h: 18 }, 'open: exactly in the corner, inside the border');
  assert.equal(cssOf('#readout-fold', 'border-radius'), '2px');
  assert.equal(cssOf('.readout', 'border-radius'), '2px', 'the box\'s own corner');
  assert.deepEqual([cssOf('#readout-fold', 'left'), cssOf('#readout-fold', 'top')], ['10px', '7px'], 'folded: as before');
  // A10: the ? 4 px from the box's inner left edge and 4 px from its inner bottom edge, with or without the warning
  // (round 102: its own rule, the old table's place and its rule under the warning gone with the table)
  const help = { left: px(cssOf('#readout-helpbtn', 'left')), bottom: px(cssOf('#readout-helpbtn', 'bottom')),
    w: px(decls('.minihelp', 'width')[0]), h: px(decls('.minihelp', 'height')[0]) };
  assert.deepEqual(help, { left: border + 4, bottom: border + 4, w: 18, h: 18 });
  assert.equal(cssOf('#readout-helpbtn', 'position'), 'absolute');
  assert.deepEqual(cssRules().filter(([s, b]) => s.includes('#readout-helpbtn') && /(?:^|;)\s*top:/.test(b)), [], 'from the bottom, never the top');
  assert.equal(decls('.readout.offsetup ~ #readout-helpbtn', 'top').length, 0, 'no rule of its own under the warning');
  // A9: the clear space, in the drawing's px, with the longest number ("−000 mm", 7 characters of 6.6 px, a box 11 px
  // high around its middle): at least 2 px between the fold button and the top rear number, and between the bottom
  // rear number and the ?; the ? clear of the rear weight number ("100%") and of the rear bars
  const ch = 6.6, half = 5.5, longest = charUnitsOf('−000 mm') * ch;
  const rearNums = withClass(svg, 'rnum').slice(0, 4).filter(n => n.attrs['text-anchor'] === 'end');
  assert.deepEqual(rearNums.map(n => Number(n.attrs.y)), [P.top + P.barH / 2, P.top + P.barH + P.gap + P.barH / 2]);
  const foldBottom = fold.top + fold.h - at.y, helpTop = boxH - help.bottom - help.h - at.y, helpRight = help.left + help.w - at.x;
  const [topNum, bottomNum] = rearNums.map(n => [Number(n.attrs.y) - half, Number(n.attrs.y) + half]);
  assert.ok(topNum[0] - foldBottom >= 2, `${topNum[0] - foldBottom} px under the fold button`);
  assert.ok(helpTop - bottomNum[1] >= 2, `${helpTop - bottomNum[1]} px over the ?`);
  assert.deepEqual([topNum[0] - foldBottom, helpTop - bottomNum[1]], [8.5, 18.5], 'as measured');
  for (const n of rearNums) assert.ok(Number(n.attrs.x) - longest >= 0, 'the longest number inside the drawing');
  const rearWeight = withClass(svg, 'rnum').find(n => n.attrs['text-anchor'] === 'end' && Number(n.attrs.y) === P.longY + P.longH / 2);
  assert.ok(Number(rearWeight.attrs.x) - charUnitsOf('100%') * ch > helpRight, 'the ? clear of the rear weight number');
  assert.ok(P.rearX > helpRight, 'and of the rear bars');
  // as short as its content: under the bars only the front-to-rear weight bar and its numbers, clear of the rear bars
  const barsEnd = P.top + 2 * P.barH + P.gap, numTop = P.longY + P.longH / 2 - 5.5;
  assert.ok(numTop > barsEnd && P.longY + P.longH / 2 + 5.5 <= P.H && P.H - (P.longY + P.longH) <= 2, `${numTop} ${P.H}`);
  assert.ok(P.carY - 8 - 5.5 >= 0, 'the left share number inside the top');
  // the car in the middle of the bars' height
  assert.equal(P.carY + P.carH / 2, (P.top + barsEnd) / 2);
});

/** Fix 1 of round 98: whether a circle of radius r at (x, y) lies inside the rounded rectangle of the car's body. */
const insideBody = (P, x, y, r) => {
  const c = P.carR, X = Math.max(P.carX + c, Math.min(P.carX + P.carW - c, x)), Y = Math.max(P.carY + c, Math.min(P.carY + P.carH - c, y));
  return x - r >= P.carX - 1e-6 && x + r <= P.carX + P.carW + 1e-6 && y - r >= P.carY - 1e-6 && y + r <= P.carY + P.carH + 1e-6
    && Math.hypot(x - X, y - Y) + r <= c + 0.08; // the places as drawn: to 0.1 px
};
/** Fix 1 of round 98: the characters' width charUnits counts. */
const charUnitsOf = t => [...t].reduce((n, c) => n + (/[　-鿿＀-￯]/.test(c) ? 2 : 1), 0);

test('drive round 98: the dot sits where the weight is: all of it on the front is the nose, on the left the top, held inside the car; no share: no dot', async () => {
  const P = panelConst();
  const page = await panelPage();
  const dotAt = (front, left) => {
    page.draw(panelSnap(), { front: 0, rear: 0 }, front, left);
    const svg = page.svg(), [dot] = withClass(page.top(), 'rdot'), [down, across] = withClass(page.top(), 'rdash');
    return { dot: [dot.attrs.display, dot.attrs.cx, dot.attrs.cy], down: [down.attrs.x1, down.attrs.y1, down.attrs.x2, down.attrs.y2],
      across: [across.attrs.x1, across.attrs.y1, across.attrs.x2, across.attrs.y2], nums: withClass(svg, 'rnum').slice(4).map(text),
      now: withClass(svg, 'rnow').slice(4).map((n, i) => [n.attrs.display, i ? n.attrs.y : n.attrs.x]) };
  };
  // the car spans x 81..231 (nose right) and y 22..86 (its left side up; round 103: 2 px lower); the lines of now are
  // 2 px, held 1 px inside
  assert.deepEqual(dotAt(0.5, 0.5), { dot: ['inline', '156.0', '54.0'], down: ['156.0', '54.0', '156.0', '112'],
    across: ['156.0', '54.0', '243', '54.0'], nums: ['50%', '50%', '50%', '50%'], now: [['inline', '155.0'], ['inline', '53.0']] });
  // fix 1: the whole dot inside the outline, held by its radius (4 px), in a rounded corner (12 px) by the corner's arc
  assert.deepEqual(dotAt(1, 0.5).dot, ['inline', '227.0', '54.0']);
  assert.deepEqual(dotAt(0.5, 0).dot, ['inline', '156.0', '82.0']);
  assert.deepEqual(dotAt(1, 1).dot, ['inline', '224.7', '28.3']);
  assert.deepEqual(dotAt(0, 0).dot, ['inline', '87.3', '79.7']);
  for (let f = 0; f <= 1; f += 0.05) for (let l = 0; l <= 1; l += 0.05) {
    const [, cx, cy] = dotAt(f, l).dot;
    assert.ok(insideBody(P, Number(cx), Number(cy), P.dotR), `${f} ${l}: ${cx},${cy}`);
  }
  // fix 2: each dashed line ends exactly on its bar's line of now (the middle of its 2 px), in every case: straight down
  // from level with the dot at the long bar's line, straight right at the side bar's line; near an edge, beside the dot
  const onNow = (f, l) => {
    const a = dotAt(f, l), [xNow, yNow] = a.now.map(([, v]) => Number(v) + 1);
    assert.equal(a.down[0], a.down[2], `${f} ${l}: down is straight`);
    assert.equal(Number(a.down[0]), xNow, `${f} ${l}: down on the long bar's line`);
    assert.deepEqual([a.down[1], a.down[3]], [a.dot[2], String(P.longY)], `${f} ${l}: down from level with the dot to the bar`);
    assert.equal(a.across[1], a.across[3], `${f} ${l}: across is straight`);
    assert.equal(Number(a.across[1]), yNow, `${f} ${l}: across on the side bar's line`);
    assert.deepEqual([a.across[0], a.across[2]], [a.dot[1], String(P.latX)], `${f} ${l}: across from level with the dot to the bar`);
    return a;
  };
  for (let f = 0; f <= 1.0001; f += 0.05) for (let l = 0; l <= 1.0001; l += 0.05) onNow(Math.min(f, 1), Math.min(l, 1));
  // all of the weight on the front and on the left: the lines of now 1 px inside the car's ends, the dashes on them,
  // beside the dot held in the rounded corner
  const full = onNow(1, 1);
  assert.deepEqual(full.now, [['inline', '229.0'], ['inline', '22.0']]);
  assert.deepEqual(full.down, ['230.0', '28.3', '230.0', '112']);
  assert.deepEqual(full.across, ['224.7', '23.0', '243', '23.0']);
  assert.deepEqual(onNow(0, 0).down.slice(0, 1), ['82.0']);
  assert.deepEqual(onNow(0.5, 1).across, ['156.0', '23.0', '243', '23.0'], 'all on the left: on the top line');
  assert.deepEqual(onNow(0.5, 1).dot.slice(1), ['156.0', '26.0'], 'the dot held by its radius');
  assert.deepEqual(onNow(0.5, 0.96).across, ['156.0', '24.6', '243', '24.6'], 'a left share over 94 %: on its line, the dot held under it');
  assert.deepEqual(onNow(0.5, 0.96).dot.slice(1), ['156.0', '26.0']);
  assert.equal(withClass(page.top(), 'rdot')[0].attrs.r, String(P.dotR));
  assert.equal(withClass(page.svg(), 'rbody')[0].attrs.rx, String(P.carR));
  assert.deepEqual(dotAt(0.584, 0.25).nums, ['42%', '58%', '25%', '75%'], 'rear, front; left at the top, right at the bottom');
  const none = dotAt(null, null);
  assert.deepEqual(none.dot.slice(0, 1), ['none']);
  assert.deepEqual(none.nums, ['—', '—', '—', '—']);
  assert.deepEqual(none.now.map(n => n[0]), ['none', 'none']);
  assert.equal(withClass(page.top(), 'rcross').length, 1, 'the cross at rest stays');
  // no share given: the corners' own (the car at rest: its shares at rest, the dot on the cross)
  page.draw();
  const cross = withClass(page.top(), 'rcross')[0].attrs.d.match(/^M([\d.]+),([\d.]+)H([\d.]+)/);
  const [dot] = withClass(page.top(), 'rdot');
  assert.ok(Math.abs(Number(dot.attrs.cx) - (Number(cross[1]) + 5)) < 0.11 && Math.abs(Number(dot.attrs.cy) - Number(cross[2])) < 0.11);
});

test('drive round 98: from moment to moment only the moving parts are written, the drawing kept and its size the same; a stiffness worked out once per axle and setup', async () => {
  const page = await panelPage();
  const box = page.draw(panelSnap(0.02), { front: 0, rear: 0 }, 0.55, 0.5);
  const svg = page.svg(), kids = svg.kids, row = box.kids[0], placed = box.replaced;
  assert.deepEqual(page.profiles, ['front', 'rear']);
  const writes = () => find(svg, () => true).reduce((n, k) => n + k.writes, 0);
  const before = writes();
  page.draw(panelSnap(0.02), { front: 0, rear: 0 }, 0.55, 0.5);
  assert.equal(writes(), before, 'the same moment again: nothing written');
  page.draw(panelSnap(-0.01), { front: 0, rear: 0 }, 0.6, 0.45);
  const moved = writes() - before;
  assert.ok(moved > 0 && moved <= 20, String(moved));
  assert.equal(svg.kids, kids, 'the drawing kept');
  assert.equal(box.kids[0], row);
  assert.equal(box.replaced, placed, 'the box not set again');
  assert.deepEqual(svg.attrs, { class: 'readsvg', width: '336', height: '122', viewBox: '0 0 336 122' });
  assert.deepEqual(page.profiles, ['front', 'rear'], 'no stiffness worked out again');
  // the bar's line of now: compressed is up, held 1 px inside the bar's ends
  const nowY = () => Number(withClass(page.svg(), 'rnow')[0].attrs.y);
  page.draw(panelSnap(0.5));
  assert.equal(nowY(), 2, 'past the bump end: at the top, 2 px inside the bar (2..50)');
  page.draw(panelSnap(-0.5));
  assert.equal(nowY(), 48);
  // a setting that is not the axle's ring, spring rate or toe: nothing worked out again
  const tyres = page.pageS({ values: { ...stratosS().values, 'Wheels.Front.TyrePressure': 30, 'Wheels.Rear.Camber': -1 } });
  page.set({ S: tyres });
  page.draw();
  assert.equal(page.svg().kids, kids);
  assert.deepEqual(page.profiles, ['front', 'rear']);
  // the rear spring: that axle worked out again, and the drawing built again (its scales are the four bars')
  page.set({ S: page.pageS({ values: { ...stratosS().values, 'Suspensions.Rear.SpringStiffness': 60000 } }) });
  page.draw();
  assert.deepEqual(page.profiles, ['front', 'rear', 'rear']);
  assert.notEqual(page.svg().kids, kids);
  // the front ring, then the front toe
  page.set({ S: page.pageS({ values: { ...stratosS().values, 'Suspensions.Rear.SpringStiffness': 60000, 'Suspensions.Front.AdjusterRing': 0.06 } }) });
  page.draw();
  assert.deepEqual(page.profiles, ['front', 'rear', 'rear', 'front']);
  assert.ok(page.axles.front.hasToe, 'the Stratos steers its front toe');
  page.set({ S: page.pageS({ values: { ...stratosS().values, 'Suspensions.Rear.SpringStiffness': 60000, 'Suspensions.Front.AdjusterRing': 0.06,
    'Wheels.Front.Toe': 0.002 } }) });
  page.draw();
  assert.deepEqual(page.profiles, ['front', 'rear', 'rear', 'front', 'front']);
  // another car's axles (the same values): everything again
  const others = { front: new page.axles.front.constructor(stratosS().game, 'front'), rear: new page.axles.rear.constructor(stratosS().game, 'rear') };
  page.set({ S: page.pageS({ values: { ...stratosS().values, 'Suspensions.Rear.SpringStiffness': 60000, 'Suspensions.Front.AdjusterRing': 0.06,
    'Wheels.Front.Toe': 0.002 }, same: others }) });
  page.draw();
  assert.deepEqual(page.profiles.slice(5), ['front', 'rear']);
});

test('drive round 98 fix 1: the details button is a strip of its own between the two panels, beside the details\' table, never in the same cell', async () => {
  const page = await panelPage();
  page.draw(panelSnap(), { front: 0, rear: 0 });
  page.details(true);
  const row = page.box.kids[0], [svg, more, details] = row.kids;
  // the row's three flex items: the drawing, the button, the details; the table inside the details only
  // (round 100: the drawing in a box of its own, readmain, with the weight trail's layers over it)
  assert.deepEqual(row.kids.map(k => [k.tag, k.attrs.class]), [['div', 'readmain'], ['button', 'readmore'], ['div', 'readdetails']]);
  assert.equal(svg.kids[0], page.svg());
  assert.equal(find(details, k => k.tag === 'table').length, 1);
  assert.equal(find(more, k => k.tag === 'table').length + find(svg, k => k.tag === 'table').length, 0);
  assert.ok(!find(details, () => true).includes(more) && !find(svg, () => true).includes(more), 'the button in neither panel');
  // css: a flex row; the button 15 px over its whole height, opaque and over anything near it, a line on each side
  // when open; the drawing and the details at the top; nothing placed over another
  const cssOf = (sel, prop) => decls(sel, prop).at(-1);
  assert.equal(cssOf('.readout .readpanel', 'display'), 'flex');
  assert.equal(cssOf('.readout .readpanel', 'align-items'), 'stretch');
  assert.equal(cssOf('.readout .readmore', 'width'), '15px');
  assert.equal(cssOf('.readout .readmore', 'flex'), 'none');
  assert.equal(cssOf('.readout .readmore', 'align-self'), undefined, 'stretched over the row');
  assert.equal(cssOf('.readout .readmore', 'z-index'), '1');
  assert.equal(cssOf('.readout .readmore', 'background'), cssOf('.chartstrip', 'background'));
  assert.equal(cssOf('.readout .readmore', 'font'), cssOf('.chartstrip', 'font'));
  assert.equal(cssOf('.readout .readmore', 'border-left'), '1px solid var(--line)');
  assert.equal(cssOf('.readout .readmore[aria-expanded="true"]', 'border-right'), '1px solid var(--line)');
  assert.equal(cssOf('.readout .readmore:hover', 'background'), cssOf('.chartstrip:hover', 'background'));
  assert.equal(cssOf('.readout .readmore:focus-visible', 'outline'), cssOf('.chartstrip:focus-visible', 'outline'));
  for (const sel of ['.readout .readmain', '.readout .readsvg', '.readout .readdetails']) assert.equal(cssOf(sel, 'align-self'), 'flex-start', sel);
  for (const sel of ['.readout .readmain', '.readout .readsvg', '.readout .readdetails', '.readout .readmore']) {
    assert.ok(!['absolute', 'fixed'].includes(cssOf(sel, 'position')), sel);
    assert.ok(!/^-/.test(cssOf(sel, 'margin-left') ?? ''), sel);
  }
  assert.ok(Number.parseFloat(cssOf('.readout .readdetails', 'margin-left')) > 0, 'the table starts clear of the strip');
});

test('drive round 98: the details button opens the table\'s numbers beside the panel, with the stiffness, without the Suspension column; closed, they are neither worked out nor written', async () => {
  const page = await panelPage();
  page.draw(panelSnap(), { front: 120, rear: -40 });
  const [, more, details] = page.box.kids[0].kids;
  assert.deepEqual([more.tag, more.attrs.class, more.attrs.id, more.attrs['aria-controls'], more.attrs['aria-expanded']],
    ['button', 'readmore', 'readout-more', 'readout-details', 'false']);
  assert.equal(details.hidden, true, 'closed at first');
  assert.deepEqual(details.kids, [], 'and not drawn');
  page.details(true);
  assert.deepEqual(page.kept, { 'acr-car-lab-readout-details': 'open' });
  assert.deepEqual([more.textContent, more.title, more.attrs['aria-label'], more.attrs['aria-expanded'], details.hidden],
    ['◂', 'Hide the details', 'Hide the details', 'true', false]);
  const table = details.kids[0];
  assert.deepEqual(find(table, k => k.tag === 'thead')[0].kids[0].kids.map(text), ['', 'Spring', 'Stiffness', 'Tyre: load, squash', 'Stops', 'Spin / lock']);
  // Stiffness: as wide as "0000.0 kN/m" (11); round 103: Spin / lock as wide as its head (11); round 106: each with 1.5ch
  // of gap, and the names' column 0.8 of "Front right" (11) rounded up: 9ch; the table is 78.5ch
  const wide = find(table, k => k.tag === 'col').map(c => c.attrs.style);
  assert.deepEqual(wide, ['width:9ch', 'width:9.5ch', 'width:12.5ch', 'width:19.5ch', 'width:15.5ch', 'width:12.5ch']);
  assert.equal(wide.reduce((n, w) => n + Number(w.match(/[\d.]+/)[0]), 0), 78.5);
  const rows = find(table, k => k.tag === 'tbody')[0].kids;
  assert.deepEqual(rows.map(r => text(r.kids[0])), ['Front left', 'Front right', 'Rear left', 'Rear right']);
  assert.equal(text(details.kids[1]), 'Anti-roll bars: front 12 kg, rear 4 kg');
  // the stiffness at the wheel's travel now, from the axle's profile the drawing keeps, in kN/m with one decimal
  const { stiffnessAt } = await import('../js/setups/derived.js');
  const parts = page.parts(), S = page.pageS();
  const want = (w, fromRest) => `${(stiffnessAt(parts.profiles[w].p, S.measures[w].m.travel + fromRest) / 1000).toFixed(1)} kN/m`;
  assert.deepEqual(rows.map(r => text(r.kids[2])), [want('front', 0.02), want('front', 0), want('rear', 0), want('rear', 0)]);
  assert.match(text(rows[1].kids[2]), /^\d{1,4}\.\d kN\/m$/);
  // the stiffness at rest is the wheel rate the setup gives (Axle.measure), within the profile's steps
  const rate = S.measures.front.m.wheelRate;
  assert.ok(Math.abs(Number(text(rows[1].kids[2]).split(' ')[0]) * 1000 / rate - 1) < 0.03, `${text(rows[1].kids[2])} against ${rate}`);
  // on its bump stop, stiffer; whatever the kN box says, in kN/m
  page.now.kN = true;
  page.draw(panelSnap(0.075), { front: 0, rear: 0 });
  assert.ok(Number(text(rows[0].kids[2]).split(' ')[0]) > Number(text(rows[1].kids[2]).split(' ')[0]) * 1.5, text(rows[0].kids[2]));
  assert.match(text(rows[0].kids[1]), / kN$/);
  assert.match(text(rows[0].kids[2]), / kN\/m$/);
  // the table made once: each moment writes only what changed, the same moment nothing
  const cells = find(details, () => true), writes = () => cells.reduce((n, k) => n + k.writes, 0);
  const at = writes();
  page.draw(panelSnap(0.075), { front: 0, rear: 0 });
  assert.equal(writes(), at, 'the same moment again: nothing written');
  assert.equal(details.kids[0], table);
  page.draw(panelSnap(0.03), { front: 0, rear: 0 });
  assert.ok(writes() - at > 0 && writes() - at <= 3, String(writes() - at));
  assert.equal(details.kids[0], table, 'the table kept');
  // the redraw of each moment: the button the same element
  page.draw(panelSnap(-0.01), { front: 0, rear: 0 });
  assert.equal(page.box.kids[0].kids[1], more);
  assert.equal(text(details.kids[1]), 'Anti-roll bars: front 0.00 kN, rear 0.00 kN');
  page.details(false);
  assert.deepEqual([more.textContent, more.title, more.attrs['aria-expanded'], details.hidden, page.kept['acr-car-lab-readout-details']],
    ['▸', 'Show the details', 'false', true, 'closed']);
  // fix 1: closed, a redraw leaves the details alone: nothing written, nothing built, nothing worked out
  const closedAt = writes(), kidsAt = details.kids;
  page.draw(panelSnap(0.06), { front: 300, rear: 200 });
  page.draw(panelSnap(-0.04), { front: 0, rear: 0 });
  assert.equal(writes(), closedAt);
  assert.equal(details.kids, kidsAt);
  assert.equal(text(details.kids[1]), 'Anti-roll bars: front 0.00 kN, rear 0.00 kN', 'as it was when closed');
  // the kept choice is read when the page is laid out (round 102: on every car)
  assert.ok(src.includes("const READOUT_DETAILS_KEY = 'acr-car-lab-readout-details';"));
  assert.equal([...src.matchAll(/localStorage\.setItem\(READOUT_DETAILS_KEY/g)].length, 1, 'stored in setReadoutDetails only');
  // round 102: panelWords holds the panel's words and widths itself, nothing taken out of another list by its place
  assert.doesNotMatch(body('panelWords'), /readoutWords|slice\(|units\[\d\]|heads\[\d\]/);
});

test('drive round 98: the panel collapsed is the table\'s short line; a drive that does not fit the setup greys the panel under its warning', async () => {
  const page = await panelPage();
  page.set({ open: false, S: page.pageS({ replay: { check: 'the check' } }) });
  page.now.warn = 'Not the setup you drove.';
  const folded = page.draw();
  assert.deepEqual(folded.kids.map(k => [k.attrs.class, ...k.kids.map(text)]), [['readbar', 'Suspension', 'Not the setup you drove.']]);
  assert.ok(folded.classes.has('offsetup'));
  page.set({ open: true });
  const open = page.draw();
  assert.deepEqual(open.kids.map(k => k.attrs.class), ['readwarn bad', 'readpanel']);
  page.now.warn = '';
  const fine = page.draw();
  assert.deepEqual(fine.kids.map(k => k.attrs.class), ['readpanel']);
  assert.ok(!fine.classes.has('offsetup'));
  assert.deepEqual(decls('.readout.offsetup .readsvg', 'filter'), ['grayscale(1)']);
});

test('drive round 98 fix 2: the drawing keeps its one size in every state; drawing, strip and details in one row inside the box; the warning adds no width', async () => {
  const page = await panelPage();
  // the drawing's size in the sheet: PANEL's, in px; the sheet's `svg{width:100%;height:auto}` (which sized it by the
  // row) is beaten by the panel's rule and nothing else sets a size or a growth on it
  const PANEL = run([], [], `${constant('PANEL')}return PANEL;`);
  const cssOf = (sel, prop) => decls(sel, prop).at(-1);
  assert.equal(cssOf('svg', 'width'), '100%', 'the sheet\'s rule the panel has to beat');
  assert.equal(cssOf('.readout .readsvg', 'width'), `${PANEL.W}px`);
  assert.equal(cssOf('.readout .readsvg', 'height'), `${PANEL.H}px`);
  assert.equal(cssOf('.readout .readsvg', 'flex'), 'none');
  for (const [sel, b] of cssRules().filter(([s]) => /\.readsvg(?![\w-])(?!\s)/.test(s) && !/\.readsvg\s+\S/.test(s))) {
    for (const prop of ['flex-grow', 'flex-basis', 'min-width', 'max-width', 'min-height', 'max-height']) assert.ok(!new RegExp(`(?:^|;)\\s*${prop}:`).test(b), `${sel}: ${prop}`);
    if (sel !== '.readout .readsvg') assert.ok(!/(?:^|;)\s*(?:width|height|flex):/.test(b), `${sel}: no other size`);
  }
  // the row and its three parts: the row a flex row of its own width, nothing in it absolutely placed
  assert.equal(cssOf('.readout .readpanel', 'width'), undefined);
  assert.equal(cssOf('.readout .readdetails', 'flex'), 'none');
  // the warning: width 0 and at least the box's width, so it wraps inside the box and never widens it
  assert.equal(cssOf('.readout > .readwarn', 'width'), '0');
  assert.match(cssOf('.readout > .readwarn', 'min-width'), /^min\(100%, /);
  // every state: at rest, a replay with the warning, details open and closed, folded and open again
  const states = [];
  const look = (name, open) => {
    const box = page.box, svg = page.svg();
    assert.deepEqual([svg.attrs.width, svg.attrs.height, svg.attrs.viewBox], ['336', '122', '0 0 336 122'], name);
    const row = box.kids.at(-1);
    assert.equal(row.attrs.class, 'readpanel', `${name}: the row last in the box, under any warning`);
    assert.deepEqual(row.kids.map(k => k.attrs.class), ['readmain', 'readmore', 'readdetails'], `${name}: drawing, strip, details`);
    assert.equal(row.kids[0].kids[0], svg, `${name}: the one drawing, first in its box`);
    assert.equal(row.kids[2].hidden, !open, `${name}: details ${open ? 'shown' : 'hidden'}`);
    states.push(name);
  };
  page.draw(panelSnap(), { front: 0, rear: 0 });
  look('at rest', false);
  page.set({ S: page.pageS({ replay: { check: 'the check' } }) });
  page.now.warn = 'Not the setup you drove.';
  page.draw(panelSnap(), { front: 0, rear: 0 });
  assert.deepEqual(page.box.kids.map(k => k.attrs.class), ['readwarn bad', 'readpanel']);
  look('the warning', false);
  page.details(true);
  page.draw(panelSnap(), { front: 0, rear: 0 });
  look('the warning, details open', true);
  page.set({ open: false });
  page.draw(panelSnap(), { front: 0, rear: 0 });
  page.set({ open: true });
  page.draw(panelSnap(), { front: 0, rear: 0 });
  look('folded and open again', true);
  page.details(false);
  page.draw(panelSnap(), { front: 0, rear: 0 });
  look('details closed again', false);
  assert.equal(states.length, 5);
});

test('drive round 98 fix 2: no spare room at the right: the numbers\' rooms just fit "−000 mm", the strip right after the drawing and at the box\'s border', async () => {
  const PANEL = run([], [], `${constant('PANEL')}return PANEL;`);
  const page = await panelPage();
  page.draw(panelSnap(), { front: 0, rear: 0 });
  const svg = page.svg(), nums = withClass(svg, 'rnum').slice(0, 4);
  // each travel's room: 7 characters ("−000 mm", the longest) of the stack's widest font, 0.602 em at 11 px, whole px up
  const { charUnits } = await import('../js/svg.js');
  assert.equal(charUnits('−000 mm'), 7);
  assert.equal(PANEL.num, Math.ceil(7 * 0.602 * 11));
  assert.match(decls('.readsvg text', 'font').at(-1), /^11px "SF Mono",Menlo,Consolas,monospace$/);
  // the rear numbers end 4 px before their bars, their room from the drawing's left edge (round 103: no button column); the front ones start 4 px after
  // theirs, and the drawing ends where their room does
  const anchor = n => [n.attrs['text-anchor'], Number(n.attrs.x)];
  for (const n of nums.filter(n => n.attrs['text-anchor'] === 'end')) assert.deepEqual(anchor(n), ['end', PANEL.rearX - 4]);
  for (const n of nums.filter(n => n.attrs['text-anchor'] === 'start')) assert.deepEqual(anchor(n), ['start', PANEL.frontX + PANEL.barW + 4]);
  assert.equal(nums.filter(n => n.attrs['text-anchor'] === 'end').length, 2);
  assert.equal(PANEL.rearX - 4 - PANEL.left, PANEL.num, 'the left room');
  assert.equal(PANEL.W - (PANEL.frontX + PANEL.barW + 4), PANEL.num, 'the right room, to the drawing\'s edge');
  // the strip: 15 px as before, 4 px after the drawing; closed, at the box's right border (the box's right padding off
  // while the row is in it, given back to the warning); open, the details keep the box's padding as their margin
  const cssOf = (sel, prop) => decls(sel, prop).at(-1);
  assert.equal(cssOf('.readout .readmore', 'width'), '15px');
  assert.equal(cssOf('.readout .readmore', 'margin-left'), '4px');
  assert.equal(cssOf('.readout .readmore', 'justify-content'), 'center', 'the arrow centred');
  assert.equal(cssOf('.readout', 'padding'), '6px 9px');
  assert.equal(cssOf('.readout:has(> .readpanel)', 'padding-right'), '0');
  assert.equal(cssOf('.readout .readdetails', 'margin-right'), '9px');
  assert.equal(cssOf('.readout:has(> .readpanel) > .readwarn', 'padding-right'), '9px');
  assert.equal(cssOf('.readout .readmore', 'margin-right'), undefined);
  // the widths: closed 9 + 336 + 4 + 15 + 0 and the border (366; round 103: 24 px narrower); open, + 10 + the table + 9
  assert.equal(1 + 9 + PANEL.W + 4 + 15 + 0 + 1, 366);
});

test('drive round 98 fix 1: the panel\'s help: the intro, then the main panel\'s lines and the details panel\'s, each under its heading', async () => {
  const page = await panelPage();
  page.draw();
  const items = () => page.help.kids.map(k => (k.tag === 'h4' ? `# ${text(k)}` : text(k)));
  const rest = items();
  assert.deepEqual(rest.map(l => l.slice(0, 22)), [
    'These values are worke', '# Main panel', 'Suspension: how far th', 'The bar next to the nu', 'The inner part of the ', "Weight: the dot in the",
    'Trail: while the drive', 'Wheels: in a replay, a', 'Pedals: in a replay, t', '# Details panel', 'Spring: the force of t', 'Stiffness: how stiff t', 'Spin / lock: how much ', 'Tyre: the load on the ', 'Stops: the force of a ', 'Anti-roll bars: what e',
    'kg is the weight of th', "The dampers' forces ar"]);
  for (const k of page.help.kids.filter(k => k.tag === 'h4')) assert.equal(k.attrs.class, 'helphead', 'its own element and class');
  assert.ok(rest.includes('The bar next to the number: where the wheel is in its whole travel, droop stop at the bottom, bump stop at the top. '
    + 'The bright line is the wheel now, the thin mark is where it rests.'));
  assert.ok(rest.includes('The inner part of the bar is the stiffness of the spring at the wheel at that height, levers included. '
    + 'Where it gets wider, the spring gets stiffer. The outer part, in the colour of the stops, is the stiffness that a bump stop or a droop stop adds. '
    + 'The two parts have different scales: a stop is many times stiffer than a spring.'));
  assert.ok(rest.includes('Stiffness: how stiff the suspension is at the wheel at this moment, with the spring, the levers and a stop when the wheel is on it.'));
  const weight = rest.find(l => l.startsWith('Weight'));
  assert.ok(weight.endsWith('A left turn moves it to the right, a right turn to the left. '
    + 'In a replay the weight is smoothed: it is the share over the half second around the moment shown, so that bumps do not make it jump. '
    + "The wheels' movement is not smoothed: the bars and the mm numbers show the exact moment."), weight);
  assert.ok(!/average/i.test(rest.join(' ')));
  // a drive: the two first lines, the second's last sentence in bold; the same headings and order after them
  page.set({ S: page.pageS({ replay: { check: null } }) });
  page.draw();
  const drive = items();
  assert.deepEqual(drive.slice(2), rest.slice(1));
  assert.ok(drive[1].endsWith('They are right only with the setup you drove. That is why it is very important to select the correct setup.'));
  assert.deepEqual(find(page.help.kids[1], k => k.tag === 'strong').map(text), ['That is why it is very important to select the correct setup.']);
  // set once per mode: the same lines are not set again
  const kids = page.help.kids;
  page.draw(panelSnap());
  assert.equal(page.help.kids, kids);
  // the heading's look: a line over it
  assert.deepEqual(decls('.boxhelp .helphead', 'border-top'), ['1px solid var(--line)']);
});

// ------------------------------------------------------------------ round 100: the weight trail on the Stratos panel

/** Round 100: a made-up drive for the panel: 3 s, records 3 ms apart (60 pieces), the four loads moving apart, all four in
 *  the air from 1.8 to 2.7 s (pieces 41 to 48 have no share). `scale` the loads, for another drive. -> R as S.replay holds it */
const trailDrive = (scale = 1) => {
  const n = 1000, t = new Float64Array(n), wheelLoad = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    t[i] = i * 0.003;
    for (let k = 0; k < 4; k++) wheelLoad[i * 4 + k] = i >= 600 && i < 900 ? 0 : scale * (2500 + 1500 * Math.sin(i / (30 + 11 * k) + k));
  }
  return { cols: { n, t, wheelLoad }, time: 0, check: null };
};
/** Round 100: the calls of a recorded context since `from`, by name. */
const logged = (log, name, from = 0) => log.slice(from).filter(([k]) => k === name);
/** Round 100: a checkbox over the car ticked or not, as the browser's change event hands it over. */
const tick = (input, on) => input.onchange({ target: { checked: on } });

test('drive round 100: the two checkboxes over the Stratos car: off at first, kept under their keys, in the room over the car between the bars; shown only with a drive, the drawing and the box the same size with or without them', async () => {
  const P = panelConst();
  const page = await panelPage();
  page.draw(panelSnap(), { front: 0, rear: 0 });
  const { checks } = page.parts();
  const sizes = () => JSON.stringify([page.svg().attrs, page.box.kids.map(k => k.attrs.class), page.box.kids.at(-1).kids.map(k => k.attrs.class)]);
  const atRest = sizes();
  // the last thing of the drawing, a foreignObject in its own px: as wide as the car, 16 px high, lifted 4 px into the
  // box's top padding (6 px; the owner: "very slightly up"), so it ends 5 px over the wheels (round 103: the bigger
  // wheels and everything else 2 px lower, the room where it was); between the two pairs of bars and clear of the left share's number ("100%", 4 characters of 6.6 px, centred)
  assert.equal(page.svg().kids.at(-1), checks);
  assert.equal(checks.tag, 'foreignObject');
  const room = ['x', 'y', 'width', 'height'].map(k => Number(checks.attrs[k]));
  assert.deepEqual(room, [P.carX, -4, P.carW, 16]);
  const wheelsTop = Math.min(...withClass(page.svg(), 'rwheel').map(w => Number(w.attrs.y)));
  assert.equal(room[1] + room[3], wheelsTop - 5, '5 px over the top of the wheels');
  const pad = Number.parseFloat(decls('.readout', 'padding').at(-1));
  assert.ok(room[1] < 0 && -room[1] <= pad - 2, 'inside the top padding of the box, clear of its border');
  assert.equal(decls('.readout .readsvg', 'overflow').at(-1), 'visible', 'shown over the top edge of the drawing, not cut');
  assert.ok(room[0] >= P.rearX + P.barW + 4 && room[0] + room[2] <= P.frontX - 4, 'between the two pairs of bars');
  assert.ok(room[0] + room[2] <= P.latX + P.latW / 2 - 2 * 6.6, 'clear of the left share\'s number');
  assert.equal(checks.attrs.display, 'none', 'no drive: hidden');
  // Trail, with its title, then Whole drive; both off at first
  assert.equal(checks.kids[0].attrs.class, 'readchecks');
  const labels = checks.kids[0].kids;
  assert.deepEqual(labels.map(l => [l.tag, text(l), l.attrs.title ?? null]),
    [['label', 'Trail', 'The weight dot leaves a dot at each place it has been.'], ['label', 'Whole drive', null]]);
  const [trail, whole] = labels.map(l => l.kids[0]);
  assert.deepEqual([trail.attrs.type, trail.attrs.id, Boolean(trail.attrs.checked)], ['checkbox', 'weighttrail', false]);
  assert.deepEqual([whole.attrs.type, whole.attrs.id, Boolean(whole.attrs.checked)], ['checkbox', 'weightwhole', false]);
  // a drive: shown; the drawing, the row and the box exactly as without them
  page.set({ S: page.pageS({ replay: trailDrive() }) });
  page.draw(panelSnap(), { front: 0, rear: 0 }, 0.5, 0.5);
  assert.equal(checks.attrs.display, 'inline');
  assert.equal(sizes(), atRest, 'the same size with the checkboxes');
  // ticked or not: kept under its key, 'shown' or 'hidden', and the moment drawn again; the two apart
  tick(trail, true);
  assert.deepEqual(page.kept, { 'acr-car-lab-weighttrail': 'shown' });
  assert.equal(page.RP.dirty, true);
  tick(whole, true);
  tick(trail, false);
  assert.deepEqual(page.kept, { 'acr-car-lab-weighttrail': 'hidden', 'acr-car-lab-weightwhole': 'shown' });
  // kept from before: ticked when 'shown', off for anything else
  const back = await panelPage(undefined, { 'acr-car-lab-weighttrail': 'shown', 'acr-car-lab-weightwhole': 'yes' });
  back.draw();
  assert.deepEqual(back.parts().checks.kids[0].kids.map(l => Boolean(l.kids[0].attrs.checked)), [true, false]);
  // the drive closed: hidden again, the same size
  page.set({ S: page.pageS() });
  page.draw();
  assert.equal(checks.attrs.display, 'none');
  assert.equal(sizes(), atRest);
  // css: the checkboxes take the pointer (the box lets it through), the canvas never; the charts' look; in their room
  const cssOf = (sel, prop) => decls(sel, prop).at(-1);
  assert.equal(cssOf('.readsvg .readchecks label', 'pointer-events'), 'auto');
  assert.equal(cssOf('.readout .rtrail', 'pointer-events'), 'none');
  for (const prop of ['display', 'align-items', 'gap', 'cursor']) assert.equal(cssOf('.readsvg .readchecks label', prop), cssOf('.ggbar label', prop), prop);
  assert.equal(cssOf('.readsvg .readchecks', 'line-height'), '16px', "the room's height");
  assert.equal(cssOf('.readsvg .readchecks', 'height'), '100%');
});

test('drive round 100: the weight trail: nothing worked out while both are off; Trail marks the pieces played as the G chart does, from empty when ticked; Whole drive the faint layer alone; a double-click clears the trail only', async () => {
  const tele = await import('../js/setups/telemetry.js');
  const { WEIGHT_WINDOW_S } = await import('../js/setups/derived.js');
  const P = panelConst();
  const R = trailDrive(), page = await panelPage();
  page.set({ S: page.pageS({ replay: R }) });
  // a frame of the replay: the moment's pieces marked (drawMoment's trailMoment), then the panel drawn
  const frame = time => { R.time = time; page.moment(R); page.draw(panelSnap(), { front: 0, rear: 0 }, 0.5, 0.5); };
  frame(0);
  const parts = page.parts(), [trail, whole] = parts.checks.kids[0].kids.map(l => l.kids[0]);
  // both off: nothing worked out, marked or drawn, however the drive plays
  for (let t = 0; t < 1; t += 0.02) frame(t);
  assert.equal(page.state(), null);
  assert.deepEqual(page.worked, []);
  assert.equal(parts.trail.hidden, true);
  assert.deepEqual(parts.trail.log, []);
  // the double-click on the car (its body at 100..250 x 50..114 on the screen here), caught before the 3D view under the
  // panel: -> how many of preventDefault and stopPropagation it called
  parts.shape.body.getBoundingClientRect = () => ({ left: 100, top: 50, right: 250, bottom: 114, width: 150, height: 64 });
  const dbl = (id, x, y) => {
    let stopped = 0;
    page.dblclick({ target: { id }, clientX: x, clientY: y, preventDefault: () => stopped++, stopPropagation: () => stopped++ });
    return stopped;
  };
  // fix 1: Trail off there is nothing to clear: the car's words say nothing of a double-click, and it is the view's
  const car = page.svg().kids.find(k => k.tag === 'g' && k.attrs['aria-label'].startsWith('Weight'));
  const plain = "Weight: the dot in the car shows where the car's weight is.", told = `${plain} Double-click to clear.`;
  assert.equal(car.attrs['aria-label'], plain);
  assert.equal(text(car.kids[0]), plain);
  assert.equal(dbl('view', 150, 80), 0, 'both off: left to the view');
  // Whole drive alone: the dot's places worked out once, with the dot's window; nothing marked while playing; one faint
  // point per piece that has a place, in the G chart's faint colour
  tick(whole, true);
  for (let t = 1; t < 2; t += 0.02) frame(t);
  const st = page.state();
  assert.deepEqual(page.worked, [WEIGHT_WINDOW_S]);
  assert.deepEqual(Array.from(st.pts.front), Array.from(tele.weightPoints(R.cols, WEIGHT_WINDOW_S).front));
  assert.ok(st.seen.every(v => v === 0), 'Trail off: no piece marked');
  assert.equal(parts.trail.hidden, false);
  assert.deepEqual([parts.trail.width, parts.trail.height], [P.carW, P.carH], 'the car\'s size, in px at a pixel ratio of 1');
  const places = Array.from(st.pts.front).filter((f, p) => Number.isFinite(f) && Number.isFinite(st.pts.left[p])).length;
  assert.ok(places >= 45 && places < 60, String(places));
  assert.equal(logged(st.cloud.log, 'arc').length, places);
  assert.ok(st.cloud.log.some(([k, a, b]) => k === '=' && a === 'fillStyle' && b === '--muted-text'));
  assert.equal(st.off, null, 'no trail layer');
  let at = parts.trail.log.length;
  frame(1.5);
  assert.deepEqual(logged(parts.trail.log, 'drawImage', at).map(([, im]) => im), [st.cloud], 'the faint layer alone');
  // Trail ticked: an empty trail from this moment; each moment marks the pieces from the last one's as the G chart's
  // (ggSpan: all between them while playing or stepping, the target only after a jump)
  tick(trail, true);
  assert.ok(st.seen.every(v => v === 0));
  const marked = () => [...st.seen.keys()].filter(p => st.seen[p]);
  frame(1.0);
  assert.deepEqual(marked(), [20], 'the moment ticked at');
  const want = new Set([20]);
  for (const [from, to] of [[1.0, 1.12], [1.12, 0.3], [0.3, 0.2], [0.2, 0.21]]) {
    const [a, b] = tele.ggSpan(from, to, 0, 0.05, 60);
    for (let p = a; p <= b; p++) want.add(p);
    frame(to);
    assert.deepEqual(marked(), [...want].sort((x, y) => x - y), `${from} to ${to}`);
  }
  assert.deepEqual(marked(), [4, 5, 6, 20, 21, 22], 'a jump marks its target only');
  // the bright layer: one point per marked piece, added as it is marked (no redraw), at the dot's own place for its shares
  const arcs = logged(st.off.log, 'arc');
  assert.equal(arcs.length, 6);
  assert.equal(logged(st.off.log, 'clearRect').length, 1, 'built once, then points added');
  assert.ok(st.off.log.some(([k, a, b]) => k === '=' && a === 'fillStyle' && b === '--fg-strong'));
  const p21 = arcs[1];
  page.draw(panelSnap(), { front: 0, rear: 0 }, st.pts.front[21], st.pts.left[21]);
  const [dot] = withClass(page.top(), 'rdot');
  assert.ok(Math.abs(p21[1] + P.carX - Number(dot.attrs.cx)) <= 0.05 && Math.abs(p21[2] + P.carY - Number(dot.attrs.cy)) <= 0.05,
    `${p21} against ${dot.attrs.cx},${dot.attrs.cy}`);
  // a frame: the two images, nothing worked out, no layer drawn on
  const sizes = [st.cloud.log.length, st.off.log.length];
  at = parts.trail.log.length;
  frame(0.21);
  assert.deepEqual(parts.trail.log.slice(at).map(([k]) => k), ['setTransform', 'clearRect', 'drawImage', 'drawImage']);
  assert.deepEqual(logged(parts.trail.log, 'drawImage', at).map(([, im]) => im), [st.cloud, st.off]);
  assert.deepEqual([st.cloud.log.length, st.off.log.length], sizes);
  assert.deepEqual(page.worked, [WEIGHT_WINDOW_S], 'still once');
  // Trail off: nothing marked and the bright layer not drawn; on again: empty
  tick(trail, false);
  frame(0.5);
  frame(0.6);
  assert.deepEqual(marked(), [4, 5, 6, 20, 21, 22]);
  at = parts.trail.log.length;
  frame(0.6);
  assert.deepEqual(logged(parts.trail.log, 'drawImage', at).map(([, im]) => im), [st.cloud]);
  // fix 1: Whole drive alone, the same: the plain words, the double-click the view's, the marks and both layers left
  const logsAt = [st.cloud.log.length, st.off.log.length];
  assert.equal(car.attrs['aria-label'], plain);
  assert.equal(dbl('view', 150, 80), 0, 'Trail off: left to the view');
  assert.deepEqual(marked(), [4, 5, 6, 20, 21, 22]);
  assert.deepEqual([st.cloud.log.length, st.off.log.length], logsAt);
  tick(trail, true);
  frame(0.6);
  assert.deepEqual(marked(), [12]);
  // Trail on: the words tell the double-click, in the title too
  assert.deepEqual([car.attrs['aria-label'], text(car.kids[0])], [told, told]);
  // Whole drive off: the bright layer alone
  tick(whole, false);
  at = parts.trail.log.length;
  frame(0.62);
  assert.deepEqual(logged(parts.trail.log, 'drawImage', at).map(([, im]) => im), [st.off]);
  tick(whole, true);
  frame(0.62);
  // the double-click on the car, caught before the 3D view under the panel: the trail cleared, the faint layer left
  assert.equal(dbl('replaymap', 150, 80), 0, 'over something else: left alone');
  assert.equal(dbl('view', 90, 80), 0, 'beside the car: left alone');
  assert.deepEqual(marked(), [12]);
  const cloudAt = st.cloud.log.length, offAt = st.off.log.length;
  assert.equal(dbl('view', 150, 80), 2, 'taken, the view does not see it');
  assert.ok(st.seen.every(v => v === 0), 'the trail cleared');
  assert.equal(logged(st.off.log, 'arc', offAt).length, 0);
  assert.equal(logged(st.off.log, 'clearRect', offAt).length, 1, 'its layer drawn again, empty');
  assert.equal(st.cloud.log.length, cloudAt, 'the faint layer left');
  // folded, or no drive: no car to double-click
  frame(0.64);
  page.set({ open: false });
  page.draw();
  assert.equal(dbl('view', 150, 80), 0);
  page.set({ open: true });
  frame(0.66);
  assert.equal(dbl('view', 150, 80), 2);
  // a place at the car's edge: held inside its outline as the dot is (all of the weight on the front and on the left: the
  // dot's 224.7, 28.3 in the corner's arc)
  st.pts.front[30] = 1;
  st.pts.left[30] = 1;
  const edgeAt = st.off.log.length;
  frame(1.5);
  assert.deepEqual(marked(), [30], 'cleared, then a jump: its target');
  const [[, ex, ey]] = logged(st.off.log, 'arc', edgeAt);
  assert.ok(Math.abs(ex + P.carX - 224.7) < 0.05 && Math.abs(ey + P.carY - 28.3) < 0.05, `${ex},${ey}`);
  assert.ok(insideBody(P, ex + P.carX, ey + P.carY, P.dotR));
  // greyed with the drawing for a drive that does not fit the setup: the checkboxes inside it, the canvas and the layer
  // over it by their own rules
  assert.ok(find(page.svg(), () => true).includes(parts.checks));
  for (const sel of ['.readout.offsetup .rtrail', '.readout.offsetup .readsvg']) {
    assert.equal(decls(sel, 'filter').at(-1), 'grayscale(1)', sel);
    assert.equal(decls(sel, 'opacity').at(-1), '.55', sel);
  }
  assert.ok(parts.top.attrs.class.split(' ').includes('readsvg'), 'the layer over it is a .readsvg');
  // the theme: both layers drawn again
  assert.match(body('layout'), /if \(RP\.weight\) RP\.weight\.stale = RP\.weight\.cloudStale = true;[^\n]*\n\s*if \(readoutKept\) drawTrail\(readoutKept\);/);
});

test('drive round 100: the weight trail is the drive\'s: kept through a change of setup, made again for another drive; round 102: the same on another car', async () => {
  const R = trailDrive(), page = await panelPage(undefined, { 'acr-car-lab-weighttrail': 'shown', 'acr-car-lab-weightwhole': 'shown' });
  const frame = time => { R.time = time; page.moment(R); page.draw(panelSnap(), { front: 0, rear: 0 }, 0.5, 0.5); };
  page.set({ S: page.pageS({ replay: R }) });
  for (const t of [0.5, 0.55, 0.6]) frame(t);
  const parts = page.parts();
  const st = page.state(), marked = () => [...st.seen.keys()].filter(p => st.seen[p]);
  assert.deepEqual(marked(), [10, 11, 12]);
  // another rear spring: the drawing built again, the trail's canvas put into the new car, the trail kept
  const svgKids = page.svg().kids;
  page.set({ S: page.pageS({ values: { ...stratosS().values, 'Suspensions.Rear.SpringStiffness': 60000 }, replay: R }) });
  frame(0.65);
  assert.notEqual(page.svg().kids, svgKids, 'the drawing built again');
  const car = page.svg().kids.find(k => k.tag === 'g' && k.attrs['aria-label'].startsWith('Weight'));
  assert.deepEqual(parts.main.kids, [page.svg(), parts.trail, parts.top, parts.pedals.layer], 'the same canvas, over the new drawing');
  assert.ok(withClass(page.top(), 'rdot').length === 1 && !car.kids.some(k => k.attrs.class === 'rdot'), 'the new dot in the layer over it');
  assert.equal(page.svg().kids.at(-1), parts.checks);
  assert.equal(page.state(), st, 'the same trail');
  assert.deepEqual(marked(), [10, 11, 12, 13]);
  assert.deepEqual(page.worked.length, 1, 'the places not worked out again');
  // another drive: its own trail, empty, its places worked out
  const R2 = trailDrive(0.5);
  page.set({ S: page.pageS({ replay: R2 }) });
  R2.time = 0.7;
  page.moment(R2);
  assert.notEqual(page.state(), st);
  assert.deepEqual([...page.state().seen.keys()].filter(p => page.state().seen[p]), [14]);
  assert.equal(page.worked.length, 2);
  // useReplay and closeReplay drop it (a new drive, or none); building the replay again for another setup does not
  for (const f of ['useReplay', 'closeReplay']) assert.match(body(f), /\n {2}RP\.weight = null;/, f);
  assert.ok(!body('rebuildReplay').includes('RP.weight'));
  // round 102: another car, both ticked and a drive loaded: its trail worked out, marked and drawn as the Stratos's
  const other = await panelPage(carS('alfa-romeo-gta-1300-junior-1972'), { 'acr-car-lab-weighttrail': 'shown', 'acr-car-lab-weightwhole': 'shown' });
  const R3 = trailDrive();
  other.set({ S: other.pageS({ replay: R3 }) });
  for (const t of [0.5, 0.55]) { R3.time = t; other.moment(R3); other.draw(panelSnap(), { front: 0, rear: 0 }, 0.5, 0.5); }
  assert.notEqual(other.state(), null);
  assert.deepEqual(other.worked.length, 1);
  assert.deepEqual([...other.state().seen.keys()].filter(p => other.state().seen[p]), [10, 11]);
  assert.equal(other.parts().trail.hidden, false, 'the trail shown');
  assert.equal(find(other.box, k => k.tag === 'table').length, 0, 'no table');
});

test('drive round 100: the stacking, bottom to top: the drawing with the car\'s body, the faint whole drive, the bright trail, then the cross at rest, the dashed lines and the dot; all against the drawing\'s own box', async () => {
  const P = panelConst();
  const R = trailDrive(), page = await panelPage(undefined, { 'acr-car-lab-weighttrail': 'shown', 'acr-car-lab-weightwhole': 'shown' });
  page.set({ S: page.pageS({ replay: R }) });
  for (const t of [0.5, 0.55]) { R.time = t; page.moment(R); page.draw(panelSnap(), { front: 0, rear: 0 }, 0.5, 0.5); }
  const parts = page.parts(), st = page.state();
  // the drawing's box: the drawing first (in its flow, so the box is its size), then the canvas, then the layer over it
  assert.equal(page.box.kids.at(-1).kids[0], parts.main);
  assert.deepEqual(parts.main.kids, [parts.svg, parts.trail, parts.top, parts.pedals.layer]);
  assert.deepEqual(parts.main.kids.map(k => [k.tag, k.attrs.class]), [['svg', 'readsvg'], ['canvas', 'rtrail'], ['svg', 'readsvg readtop'], ['svg', 'readpedals']]);
  // the body in the drawing; nothing over it there but the windscreen (no canvas inside the drawing)
  const car = parts.shape.car;
  assert.deepEqual(car.kids.slice(1).map(k => k.attrs.class), ['rwheel', 'rwheel', 'rwheel', 'rwheel', 'rbody', 'rglass']);
  assert.equal(find(parts.svg, k => k.tag === 'canvas').length, 0);
  // the layer over the canvas: the cross at rest (its soft backing under it), the dashed lines, the dot, in that order; of the drawing's size
  assert.deepEqual(parts.top.kids.map(k => k.tag === 'defs' ? 'defs' : k.attrs.class), ['defs', 'rslip', 'rslip', 'rslip', 'rslip', 'rglow', 'rcross', 'rdash', 'rdash', 'rdot']);
  for (const k of ['width', 'height', 'viewBox']) assert.equal(parts.top.attrs[k], parts.svg.attrs[k], k);
  assert.equal(parts.top.attrs['aria-hidden'], 'true', 'the car\'s label stays on the car in the drawing');
  // the canvas: at the car's body, in px; in it the faint layer first, the bright one over it
  assert.equal(parts.trail.attrs.style, `left:${P.carX}px;top:${P.carY}px;width:${P.carW}px;height:${P.carH}px`);
  const at = parts.trail.log.length;
  R.time = 0.6;
  page.moment(R);
  page.draw(panelSnap(), { front: 0, rear: 0 }, 0.5, 0.5);
  assert.deepEqual(logged(parts.trail.log, 'drawImage', at).map(([, im]) => im), [st.cloud, st.off]);
  // css: the box placed, the two layers absolutely in it, stacked by their order alone (no z-index), the layer over it
  // at the drawing's top left; neither takes the pointer (the box lets it through)
  const cssOf = (sel, prop) => decls(sel, prop).at(-1);
  assert.equal(cssOf('.readout .readmain', 'position'), 'relative');
  assert.equal(cssOf('.readout .readmain', 'flex'), 'none');
  for (const sel of ['.readout .rtrail', '.readout .readtop']) assert.equal(cssOf(sel, 'position'), 'absolute', sel);
  assert.deepEqual([cssOf('.readout .readtop', 'left'), cssOf('.readout .readtop', 'top')], ['0', '0']);
  for (const [sel, b] of cssRules().filter(([s]) => /readmain|rtrail|readtop|readsvg/.test(s))) assert.ok(!/z-index/.test(b), `${sel}: no z-index`);
  assert.equal(cssOf('.readout .rtrail', 'pointer-events'), 'none');
  assert.equal(cssOf('.readout', 'pointer-events'), 'none');
});

test('drive round 100 fix 1: a theme changed while the panel is folded: nothing drawn out of the page, the layers left stale and drawn in the new colours when it opens', async () => {
  const R = trailDrive(), page = await panelPage(undefined, { 'acr-car-lab-weighttrail': 'shown', 'acr-car-lab-weightwhole': 'shown' });
  page.set({ S: page.pageS({ replay: R }) });
  const frame = time => { R.time = time; page.moment(R); page.draw(panelSnap(), { front: 0, rear: 0 }, 0.5, 0.5); };
  for (const t of [0.5, 0.55, 0.6]) frame(t);
  const parts = page.parts(), st = page.state();
  const colour = log => log.filter(([k, a]) => k === '=' && a === 'fillStyle').at(-1)[2];
  const lengths = () => [st.cloud.log.length, st.off.log.length, parts.trail.log.length];
  assert.deepEqual([colour(st.cloud.log), colour(st.off.log)], ['--muted-text', '--fg-strong']);
  assert.equal(parts.trail.isConnected, true);
  // folded: the row out of the box; the theme switched (the page's hook: both layers stale, drawTrail): nothing drawn
  page.set({ open: false });
  page.draw();
  assert.equal(parts.trail.isConnected, false);
  page.now.theme = 'dark';
  const before = lengths();
  page.theme();
  assert.deepEqual(lengths(), before, 'nothing drawn out of the page');
  assert.ok(st.stale && st.cloudStale, 'both left stale');
  // the same where the colours still read out of the page: nothing drawn either (the canvas is not in the page)
  page.now.outReads = true;
  page.theme();
  assert.deepEqual(lengths(), before, 'nothing drawn out of the page, colours or not');
  assert.ok(st.stale && st.cloudStale);
  page.now.outReads = false;
  // still folded, the drive plays on: marked, not drawn
  frame(0.65);
  assert.ok(st.seen[13], 'marked');
  assert.deepEqual(lengths().slice(0, 2), before.slice(0, 2));
  // opened (setReadoutOpen draws the box again): both layers drawn again in the dark theme's colours, then shown
  page.set({ open: true });
  const at = parts.trail.log.length;
  page.draw(panelSnap(), { front: 0, rear: 0 }, 0.5, 0.5);
  assert.equal(parts.trail.isConnected, true);
  assert.deepEqual([colour(st.cloud.log), colour(st.off.log)], ['dark--muted-text', 'dark--fg-strong']);
  assert.ok(!st.stale && !st.cloudStale);
  assert.equal(logged(st.off.log, 'arc', before[1]).length, 4, 'the four pieces marked, 10 to 13');
  assert.deepEqual(logged(parts.trail.log, 'drawImage', at).map(([, im]) => im), [st.cloud, st.off]);
  assert.match(body('setReadoutOpen'), /drawReadout\(\.\.\.lastReadout\);/, 'opening draws the box');
  // a colour that reads empty, in the page: nothing drawn, left stale; read again at the next draw
  page.now.theme = null;
  page.theme();
  const empty = lengths();
  frame(0.65);
  assert.deepEqual(lengths().slice(0, 2), empty.slice(0, 2));
  assert.ok(st.stale && st.cloudStale);
  page.now.theme = '';
  frame(0.65);
  assert.deepEqual([colour(st.cloud.log), colour(st.off.log)], ['--muted-text', '--fg-strong']);
  assert.ok(!st.stale && !st.cloudStale);
});

test('drive round 100 fix 1 (amendments 3, 4): the cross at rest is one path in the box colour, 1 px, arms of 5 px, over a soft backing of the same path; the windscreen keeps its look', async () => {
  const page = await panelPage();
  page.draw(panelSnap(), { front: 0, rear: 0 }, 0.5, 0.5);
  const crosses = page.top().kids.filter(k => k.attrs.class === 'rcross');
  assert.equal(crosses.length, 1, 'one path');
  const glows = page.top().kids.filter(k => k.attrs.class === 'rglow');
  assert.equal(glows.length, 1, 'one backing');
  // round 103: after the wheels' clips and fills
  assert.deepEqual(page.top().kids.slice(5, 7), [glows[0], crosses[0]], 'the backing under the cross, both under the dashed lines and the dot');
  const d = crosses[0].attrs.d;
  assert.equal(glows[0].attrs.d, d, 'the same path');
  assert.match(d, /^M[\d.]+,[\d.]+H[\d.]+M[\d.]+,[\d.]+V[\d.]+$/);
  const [x0, y, x1, xm, y0, y1] = d.match(/[\d.]+/g).map(Number);
  assert.deepEqual([x1 - x0, y1 - y0, xm - x0, y - y0].map(v => Math.round(v * 10) / 10), [10, 10, 5, 5], 'arms of 5 px');
  const one = (sel, prop) => decls(sel, prop).at(-1);
  assert.deepEqual(['stroke', 'stroke-width', 'fill', 'opacity'].map(k => one('.readsvg .rcross', k)), ['var(--surface)', '1', 'none', undefined]);
  assert.deepEqual(['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'opacity'].map(k => one('.readsvg .rglow', k)),
    ['none', 'var(--fg)', '3', 'round', 'round', '.4']);
  assert.deepEqual(['stroke', 'stroke-width', 'fill'].map(k => one('.readsvg .rglass', k)), ['var(--muted)', '1', 'none']);
  // one look in every state: no rule touches the cross or its backing but their own; no halo left
  for (const [sel] of cssRules().filter(([s]) => /rcross|rglow/.test(s))) assert.ok(['.readsvg .rglow', '.readsvg .rcross'].includes(sel), sel);
  assert.ok(!/rhalo/.test(css));
});

// ------------------------------------------------------------------ round 103: each wheel's spin and lock on the Stratos panel

/** Round 103: the four corners of a moment with each wheel's spin or lock (WHEELS' order: FL, FR, RL, RR). */
const slipSnap = slips => panelSnap().map((c, k) => ({ ...c, slip: slips[k] }));

test('drive round 103: each wheel a meter: a fill from its middle, toward the nose for a spin, the rear for a lock, half the wheel at 100%, softened by the theme opacity --slip-fill, clipped to the wheel; none for no value, 0 or no drive', async () => {
  const P = panelConst(), page = await panelPage();
  page.set({ S: page.pageS({ replay: { check: null } }) });
  page.draw(slipSnap([0.35, -1, 2.5, 0]), { front: 0, rear: 0 });
  const top = page.top(), [defs, ...fills] = top.kids.slice(0, 5);
  assert.equal(defs.tag, 'defs');
  // A7: each block wheelW x wheelH px (32 x 10), its middle where it was (wheelX, 30 px in from the body's nose and rear
  // end, on the body's edge line: half outside, half inside), corner radius 2; A8: the car 2 px lower (carY 22)
  assert.deepEqual([P.wheelX, P.wheelW, P.wheelH, P.carY], [30, 32, 10, 22]);
  const mids = { front: P.carX + P.carW - P.wheelX, rear: P.carX + P.wheelX };
  assert.deepEqual(mids, { front: 201, rear: 111 }, 'the middles where they were (30 px in; A9: the car 24 px further left)');
  const x = w => String(mids[w] - P.wheelW / 2), yTop = String(P.carY - P.wheelH / 2), yBottom = String(P.carY + P.carH - P.wheelH / 2);
  const size = [String(P.wheelW), String(P.wheelH), '2'];
  const wheels = withClass(page.svg(), 'rwheel').map(r => [r.attrs.x, r.attrs.y, r.attrs.width, r.attrs.height, r.attrs.rx].map(String));
  assert.deepEqual(wheels, [[x('rear'), yTop, ...size], [x('front'), yTop, ...size], [x('rear'), yBottom, ...size], [x('front'), yBottom, ...size]], 'RL, FL, RR, FR');
  assert.deepEqual(wheels[1].slice(0, 2), ['185', '17']);
  // each fill clipped to its wheel's rounded block: a clipPath of the same rect
  const blocks = { 0: [x('front'), yTop], 1: [x('front'), yBottom], 2: [x('rear'), yTop], 3: [x('rear'), yBottom] };
  for (const [k, fill] of fills.entries()) {
    const clip = defs.kids[k], id = clip.attrs.id;
    assert.equal(clip.tag, 'clipPath');
    assert.equal(fill.attrs['clip-path'], `url(#${id})`);
    assert.deepEqual(['x', 'y', 'width', 'height', 'rx'].map(a => String(clip.kids[0].attrs[a])), [...blocks[k], ...size]);
    assert.deepEqual([fill.attrs.y, fill.attrs.height].map(String), [blocks[k][1], size[1]], 'the wheel\'s whole height');
  }
  const look = f => [f.attrs.display, f.attrs.x, f.attrs.width, f.attrs.style];
  const half = P.wheelW / 2, at = v => v.toFixed(1);
  // FL spins 35%: from the middle (201) toward the nose, 0.35 of half the wheel (16 px), in the throttle's colour softened
  assert.deepEqual(look(fills[0]), ['inline', at(mids.front), at(0.35 * half), 'fill:var(--throttle);fill-opacity:var(--slip-fill)']);
  assert.deepEqual(look(fills[0]).slice(1, 3), ['201.0', '5.6']);
  // FR locked: the rear half, in the brake's colour
  assert.deepEqual(look(fills[1]), ['inline', at(mids.front - half), at(half), 'fill:var(--brake);fill-opacity:var(--slip-fill)']);
  // RL spins 250%: held at the wheel's front end
  assert.deepEqual(look(fills[2]), ['inline', at(mids.rear), at(half), 'fill:var(--throttle);fill-opacity:var(--slip-fill)']);
  // RR 0: no fill
  assert.equal(fills[3].attrs.display, 'none');
  // in the air (no value): no fill; a lock of 40%: toward the rear
  page.draw(slipSnap([Number.NaN, -0.4, 0.001, 0]), { front: 0, rear: 0 });
  assert.equal(fills[0].attrs.display, 'none', 'in the air');
  assert.deepEqual(look(fills[1]), ['inline', at(mids.front - 0.4 * half), at(0.4 * half), 'fill:var(--brake);fill-opacity:var(--slip-fill)']);
  assert.equal(fills[2].attrs.display, 'none', 'too small to see');
  // the same moment again: nothing written
  const writes = () => fills.reduce((n, f) => n + f.writes, 0), written = writes();
  page.draw(slipSnap([Number.NaN, -0.4, 0.001, 0]), { front: 0, rear: 0 });
  assert.equal(writes(), written);
  // no drive (the car at rest, press and lift): no fill
  page.set({ S: page.pageS() });
  page.draw();
  assert.ok(fills.every(f => f.attrs.display === 'none'));
  // the colours given inline from one place; A11: the opacity the theme's --slip-fill, set in every block that sets the
  // theme's colours: stronger on the light ground (.85) than on the dark (.6); no constant of its own in the script
  assert.ok(src.includes("const SLIP_COLOURS = { spin: '--throttle', lock: '--brake' };\n"));
  assert.ok(!src.includes('SLIP_FILL_OPACITY'));
  const themes = css.split('}').filter(b => b.includes('--brake:#'));
  assert.equal(themes.length, 3, 'light, the OS\'s dark, the forced dark');
  assert.deepEqual(themes.map(b => b.match(/--slip-fill:([^;]+);/)?.[1]), ['.85', '.6', '.6']);
  assert.ok(!/rslip/.test(css), 'no rule of the sheet over the fill');
  // the layer: the readtop svg, over the body and the weight trail's points, under the cross, the dashed lines and the dot
  assert.deepEqual(top.kids.map(k => (k.tag === 'defs' ? 'defs' : k.attrs.class)), ['defs', 'rslip', 'rslip', 'rslip', 'rslip', 'rglow', 'rcross', 'rdash', 'rdash', 'rdot']);
  assert.equal(top.attrs.class, 'readsvg readtop');
});

test('drive round 103: the details\' Spin / lock column, last: the wheel\'s value, the dash without a drive, as wide as its longest text in each language', async () => {
  const page = await panelPage();
  page.details(true);
  page.draw(slipSnap([0.35, -1, 0.004, Number.NaN]), { front: 0, rear: 0 });
  const table = page.parts().details.kids[0], rows = find(table, k => k.tag === 'tbody')[0].kids;
  assert.equal(text(find(table, k => k.tag === 'thead')[0].kids[0].kids.at(-1)), 'Spin / lock');
  assert.deepEqual(rows.map(r => text(r.kids.at(-1))), ['—', '—', '—', '—'], 'no drive: the dash');
  page.set({ S: page.pageS({ replay: { check: null } }) });
  page.draw(slipSnap([0.35, -1, 0.004, Number.NaN]), { front: 0, rear: 0 });
  assert.deepEqual(rows.map(r => text(r.kids.at(-1))), ['spin 35%', 'lock 100%', '0%', 'in the air']);
  page.draw(slipSnap([12, -0.004, -0.006, 9.994]), { front: 0, rear: 0 });
  assert.deepEqual(rows.map(r => text(r.kids.at(-1))), ['spin 999%', '0%', 'lock 1%', 'spin 999%'], 'never above 999');
  // 'Spin / lock' (11) and 2ch of gap: wider than 'in the air' (10) and 'spin 999%' (9)
  assert.equal(find(table, k => k.tag === 'col').at(-1).attrs.style, 'width:12.5ch', 'round 106: and 1.5ch of gap');
  // in Japanese: the widest of the head, 'スピン 999%', 'ロック 999%' and '浮いている', counted with wide characters as two
  await withTable({ 'Spin / lock': 'スリップ', 'spin {0}%': 'スピン {0}%', 'lock {0}%': 'ロック {0}%', 'in the air': '浮いている' }, async () => {
    const ja = await panelPage();
    ja.details(true);
    ja.draw(slipSnap([0, 0, 0, 0]), { front: 0, rear: 0 });
    const t = ja.parts().details.kids[0];
    assert.equal(find(t, k => k.tag === 'col').at(-1).attrs.style, 'width:12.5ch', 'スピン 999% is 11, and 1.5ch of gap');
    assert.equal(text(find(t, k => k.tag === 'thead')[0].kids[0].kids.at(-1)), 'スリップ');
  });
});

test('drive round 103: the help: the wheels\' paragraph after the Trail one, the column\'s after Stiffness; their Japanese', async () => {
  const page = await panelPage();
  page.draw();
  const lines = helpLines(page.help);
  const trail = lines.findIndex(l => l.startsWith('Trail: ')), stiff = lines.findIndex(l => l.startsWith('Stiffness: '));
  assert.equal(lines[trail + 1], 'Wheels: in a replay, a wheel fills toward the front of the car when it spins, and toward the rear when it locks. '
    + 'A wheel filled to its end is 100%: a locked wheel stands still, and a spinning wheel turns twice as fast as the ground under it moves.');
  assert.equal(lines[stiff + 1], "Spin / lock: how much faster (spin) or slower (lock) the wheel turns than the ground under it moves, in percent of the ground's speed. "
    + 'Below 20 km/h, spin is in percent of 20 km/h.');
  assert.ok(!/average|two thin marks|largest spin/i.test(lines.join(' ')), 'no average; no marks of the whole drive (A4)');
  const ja = JSON.parse(readFileSync(new URL('../lang/ja.json', import.meta.url), 'utf8'));
  for (const [k, v] of [['Spin / lock', 'スリップ'], ['Tyre: load, squash', '荷重、つぶれ量'], ['spin {0}%', 'スピン {0}%'], ['lock {0}%', 'ロック {0}%'], ['in the air', '浮いている'],
    ['Wheels: in a replay, a wheel fills toward the front of the car when it spins, and toward the rear when it locks.', 'ホイール：リプレイでは、ホイールが空転すると車の前へ、ロックすると後ろへ塗りが伸びます。'],
    ['A wheel filled to its end is 100%: a locked wheel stands still, and a spinning wheel turns twice as fast as the ground under it moves.',
      '端まで塗られると100%です。ロックしたホイールは止まっていて、空転するホイールは下の路面の2倍の速さで回っています。'],
    ["Spin / lock: how much faster (spin) or slower (lock) the wheel turns than the ground under it moves, in percent of the ground's speed.",
      'スリップ：ホイールが下の路面より速く回る（スピン）、または遅く回る（ロック）度合いで、路面の速さに対する割合（%）です。'],
    ['Below 20 km/h, spin is in percent of 20 km/h.', '20 km/h 未満では、スピンは 20 km/h に対する割合です。']]) assert.equal(ja[k], v, k);
  assert.equal(ja['Below 20 km/h it is in percent of 20 km/h.'], undefined, 'the earlier sentence not used (A6)');
});

// ------------------------------------------------------------------ drive round 104: the g of the moment on the G chart

/** Round 104: layout run on stand-ins, with the page's gRooms and charUnits: -> the tree under the page's root. */
function gLayout() {
  const root = keeper();
  scoped(`${body('gRooms')}${body('layout')}`, { root, h: hListening, charUnits, localStorage: { getItem: () => null, setItem() {} }, RP: {} }, 'layout()');
  return { kids: root.kids };
}
const byId = (tree, id) => find(tree, n => n.attrs?.id === id)[0];
/** The page's own latText and longText, fresh (latLast is theirs). */
const gTexts = () => scoped(`${constant('latLast')}${body('latText')}${body('longText')}`, { signed }, '{ latText, longText }');

test('drive round 104: the gear box keeps Gear, Speed and Revs, and no g', () => {
  const tree = gLayout();
  const dash = byId(tree, 'replaydash');
  assert.deepEqual(dash.kids.map(r => [text(r.kids[0]), r.kids[1].attrs.id]),
    [['Gear', 'replaydash-gear'], ['Speed', 'replaydash-speed'], ['Revs', 'replaydash-revs']]);
  assert.equal(find(tree, n => /^replaydash-(long|lat)$/.test(n.attrs?.id ?? '')).length, 0, 'no g rows left');
  assert.ok(!/replaydash-(long|lat)/.test(src), 'nothing writes them');
});

test('drive round 104: open, the G chart has a row between its bar and its canvas: Lat g and its value, then Long g and its value', () => {
  const tree = gLayout();
  const box = byId(tree, 'replayggbox');
  assert.deepEqual(box.kids.slice(0, 4).map(k => k.attrs.class), ['chartstrip', 'ggbar', 'ggnow', 'replaygg'], 'strip, bar, row, canvas');
  // the bar as it was: Whole drive, ?, the size button
  assert.deepEqual(find(box.kids[1], n => n.attrs?.id).map(n => n.attrs.id), ['ggwhole', 'gg-helpbtn', 'ggsize']);
  const row = box.kids[2];
  assert.equal(ser(row), '<div.ggnow><span><span>Lat g</span><span.glat></span></span><span><span>Long g</span><span.glong></span></span></div>');
  assert.deepEqual(find(row, n => n.attrs?.id).map(n => n.attrs.id), ['gg-lat', 'gg-long']);
});

test('drive round 104: collapsed, the G chart\'s tab shows the two numbers after its name, lat, a dot, long; its title and label stay', () => {
  const tab = byId(gLayout(), 'ggtab');
  assert.equal(ser(tab), '<button.charttab><span.sign>▸</span> G chart<span.ggnums><span.glat></span><span.gdot>·</span><span.glong></span></span></button>');
  assert.deepEqual(find(tab, n => n.attrs?.id && n !== tab).map(n => n.attrs.id), ['ggtab-lat', 'ggtab-long']);
  assert.equal(tab.attrs.title, 'Show the G chart');
  assert.equal(tab.attrs['aria-label'], 'Show the G chart');
});

/** Each value's room in the tree, by id: its min-width. */
const roomsOf = tree => Object.fromEntries(['gg-lat', 'ggtab-lat', 'gg-long', 'ggtab-long'].map(id => [id, byId(tree, id).attrs.style]));
/** Every text latText and longText make from -9.99 to +9.99 g, in hundredths. */
const everyG = () => {
  const { latText, longText } = gTexts(), lat = new Set(), long = new Set();
  for (let c = -999; c <= 999; c++) { lat.add(latText(c / 100)); long.add(longText(c / 100)); }
  return { lat: [...lat], long: [...long] };
};

test('drive round 104: each value has a room as wide as its longest text, the same whatever the value, in English and in Japanese', async () => {
  const rooms = roomsOf(gLayout());
  assert.deepEqual(rooms, { 'gg-lat': 'min-width:6ch', 'ggtab-lat': 'min-width:6ch', 'gg-long': 'min-width:5ch', 'ggtab-long': 'min-width:5ch' },
    '0.00 R is 6, +0.00 is 5');
  // no text the values make needs more room than that, and the longest fill it
  const fits = (texts, units) => {
    assert.ok(texts.every(t => charUnits(t) <= units), texts.find(t => charUnits(t) > units));
    assert.equal(Math.max(...texts.map(charUnits)), units);
  };
  let all = everyG();
  fits(all.lat, 6);
  fits(all.long, 5);
  // the rooms are worked out from the language's words, never from a value
  assert.match(src, /\nfunction gRooms\(\) \{/);
  const ja = JSON.parse(readFileSync(new URL('../lang/ja.json', import.meta.url), 'utf8'));
  await withTable(ja, () => {
    const tree = gLayout();
    assert.deepEqual(roomsOf(tree), { 'gg-lat': 'min-width:7ch', 'ggtab-lat': 'min-width:7ch', 'gg-long': 'min-width:5ch', 'ggtab-long': 'min-width:5ch' },
      '右 0.00 is 7 (a wide character is two)');
    all = everyG();
    assert.ok(all.lat.includes('右 0.76') && all.lat.includes('左 0.76'));
    fits(all.lat, 7);
    fits(all.long, 5);
    // the words in Japanese
    const row = byId(tree, 'replayggbox').kids[2];
    assert.deepEqual(row.kids.map(p => text(p.kids[0])), [ja['Lat g'], ja['Long g']]);
    assert.deepEqual([ja['Lat g'], ja['Long g']], ['横G', '前後G']);
    assert.equal(ser(byId(tree, 'ggtab')), `<button.charttab><span.sign>▸</span> ${ja['G chart']}<span.ggnums><span.glat></span><span.gdot>·</span><span.glong></span></span></button>`);
  });
  // in Spanish: one narrow letter after the figure, so the rooms are the English ones
  const es = JSON.parse(readFileSync(new URL('../lang/es.json', import.meta.url), 'utf8'));
  await withTable(es, () => {
    const tree = gLayout();
    assert.deepEqual(roomsOf(tree), { 'gg-lat': 'min-width:6ch', 'ggtab-lat': 'min-width:6ch', 'gg-long': 'min-width:5ch', 'ggtab-long': 'min-width:5ch' },
      '0.00 D is 6');
    all = everyG();
    assert.ok(all.lat.includes('0.76 D') && all.lat.includes('0.76 I'));
    fits(all.lat, 6);
    fits(all.long, 5);
    const row = byId(tree, 'replayggbox').kids[2];
    assert.deepEqual(row.kids.map(p => text(p.kids[0])), ['G lat', 'G long']);
  });
});

/** Round 104: drawMoment run on stand-ins, the gear box's and the G chart's value elements counting what is written to
 *  them and latText and longText counting their calls. -> { draw(g), writes, calls } */
function gMoment() {
  const writes = [], calls = { lat: 0, long: 0 }, els = {};
  for (const id of ['replaydash-gear', 'replaydash-speed', 'replaydash-revs', 'gg-lat', 'ggtab-lat', 'gg-long', 'ggtab-long']) {
    let now = '';
    els[id] = { get textContent() { return now; }, set textContent(v) { now = v; writes.push([id, v]); } };
  }
  const real = gTexts();
  let g = { long: 0, lat: 0 };
  const R = { time: 0, states: [], replay: { at: () => ({ index: 0, pose: 'pose', wheels: [] }) },
    cols: { n: 1, t: [0], gas: [0], brake: [0], gear: [2], speedKmh: [50], rpms: [5000] } };
  const drawMoment = scoped(`${constant('GROUND_BESIDE_M')}${body('drawMoment')}`, {
    S: { replay: R, measures: { front: {}, rear: {} }, axles: {}, current: { values: {} }, game: 'game' },
    RP: { corners: {} }, view: { set() {} }, ground: () => null, drawReadout() {}, frontShareAround: () => 0.5, leftShareAround: () => 0.5,
    gAt: () => g, gearText: n => String(n),
    latText: v => { calls.lat++; return real.latText(v); }, longText: v => { calls.long++; return real.longText(v); },
    document: { getElementById: id => els[id] ?? null },
  }, 'drawMoment');
  return { draw: next => { g = next; drawMoment(); }, writes, calls };
}

test('drive round 104: each moment makes the two texts once and writes them to the row and the tab, each only when it changed', () => {
  const m = gMoment();
  m.draw({ lat: -0.76, long: -0.55 });
  assert.deepEqual(m.calls, { lat: 1, long: 1 }, 'each text made once for both places');
  assert.deepEqual(m.writes, [['replaydash-gear', '2'], ['replaydash-speed', '50 km/h'], ['replaydash-revs', '5000 rpm'],
    ['gg-lat', '0.76 R'], ['ggtab-lat', '0.76 R'], ['gg-long', '−0.55'], ['ggtab-long', '−0.55']]);
  // the same moment again, or the same hundredths: nothing written
  m.writes.length = 0;
  m.draw({ lat: -0.76, long: -0.55 });
  m.draw({ lat: -0.7601, long: -0.5501 });
  assert.deepEqual(m.writes, []);
  assert.deepEqual(m.calls, { lat: 3, long: 3 });
  // only the long g changed: only its two places
  m.draw({ lat: -0.76, long: 0.3 });
  assert.deepEqual(m.writes, [['gg-long', '+0.30'], ['ggtab-long', '+0.30']]);
  m.writes.length = 0;
  m.draw({ lat: 0.12, long: 0.3 });
  assert.deepEqual(m.writes, [['gg-lat', '0.12 L'], ['ggtab-lat', '0.12 L']]);
});

test('drive round 106: the details table is tighter: 1.5ch of gap, the names as wide as the longest needs, in each language and unit', async () => {
  const least = ({ kids }) => find({ kids }, k => k.tag === 'col').map(c => Number(c.attrs.style.match(/^width:([\d.]+)ch$/)?.[1]));
  const sum = a => a.reduce((n, x) => n + x, 0);
  const check = async (want, total, texts) => {
    const page = await panelPage();
    page.details(true);
    for (const kN of [false, true]) {
      page.now.kN = kN;
      page.draw(slipSnap([12, -1, 0.004, Number.NaN]), { front: 0, rear: 0 });
      const table = page.parts().details.kids[0], at = least(table);
      assert.deepEqual(at, want);
      assert.equal(sum(at), total);
      // every column at least as wide as its longest text and 1.5ch
      for (const [i, head] of find(table, k => k.tag === 'thead')[0].kids[0].kids.entries()) {
        if (i) assert.ok(await cellUnits(head) + 1.5 <= at[i], `head ${text(head)}`);
      }
      for (const row of find(table, k => k.tag === 'tbody')[0].kids) {
        for (let i = 1; i < row.kids.length; i++) assert.ok(await cellUnits(row.kids[i]) + 1.5 <= at[i], `${text(row.kids[i])} in ${at[i]}ch`);
      }
    }
  };
  await check([9, 9.5, 12.5, 19.5, 15.5, 12.5], 78.5);
  const ja = { ...TABLE_WORDS, 'Tyre: load, squash': '荷重、つぶれ量', 'Spin / lock': 'スリップ', Stiffness: '剛性', 'spin {0}%': 'スピン {0}%', 'lock {0}%': 'ロック {0}%' };
  await withTable(ja, async () => { await check([8, 11.5, 12.5, 18.5, 18.5, 12.5], 81.5); });
  // round 91: the Spanish of the language file, as wide as the English (Tras. izq., Muelle, Rigidez, Carga, deflexión,
  // Topes with comp. 00.00 kN, Deslizamiento with patinaje 999%)
  const es = JSON.parse(readFileSync(new URL('../lang/es.json', import.meta.url), 'utf8'));
  await withTable(es, async () => { await check([8, 9.5, 12.5, 18.5, 15.5, 14.5], 78.5); });
});

// ------------------------------------------------------------------ round 107: the pedal bars in the graphical panel

test('drive round 107: two lying bars in the panel\'s bottom right corner, under the front suspension bars, the sizes in PANEL', async () => {
  const P = panelConst();
  assert.deepEqual([P.pedalX, P.pedalW, P.pedalH, P.brakeY, P.gasY], [267, 64, 4, 110, 116]);
  assert.equal(P.pedalX, P.frontX, 'their left ends on the front bars\' left edge');
  assert.equal(P.gasY + P.pedalH, P.longY + P.longH, 'the lower one ends on the weight bar\'s bottom');
  assert.equal(P.gasY - (P.brakeY + P.pedalH), 2, 'the throttle bar 2 px under the brake bar');
  assert.equal(P.brakeY - (P.top + P.barH * 2 + P.gap), 4, '4 px under the front bars');
  assert.equal(P.pedalX + P.pedalW, 331);
  const page = await panelPage();
  page.draw(panelSnap(), { front: 0, rear: 0 });
  const layer = page.parts().pedals.layer;
  assert.deepEqual([layer.attrs.class, layer.attrs.width, layer.attrs.height], ['readpedals', '336', '122']);
  const tracks = withClass(layer, 'rtrack');
  assert.deepEqual(tracks.map(t => [t.attrs.x, t.attrs.y, t.attrs.width, t.attrs.height, t.attrs.rx]), [['267', '110', '64', '4', '2'], ['267', '116', '64', '4', '2']]);
  const fills = withClass(layer, 'rpedal');
  assert.deepEqual(fills.map(f => [f.attrs.x, f.attrs.y, f.attrs.height]), [['267', '110', '4'], ['267', '116', '4']]);
  assert.deepEqual(fills.map(f => f.attrs.style), ['fill:var(--brake);fill-opacity:var(--slip-fill)', 'fill:var(--throttle);fill-opacity:var(--slip-fill)']);
  // clipped to the track's rounded shape
  const clips = withClass(layer, 'rpedal').map(f => f.attrs['clip-path']);
  assert.deepEqual(clips, ['url(#rpedalclipbrake)', 'url(#rpedalclipgas)']);
  assert.deepEqual(find(layer, k => k.tag === 'clipPath').map(c => [c.attrs.id, ...Object.values(c.kids[0].attrs)]), [['rpedalclipbrake', '267', '110', '64', '4', '2'], ['rpedalclipgas', '267', '116', '64', '4', '2']]);
  // one group for a reader without sight, the existing word Pedals, no tooltip
  const groups = find(layer, k => k.attrs?.role === 'img');
  assert.deepEqual(groups.map(g => g.attrs['aria-label']), ['Pedals']);
  assert.equal(find(layer, k => k.tag === 'title').length, 0);
  // the colours are inline: no rule of the sheet over the fill
  assert.ok(!/rpedal/.test(css));
});

test('drive round 107: the fills from the bars\' left end: none at 0, 32 px at 0.5, 64 px at 1 and above, only with a drive', async () => {
  const page = await panelPage();
  const snap = pedals => Object.assign(panelSnap(), { pedals });
  const drawn = (S, pedals) => { page.set({ S }); page.draw(snap(pedals), { front: 0, rear: 0 }); const l = page.parts().pedals; return { layer: l.group.attrs.display, brake: l.brake.attrs, gas: l.gas.attrs }; };
  const drive = page.pageS({ replay: {} });
  const at = (b, g) => drawn(drive, { brake: b, gas: g });
  assert.equal(at(0, 0).layer, 'inline');
  assert.equal(at(0, 0).brake.display, 'none');
  assert.equal(at(0, 0).gas.display, 'none');
  let r = at(0.5, 0.25);
  assert.deepEqual([r.brake.display, r.brake.x, r.brake.width, r.gas.display, r.gas.x, r.gas.width], ['inline', '267', '32.0', 'inline', '267', '16.0']);
  r = at(1, 1.7);
  assert.deepEqual([r.brake.width, r.gas.width], ['64.0', '64.0']);
  assert.equal(at(-0.3, Number.NaN).brake.display, 'none', 'held between 0 and 1');
  assert.equal(at(-0.3, Number.NaN).gas.display, 'none');
  assert.equal(at(0.007, 0.007).brake.display, 'none', 'under half a px: not drawn');
  assert.equal(at(0.008, 0).brake.display, 'inline');
  // no drive: neither tracks nor fills; no values with a drive: the same
  assert.equal(drawn(page.pageS({ replay: null }), { brake: 1, gas: 1 }).layer, 'none');
  assert.equal(drawn(drive, null).layer, 'none');
  assert.equal(at(1, 1).layer, 'inline', 'drawn again');
  // each attribute written only when it changed
  const w = page.parts().pedals.brake.writes;
  at(1, 1);
  assert.equal(page.parts().pedals.brake.writes, w);
});

test('drive round 107: the layer is not a .readsvg, so the grey of a drive that does not fit the setup does not reach it, and it takes no mouse events', async () => {
  const page = await panelPage();
  page.set({ S: page.pageS({ replay: {} }) });
  page.draw(Object.assign(panelSnap(), { pedals: { brake: 1, gas: 1 } }), { front: 0, rear: 0 });
  const layer = page.parts().pedals.layer;
  assert.ok(!layer.attrs.class.split(' ').includes('readsvg'));
  assert.deepEqual(page.parts().main.kids.at(-1), layer, 'in the drawing\'s box, the last layer');
  for (const [sel, b] of cssRules().filter(([s]) => /offsetup/.test(s))) assert.ok(!/readpedals|rpedal/.test(sel), `${sel}: does not reach the pedals`);
  const cssOf = (sel, prop) => decls(sel, prop).at(-1);
  assert.equal(cssOf('.readout .readpedals', 'position'), 'absolute');
  assert.equal(cssOf('.readout .readpedals', 'pointer-events'), 'none');
  assert.deepEqual([cssOf('.readout .readpedals', 'left'), cssOf('.readout .readpedals', 'top')], ['0', '0']);
  assert.deepEqual([cssOf('.readout .readpedals', 'width'), cssOf('.readout .readpedals', 'height')], ['336px', '122px']);
  assert.equal(cssOf('.readpedals .rtrack', 'fill'), 'var(--line)');
  assert.ok(!/z-index/.test(cssRules().find(([s]) => /readpedals/.test(s))[1]));
});

test('drive round 102 (round 107, A1, on every car): the view is given no pedals and the panel the record\'s values; no Pedals checkbox, its key neither read nor written', () => {
  for (const checked of [{ pedalbox: true }, { pedalbox: false }, {}]) {
    const run = momentRun(checked);
    assert.ok(!('pedals' in run.scenes[0]), 'the view draws no pedal bars');
    assert.deepEqual(run.readouts[0][0].pedals, { gas: 0.3, brake: 0.1 }, 'the panel is given the record\'s values');
  }
  assert.ok(!/PEDAL_KEY|pedalbox|pedalwrap|acr-car-lab-pedals/.test(src), 'no checkbox, and a value a browser holds under the key is left alone');
  assert.ok(!src.includes("removeItem('acr-car-lab-pedals')"));
});

test('drive round 107: the panel\'s help gets the pedals\' line right after the wheels\' one, before the details heading; its Japanese; no new title key (A1)', async () => {
  const page = await panelPage();
  page.draw();
  const lines = helpLines(page.help);
  const wheels = lines.findIndex(l => l.startsWith('Wheels: '));
  assert.equal(lines[wheels + 1], 'Pedals: in a replay, the two bars in the bottom right corner show the brake (red) and the throttle (green). A full bar is a pedal pressed all the way.');
  assert.equal(lines[wheels + 2], 'Details panel');
  const ja = JSON.parse(readFileSync(new URL('../lang/ja.json', import.meta.url), 'utf8'));
  assert.equal(ja['Pedals: in a replay, the two bars in the bottom right corner show the brake (red) and the throttle (green).'], 'ペダル：リプレイでは、右下の2本のバーがブレーキ（赤）とアクセル（緑）を示します。');
  assert.equal(ja['The brake and throttle pedals as two bars in the Suspension panel, while a drive is played'], undefined, 'no title of its own: there is no checkbox');
  assert.ok(!src.includes('as two bars in the Suspension panel'));
  // round 102: the Pedals checkbox's title and the 3D view's pedals paragraph are gone with it, and their Japanese
  for (const gone of ['The brake and throttle pedals as two bars next to the car, while a drive is played',
    'The two bars next to the car are the pedals: red is the brake, green is the throttle.']) {
    assert.ok(!src.includes(gone), gone);
    assert.equal(ja[gone], undefined, gone);
  }
  // the panel's own words stay: the bars' name and the sentence its help shares
  assert.ok(src.includes("tr('Pedals')") && src.includes("tr('A full bar is a pedal pressed all the way.')"));
});

// ------------------------------------------------------------------ round 108: the Spring value is the spring alone, in every mode

/** Round 108: a car as the page holds it on its first stored setup (stratosS for any car). */
function carS(slug, values = {}) {
  const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
  const data = json(`setups-data/${slug}.json`), game = json(`setups-data/${slug}.game.json`).car;
  game.rideLanes = rideLanes(data.body, game); // drive round 124: on the real profile, as useGame measures it (round 129 fix 1: per lane)
  game.rideRef = rideRefOfLanes(game.rideLanes);
  return { game, values: { ...data.setups[0].values, ...values }, replay: null };
}

/** Round 108: what a replay shows for the wheel (replay.js wheelForces, the setup as forcesAt takes it), in kN as text. */
async function springKN(S, w, travel, other) {
  const { wheelForces } = await import('../js/setups/replay.js');
  const ax = S.axles[w], A = cap(w), v = S.current.values;
  const a = ax.values({ ring: v[`Suspensions.${A}.AdjusterRing`], k: v[`Suspensions.${A}.SpringStiffness`], camber: v[`Wheels.${A}.Camber`], toe: v[`Wheels.${A}.Toe`] });
  const rod = ax.hasToe ? ax.rodSign * (a.toe || 0) : 0;
  const spring = wheelForces(ax, { ring: a.ring, k: a.k, rod }, travel, other).spring;
  return { spring, text: `${(spring / 1000).toFixed(2)} kN` };
}

/** Round 108: the four Spring cells of what the page drew, in kN: the panel's details table's (round 102: on every car). */
async function springCells(slug, S, snap) {
  const page = await panelPage(carS(slug));
  page.set({ S });
  page.now.kN = true;
  page.details(true);
  page.draw(snap, { front: 0, rear: 0 });
  return find(page.parts().details.kids[0], k => k.tag === 'tbody')[0].kids.map(r => text(r.kids[1]));
}

/** Round 108: the body simulation of a car on its stored setup, as buildSim makes it, not welded (so it can be lifted). */
async function bodyFor(slug) {
  const { AxleSim, BodySim } = await import('../js/setups/dynamics.js');
  const page = await panelPage(carS(slug));
  const S = page.pageS(), v = S.current.values, sims = {};
  for (const w of ['front', 'rear']) {
    const A = cap(w);
    sims[w] = new AxleSim(S.axles[w], { ring: v[`Suspensions.${A}.AdjusterRing`], k: v[`Suspensions.${A}.SpringStiffness`], toe: v[`Wheels.${A}.Toe`] ?? 0,
      slowBump: v[`Dampers.${A}.SlowBump`], slowRebound: v[`Dampers.${A}.SlowRebound`], fastBump: v[`Dampers.${A}.FastBump`], fastRebound: v[`Dampers.${A}.FastRebound`],
      arb: v[`Axles.${A}.ARBStiffness`] ?? 0 }, S.measures[w].m.travel);
  }
  const game = carS(slug).game, wb = game.wheelbase;
  const sim = new BodySim(game, sims, { zf: wb * (1 - game.frontWeight), zr: -wb * game.frontWeight }, { welded: false });
  return { S, sim, game, wb };
}

/** Round 108: the sim with one corner (x, z) pulled by `lift` and let go on for a while: its snapshot. */
function held(sim, x, z, lift) {
  sim.grab(x, z);
  sim.pull(lift);
  for (let i = 0; i < 40; i++) sim.advance(0.05);
  return sim.snapshot();
}

test('drive round 108: press and lift, a wheel hanging in the air: the Spring value is not negative and is the replay\'s for the snapshot\'s travels, in the panel of three cars', async () => {
  for (const slug of ['lancia-stratos', 'alfa-romeo-gta-1300-junior-1972', 'mini-cooper-s-1964']) {
    const { S, sim, game } = await bodyFor(slug);
    const snap = held(sim, game.track.front / 2, sim.corners[0].z, 0.2);
    const air = snap.findIndex(c => c.airborne);
    assert.ok(air >= 0, `${slug}: a wheel is in the air`);
    assert.ok(snap[air].force < 0, `${slug}: the simulation's force on it is negative, as it was shown (${snap[air].force})`);
    const shown = await springCells(slug, S, snap);
    for (const [i, c] of snap.entries()) {
      const other = snap.find(k => k.w === c.w && k.side !== c.side);
      const want = await springKN(S, c.w, c.travel, other.travel);
      assert.equal(shown[i], want.text, `${slug} ${c.w} ${c.side}`);
      assert.ok(!shown[i].startsWith('-'), `${slug} ${c.w} ${c.side}: never negative, a spring does not pull (${shown[i]})`);
    }
  }
});

test('drive round 108: press and lift, a wheel pressed onto its bump stop: the Spring value is the spring alone, not the stop\'s force with it', async () => {
  for (const slug of ['lancia-stratos', 'alfa-romeo-gta-1300-junior-1972']) {
    const { S, sim, game } = await bodyFor(slug);
    const z = sim.corners[0].z;
    let snap = null;
    for (const press of [-0.06, -0.1, -0.16, -0.24, -0.3]) {
      snap = held(sim, game.track.front / 2, z, press);
      if (snap.some(c => c.stops.bump > 200)) break;
    }
    const on = snap.findIndex(c => c.stops.bump > 200);
    assert.ok(on >= 0, `${slug}: a wheel on its bump stop`);
    const shown = await springCells(slug, S, snap);
    const c = snap[on], other = snap.find(k => k.w === c.w && k.side !== c.side);
    const want = await springKN(S, c.w, c.travel, other.travel);
    assert.equal(shown[on], want.text, slug);
    // the simulation's force holds the stop too: the value shown is below it by about the stop's force
    assert.ok(c.force - want.spring > 0.5 * c.stops.bump, `${slug}: ${c.force} N in the simulation, the spring ${want.spring} N`);
  }
});

test('drive round 108: at rest, the Spring value is the replay\'s at the travel at rest: the sprung load only where no stop touches and the axle has no extra', async () => {
  const rows = ['alpine-a110-1-8-1973', 'lancia-fulvia-coupe-hf-1970', 'mini-cooper-s-1964', 'lancia-stratos', 'skoda-fabia-rs-rally2-2022'];
  const seen = { differs: 0, same: 0 };
  for (const slug of rows) {
    const page = await panelPage(carS(slug));
    const S = page.pageS();
    const shown = await springCells(slug, S, undefined);
    for (const [i, w] of ['front', 'front', 'rear', 'rear'].entries()) {
      const want = await springKN(S, w, S.measures[w].m.travel, S.measures[w].m.travel);
      assert.equal(shown[i], want.text, `${slug} ${w}`);
      if (Math.abs(want.spring - S.axles[w].load) > 20) { seen.differs++; assert.notEqual(shown[i], `${(S.axles[w].load / 1000).toFixed(2)} kN`, `${slug} ${w}: not the sprung load`); }
      else { seen.same++; assert.ok(Math.abs(want.spring - S.axles[w].load) < 0.01 * S.axles[w].load, `${slug} ${w}: the sprung load, as before`); }
    }
  }
  assert.ok(seen.differs >= 3 && seen.same >= 6, JSON.stringify(seen));
});

test('drive round 108: a live axle: the other wheel\'s travel is given, so the same wheel travel shows another Spring value when the other wheel moved', async () => {
  const slug = 'alfa-romeo-gta-1300-junior-1972';
  const page = await panelPage(carS(slug));
  const S = page.pageS(), rest = S.measures.rear.m.travel;
  const at = (left, right) => ['front', 'front', 'rear', 'rear'].map((w, i) => ({ w, side: i % 2 ? -1 : 1, fromRest: 0, travel: S.measures[w].m.travel + (w === 'rear' ? (i % 2 ? right : left) : 0),
    tyre: 1800, squash: 0.0094, stops: { bump: 0, droop: 0 } }));
  const level = (await springCells(slug, S, at(0.012, 0.012)))[2];
  const tilted = (await springCells(slug, S, at(0.012, -0.012)))[2];
  assert.equal(level, (await springKN(S, 'rear', rest + 0.012, rest + 0.012)).text);
  assert.equal(tilted, (await springKN(S, 'rear', rest + 0.012, rest - 0.012)).text);
  assert.notEqual(level, tilted, 'the same travel, the other wheel elsewhere: another value');
});

test('drive round 108: a replay\'s corners (no travel, the change from rest) show the same value as before: the replay\'s spring at the wheel\'s travel', async () => {
  const slug = 'alfa-romeo-gta-1300-junior-1972';
  const page = await panelPage(carS(slug));
  const S = page.pageS();
  const snap = [0.01, -0.004, 0.02, 0.0].map((d, i) => ({ w: i < 2 ? 'front' : 'rear', side: i % 2 ? -1 : 1, fromRest: d, force: 1, tyre: 1800, squash: 0.0094, stops: { bump: 0, droop: 0 } }));
  const shown = await springCells(slug, S, snap);
  for (const [i, c] of snap.entries()) {
    const m = S.measures[c.w].m.travel, other = snap.find(k => k.w === c.w && k.side !== c.side);
    assert.equal(shown[i], (await springKN(S, c.w, m + c.fromRest, m + other.fromRest)).text);
  }
});

test('drive round 108: only the shown value changes: the simulation\'s snapshot keeps its force, the panel uses springShown; round 102: a replay\'s corners no longer carry one', () => {
  assert.match(readFileSync(new URL('../js/setups/dynamics.js', import.meta.url), 'utf8'), /fromRest: this\.travel\(c\) - c\.rest, force: F\[i\], wheel: c\.u,/);
  assert.ok(body('drawReadout').includes('putText(r.spring, force(springShown(snap, c)));'));
  assert.ok(!/\bc\.force\b|\.force\)/.test(body('drawReadout')), 'the panel does not read the snapshot\'s force');
  assert.ok(!/\bforce: F\.spring\b/.test(body('drawMoment')), 'nothing read it: a replay\'s corner has no force');
  assert.match(body('drawMoment'), /snap\.push\(\{ w, side: wh\.side, fromRest: wh\.travel - M\.m\.travel, tyre: wh\.load,/);
});

test('drive round 107 fix 1: the bars are hidden by an element no rule of app.css gives a display to, with everything of them inside; none without a drive or after one is closed', async () => {
  const page = await panelPage();
  const rules = cssRules();
  const displayed = tag => rules.some(([sel, b]) => sel.split(',').some(s => s.trim() === tag) && /(^|;)display:/.test(b));
  assert.ok(displayed('svg'), 'the sheet does give every svg a display: an svg\'s attribute cannot hide anything');
  const draw = (replay, pedals) => { page.set({ S: page.pageS({ replay }) }); page.draw(Object.assign(panelSnap(), { pedals }), { front: 0, rear: 0 }); return page.parts().pedals; };
  const p = draw(null, null);
  assert.equal(p.layer.attrs.display, undefined, 'the outer svg is never given a display attribute');
  assert.equal(displayed(p.group.tag), false, `no rule of the sheet sets a ${p.group.tag}\'s display`);
  assert.equal(p.group.attrs.class, undefined, 'no class for a rule to give it a display');
  assert.equal(find(p.layer, k => k.tag === 'rect' && k.attrs.class === 'rtrack').length, 2);
  assert.deepEqual(find(p.group, k => k.attrs?.class === 'rtrack' || k.attrs?.class === 'rpedal').map(k => k.attrs.class), ['rtrack', 'rpedal', 'rtrack', 'rpedal'], 'tracks and fills inside the group');
  const shown = () => p.group.attrs.display === 'inline';
  assert.equal(shown(), false, 'no drive');
  draw({}, { brake: 0.5, gas: 1 });
  assert.equal(shown(), true, 'a drive');
  draw(null, { brake: 0.5, gas: 1 });
  assert.equal(shown(), false, 'a drive closed: values left over or not');
  draw({}, { brake: 0.5, gas: 1 });
  draw({}, null);
  assert.equal(shown(), false, 'a drive without values');
  draw({}, { brake: 1, gas: 1 });
  assert.equal(shown(), true);
});

// ------------------------------------------------------------------ drive round 102: every car draws right

/** Drive round 102: a car's page state as the page's compute() makes it (each axle's tyre, its squash and the loaded
 *  radius), over the panel page's axles, on the car's first stored setup, no drive loaded. -> S, and S.withDrive(): the
 *  same with a drive loaded */
function computedS(page, given) {
  const S = { game: given.game, current: { values: given.values }, axles: page.axles, replay: null, measures: null };
  run(['S'], [S], `${constant('cap')}${body('axleValues')}\n${body('tyreStiffness')}\n${body('compute')}\ncompute();`);
  return Object.assign(S, { withDrive: () => ({ ...S, replay: { check: { state: 'fits' }, cols: {} } }) });
}

/** Drive round 102: the cars by their driven wheels (the gearing pages' driven axle says Front for the four FWD cars). */
const DRIVEN = {
  fwd: ['lancia-fulvia-coupe-hf-1970', 'mini-cooper-s-1964', 'peugeot-208-rally4', 'peugeot-306-ii-maxi-1997'],
  rwd: ['alfa-romeo-gta-1300-junior-1972', 'alpine-a110-1-8-1973', 'fiat-124-abarth-rally-16v-1974', 'fiat-131-abarth-1976',
    'lancia-037-evoluzione-2-1984', 'lancia-stratos'],
};
const drivenAxles = slug => (DRIVEN.fwd.includes(slug) ? ['front'] : DRIVEN.rwd.includes(slug) ? ['rear'] : ['front', 'rear']);

/**
 * Drive round 102: the moments of the all-cars test for the car on `page` (S its state): each wheel at its bar's droop end
 * and at its bump end (standingBar's ends: the same ends the main panel's bar and the suspension chart's are drawn
 * between), the others at rest; then all four at each end. Each corner's forces are the replay's at its travel
 * (wheelForces, the other wheel's travel given on a live axle); at its droop end the wheel is in the air. A driven wheel
 * spins, an undriven one locks (a spin past the column's most, a whole one, a small one), in the air no slip; the pedals
 * pressed. -> [{ name, snap, arb }]
 */
async function endMoments(slug, page, S) {
  const { WHEELS, wheelForces } = await import('../js/setups/replay.js');
  const rest = w => S.measures[w].m.travel, bars = Object.fromEntries(['front', 'rear'].map(w => [w, page.bar(w)]));
  const driven = drivenAxles(slug), slips = [[12, -12], [1, -1], [0.004, -0.35]];
  const cornerAt = (travels, k, j) => {
    const [w, side] = WHEELS[k], other = travels[WHEELS.findIndex(([w2, s2]) => w2 === w && s2 === -side)];
    const ax = S.axles[w], v = S.current.values, A = cap(w);
    const a = ax.values({ ring: v[`Suspensions.${A}.AdjusterRing`], k: v[`Suspensions.${A}.SpringStiffness`], camber: v[`Wheels.${A}.Camber`], toe: v[`Wheels.${A}.Toe`] });
    const F = wheelForces(ax, { ring: a.ring, k: a.k, rod: ax.hasToe ? ax.rodSign * (a.toe || 0) : 0 }, travels[k], other);
    const airborne = travels[k] <= bars[w].ends.lo;
    const tyre = airborne ? 0 : Math.max(0, F.spring + F.bump - F.droop) + ax.unsprungMass * 9.81;
    return { w, side, fromRest: travels[k] - rest(w), tyre, squash: tyre / S.measures[w].stiffness, stops: { bump: F.bump, droop: F.droop },
      airborne, slip: airborne ? NaN : slips[j % 3][driven.includes(w) ? 0 : 1] };
  };
  const arbOf = (travels, w) => {
    const A = cap(w), k = WHEELS.findIndex(([w2]) => w2 === w);
    return (S.current.values[`Axles.${A}.ARBStiffness`] ?? S.game.arb?.[w] ?? 0) * (travels[k] - travels[k + 1]);
  };
  const moment = (name, travels, j) => {
    const snap = WHEELS.map((_, k) => cornerAt(travels, k, j));
    snap.pedals = { gas: j % 2, brake: 1 - (j % 2) };
    return { name, snap, arb: { front: arbOf(travels, 'front'), rear: arbOf(travels, 'rear') } };
  };
  const atRest = WHEELS.map(([w]) => rest(w)), out = [];
  WHEELS.forEach(([w, side], k) => {
    for (const end of ['lo', 'hi']) out.push(moment(`${w} ${side} ${end}`, atRest.map((t, i) => (i === k ? bars[w].ends[end] : t)), out.length));
  });
  for (const end of ['lo', 'hi']) out.push(moment(`all ${end}`, WHEELS.map(([w]) => bars[w].ends[end]), out.length));
  return out;
}

/** Drive round 102: every element under n, n included, with its attributes and texts. */
const allNodes = n => find(n, k => typeof k === 'object' && k !== null);

/**
 * Drive round 102: what is wrong in the box drawn: a number that is not one (NaN, Infinity) in an attribute or a text; a
 * width drawn that is zero or less (a shown rect's width, a layer's half widths in a bar, a fill shown narrower than
 * 0.5 px); a height under zero; a fill outside its wheel or its pedal's bar; a bar's travel number wider than its room
 * (PANEL.num px, 0.602 em of the 11 px stack's widest font a character), a weight number longer than "100%". -> the
 * problems, as lines
 */
function drawnProblems(box, P) {
  const bad = [];
  const shown = el => el.attrs?.display !== 'none';
  for (const el of allNodes(box)) {
    for (const [k, v] of Object.entries(el.attrs ?? {})) if (/NaN|Infinity/.test(String(v))) bad.push(`${el.tag}.${el.attrs.class ?? ''} ${k}=${v}`);
    for (const kid of el.kids ?? []) if (typeof kid !== 'object' && /NaN|Infinity/.test(String(kid))) bad.push(`${el.tag} text ${kid}`);
  }
  const svgs = allNodes(box).filter(n => n.tag === 'svg');
  for (const svg of svgs) {
    for (const r of allNodes(svg).filter(n => n.tag === 'rect')) {
      const w = Number(r.attrs.width), h = Number(r.attrs.height), cls = r.attrs.class ?? '';
      if (cls === 'rslip' || cls === 'rpedal') {
        if (shown(r) && !(w >= 0.5)) bad.push(`${cls} shown at width ${r.attrs.width}`);
        continue;
      }
      if (!(w > 0)) bad.push(`rect.${cls} width ${r.attrs.width}`);
      if (!(h >= 0)) bad.push(`rect.${cls} height ${r.attrs.height}`);
    }
    for (const p of allNodes(svg).filter(n => n.tag === 'path' && /^r(spring|droopadd|bumpadd)$/.test(n.attrs.class))) {
      const d = p.attrs.d, mid = Number(d.match(/^M([\d.]+),/)[1]);
      const xs = [...d.matchAll(/H([\d.-]+)/g)].map(m => Number(m[1]));
      for (const x of xs) {
        if (!(Math.abs(x - mid) > 0)) bad.push(`path.${p.attrs.class} a step of width 0 (H${x} at ${mid})`);
        if (Math.abs(x - mid) > P.barW / 2 + 1e-9) bad.push(`path.${p.attrs.class} wider than its bar (H${x} at ${mid})`);
      }
      for (const y of [...d.matchAll(/V([\d.-]+)/g)].map(m => Number(m[1]))) if (!(y >= 0 && y <= P.H)) bad.push(`path.${p.attrs.class} V${y} outside the drawing`);
    }
  }
  // the fills inside their wheel's block and their pedal's track
  for (const f of allNodes(box).filter(n => n.attrs?.class === 'rslip' && shown(n))) {
    const clip = allNodes(box).find(n => n.tag === 'clipPath' && `url(#${n.attrs.id})` === f.attrs['clip-path']).kids[0].attrs;
    const x = Number(f.attrs.x), w = Number(f.attrs.width);
    if (x < clip.x - 1e-9 || x + w > clip.x + clip.width + 0.05) bad.push(`rslip ${x}+${w} outside its wheel ${clip.x}+${clip.width}`);
  }
  for (const f of allNodes(box).filter(n => n.attrs?.class === 'rpedal' && shown(n))) {
    if (Number(f.attrs.width) > P.pedalW) bad.push(`rpedal width ${f.attrs.width} past its bar`);
  }
  // the numbers in their rooms
  for (const t of allNodes(box).filter(n => n.tag === 'text' && n.attrs.class === 'rnum')) {
    const s = text(t);
    if (/mm$/.test(s) ? charUnits(s) * 0.602 * 11 > P.num : charUnits(s) > 4) bad.push(`number "${s}" wider than its room`);
  }
  return bad;
}

/**
 * Drive round 102: the suspension chart drawn for the car on `page`: its bars (standingBar, the page's own) on a canvas of
 * 150 x 150 px, after a made-up drive of 1200 records in which each wheel sweeps its whole bar, droop end to bump end,
 * after 0.3 s standing; then the line of each wheel now at its droop end, then at its bump end. Every 2D context records
 * its calls. -> the problems, as lines: a number that is not one, a fill drawn with a width of 0 or less, or a height
 * under 0, a dot or a line of now outside its bar
 */
async function suspProblems(page) {
  const derived = await import('../js/setups/derived.js');
  const tele = await import('../js/setups/telemetry.js');
  const { WHEELS } = await import('../js/setups/replay.js');
  const bars = WHEELS.map(([w]) => page.bar(w));
  const n = 1200, t = new Float64Array(n), speedKmh = new Float32Array(n), travel = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    t[i] = i * 0.003;
    speedKmh[i] = i < 100 ? 0 : 60;
    for (let k = 0; k < 4; k++) {
      const { lo, hi } = bars[k].ends;
      travel[i * 4 + k] = lo + (hi - lo) * (0.5 - 0.5 * Math.cos(i / (30 + 7 * k)));
    }
  }
  const made = [];
  const canvas = () => {
    const log = [], state = {};
    const ctx = new Proxy(state, { get: (s, k) => (k in s ? s[k] : (...a) => log.push([k, ...a])), set: (s, k, v) => { s[k] = v; log.push(['=', k, v]); return true; } });
    const cv = { width: 0, height: 0, log, getContext: () => ctx };
    made.push(cv);
    return cv;
  };
  const box = { classList: { contains: () => false, toggle() {} } };
  const c = Object.assign(canvas(), { clientWidth: 150, clientHeight: 150, offsetParent: {}, parentElement: box });
  const R = { cols: { n, t, speedKmh }, replay: { travel }, check: {} }, RP = { susp: null };
  const document = { getElementById: id => ({ replaysusp: c, suspwhole: { checked: true } })[id] ?? null, createElement: () => canvas() };
  const names = ['document', 'window', 'getComputedStyle', 'S', 'RP', 'WHEELS', 'standingBar', 'checkText', 'travelBar',
    'ggPieceStarts', 'travelTimes', 'travelDotUnit', 'travelDots', 'pileOffsets', 'CANVAS_FONT'];
  const values = [document, { devicePixelRatio: 1 }, () => ({ getPropertyValue: k => k }), { replay: R }, RP, WHEELS, w => page.bar(w), () => '',
    derived.travelBar, tele.ggPieceStarts, tele.travelTimes, tele.travelDotUnit, tele.travelDots, tele.pileOffsets, '10px sans-serif'];
  const api = run(names, values, `${constant('suspLayout')}${body('suspState')}\n${body('markSusp')}\n${body('drawSusp')}\n`
    + 'return { suspState, markSusp, drawSusp, suspLayout };');
  const st = api.suspState(R);
  for (let p = 0; p < st.seen.length; p++) api.markSusp(st, p);
  const bad = [];
  for (const end of ['lo', 'hi']) {
    st.now = bars.map(b => b.ends[end]);
    const from = made.map(cv => cv.log.length);
    api.drawSusp();
    const L = st.L;
    const inBar = (k, x, y, pad = 0) => x >= L.bars[k].x - pad && x <= L.bars[k].x + L.barW + pad && y >= L.bars[k].y - pad && y <= L.bars[k].y + L.barH + pad;
    made.forEach((cv, ci) => {
      for (const [name, ...a] of cv.log.slice(from[ci])) {
        if (a.some(v => typeof v === 'number' && !Number.isFinite(v))) bad.push(`${name}(${a.join(', ')})`);
        if (name === 'fillRect' && (!(a[2] > 0) || !(a[3] >= 0))) bad.push(`fillRect(${a.join(', ')})`);
        if (name === 'arc' && !L.bars.some((_, k) => inBar(k, a[0], a[1], L.r))) bad.push(`a dot outside every bar: arc(${a.join(', ')})`);
      }
    });
    // the line of each wheel now: on the chart's own canvas, inside its bar
    const lines = c.log.slice(from[0]).filter(([name, , , w, h]) => name === 'fillRect' && h === 2 && w === L.barW);
    if (lines.length !== 4) bad.push(`${end}: ${lines.length} lines of now`);
    lines.forEach(([, x, y], k) => { if (!inBar(k, x, y) || !inBar(k, x, y + 2)) bad.push(`${end}: the line of now of bar ${k} at ${y}, outside it`); });
    // the chart's rows are the same on every car: its layout is the canvas's, not the car's
    if (L.rows !== api.suspLayout(150, 150).rows) bad.push('rows');
  }
  // every row of every bar was reached by the sweep: the whole drive's layer has dots in each
  if (st.whole.some(rows => rows.some(v => !(v > 0)))) bad.push('a row of a bar the sweep never reached');
  return bad;
}

/** Drive round 102: the box's outer size with the details closed and no warning, from the style sheet: the drawing, the
 *  details button's strip and its margin, the box's padding and border (its right padding taken off with the row). */
function closedBoxSize(P) {
  const px = v => Number.parseFloat(v);
  const pad = decls('.readout', 'padding')[0].split(' ').map(px), border = px(decls('.readout', 'border')[0]);
  assert.deepEqual(decls('.readout:has(> .readpanel)', 'padding-right'), ['0']);
  const strip = px(decls('.readout .readmore', 'width')[0]) + px(decls('.readout .readmore', 'margin-left')[0]);
  return [border + pad[1] + P.W + strip + 0 + border, border + pad[0] + P.H + pad[0] + border];
}

test('drive round 102: every car draws right: the main panel, the details and the suspension chart at rest and at both ends of each wheel\'s travel; the same box on every car', async () => {
  const P = panelConst();
  const { WHEELS } = await import('../js/setups/replay.js');
  // the cases the cars' data hold, so the loop below goes through each of them
  const index = Object.fromEntries(ALL_CARS.map(s => [s, JSON.parse(readFileSync(new URL(`../data/${s}.json`, import.meta.url), 'utf8'))]));
  assert.deepEqual(ALL_CARS.filter(s => index[s].axle === 'Front').sort(), [...DRIVEN.fwd].sort(), 'FWD: the driven axle Front');
  assert.equal(ALL_CARS.filter(s => drivenAxles(s).length === 2).length, 10, '4WD');
  assert.equal(DRIVEN.rwd.length, 6, 'RWD');
  const seen = { live: [], noArb: [], travel: [], stops: [] };
  let boxSize = null, draws = 0;
  for (const slug of ALL_CARS) {
    const given = carS(slug), page = await panelPage(given);
    // at rest, no drive, the details closed: the box every car shows first
    const atRest = computedS(page, given);
    page.set({ S: atRest });
    const box = page.draw();
    assert.deepEqual(drawnProblems(box, P), [], `${slug} at rest`);
    const size = { svg: [page.svg().attrs.width, page.svg().attrs.height, page.top().attrs.width, page.top().attrs.height],
      kids: box.kids.map(k => k.attrs.class), row: box.kids[0].kids.map(k => [k.tag, k.attrs.class, k.hidden]),
      main: box.kids[0].kids[0].kids.map(k => [k.tag, k.attrs.class]) };
    boxSize ??= size;
    assert.deepEqual(size, boxSize, `${slug}: the same box as ${ALL_CARS[0]}`);
    // a drive loaded, the details open: every moment of the ends, in kg and in kN
    const S = atRest.withDrive();
    page.set({ S });
    page.details(true);
    const moments = await endMoments(slug, page, S), shown = [];
    for (const kN of [false, true]) {
      page.now.kN = kN;
      for (const { name, snap, arb } of moments) {
        const drawn = page.draw(snap, arb);
        draws++;
        assert.deepEqual(drawnProblems(drawn, P), [], `${slug}, ${name}${kN ? ', kN' : ''}`);
        const table = page.parts().details.kids[0];
        shown.push({ widths: find(table, k => k.tag === 'col').map(c => c.attrs.style),
          heads: find(table, k => k.tag === 'thead')[0].kids[0].kids, rows: find(table, k => k.tag === 'tbody')[0].kids });
        const arbText = text(page.parts().details.kids[1]);
        assert.match(arbText, kN ? /^Anti-roll bars: front -?\d+\.\d\d kN, rear -?\d+\.\d\d kN$/ : /^Anti-roll bars: front -?\d+ kg, rear -?\d+ kg$/, `${slug} ${name}`);
        // each wheel's spin or lock written, a fill drawn for it (none in the air), toward the nose for a spin
        const fills = withClass(page.top(), 'rslip');
        snap.forEach((c, k) => {
          const cell = text(shown.at(-1).rows[k].kids[5]);
          // (a slip under 0.5% is written 0%)
          assert.match(cell, c.airborne ? /^in the air$/ : Math.abs(c.slip) < 0.005 ? /^0%$/ : c.slip > 0 ? /^spin \d+%$/ : /^lock \d+%$/, `${slug} ${name} ${WHEELS[k]}`);
          const f = fills[k];
          if (c.airborne || Math.abs(c.slip) * P.wheelW / 2 < 0.5) assert.equal(f.attrs.display, 'none', `${slug} ${name} ${WHEELS[k]}: no fill`);
          else assert.equal(Number(f.attrs.x) >= wheelBoxMid(P, k), c.slip > 0, `${slug} ${name} ${WHEELS[k]}: its side`);
        });
        // the pedals, as given
        assert.equal(page.parts().pedals.group.attrs.display, 'inline');
      }
    }
    // every head and value cell inside its column's least width, the widths the same at every moment, in both units
    assert.ok(await detailsFit(shown) >= moments.length * 2 * 4 * 5, slug);
    // the suspension chart's bars, dots and lines of now
    assert.deepEqual(await suspProblems(page), [], `${slug}: the suspension chart`);
    // what the car's data hold
    for (const w of ['front', 'rear']) {
      if (S.axles[w].corner.axle) seen.live.push(`${slug} ${w}`);
      if (!((S.current.values[`Axles.${cap(w)}.ARBStiffness`] ?? S.game.arb?.[w] ?? 0) > 0)) seen.noArb.push(`${slug} ${w}`);
      const { ends } = page.bar(w), st = S.axles[w].stopTravels();
      seen.travel.push(ends.hi - ends.lo);
      seen.stops.push(st);
    }
    page.details(false);
  }
  // the box: the drawing's fixed size on every car, and so the box's (1 + 9 + 336 + 4 + 15 + 1 by 1 + 6 + 122 + 6 + 1 px)
  assert.deepEqual(boxSize.svg, [String(P.W), String(P.H), String(P.W), String(P.H)]);
  assert.deepEqual(closedBoxSize(P), [366, 136], 'the box on the Stratos and every car');
  assert.ok(draws >= 20 * 10 * 2);
  // the loop went through live axles, axles without an anti-roll bar, long and short travel
  assert.deepEqual(seen.live, ['alfa-romeo-gta-1300-junior-1972 rear', 'lancia-fulvia-coupe-hf-1970 rear']);
  assert.ok(seen.noArb.length >= 4, seen.noArb.join(', '));
  assert.ok(Math.max(...seen.travel) > 0.28 && Math.min(...seen.travel) < 0.17, `travel ${Math.min(...seen.travel)} to ${Math.max(...seen.travel)} m`);
});

/** Drive round 102: the middle of wheel k's block, as wheelBox places it (WHEELS' order). */
function wheelBoxMid(P, k) {
  return (k < 2 ? P.carX + P.carW - P.wheelX : P.carX + P.wheelX);
}

test('drive round 102: every car draws right with a stop missing (no car\'s data has one), and with stops of very different stiffness', async () => {
  const P = panelConst();
  // the stiffest and the softest stops of the cars: the Fulvia's rear bump stop carries about 40 kN at its end, the
  // Mini's rear one about 2 kN. Each car with its bump stop, its droop stop, or both taken out of the car's data (an axle
  // the game gives no stop: Axle has none, so no force, no stiffness and no stop travels), each kind on a front and on
  // a rear axle, the other axle keeping its stops
  const cases = [['lancia-fulvia-coupe-hf-1970', 'front', ['BpUpDef']], ['lancia-fulvia-coupe-hf-1970', 'rear', ['BpDnDef']],
    ['lancia-fulvia-coupe-hf-1970', 'rear', ['BpUpDef', 'BpDnDef']], ['mini-cooper-s-1964', 'rear', ['BpUpDef']],
    ['mini-cooper-s-1964', 'front', ['BpDnDef']], ['mini-cooper-s-1964', 'front', ['BpUpDef', 'BpDnDef']]];
  for (const [slug, w, gone] of cases) {
    const given = carS(slug);
    for (const k of gone) delete given.game.suspension[w][k];
    const page = await panelPage(given);
    const label = `${slug}, ${w} without ${gone.join(' and ')}`;
    const st = page.axles[w].stopTravels();
    assert.deepEqual(['bump', 'bumpEnd', 'droop', 'droopEnd'].filter(k => st[k] === null),
      [...(gone.includes('BpUpDef') ? ['bump', 'bumpEnd'] : []), ...(gone.includes('BpDnDef') ? ['droop', 'droopEnd'] : [])], label);
    const atRest = computedS(page, given);
    page.set({ S: atRest });
    assert.deepEqual(drawnProblems(page.draw(), P), [], `${label}: at rest`);
    // a missing stop placed from rest (travelEnds: 5 cm from it, its end 2 cm further): the bar still has a length,
    // its rest inside it
    const { ends, rest } = page.bar(w);
    assert.ok(ends.hi - ends.lo > 0.05 && rest > ends.lo && rest < ends.hi, label);
    if (gone.includes('BpUpDef')) assert.ok(Math.abs(ends.hi - (rest + 0.07)) < 1e-9, `${label}: its bump end`);
    if (gone.includes('BpDnDef')) assert.ok(Math.abs(ends.lo - (rest - 0.07)) < 1e-9, `${label}: its droop end`);
    const S = atRest.withDrive();
    page.set({ S });
    page.details(true);
    const shown = [];
    for (const { name, snap, arb } of await endMoments(slug, page, S)) {
      assert.deepEqual(drawnProblems(page.draw(snap, arb), P), [], `${label}: ${name}`);
      const table = page.parts().details.kids[0];
      shown.push({ widths: find(table, k => k.tag === 'col').map(c => c.attrs.style),
        heads: find(table, k => k.tag === 'thead')[0].kids[0].kids, rows: find(table, k => k.tag === 'tbody')[0].kids });
      // no force of the stop that is not there
      for (const [k, c] of snap.entries()) {
        if (c.w !== w) continue;
        const cell = text(shown.at(-1).rows[k].kids[4]);
        if (gone.includes('BpUpDef')) assert.ok(!/^bump /.test(cell), `${label} ${name}: ${cell}`);
        if (gone.includes('BpDnDef')) assert.ok(!/^droop /.test(cell), `${label} ${name}: ${cell}`);
      }
    }
    await detailsFit(shown);
    assert.deepEqual(await suspProblems(page), [], `${label}: the suspension chart`);
  }
});

// (in Japanese the columns' least widths come from the same longest values, panelWords; the cars with the strongest
// and the softest stops, the longest travel and the longest droop stand for the others here, as each car's page is
// slow to build)
test('drive round 102: every car draws right in Japanese: the details\' texts inside their columns at both ends of the travel', () => withTable(TABLE_WORDS, async () => {
  for (const slug of ['lancia-fulvia-coupe-hf-1970', 'mini-cooper-s-1964', 'peugeot-306-ii-maxi-1997', 'skoda-fabia-rs-rally2-2022']) {
    const given = carS(slug), page = await panelPage(given);
    const S = computedS(page, given).withDrive();
    page.set({ S });
    page.details(true);
    const shown = [];
    for (const kN of [false, true]) {
      page.now.kN = kN;
      for (const { snap, arb } of await endMoments(slug, page, S)) {
        page.draw(snap, arb);
        const table = page.parts().details.kids[0];
        shown.push({ widths: find(table, k => k.tag === 'col').map(c => c.attrs.style),
          heads: find(table, k => k.tag === 'thead')[0].kids[0].kids, rows: find(table, k => k.tag === 'tbody')[0].kids });
      }
    }
    await detailsFit(shown);
    assert.equal(text(shown[0].heads[1]), 'スプリング', slug);
  }
}));

test('round 91: every car draws right in Spanish (the language file): the details\' texts inside their columns at both ends of the travel', () =>
  withTable(JSON.parse(readFileSync(new URL('../lang/es.json', import.meta.url), 'utf8')), async () => {
    for (const slug of ['lancia-fulvia-coupe-hf-1970', 'mini-cooper-s-1964', 'peugeot-306-ii-maxi-1997', 'skoda-fabia-rs-rally2-2022']) {
      const given = carS(slug), page = await panelPage(given);
      const S = computedS(page, given).withDrive();
      page.set({ S });
      page.details(true);
      const shown = [];
      for (const kN of [false, true]) {
        page.now.kN = kN;
        for (const { snap, arb } of await endMoments(slug, page, S)) {
          page.draw(snap, arb);
          const table = page.parts().details.kids[0];
          shown.push({ widths: find(table, k => k.tag === 'col').map(c => c.attrs.style),
            heads: find(table, k => k.tag === 'thead')[0].kids[0].kids, rows: find(table, k => k.tag === 'tbody')[0].kids });
        }
      }
      await detailsFit(shown);
      assert.equal(text(shown[0].heads[1]), 'Muelle', slug);
    }
  }));

// ------------------------------------------------------------------ drive round 92: the game's own words

/** A made-up game table: one or two labels of each kind, in the shape of lang/es.game.json. */
const GAME = {
  setting: { 'Spring Stiffness Front': 'Rigidez de los muelles (frontal)', 'Toe Front': 'Convergencia (frontal)',
    'Brake Pads Front': 'Pastillas/zapatas (frontal)' },
  section: { Suspensions: 'Suspensiones', Gearbox: 'Caja de cambios' },
  option: { Soft: 'Blando', Hard: 'Duro' },
  compound: { 'Tarmac Soft': 'Blando para asfalto', 'Gravel Hard': 'Duro para grava' },
  surface: { Tarmac: 'Asfalto', Gravel: 'Grava', Snow: 'Nieve' },
  preset: { Balanced: 'Equilibrado' },
  stage: { 'Ice Track': 'Pista de hielo' },
  location: { Greece: 'Grecia', Sweden: 'Suecia' },
};

/** Runs `fn` with GAME in force as the game's labels, then none again. */
async function withGame(fn) {
  i18n._useGameTable(GAME);
  try {
    return await fn();
  } finally {
    i18n._useGameTable(null);
  }
}

const TARMAC_DEFAULT = { name: 'Tarmac · Balanced', surface: 'Tarmac', preset: 'Balanced', values: {} };

test('drive round 92: the editor in the game\'s words: the setting names, the sections, a default setup\'s name, the tyres; ids and names kept', () => withGame(() => {
  const spring = { id: 'k', label: 'Spring Stiffness Front', section: 'Suspensions', kind: 'float', min: 35000, max: 80000, step: 2500, unit: 'N/m' };
  const toe = { id: 't', label: 'Toe Front', section: 'Wheels', kind: 'float', min: -1, max: 1, step: 0, unit: '°' };
  const gear = { id: 'g', label: 'Gear Set', section: 'Gearbox', kind: 'option', options: [{ id: 'G1', label: '1' }] };
  const base = { k: 50000, t: 0, g: 'G1' };
  const current = { kind: 'default', key: TARMAC_DEFAULT.name, name: TARMAC_DEFAULT.name, base, values: base };
  const out = editorRun(current, { params: [spring, toe, gear], setups: [TARMAC_DEFAULT] });
  assert.equal(ser(out[0].kids[0]), '<h2>Asfalto · Equilibrado</h2>');
  const labels = find({ kids: out }, n => n.tag === 'label' && n.attrs.class === 'plabel');
  // a label the table has no entry for stays as the data has it
  assert.deepEqual(labels.map(text), ['Rigidez de los muelles (frontal)', 'Convergencia (frontal)', 'Gear Set']);
  assert.deepEqual(labels.map(l => l.attrs.for), ['in-k', 'in-t', 'in-g']);
  assert.deepEqual(find({ kids: out }, n => n.tag === 'h3').map(text), ['Suspensiones', 'Wheels', 'Caja de cambios']);
  const tyres = find(out[1], n => n.tag === 'option');
  assert.deepEqual(tyres.map(o => [text(o), o.attrs.value]), [['Blando para asfalto', 'TS']]);
  // the setup's own name is untouched: only what is shown is in the game's words
  assert.equal(current.name, 'Tarmac · Balanced');
  // an own setup the player named like a default keeps its name: only a default's is the game's
  const own = editorRun({ ...current, kind: 'save', key: 'x', track: 'Hafren', version: '0.7.1.0' }, { params: [spring], setups: [TARMAC_DEFAULT] });
  assert.equal(ser(own[0].kids[0]), '<h2>Tarmac · Balanced</h2>');
}));

test('drive round 92: in English, with no game table, a default setup\'s name is the data\'s, word for word', () => {
  const base = {};
  const out = editorRun({ kind: 'default', key: TARMAC_DEFAULT.name, name: TARMAC_DEFAULT.name, base, values: base },
    { params: [], setups: [TARMAC_DEFAULT] });
  assert.equal(ser(out[0].kids[0]), '<h2>Tarmac · Balanced</h2>');
  const items = find(listRun([]).out[1], n => n.tag === 'button').map(b => text(find(b, n => n.attrs?.class === 't')[0]));
  assert.deepEqual(items, ['Tarmac · Balanced']);
});

test('drive round 92: control and format: the buttons\' and the field\'s names in the game\'s words, the options too, their values the ids', () => withGame(() => {
  const spring = { id: 'k', label: 'Spring Stiffness Front', kind: 'float', min: 35000, max: 80000, step: 2500, unit: 'N/m' };
  const [minus, wrap, plus] = controlRun(spring).kids;
  assert.deepEqual([minus.attrs['aria-label'], plus.attrs['aria-label']],
    ['Decrease Rigidez de los muelles (frontal)', 'Increase Rigidez de los muelles (frontal)']);
  assert.equal(wrap.kids[0].attrs['aria-label'], 'Rigidez de los muelles (frontal), N/m');
  const pads = { id: 'pads', label: 'Brake Pads Front', kind: 'option',
    options: [{ id: 'a', label: 'Soft' }, { id: 'b', label: 'Hard' }, { id: 'c', label: 'Ferodo DS2500' }] };
  const sel = controlRun(pads);
  assert.equal(sel.attrs['aria-label'], 'Pastillas/zapatas (frontal)');
  assert.deepEqual(sel.kids.map(o => [text(o), o.attrs.value]), [['Blando', 'a'], ['Duro', 'b'], ['Ferodo DS2500', 'c']]);
  // format, which the changed line, reset and the share text use: the option's words, a part's name as it is
  assert.deepEqual(['a', 'b', 'c'].map(v => format(pads, v)), ['Blando', 'Duro', 'Ferodo DS2500']);
}));

test('drive round 92: the warnings under the 3D view name a setting in the game\'s words', () => withGame(() => {
  let box = null;
  run(['S', 'h', '$', 'problems', 'P', 'stopWarnings', 'APPROX'],
    [{ current: {}, data: { params: [{ id: 'a', label: 'Toe Front' }, { id: 'b', label: 'Camber Front' }] } }, h,
      () => ({ replaceChildren: (...k) => { box = k; } }), () => [{ id: 'a' }, { id: 'b' }], () => [], () => [], tipsRun().APPROX],
    `${body('renderWarnings')}\nreturn renderWarnings;`)();
  assert.deepEqual(box.slice(0, 2).map(ser), ['<p>Convergencia (frontal): not a legal value</p>', '<p>Camber Front: not a legal value</p>']);
}));

test('drive round 92: the list in the game\'s words: a default\'s name, an own setup\'s stage and surface; the pick and the own name kept', () => withGame(() => {
  const picked = [];
  const { out, date } = listRun([{ name: 'Tarmac · Balanced', version: '0.7.1.0' }], {}, { stage: () => 'Ice Track', pick: src => picked.push(src) });
  const buttons = find(out[1], n => n.tag === 'button' && n.attrs.type === 'button' && n.attrs.class !== 'listtoggle');
  assert.deepEqual(buttons.map(b => find(b, n => n.tag === 'span').map(text)), [
    ['Asfalto · Equilibrado', 'Game default · ACR 0.7'],
    // the player's name is the player's, even where it reads like a default's
    ['Tarmac · Balanced', `Pista de hielo · Grava · ${date}`],
  ]);
  buttons[0].attrs.onclick();
  assert.deepEqual(picked, [{ kind: 'default', key: 'Tarmac · Balanced' }]);
}));

test('drive round 92: the replay\'s line names the default setup and the tyres in the game\'s words', () => withGame(() => {
  const line = scoped(`${body('checkText')}\n${body('shownName')}\n${body('replayLines')}`, {
    S: { replay: { check: { state: 'fits' } }, data: { compounds: [{ id: 'G', label: 'Gravel Hard' }], setups: [TARMAC_DEFAULT] }, compound: 'G',
      current: { kind: 'default', key: TARMAC_DEFAULT.name, name: TARMAC_DEFAULT.name, values: {}, base: {} } },
    DF: { saveError: '' }, P: () => [], changed: () => new Set() }, 'replayLines()')[0];
  assert.deepEqual(line.kids, ['Drawn with the setup and tyres selected here: "Asfalto · Equilibrado", Duro para grava. Select what you drove in this run.']);
}));

test('drive round 92: the replay\'s list of drives names each stage in the game\'s words', () => withGame(() => {
  const list = scoped(body('replayList'), {
    RL: { progress: null, state: 'open', keepSeconds: 0, drives: [{ track: 'Ice Track', carModel: 'm' }, { track: 'Loutraki', carModel: 'm' }] },
    S: { game: { replay: { carModel: 'm' } } }, driveLine: () => 'now',
  }, 'replayList()');
  assert.deepEqual(find(list, n => n.attrs?.class === 't').map(text), ['Pista de hielo', 'Loutraki']);
  // the bar of the drive loaded names it the same way, as a button and as a plain line
  assert.equal([...body('renderReplayBar').matchAll(/gameText\('stage', R\.drive\.track\)/g)].length, 2);
}));

/** openSaveDialog run on stand-ins: -> { dlg, stageSel, surfSel } as the page would show them. */
function saveDialogRun() {
  const el = (...args) => {
    const n = h(...args);
    return Object.assign(n, { addEventListener() {}, replaceChildren(...k) { n.kids = k; }, showModal() {}, select() {} });
  };
  let dlg = null;
  const stages = [
    { id: 'IceTrack', name: 'Ice Track', location: 'Sweden', surfaces: ['Snow'] },
    { id: 'GreeceS4Loutraki', name: 'Loutraki', location: 'Greece', surfaces: ['Gravel', 'Tarmac'] },
  ];
  scoped(body('openSaveDialog'), {
    h: el, S: { stages, saveName: 'N' }, saveTarget: () => ({ track: 'GreeceS4Loutraki', surface: 'Gravel' }),
    allSurfaces: () => ['Snow', 'Gravel', 'Tarmac'], document: { body: { append: d => { dlg = d; } } },
  }, 'openSaveDialog()');
  const byId = id => find(dlg, n => n.attrs?.id === id)[0];
  return { dlg, stageSel: byId('save-stage'), surfSel: byId('save-surface') };
}

test('drive round 92: the save dialog lists the locations, stages and surfaces in the game\'s words, their values the ids the save needs', () => withGame(() => {
  const { stageSel, surfSel } = saveDialogRun();
  assert.deepEqual(stageSel.kids.map(g => g.attrs.label), ['Suecia', 'Grecia']);
  assert.deepEqual(stageSel.kids.map(g => g.kids.map(o => [text(o), o.attrs.value])),
    [[['Pista de hielo', 'IceTrack']], [['Loutraki', 'GreeceS4Loutraki']]]);
  assert.equal(stageSel.value, 'GreeceS4Loutraki');
  assert.deepEqual(surfSel.kids.map(o => [text(o), o.attrs.value]), [['Grava', 'Gravel'], ['Asfalto', 'Tarmac'], ['Nieve', 'Snow']]);
  assert.equal(surfSel.value, 'Gravel');
  // what the save sends is the select's value: the stage's id and the surface as the game's file has it
  assert.match(body('openSaveDialog'), /saveToGame\(\{ name: fitSaveName\(name\.value\), track: stageSel\.value, surface: surfSel\.value \}, err\)/);
}));

test('drive round 92: what is stored, shared and saved stays the data\'s English with the game\'s words in force', () => withGame(() => {
  const S = { data: { setups: [TARMAC_DEFAULT], params: [] }, current: { kind: 'default', key: TARMAC_DEFAULT.name, name: TARMAC_DEFAULT.name,
    surface: 'Tarmac', values: { a: 1 } }, compound: 'TS', mine: [] };
  // a default picked: its name is the data's
  const setupOf = run(['S', 'driveEntries', 'driveSetupAsOwn', 'settle', 'paramsFor', 'valuesFromSave'],
    [S, () => [], () => null, (p, v) => v, () => [], () => ({})], `${body('setupOf')}\nreturn setupOf;`);
  assert.equal(setupOf({ kind: 'default', key: TARMAC_DEFAULT.name }).name, 'Tarmac · Balanced');
  assert.equal(setupOf({ kind: 'default', key: TARMAC_DEFAULT.name }).surface, 'Tarmac');
  // the save dialog's first name, written into the game's file
  const saveName = run(['S', 'SAVE_NAME_MAX'], [S, 40], `${body('defaultSaveName')}\nreturn defaultSaveName;`);
  assert.equal(saveName(), 'Car Lab Tarmac · Balanced');
  // Share setup's link
  const shared = [];
  run(['S', 'encodeShare'], [S, x => { shared.push(x); return ''; }], `${body('shareHash')}\nreturn shareHash;`)();
  assert.deepEqual([shared[0].name, shared[0].surface], ['Tarmac · Balanced', 'Tarmac']);
}));

// ------------------------------------------------------------------ drive round 130: a saved setup without a surface

test('drive round 130: a saved setup that names no surface opens on its stage\'s surface (tyres, ranges, default values), one that names one is as before, the list line shows it, the save is not touched', async () => {
  const { dateToTicks, listSetups, parseSave, serializeSave, setupSurface } = await import('../js/setups/savefile.js');
  const data = JSON.parse(readFileSync(new URL('../setups-data/lancia-stratos.json', import.meta.url), 'utf8'));
  const mark = 'CarSetupsSaveGameData';
  const head = new Uint8Array(4 + mark.length + 1);
  new DataView(head.buffer).setInt32(0, mark.length + 1, true);
  head.set(new TextEncoder().encode(mark), 4);
  const mk = (name, track, surfaces, i) => ({ flags: 2, marker: 255, one: 1, name, author: 'a', ticks: dateToTicks(new Date(Date.UTC(2026, 11, 1 + i))),
    version: '0.7.0.1', car: data.saveId, track, surfaces, weathers: [], extra: [], params: [['Wheels.FrontLeft.Toe', '0.000300']] });
  const bytes = serializeSave({ head, version: 3, cars: [{ id: data.saveId, setups: [
    mk('gravel none', 'Hafren', [], 0), mk('tarmac named', 'Hafren', ['Tarmac'], 1), mk('two none', 'Ice', [], 2), mk('unknown', 'Gone', [], 3)] }] });
  const stages = [{ id: 'Hafren', name: 'Hafren', location: 'W', surfaces: ['Gravel'] }, { id: 'Ice', name: 'Ice', location: 'L', surfaces: ['Gravel', 'Snow'] }];
  const S = { data, stages, mine: [], links: [] };
  S.bytes = bytes;
  run(['S', 'parseSave', 'listSetups', 'setupSurface'], [S, parseSave, listSetups, setupSurface], `${body('useSave')}\nuseSave(S.bytes, {});`);
  const compoundFor = run(['S'], [S], `${constant('compoundFor')}return compoundFor;`);
  const asked = [];
  const setupOf = run(['S', 'driveEntries', 'driveSetupAsOwn', 'settle', 'paramsFor', 'valuesFromSave'],
    [S, () => [], () => null, (p, v) => v, surface => { asked.push(surface); return []; }, () => ({})], `${body('setupOf')}\nreturn setupOf;`);
  const open = name => setupOf({ kind: 'save', key: S.mine.find(x => x.name === name).time.getTime() + name });
  const gravel = data.setups.find(d => d.surface === 'Gravel');
  assert.equal(open('gravel none').surface, 'Gravel');
  assert.equal(compoundFor(open('gravel none').surface), 'GravelSoft');
  assert.equal(asked.at(-1), 'Gravel', 'the ranges are the gravel ones');
  // the gravel default's values lie under the save's own: the setup is the gravel default but for what the save holds
  const gravelDefault = Object.keys(gravel.values).find(k => k !== 'Wheels.Front.Toe');
  assert.equal(open('gravel none').values[gravelDefault], gravel.values[gravelDefault]);
  assert.equal(open('tarmac named').surface, 'Tarmac');
  assert.equal(compoundFor(open('tarmac named').surface), 'TarmacSoft');
  assert.equal(open('two none').surface, 'Gravel');
  assert.equal(open('unknown').surface, null);
  assert.equal(asked.at(-1), null);
  assert.equal(open('unknown').track, 'Gone');
  // the list line shows the stage's surface for the setup that names none
  const line = listRun([], { data, mine: S.mine, stages }, { stage: id => id }).out[1];
  const subs = Object.fromEntries(find(line, n => n.tag === 'button').map(b => find(b, n => n.tag === 'span').map(text)).map(([t, sub]) => [t, sub]));
  assert.match(subs['gravel none'], /^Hafren · Gravel · /);
  assert.match(subs['tarmac named'], /^Hafren · Tarmac · /);
  assert.match(subs['two none'], /^Ice · Gravel · /);
  assert.match(subs.unknown, /^Gone · \d/);
  // the save is not touched: what was read writes back to the same bytes, with the empty lists still empty
  assert.deepEqual(serializeSave(S.save ?? parseSave(bytes)), bytes);
  assert.deepEqual(parseSave(bytes).cars[0].setups.map(s => s.surfaces.length), [0, 1, 0, 0]);
});

test('drive round 130: the page reads a saved setup\'s surface in one place (useSave), and writes a setup into the save only with the surface the dialog chose', () => {
  assert.match(body('useSave'), /surface: setupSurface\(s, S\.stages\)/);
  assert.match(body('withSetup'), /surface: surface \|\| null/);
  assert.match(body('pick'), /compoundFor\(own\.surface\)|S\.compound = /);
});
