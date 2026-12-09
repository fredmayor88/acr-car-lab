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
const I18N = ['tr', 'sentences', 'withNodes', 'dateLocale', 'isWide'];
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
function listRun(mine, S0 = {}, { companion = false } = {}) {
  let out = null;
  const time = new Date(2026, 11, 7, 14, 5);
  const S = { data: { gameVersion: '0.7', setups: [{ name: 'Tarmac · Balanced', surface: 'Tarmac', values: {} }], params: [] },
    current: null, links: [], saveStatus: 'ready', comp: { state: 'idle' },
    mine: mine.map(m => ({ name: m.name, version: m.version, track: 'st', surface: 'Gravel', time, raw: m.bad ?? 0 })), ...S0 };
  const collapsed = S0.collapsed ?? false;
  const $ = sel => (sel === '#grid' ? { classList: { contains: () => collapsed } } : { replaceChildren: (...k) => { out = k; } });
  run(['$', 'h', 'S', 'driveEntries', 'pick', 'trackEvent', 'settle', 'paramsFor', 'problems', 'valuesFromSave', 'stageName',
    'COMPANION', 'localStorage'],
  [$, h, S, () => [], () => {}, () => {}, (p, v) => v, () => [], (ps, v) => Array(v.bad ?? 0).fill({}),
    (ps, raw) => ({ bad: raw }), id => `Stage ${id}`, companion, null],
  `${body('renderList')}\nreturn renderList;`)();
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
    rideHeight: {
      pickup: ['The height above the ground of the point the game itself measures ride height at: one at each axle, set per car in the game files. It is not the lowest point of the car. The tyres\' squash under the car\'s weight is included.'],
      none: ['The game files give this car nothing to measure a ride height from. This is how far the body sits above (+) or below (−) where it sits on the Tarmac default setup, at each axle.'],
    },
    wheelRate: ['How stiff the suspension is at the wheel. Think about it as an effective spring rate after taking into account the levers.'],
    motionRatio: ['How far the spring moves for each millimetre of wheel movement. 0.58 means 5.8 mm of spring for 10 mm of wheel. Wheel rate = spring rate × motion ratio².'],
    rake: {
      pickup: ['How much the body is tilted nose-down or nose-up: the height of the car\'s floor at the rear axle minus its height at the front axle. It is not the difference between the two ride heights above. The game measures those at two points that sit at different heights on the body, so they differ even when the floor is level.'],
      none: ['How much the body is tilted nose-down or nose-up: the height of the car\'s floor at the rear axle minus its height at the front axle. It is not the difference between the two numbers above. Those say how far each end moved from the Tarmac default, and the car need not be level on that default.'],
    },
    camber: ['The camber the wheel really has where the car rests with this setup. The Camber setting is exact only at the height the car was designed to sit at. Higher or lower than that, the suspension arms tilt the wheel a little, so this number can differ from the setting.'],
    toe: ['The toe each wheel really has where the car rests with this setup. The degrees shown next to the Toe setting are for the height the car was designed to sit at. Higher or lower than that, the suspension turns the wheel in or out a little, so the two numbers can differ slightly.'],
    frequency: ['How many times per second the car would bounce on that axle\'s springs, without the dampers. Higher means a firmer, busier ride; lower means softer, with more body movement.'],
  });
  assert.equal(APPROX, 'This is an approximation: if the car drives fine, don\'t worry about it.');
});

/** One axle's measures for the harnesses; `over` replaces any part. */
const axleM = over => ({
  m: { toeOut: 0, toeSetting: 0, bump: null, droop: null, rideHeight: 0.123, rideChange: 0, travel: 0.01, wheelRate: 60000,
    springRate: 50000, motionRatio: 0.58, frequency: 1.7, camber: -2.5, ...over.m },
  loadedRadius: 0.3, tyre: { code: '205/65 R15', width: 0.205, radius: 0.325 }, stiffness: 250000, squash: 0.0094,
  disc: { diameter: 0.3, thickness: 0.028 }, ...over.top,
});
const measuresS = (front, rear, game = {}) => ({
  measures: { front: axleM(front), rear: axleM(rear) },
  axles: { front: { cornerMass: 300, sprungMass: 280 }, rear: { cornerMass: 250, sprungMass: 230 } },
  game: { baseY: { front: 0, rear: 0 }, floorSlope: 0, wheelbase: 2.5, rideKind: 'pickup', ...game },
  current: { values: {} },
});

/** measureRows's rows, each as [the head as a string, then each cell as a string]; tips as the paragraphs they get. */
function rowsRun(S) {
  const tips = [];
  const rows = run(['S', 'h', 'tip', 'TIPS', 'signed', 'mm'],
    [S, h, (...lines) => { tips.push(lines.length); return h('tip'); }, tipsRun().TIPS, signed, mm],
    `${body('measureRows')}\nreturn measureRows;`)();
  return rows.map(r => r.kids.map(ser));
}

test('measureRows: every row, with a stop touched and topped out, ride height against the default, the rake each way', () => {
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
    ['<th>Rake<tip></tip><span.mnote>floor height, rear minus front</span></th>', '<td>+12 mm<span.dim> (rear higher, 0.28°)</span></td>'],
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
  // no stops, no disc, no pickup points; the rake the other way, then level
  const plain = { m: { rideHeight: null, rideChange: -0.004 }, top: { disc: null } };
  const rows = rowsRun(measuresS(plain, { ...plain, m: { ...plain.m, travel: 0.03 } }, { rideKind: 'none' }));
  assert.deepEqual(rows[1], ['<th>Ride height<tip></tip><span.mnote>against the Tarmac default</span></th>', '<td>−4 mm</td>', '<td>−4 mm</td>']);
  assert.deepEqual(rows[2], ['<th>Rake<tip></tip><span.mnote>floor height, rear minus front</span></th>',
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
    '<p>zz: not a legal value</p>', '<p.approx>This is an approximation: if the car drives fine, don\'t worry about it.</p>']);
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
    '<p.cap>This is an approximation: if the car drives fine, don\'t worry about it.</p>',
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
  assert.equal(hintRun({}, { suffix: 'AdjusterRing' }), '123 mm ride height');
  assert.equal(hintRun(stop, { suffix: 'AdjusterRing' }), '<span>123 mm ride height, <span.onstop>on the bump stop</span></span>');
  assert.equal(hintRun({ rideHeight: null, rideChange: 0.006 }, { suffix: 'AdjusterRing' }), '+6 mm against the Tarmac default');
  assert.equal(hintRun({ rideHeight: null, rideChange: 0.006, ...stop }, { suffix: 'AdjusterRing' }),
    '<span>+6 mm against the Tarmac default, <span.onstop>on the bump stop</span></span>');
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
function editorRun(current, { params, locked = false, gameVersion = '0.7' } = {}) {
  let out = null;
  const S = { current, data: { gameVersion, compounds: [{ id: 'TS', label: 'Tarmac Soft' }] }, compound: 'TS', errors: {}, notes: {} };
  const changedIds = (ps, v, b) => new Set(ps.filter(p => v[p.id] !== b[p.id]).map(p => p.id));
  run(['S', 'h', '$', 'P', 'changed', 'problems', 'document', 'setupLocked', 'isNumeric', 'check', 'decimals', 'format', 'control',
    'hintFor', 'setValue', 'rememberCurrent', 'shareGearing', 'renderAll'],
  [S, h, () => ({ replaceChildren: (...k) => { out = k; }, classList: { toggle: () => {} } }), () => params, changedIds, () => [],
    { activeElement: null, getElementById: () => null }, () => locked, isNumeric, check, decimals, format, () => h('ctl'),
    () => '', () => {}, () => {}, () => {}, () => {}],
  `${body('tyrePicker')}\n${body('renderEditor')}\nreturn renderEditor;`)();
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
  const tyres = out.at(-1);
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

// ------------------------------------------------------------------ the numbers table over the 3D view

/** A top-level function or binding of page.js when the page has it, else nothing: the harnesses below run on the
 *  code before and after the table's layout changed (round 88), which moved some of its parts into helpers. */
const optional = (...names) => names.map(name => (new RegExp(`\\nfunction ${name}\\(`).test(src) ? `${body(name)}\n`
  : new RegExp(`\\nconst ${name} = `).test(src) ? constant(name)
    : src.match(new RegExp(`\\nlet ${name} = [^\\n]*;\\n`))?.[0].slice(1) ?? '')).join('');

/** The page's state for the table: two axles of 3100 N and 2300 N, a rest travel of 0, the stops given per axle. */
const readoutS = ({ front = {}, rear = {}, replay = null } = {}) => {
  const axle = load => ({ load, unsprungMass: 35, stopTravels: () => ({ droopEnd: -0.1, droop: -0.08, bump: 0.08, bumpEnd: 0.1 }) });
  const M = m => ({ squash: 0.0094, m: { travel: 0, bump: null, droop: null, ...m } });
  return { measures: { front: M(front), rear: M(rear) }, axles: { front: axle(3100), rear: axle(2300) }, replay };
};

/** One page's renderReadout on stand-ins, to draw as often as wanted: -> draw(S, args, opts) -> the box's children and
 *  the classes it toggled. `kN`: the kN box ticked; `open`: the table open (else its collapsed bar); `warn`: the
 *  check's sentence. What the page keeps between draws (lastReadout, what readoutWords worked out) it keeps here. */
async function readoutPage() {
  const { frontShare, travelBar } = await import('../js/setups/derived.js');
  const { charUnits } = await import('../js/svg.js');
  let kids = null;
  let classes = {};
  let now = {};
  const box = { hidden: true, classList: { toggle: (c, on) => { classes[c] = on; } }, replaceChildren: (...k) => { kids = k; } };
  const $ = sel => (sel === '#readout' ? box : sel === '#units' ? { checked: now.kN } : null);
  const draw = run(['$', 'h', 'travelBar', 'frontShare', 'checkText', 'syncReadoutHelp', 'signed', 'charUnits'],
    [$, h, travelBar, frontShare, () => now.warn, () => {}, signed, charUnits],
    `let lastReadout = [];\nlet S, readoutOpen;\n${optional('readoutLook', 'SQUASH_CH', 'readoutWords')}${body('travelText')}\n`
    + `${body('shareTexts')}\n${body('renderReadout')}\n`
    + 'return (s, open, args) => { S = s; readoutOpen = open; renderReadout(...args); };');
  return (S, args = [], { kN = false, open = true, warn = '' } = {}) => {
    now = { kN, warn };
    kids = null;
    classes = {};
    draw(S, open, args);
    return { kids, classes };
  };
}

/** renderReadout drawn once, on a page of its own. */
const readoutRun = async (S, args, opts) => (await readoutPage())(S, args, opts);

/** What the table shows, whatever elements hold it: the warning, the columns' widths, the heads, each row's name and
 *  cells (the stops cell with its class), the anti-roll bars' text, the weight's two texts and its bar's marks. */
function readoutView({ kids }) {
  const table = kids.find(k => k.tag === 'table');
  if (!table) return { bar: kids.map(k => [k.attrs.class, ...k.kids.map(text)]) };
  const part = tag => table.kids.find(k => k.tag === tag);
  const line = kids.find(k => k.attrs.class === 'arbline');
  const [rear, bar, front] = line.kids[1].kids;
  return {
    warn: kids.filter(k => k.attrs.class === 'readwarn bad').map(text),
    widths: part('colgroup').kids.map(c => c.attrs.style),
    heads: part('thead').kids[0].kids.map(text),
    rows: part('tbody').kids.map(r => r.kids.map((c, i) => (i === 4 ? `${text(c)} [${c.attrs.class}]` : text(c)))),
    bars: part('tbody').kids.map(r => find(r.kids[1], n => n.attrs?.class?.startsWith('t') && n.tag === 'span' && n.attrs.style)
      .map(n => `${n.attrs.class} ${n.attrs.style}`).join('; ')),
    arb: text(line.kids[0]),
    weight: [text(rear), text(front)],
    marks: bar.kids.map(k => `${k.attrs.class} ${k.attrs.style}`),
    title: bar.attrs.title,
  };
}

const WIDTHS = ['width:10ch', 'width:calc(10ch + 90px)', 'width:10ch', 'width:20ch', 'width:16ch'];
const HEADS = ['', 'Suspension', 'Spring', 'Tyre: load, squash', 'Stops'];
const WEIGHT_TIP = "Share of the car's weight on the front tyres. The thin mark is the share at rest.";
/** One corner as the simulation or a replay gives it. */
const corner = (w, side, { fromRest = 0, force = 1500, tyre = 1800, squash = 0.0094, bump = 0, droop = 0, airborne } = {}) =>
  ({ w, side, fromRest, force, tyre, squash, stops: { bump, droop }, ...(airborne === undefined ? {} : { airborne }) });

test('renderReadout: the table at rest, in kg and in kN, with an axle on its bump stop and one topped out', async () => {
  const rest = readoutView(await readoutRun(readoutS()));
  assert.deepEqual(rest, {
    warn: [], widths: WIDTHS, heads: HEADS,
    rows: [['Front left', '0 mm', '316 kg', '351 kg, 9.4 mm', '— [dim]'], ['Front right', '0 mm', '316 kg', '351 kg, 9.4 mm', '— [dim]'],
      ['Rear left', '0 mm', '234 kg', '269 kg, 9.4 mm', '— [dim]'], ['Rear right', '0 mm', '234 kg', '269 kg, 9.4 mm', '— [dim]']],
    bars: Array(4).fill('tzone droopzone left:0.0%;width:10.0%; tzone bumpzone left:90.0%;width:10.0%; trest left:50.0%; '
      + 'tnow left:clamp(1px, 50.0%, calc(100% - 1px))'),
    arb: 'Anti-roll bars: front 0 kg, rear 0 kg',
    weight: ['rear  43%', ' 57% front'],
    marks: ['trest left:56.6%', 'tnow left:clamp(1px, 56.6%, calc(100% - 1px))'],
    title: WEIGHT_TIP,
  });
  // the force of the rubber at rest: on the bump stop, the share of the axle's load; topped out, the droop stop's
  const stops = readoutView(await readoutRun(readoutS({ front: { bump: { compression: 0.002, share: 0.3 } },
    rear: { droop: { compression: 0.001, share: 0.5 } } }), [], { kN: true }));
  assert.deepEqual(stops.rows, [['Front left', '0 mm', '3.10 kN', '3.44 kN, 9.4 mm', 'bump 0.93 kN [onstop]'],
    ['Front right', '0 mm', '3.10 kN', '3.44 kN, 9.4 mm', 'bump 0.93 kN [onstop]'],
    ['Rear left', '0 mm', '2.30 kN', '2.64 kN, 9.4 mm', 'droop 1.15 kN [onstop]'],
    ['Rear right', '0 mm', '2.30 kN', '2.64 kN, 9.4 mm', 'droop 1.15 kN [onstop]']]);
  assert.equal(stops.arb, 'Anti-roll bars: front 0.00 kN, rear 0.00 kN');
  assert.deepEqual(stops.widths, WIDTHS, 'the same widths in kN');
});

test('renderReadout: press and lift, a replay with a wheel in the air and one on a stop, no share, the check\'s warning, collapsed', async () => {
  const pushed = [corner('front', 1, { fromRest: 0.048, force: 6000, tyre: 5200, squash: 0.0121, bump: 1180 }),
    corner('front', -1, { fromRest: -0.015, force: 900, tyre: 700, squash: 0.003, droop: 600 }),
    corner('rear', 1, { fromRest: 0.0004 }), corner('rear', -1, { fromRest: -0.0004, bump: 4 })];
  const lift = readoutView(await readoutRun(readoutS(), [pushed, { front: 1234, rear: -56 }]));
  assert.deepEqual(lift.rows, [['Front left', '+48 mm', '612 kg', '530 kg, 12.1 mm', 'bump 120 kg [onstop]'],
    ['Front right', '−15 mm', '92 kg', '71 kg, 3.0 mm', 'droop 61 kg [onstop]'],
    ['Rear left', '0 mm', '153 kg', '183 kg, 9.4 mm', '— [dim]'], ['Rear right', '0 mm', '153 kg', '183 kg, 9.4 mm', '— [dim]']]);
  assert.equal(lift.arb, 'Anti-roll bars: front 126 kg, rear 6 kg');
  assert.deepEqual(lift.weight, ['rear  38%', ' 62% front']);
  assert.deepEqual(lift.widths, WIDTHS);
  // a replay: the share given (averaged), a wheel in the air, the kN box ticked; the share's dashes when there is none
  const S = readoutS({ replay: { check: { state: 'off' } } });
  const air = [corner('front', 1, { airborne: true, tyre: 0 }), corner('front', -1, { force: 11660, bump: 11660, tyre: 12000, squash: 0.05 }),
    corner('rear', 1, { airborne: false }), corner('rear', -1, { airborne: false })];
  const played = await readoutRun(S, [air, { front: 0, rear: 0 }, 0.25], { kN: true, warn: 'This is most likely not the setup you drove.' });
  assert.deepEqual(played.classes, { offsetup: true });
  const view = readoutView(played);
  assert.deepEqual(view.warn, ['This is most likely not the setup you drove.']);
  assert.deepEqual(view.rows, [['Front left', '0 mm', '1.50 kN', 'in the air', '— [dim]'],
    ['Front right', '0 mm', '11.66 kN', '12.00 kN, 50.0 mm', 'bump 11.66 kN [onstop]'],
    ['Rear left', '0 mm', '1.50 kN', '1.80 kN, 9.4 mm', '— [dim]'], ['Rear right', '0 mm', '1.50 kN', '1.80 kN, 9.4 mm', '— [dim]']]);
  assert.deepEqual(view.weight, ['rear  75%', ' 25% front']);
  assert.deepEqual(view.marks, ['trest left:56.6%', 'tnow left:clamp(1px, 25.0%, calc(100% - 1px))']);
  assert.deepEqual(view.widths, WIDTHS, 'the same widths in a replay, with a wheel in the air and one on a stop');
  const none = readoutView(await readoutRun(S, [air, { front: 0, rear: 0 }, null], { kN: true }));
  assert.deepEqual(none.weight, ['rear   —', '  — front']);
  assert.deepEqual(none.marks, ['trest left:56.6%']);
  // collapsed: the word, and the warning after it when there is one
  assert.deepEqual(readoutView(await readoutRun(S, [air, {}, 0.25], { open: false, warn: 'W.' })), { bar: [['readbar', 'Suspension', 'W.']] });
  assert.deepEqual(readoutView(await readoutRun(readoutS(), [], { open: false })), { bar: [['readbar', 'Suspension']] });
});

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');
const cssRules = () => [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
/** Every declaration of `prop` the style sheet gives `sel` (in a rule naming it among others too). */
const decls = (sel, prop) => cssRules().filter(([s]) => s.split(',').map(x => x.trim()).includes(sel))
  .map(([, b]) => b.match(new RegExp(`(?:^|;)\\s*${prop}:([^;]+)`))?.[1].trim()).filter(Boolean);

/** How wide a cell's content is, in ch: its texts by charUnits, and the fixed places it holds at their widths. */
async function cellUnits(cell) {
  const { charUnits } = await import('../js/svg.js');
  const fixed = { sq: Number(decls('.simtable .sq', 'width')[0].replace('ch', '')), tnum: Number(decls('.simtable .tnum', 'width')[0].replace('ch', '')) };
  const units = n => (typeof n !== 'object' ? charUnits(n) : fixed[n.attrs.class] ?? n.kids.reduce((a, k) => a + units(k), 0));
  return cell.kids.reduce((a, k) => a + units(k), 0);
}

/** The corners of many moments: every force from nothing to 12 kN, on a stop or not, in the air or not, squashed up
 *  to 99.9 mm, travelling up to 100 mm each way. */
const manyMoments = () => {
  const out = [];
  for (const [k, f] of [0, 4, 9.81, 99.4, 999, 1499.9, 6543.2, 9999.6, 11999.9].entries()) {
    out.push([corner('front', 1, { force: f, tyre: f, bump: f, squash: k * 0.0111, fromRest: (k - 4) * 0.025 }),
      corner('front', -1, { force: f, tyre: f, droop: f, squash: 0.0999, fromRest: -0.1 }),
      corner('rear', 1, { airborne: true, tyre: 0, fromRest: 0.1 }), corner('rear', -1, { force: 12, tyre: f, droop: f * 0.5 })]);
  }
  return out;
};

test('the numbers table: laid out by the browser, so no head, row name or cell is ever cut, and its numbers right-aligned', () => {
  // no fixed layout and no fixed width: a text wider than its column widens the column instead of being cut
  assert.deepEqual(decls('.simtable', 'table-layout'), []);
  assert.deepEqual(decls('.simtable', 'width'), []);
  for (const sel of ['.simtable th', '.simtable td', '.simtable thead th', '.simtable tbody th', '.simtable td:nth-child(n+2)']) {
    assert.deepEqual([...decls(sel, 'overflow'), ...decls(sel, 'text-overflow'), ...decls(sel, 'max-width')], [], sel);
  }
  assert.ok(!cssRules().some(([s, b]) => /simtable/.test(s) && !/\.tbar\b/.test(s) && /overflow|text-overflow|max-width/.test(b)),
    'only the travel bar clips (its own marks)');
  // each text stays on its one line, so its whole width is its column's least
  assert.deepEqual(decls('.simtable th', 'white-space'), ['nowrap']);
  assert.deepEqual(decls('.simtable td', 'white-space'), ['nowrap']);
  // the value columns are right-aligned, heads and values: the numbers of a column stand under each other
  assert.deepEqual(decls('.simtable td:nth-child(n+2)', 'text-align'), ['right']);
  // the weight line's words are outside its two number fields, which are as wide as the longest number
  assert.deepEqual(decls('.readout .wnum', 'width'), [`${'100%'.length}ch`]);
  assert.deepEqual(decls('.readout .wnum', 'display'), ['inline-block']);
  assert.deepEqual([...decls('.readout .wtext', 'width'), ...decls('.readout .wrear', 'width'), ...decls('.readout .wfront', 'width')], []);
});

test('the numbers table: no value makes a column wider, so it does not jump while a drive plays', async () => {
  // every draw on the one page, as a drive playing draws it
  const draw = await readoutPage();
  const draws = [];
  for (const kN of [false, true]) {
    draws.push(draw(readoutS(), [], { kN }));
    for (const snap of manyMoments()) {
      for (const share of [undefined, 0, 0.004, 0.5, 0.996, 1, null]) draws.push(draw(readoutS(), [snap, { front: snap[0].force, rear: -snap[3].tyre }, share], { kN }));
    }
  }
  // the widths are the same for every draw: they come from the language alone, never from what is drawn
  const widths = new Set(draws.map(d => JSON.stringify(readoutView(d).widths)));
  assert.deepEqual([...widths], [JSON.stringify(WIDTHS)]);
  // and every cell of a column of values fits the column's least width with its 2ch of gap: none can widen it
  const least = WIDTHS.map(w => w.match(/^width:(\d+)ch$/)?.[1]).map(Number);
  let cells = 0;
  for (const { kids } of draws) {
    const table = kids.find(k => k.tag === 'table');
    const rows = table.kids.find(k => k.tag === 'tbody').kids;
    for (const [i, head] of table.kids.find(k => k.tag === 'thead').kids[0].kids.entries()) {
      if (i >= 2) assert.ok(await cellUnits(head) + 2 <= least[i], `head ${text(head)}`);
    }
    for (const row of rows) {
      for (const i of [2, 3, 4]) {
        cells++;
        assert.ok(await cellUnits(row.kids[i]) + 2 <= least[i], `${text(row.kids[i])}: ${await cellUnits(row.kids[i])} + 2 > ${least[i]}`);
      }
      // the Suspension cell: the number in its field, then the bar; nothing else
      assert.deepEqual(row.kids[1].kids.map(k => k.attrs.class), ['tnum', 'tbar']);
      assert.ok(text(row.kids[1]).length <= 7, text(row.kids[1]));
    }
    // the weight's numbers: each in its field, never longer than it; the words outside, the same at every draw
    const line = kids.find(k => k.attrs.class === 'arbline');
    const [rear, , front] = line.kids[1].kids;
    assert.deepEqual([rear.kids.map(k => (typeof k === 'object' ? k.attrs.class : k)), front.kids.map(k => (typeof k === 'object' ? k.attrs.class : k))],
      [['rear ', 'wnum'], ['wnum', ' front']]);
    for (const field of [rear.kids[1], front.kids[0]]) assert.ok(text(field).length <= 4, text(field));
  }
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
    renderReadout: (...args) => { readouts.push(args); }, frontShareAround: () => 0.57,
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

test('drive round 94: a Road checkbox right after Pedals, hidden outside a replay, ticked at first, its choice kept, a change drawn at once', () => {
  const kept = {};
  const { label, box, RP } = roadLayout(kept);
  assert.equal(label.tag, 'label');
  assert.deepEqual(label.attrs, { class: 'exag', id: 'roadwrap', hidden: true }, 'like Pedals, hidden at first, no title');
  assert.equal(text(label), 'Road');
  assert.equal(box.attrs.type, 'checkbox');
  assert.equal(box.attrs.id, 'roadbox');
  assert.equal(box.attrs.checked, true, 'ticked by default');
  // right after Pedals in the row
  const root = keeper();
  scoped(body('layout'), { root, h: hListening, localStorage: { getItem: () => null, setItem() {} }, RP: {} }, 'layout()');
  const [row] = find({ kids: root.kids }, n => n.attrs?.class === 'viewrow' && find(n, k => k.attrs?.id === 'roadwrap').length);
  const ids = row.kids.filter(k => k.tag === 'label').map(k => k.attrs.id ?? text(k));
  assert.deepEqual(ids.slice(0, 4), ['pedalwrap', 'roadwrap', 'bumpswrap', 'weldbox'], 'round 97: Bumps between Road and Wheels welded');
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
  // anything but 'hidden' kept is ticked, as Pedals
  assert.equal(roadLayout({ 'acr-car-lab-road': 'x' }).box.attrs.checked, true);
});

test('drive round 94: Road is shown only while a drive is loaded, by renderAll as Pedals, and app.css lets `hidden` hide it', () => {
  const shownWith = replay => {
    const p = keepers();
    scoped(body('renderAll'), { S: { data: {}, measures: {}, replay }, $: sel => p.get(sel.slice(1)) }, 'renderAll()');
    return { road: p.els.roadwrap.hidden, pedals: p.els.pedalwrap.hidden };
  };
  assert.deepEqual(shownWith(null), { road: true, pedals: true });
  assert.deepEqual(shownWith({}), { road: false, pedals: false });
  // .viewctl .exag{display:flex} would win over the browser's own [hidden] rule
  assert.deepEqual(decls('.viewctl #roadwrap[hidden]', 'display'), ['none']);
  assert.ok(css.indexOf('.viewctl #roadwrap[hidden]{display:none}') === css.indexOf('.viewctl #pedalwrap[hidden]{display:none}') + '.viewctl #pedalwrap[hidden]{display:none}\n'.length, 'next to Pedals\' rule');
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

const TABLE_WORDS = {
  'Front left': 'フロント左', 'Front right': 'フロント右', 'Rear left': 'リア左', 'Rear right': 'リア右',
  Suspension: 'サスペンション', Spring: 'スプリング', 'Tyre: load, squash': 'タイヤ：荷重、つぶれ量', Stops: 'ストッパー',
  'in the air': '浮いている', 'bump {0}': 'バンプ {0}', 'droop {0}': 'ドループ {0}', 'rear {0}': 'リア {0}', '{0} front': '{0} フロント',
  "Share of the car's weight on the front tyres.": '前の割合。', 'The thin mark is the share at rest.': '印は静止時。',
  'Anti-roll bars: front {0}, rear {1}': 'ARB：前 {0}、後 {1}',
};

test('in another language: the numbers table\'s row names, heads, a wheel at rest, in the air and on a stop, the weight line', () => withTable(TABLE_WORDS, async () => {
  const rest = readoutView(await readoutRun(readoutS({ front: { bump: { compression: 0.002, share: 0.3 } } })));
  assert.deepEqual(rest.heads, ['', 'サスペンション', 'スプリング', 'タイヤ：荷重、つぶれ量', 'ストッパー']);
  assert.deepEqual(rest.rows.map(r => r[0]), ['フロント左', 'フロント右', 'リア左', 'リア右']);
  assert.deepEqual(rest.rows[0], ['フロント左', '0 mm', '316 kg', '351 kg, 9.4 mm', 'バンプ 95 kg [onstop]'], 'at rest, on its bump stop');
  assert.deepEqual(rest.rows[2], ['リア左', '0 mm', '234 kg', '269 kg, 9.4 mm', '— [dim]']);
  assert.equal(rest.arb, 'ARB：前 0 kg、後 0 kg');
  assert.deepEqual(rest.weight, ['リア  43%', ' 57% フロント']);
  assert.equal(rest.title, '前の割合。印は静止時。', 'no space after a Japanese sentence');
  // the widths from the translated words, counted with charUnits (a wide character is two): Spring's column holds
  // スプリング (10) at most, the tyre's its head (22), Stops' ドループ 00.00 kN (17); each with its 2ch of gap
  assert.deepEqual(rest.widths, ['width:10ch', 'width:calc(10ch + 90px)', 'width:12ch', 'width:24ch', 'width:19ch']);
  // a replay: a wheel in the air, one on its droop stop, no share
  const air = [corner('front', 1, { airborne: true, tyre: 0 }), corner('front', -1, { droop: 800 }), corner('rear', 1), corner('rear', -1)];
  const played = readoutView(await readoutRun(readoutS({ replay: { check: { state: 'fits' } } }), [air, { front: 0, rear: 0 }, null], { kN: true }));
  assert.deepEqual(played.rows.slice(0, 2), [['フロント左', '0 mm', '1.50 kN', '浮いている', '— [dim]'], ['フロント右', '0 mm', '1.50 kN', '1.80 kN, 9.4 mm', 'ドループ 0.80 kN [onstop]']]);
  assert.deepEqual(played.weight, ['リア   —', '  — フロント'], 'the words outside the number fields');
  assert.deepEqual(played.widths, rest.widths, 'the same widths in kN, in a replay');
}));

test('in another language: no cell of the numbers table is cut, and no value makes a column wider', () => withTable(TABLE_WORDS, async () => {
  const draw = await readoutPage();
  const draws = [];
  for (const kN of [false, true]) {
    for (const snap of manyMoments()) draws.push(draw(readoutS(), [snap, { front: snap[0].force, rear: -snap[3].tyre }, 0.5], { kN }));
  }
  const widths = new Set(draws.map(d => JSON.stringify(readoutView(d).widths)));
  assert.equal(widths.size, 1, 'one set of widths for every draw');
  const least = JSON.parse([...widths][0]).map(w => Number(w.match(/^width:(\d+)ch$/)?.[1]));
  for (const { kids } of draws) {
    const table = kids.find(k => k.tag === 'table');
    for (const [i, head] of table.kids.find(k => k.tag === 'thead').kids[0].kids.entries()) {
      if (i >= 2) assert.ok(await cellUnits(head) + 2 <= least[i], `head ${text(head)}`);
    }
    for (const row of table.kids.find(k => k.tag === 'tbody').kids) {
      for (const i of [2, 3, 4]) assert.ok(await cellUnits(row.kids[i]) + 2 <= least[i], `${text(row.kids[i])} in ${least[i]}ch`);
    }
  }
}));

test('in another language: the table\'s and the 3D view\'s help panels, their sentences joined as Japanese writes them', () => withTable({
  'In a replay the game recorded two of these values: how far each spring is compressed, and the load on each tyre.': '記録値。',
  'The rest is worked out from them with the setup selected here: the travel from rest, the spring force, the stops and the anti-roll bars.': '残りは計算。',
  'They are right only with the setup you drove.': '走ったセットアップでのみ正しい。',
  'Suspension: how far the wheel has moved from where it rests.': 'サスペンション：動き。',
  '+ means compressed, − means extended.': '+ は縮み。',
  'Drag to turn the view, right-drag to move it, scroll to zoom, double-click to reset.': 'ドラッグで回転。',
  'Keys: W A S D turn the view, Q zooms out, E zooms in.': 'キー：W A S D。',
  'Blue arrow: the direction the car moves in.': '青の矢印：進む方向。',
}, () => {
  const p = keepers();
  scoped(`let readoutHelpMode = null;\n${body('readoutHelpLines')}\n${body('syncReadoutHelp')}`, { S: { replay: {} }, $: sel => p.get(sel.slice(1)) }, 'syncReadoutHelp()');
  const lines = p.els['readout-help'].kids.map(text);
  assert.deepEqual(lines.slice(0, 3), ['記録値。', '残りは計算。走ったセットアップでのみ正しい。', 'サスペンション：動き。+ は縮み。']);
  assert.equal(lines[3], 'The bar next to the number: where the wheel is in its whole travel, droop stop on the left, bump stop on the right. The bright line is the wheel now, the thin mark is where it rests.',
    'a line the table does not have stays English, its sentences joined with a space');
  scoped(body('showHelp'), { S: { replay: {} }, $: sel => p.get(sel.slice(1)) }, 'showHelp(true)');
  const view = p.els.simhelp.kids.map(text);
  assert.equal(view[0], 'ドラッグで回転。キー：W A S D。');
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
  const lines = check => scoped(`${body('checkText')}\n${body('replayLines')}`, {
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

test('drive round 96: the table\'s warning, open and folded, is the three sentences, in English and in Japanese; the columns\' widths stay', async () => {
  // the page's own checkText, and the table drawn with what it says
  const checkText = c => scoped(body('checkText'), {}, 'checkText')(c);
  const air = [corner('front', 1), corner('front', -1), corner('rear', 1), corner('rear', -1)];
  const S = readoutS({ replay: { check: { state: 'off' } } });
  const draw = async () => {
    const page = await readoutPage();
    const warn = checkText({ state: 'off' });
    return { warn, open: readoutView(page(S, [air, { front: 0, rear: 0 }, 0.5], { warn })),
      plain: readoutView(page(S, [air, { front: 0, rear: 0 }, 0.5])),
      folded: readoutView(page(S, [air, {}, 0.5], { open: false, warn })) };
  };
  const en = await draw();
  const EN = 'This is most likely not the setup you drove. The replay may not be exact. Select the setup you drove in the list on the left.';
  assert.equal(en.warn, EN);
  assert.equal(checkText({ state: 'fits' }), '');
  assert.deepEqual(en.open.warn, [EN]);
  assert.deepEqual(en.plain.warn, []);
  assert.deepEqual(en.folded, { bar: [['readbar', 'Suspension', EN]] });
  assert.deepEqual([en.open.widths, en.plain.widths], [WIDTHS, WIDTHS], 'the warning is not part of the width estimate');
  // in Japanese (the language file, wide characters): the same, with the sentences joined without spaces
  const ja = JSON.parse(readFileSync(new URL('../lang/ja.json', import.meta.url), 'utf8'));
  await withTable(ja, async () => {
    const j = await draw();
    const JA = 'これはおそらく、走ったときのセットアップではありません。リプレイは正確でない可能性があります。左のリストから、走ったときのセットアップを選んでください。';
    assert.equal(j.warn, JA);
    assert.deepEqual(j.open.warn, [JA]);
    assert.deepEqual(j.folded, { bar: [['readbar', ja.Suspension, JA]] });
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

// ------------------------------------------------------------------ round 97: Bumps ×k in a replay

const LANG_JA = JSON.parse(readFileSync(new URL('../lang/ja.json', import.meta.url), 'utf8'));

/**
 * drawMoment run on the Stratos with the real replay, kinematics and ground (test/fixtures `fixture`, the default gravel
 * setup), the moment as the replay gives it or as `moment(replay, time)` makes it, a road from `road(R, index)` in place
 * of ground()'s when given. names: more stand-ins (a stand-in for a Bumps function shows whether it is called).
 * -> { draw(time, checked) -> { scene, readout }, replay, S, RP, cols }
 */
async function bumpPage({ fixture = 'replay-bump.bin', k = 5, moment = null, road = null, names = {} } = {}) {
  const { columns, gAt, ground, travel, wheelTurns } = await import('../js/setups/telemetry.js');
  const replayJs = await import('../js/setups/replay.js');
  const { layout: viewLayout } = await import('../js/setups/view3d.js');
  const { Axle } = await import('../js/setups/derived.js');
  const { Corner } = await import('../js/setups/kinematics.js');
  const cols = columns(readFileSync(new URL(`./fixtures/${fixture}`, import.meta.url)));
  const car = JSON.parse(readFileSync(new URL('../setups-data/lancia-stratos.game.json', import.meta.url), 'utf8')).car;
  const axles = { front: new Axle(car, 'front'), rear: new Axle(car, 'rear') };
  const values = { 'Suspensions.Front.AdjusterRing': 0.115, 'Suspensions.Rear.AdjusterRing': 0.118,
    'Suspensions.Front.SpringStiffness': 35000, 'Suspensions.Rear.SpringStiffness': 35000 };
  const S = { game: car, current: { values }, compound: 'GravelHard', axles };
  scoped(`${constant('cap')}${body('axleValues')}${body('tyreStiffness')}${body('compute')}`, { S }, 'compute()');
  const replay = replayJs.buildReplay(cols, { car, axles, setup: { front: { ring: 0.115, k: 35000, rod: 0 }, rear: { ring: 0.118, k: 35000, rod: 0 } },
    tyres: { front: car.compounds.GravelHard.front.tyre, rear: car.compounds.GravelHard.rear.tyre } });
  const R = { cols, time: 0, states: null, replay: moment ? { at: t => moment(replay, t) } : replay };
  S.replay = R;
  const RP = { corners: null, bumpsK: k, plane: { a: 0, b: 0, c: 0 } };
  let scene = null, readout = null, checked = {};
  const draw = scoped(`${constant('GROUND_BESIDE_M')}${constant('cap')}${body('drawMoment')}`, {
    S, RP, Corner, gAt, travel, wheelTurns, WHEELS: replayJs.WHEELS, levelFrame: replayJs.levelFrame, wheelState: replayJs.wheelState,
    ground: road ? (c, i) => road(R, i) : ground, groundPlane: replayJs.groundPlane, bumpRoad: replayJs.bumpRoad,
    planeNormal: replayJs.planeNormal, restPose: replayJs.restPose, viewLayout,
    rodOf: () => 0, setupFor: () => ({ arb: 20000 }), forcesAt: (w, t, other) => ({ spring: 1e5 * t + other, bump: 0, droop: 0 }),
    view: { set: sc => { scene = sc; } }, renderReadout: (...a) => { readout = a; }, frontShareAround: () => 0.5,
    document: { getElementById: id => (id in checked ? { checked: checked[id] } : null) }, ...names,
  }, 'drawMoment');
  return { replay, S, RP, cols, car, draw(time, box) { checked = box; R.time = time; scene = readout = null; draw(); return { scene, readout }; } };
}

/**
 * Every point the view draws of the scene's segments, the crew, the boxes and the icons' places (view3d.js View3D.draw),
 * moved by Bumps when `bumped`; .kinds: each point's kind.
 */
async function carPoints(scene, bumped) {
  const { buildScene, crewSegs, boxSegs, partIcons, bumpSegs, bumpIcons } = await import('../js/setups/view3d.js');
  const B = bumped ? scene.bumps : null;
  const segs = [buildScene, crewSegs, boxSegs].flatMap(f => (B ? bumpSegs(f(scene), f(B.ref), B) : f(scene)));
  const icons = B ? bumpIcons(partIcons(scene), partIcons(B.ref), B) : partIcons(scene);
  const pts = [...segs.flatMap(s => [s.a, s.b]), ...icons.map(c => c.at)];
  pts.kinds = [...segs.flatMap(s => [s.kind, s.kind]), ...icons.map(c => c.kind)];
  return pts;
}
const dot = (p, n) => p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
const minus = (p, q) => p.map((v, i) => v - q[i]);

/**
 * A moment of the replay's record 30, remade: the car at rest on the plane P (replay.js restPose), each wheel at its rest
 * travel with its ground point on P under it (its point of the body's ground at rest), then `change(moment, rest)`.
 */
const restMoment = (P, change = () => {}) => {
  let L = null;
  return (replay, time, p) => {
    const { restPose, WHEELS } = p.replayJs;
    const pose = restPose(P, [0.02, 0, -0.04]);
    L ??= p.viewLayout({ car: p.car, axles: p.S.measures });
    const wheels = WHEELS.map(([w, side]) => {
      const x = side * p.car.track[w] / 2, z = w === 'front' ? L.zf : L.zr, M = p.S.measures[w];
      const ground = [0, 1, 2].map(r => pose.R[r][0] * x + pose.R[r][2] * z + pose.t[r]);
      return { w, side, travel: M.m.travel, springX: 0.05, load: 3000, airborne: false, steer: 0, radius: M.loadedRadius, ground };
    });
    const mo = { time, index: 30, wheels, pose, residual: [0, 0, 0, 0] };
    change(mo, p);
    return mo;
  };
};
/** bumpPage with a moment made by restMoment's maker. */
async function restPage(make, k = 5) {
  const replayJs = await import('../js/setups/replay.js');
  const { layout: viewLayout } = await import('../js/setups/view3d.js');
  let page = null;
  page = await bumpPage({ k, moment: (replay, t) => make(replay, t, { ...page, replayJs, viewLayout }) });
  return page;
}

test('drive round 97: Bumps ticked: the numbers, the arrows, the pedals, the pose and the ground lines\' marks are as unticked; the reference is the same scene with the car at rest on the plane', async () => {
  const p = await bumpPage();
  const { restPose, planeNormal, groundPlane, wheelState } = await import('../js/setups/replay.js');
  const { Corner } = await import('../js/setups/kinematics.js');
  let ticked = 0, restAngles = null, turned = 0;
  for (let i = 0; i < p.cols.n; i += 7) {
    const t = p.cols.t[i];
    const on = p.draw(t, { bumpsbox: true, roadbox: true, pedalbox: true }), off = p.draw(t, { bumpsbox: false, roadbox: true, pedalbox: true });
    assert.deepEqual(on.readout, off.readout, `record ${i}: the table`);
    for (const key of ['car', 'axles', 'pose', 'under', 'travel', 'accel', 'brake', 'pedals', 'spin', 'steer']) assert.deepEqual(on.scene[key], off.scene[key], `record ${i}: ${key}`);
    assert.deepEqual(on.scene.ground.kinds, off.scene.ground.kinds, `record ${i}: the marks`);
    assert.equal('bumps' in off.scene, false, 'unticked: no reference');
    const B = on.scene.bumps;
    if (!B) continue;
    ticked++;
    // the reference: the same objects but the car's axles, pose and the ground under its tyres
    const ref = B.ref, P = groundPlane(p.replay.at(t).wheels, {});
    for (const key of ['car', 'ground', 'travel', 'accel', 'brake', 'pedals', 'spin', 'steer']) assert.equal(ref[key], on.scene[key], key);
    assert.equal(B.k, 5);
    assert.deepEqual(B.n, planeNormal(P));
    assert.deepEqual(ref.pose, restPose(P, on.scene.pose.t));
    for (const w of ['front', 'rear']) {
      const a = on.scene.axles[w], r = ref.axles[w], M = p.S.measures[w];
      for (const key of ['axle', 'm', 'tyre', 'disc', 'loadedRadius', 'heights']) assert.equal(r[key], a[key], `${w} ${key}`);
      // toe and camber of the wheels at rest: the same at every moment, the moment's own differing
      restAngles ??= {};
      restAngles[w] ??= JSON.stringify(r.angles);
      assert.equal(JSON.stringify(r.angles), restAngles[w], `${w}: the angles at rest`);
      if (JSON.stringify(a.angles) !== restAngles[w]) turned++;
      for (const side of [1, -1]) {
        // each wheel at its rest travel, solved on corners of its own (the moment's stay as they are)
        assert.notEqual(r.states[side], a.states[side]);
        const fresh = wheelState(new Corner(p.S.axles[w].susp), p.S.axles[w], M.m.travel, M.m.travel, 0);
        r.states[side].centre.forEach((v, q) => assert.ok(Math.abs(v - fresh.centre[q]) < 1e-6, `${w} ${side} at rest`));
      }
    }
  }
  assert.ok(ticked > 10, `ticked frames: ${ticked}`);
  assert.ok(turned > 10, `the moment's angles their own: ${turned}`);
});

test('drive round 97: Bumps unticked, missing, or at a factor of 1: nothing of it is called, and the moment is drawn as before', async () => {
  const no = () => { throw new Error('called'); };
  const stand = { groundPlane: no, bumpRoad: no, planeNormal: no, restPose: no, viewLayout: no };
  const plain = await bumpPage(), none = await bumpPage({ names: stand }), one = await bumpPage({ k: 1, names: stand });
  for (const i of [0, 40, 90]) {
    const t = plain.cols.t[i], want = plain.draw(t, { roadbox: true, bumpsbox: false });
    assert.equal('bumps' in want.scene, false);
    assert.deepEqual(none.draw(t, { roadbox: true, bumpsbox: false }), want, `record ${i}: unticked`);
    assert.deepEqual(none.draw(t, { roadbox: true }), want, `record ${i}: no box`);
    assert.deepEqual(one.draw(t, { roadbox: true, bumpsbox: true }), want, `record ${i}: ticked at 1`);
  }
  assert.equal(none.RP.restCorners, undefined, 'no corners of the reference made');
  assert.equal(one.RP.restCorners, undefined);
  // the code: the plane only when ticked at a factor other than 1, then everything else only with a plane
  const d = body('drawMoment');
  assert.ok(d.includes("const k = RP.bumpsK, plane = k !== 1 && document.getElementById('bumpsbox')?.checked ? groundPlane(mo.wheels, RP.plane) : null;"));
  for (const call of ['groundPlane(', 'bumpRoad(', 'restPose(', 'planeNormal(', 'viewLayout(', 'RP.restCorners[w]', 'scene.bumps = ']) assert.equal(d.split(call).length, 2, `${call} once`);
  assert.ok(d.includes('  if (plane && !RP.restCorners) {\n'));
  assert.ok(d.includes('const axles = {}, snap = [], arb = {}, rest = plane ? {} : null;'));
  assert.ok(d.includes('    if (rest) {\n'));
  assert.ok(d.includes('  if (road && plane) bumpRoad(road, plane, k);'));
  // the scene handed to the view is built once, the reference added to it only with a plane
  assert.equal(d.split('const scene = {').length, 2);
  assert.equal(d.split('view.set(').length, 2);
  assert.ok(d.indexOf('const scene = {') < d.indexOf('  if (plane) {\n') && d.indexOf('  if (plane) {\n') < d.indexOf('  view.set(scene);\n'));
  const block = d.slice(d.indexOf('  if (plane) {\n'), d.indexOf('  view.set(scene);'));
  for (const call of ['restPose(', 'planeNormal(', 'viewLayout(', 'scene.bumps = ']) assert.ok(block.includes(call), `${call} in the block of a plane`);
});

test('drive round 97: a car at rest on a tilted plane is drawn as it is at any factor', async () => {
  const P = { a: 0.06, b: -0.09, c: 0.02 };
  const p = await restPage(restMoment(P));
  const t = p.cols.t[30];
  const off = p.draw(t, { bumpsbox: false }).scene, want = await carPoints(off, false);
  for (const k of [3, 5, 10]) {
    p.RP.bumpsK = k;
    const on = p.draw(t, { bumpsbox: true }).scene;
    assert.ok(on.bumps, `k ${k}: ticked`);
    const got = await carPoints(on, true);
    assert.equal(got.length, want.length);
    let worst = 0;
    got.forEach((q, i) => q.forEach((v, r) => { worst = Math.max(worst, Math.abs(v - want[i][r])); }));
    assert.ok(worst < 1e-6, `k ${k}: moved ${worst} m`);
  }
});

test('drive round 97: the car lifted v straight up from its rest on a tilted plane: every point of it, e = v n_y from its reference along the plane\'s normal, is drawn k e from it; along the plane as it is', async () => {
  const P = { a: -0.05, b: 0.07, c: 0.01 }, v = 0.015, k = 5;
  // the whole car up by v, its wheels in the air (no ground flattens a tyre, in the moment or in the reference)
  const p = await restPage(restMoment(P, mo => {
    mo.pose.t[1] += v;
    for (const wh of mo.wheels) wh.airborne = true;
  }), k);
  const on = p.draw(p.cols.t[30], { bumpsbox: true }).scene, B = on.bumps;
  const A = await carPoints(on, false), D = await carPoints(on, true);
  const ref = await carPoints({ ...B.ref, bumps: undefined }, false);
  assert.equal(A.length, ref.length);
  assert.ok(A.length > 1000, `the car drawn: ${A.length} points`);
  const e = v * B.n[1];
  let arrows = 0;
  A.forEach((a, i) => {
    const d = minus(a, ref[i]);
    if (A.kinds[i] === 'travel' || A.kinds[i] === 'accel') {
      // the direction of travel and the g: drawn from the level frame's origin, on the ground under the car, unticked
      // too; the same in the reference, so they stay where they are
      arrows++;
      assert.deepEqual(D[i], a, `point ${i}: an arrow, where it is`);
      assert.deepEqual(d, [0, 0, 0]);
      return;
    }
    [0, v, 0].forEach((x, r) => assert.ok(Math.abs(d[r] - x) < 1e-9, `point ${i}: v straight up from its reference`));
    const drawn = minus(D[i], ref[i]);
    assert.ok(Math.abs(dot(drawn, B.n) - k * e) < 1e-9, `point ${i}: k e from it along the normal`);
    const along = minus(drawn, B.n.map(x => x * dot(drawn, B.n))), was = minus(d, B.n.map(x => x * dot(d, B.n)));
    along.forEach((x, r) => assert.ok(Math.abs(x - was[r]) < 1e-9, `point ${i}: along the plane as it is`));
  });
  assert.ok(arrows > 0, 'the arrows were looked at');
});

test('drive round 97: Bumps on the fixtures at k 3, 5 and 10: each loaded tyre\'s bottom is drawn on the drawn road, within k times its gap unticked and (k - 1) 5 mm', async () => {
  // The gap: the tyre's bottom (the middle of its two rings' lowest points as built) less the drawn road under it (the
  // wheel's drawn ground point, carried along the plane to the bottom's place). Unticked it is the road's slope across
  // the tyre's contact, up to about 1 cm. Ticked it is k times that, plus what is left of the reference's tyre bottom:
  // it sits on the plane under the body's ground point at rest, not exactly under the moment's bottom point; that gap
  // across a sloped plane is drawn k - 1 times. Measured on every record: at most 4.7 mm on the drive, 0.8 mm on the
  // bump, times k - 1.
  const { buildScene, bumpSegs } = await import('../js/setups/view3d.js');
  const { fromPlane, groundPlane } = await import('../js/setups/replay.js');
  const rings = list => list.filter(s => s.kind === 'tyre' && s.width === 1.4);
  const bottom = (list, q) => { const o = list[56 * q + 21].a, i = list[56 * q + 28 + 21].a; return o.map((x, r) => (x + i[r]) / 2); };
  for (const fixture of ['replay-drive.bin', 'replay-bump.bin']) {
    for (const k of [3, 5, 10]) {
      const p = await bumpPage({ fixture, k });
      let n = 0, worst = 0;
      for (let i = 0; i < p.cols.n; i++) {
        const t = p.cols.t[i], mo = p.replay.at(t);
        const on = p.draw(t, { bumpsbox: true }).scene;
        if (!on.bumps) continue;
        const drawn = rings(bumpSegs(buildScene(on), buildScene(on.bumps.ref), on.bumps)), plain = rings(buildScene(on));
        const P = groundPlane(mo.wheels, {});
        mo.wheels.forEach((wh, q) => {
          if (wh.airborne) return;
          const g = wh.ground.slice();
          const roadUnder = (b, G) => G[1] + P.a * (b[0] - G[0]) + P.b * (b[2] - G[2]);
          const b0 = bottom(plain, q), real = b0[1] - roadUnder(b0, g);
          fromPlane(g, P, k);
          const b1 = bottom(drawn, q), gap = b1[1] - roadUnder(b1, g);
          worst = Math.max(worst, Math.abs(gap - k * real) / (k - 1));
          n++;
        });
      }
      assert.ok(n > 700, `${fixture} k ${k}: ${n} loaded tyres`);
      assert.ok(worst < 0.005, `${fixture} k ${k}: ${worst * 1000} mm times k - 1`);
    }
  }
});

test('drive round 97: the road drawn bigger as the car: a bump of h ahead on a level road at k h, the flat as it is; with Road unticked Bumps still works on the car', async () => {
  const k = 5, h = 0.03;
  // the replay's own moments, on a road made level in the plane through the four ground points, with a bump 3 m ahead
  const { groundPlane } = await import('../js/setups/replay.js');
  let plane = null;
  const road = (R, i) => {
    plane = groundPlane(R.replay.at(R.cols.t[i]).wheels, {});
    const on = (x, z, up = 0) => [x, plane.a * x + plane.b * z + plane.c + up, z];
    return { lines: [[on(0.8, -4), on(0.8, 2.9), on(0.8, 3, h), on(0.8, 3.1), on(0.8, 4)], [on(-0.8, -4), on(-0.8, 4)]],
      cross: [[on(0.8, 3, h), on(-0.8, 3)]], kinds: null, outer: [[on(1.55, -4), on(1.55, 3, h)], [on(-1.55, 4)]], crossOuter: [[on(1.55, 3, h), on(-1.55, 3)]] };
  };
  const p = await bumpPage({ k, road });
  const t = p.cols.t[20];
  const on = p.draw(t, { bumpsbox: true, roadbox: true }).scene.ground, off = p.draw(t, { bumpsbox: false, roadbox: true }).scene.ground;
  const fromP = q => q[1] - plane.a * q[0] - plane.b * q[2] - plane.c;
  for (const key of ['lines', 'cross', 'outer', 'crossOuter']) {
    on[key].forEach((line, i) => line.forEach((q, j) => {
      const was = off[key][i][j];
      assert.ok(Math.abs(fromP(q) - k * fromP(was)) < 1e-12, `${key} ${i} ${j}: k times as high over the plane`);
      if (Math.abs(fromP(was)) < 1e-15) q.forEach((v, r) => assert.ok(Math.abs(v - was[r]) < 1e-15, `${key} ${i} ${j}: in the plane, as it is`));
    }));
  }
  assert.ok(Math.abs(fromP(on.lines[0][2]) - k * h) < 1e-12 && Math.abs(fromP(on.cross[0][0]) - k * h) < 1e-12, 'the bump at k h');
  // Road unticked: no road, and the car drawn bigger all the same
  const noRoad = p.draw(t, { bumpsbox: true, roadbox: false }).scene, plain = p.draw(t, { bumpsbox: false, roadbox: false }).scene;
  assert.equal(noRoad.ground, null);
  assert.ok(noRoad.bumps && noRoad.bumps.ref.ground === null);
  const drawn = await carPoints(noRoad, true), was = await carPoints(plain, false);
  assert.equal(drawn.length, was.length);
  assert.ok(drawn.some((q, i) => Math.abs(q[1] - was[i][1]) > 1e-3), 'the car drawn otherwise');
});

/** layout run on stand-ins with this storage and factor: the Bumps label and its checkbox, and RP. */
function bumpsLayout(kept, bumpsK = 5) {
  const root = keeper(), RP = { bumpsK };
  const localStorage = { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v); } };
  scoped(`${src.match(/\nconst BUMPS_KEY = [^\n]*\n/)[0]}${body('layout')}`, { root, h: hListening, localStorage, RP }, 'layout()');
  const [label] = find({ kids: root.kids }, n => n.attrs?.id === 'bumpswrap');
  assert.ok(label, 'the Bumps label is built');
  const [box] = find(label, n => n.tag === 'input');
  return { label, box, RP, root };
}

test('drive round 97: a Bumps ×k checkbox right after Road, hidden outside a replay, off at first, its choice kept, a change drawn at once', () => {
  const kept = {};
  const { label, box, RP, root } = bumpsLayout(kept);
  assert.equal(label.tag, 'label');
  assert.deepEqual(label.attrs, { class: 'exag', id: 'bumpswrap', hidden: true,
    title: "Draws the road's bumps and the car's reactions bigger. The numbers stay real." });
  assert.equal(text(label), 'Bumps ×5');
  assert.deepEqual([box.attrs.type, box.attrs.id, box.attrs.checked], ['checkbox', 'bumpsbox', false], 'off by default');
  const [row] = find({ kids: root.kids }, n => n.attrs?.class === 'viewrow' && find(n, k => k.attrs?.id === 'bumpswrap').length);
  assert.deepEqual(row.kids.filter(k => k.tag === 'label').map(k => k.attrs.id ?? text(k)).slice(0, 4), ['pedalwrap', 'roadwrap', 'bumpswrap', 'weldbox']);
  // ticked: kept under its own key, the moment drawn again at the next frame (also while paused)
  box.attrs.onchange({ target: { checked: true } });
  assert.deepEqual(kept, { 'acr-car-lab-bumps': 'shown' });
  assert.equal(RP.dirty, true);
  const again = bumpsLayout(kept);
  assert.equal(again.box.attrs.checked, true, 'ticked after a reload');
  again.box.attrs.onchange({ target: { checked: false } });
  assert.equal(kept['acr-car-lab-bumps'], 'hidden');
  assert.equal(again.RP.dirty, true);
  assert.equal(bumpsLayout(kept).box.attrs.checked, false);
  for (const v of ['x', '', 'true']) assert.equal(bumpsLayout({ 'acr-car-lab-bumps': v }).box.attrs.checked, false, `'${v}': off`);
  // the label carries the factor the page draws with
  assert.equal(text(bumpsLayout({}, 7).label), 'Bumps ×7');
  // shown in a replay only, as Road; app.css lets `hidden` hide it, next to Road's rule
  const shownWith = replay => {
    const p = keepers();
    scoped(body('renderAll'), { S: { data: {}, measures: {}, replay }, $: sel => p.get(sel.slice(1)) }, 'renderAll()');
    return p.els.bumpswrap.hidden;
  };
  assert.equal(shownWith(null), true);
  assert.equal(shownWith({}), false);
  assert.deepEqual(decls('.viewctl #bumpswrap[hidden]', 'display'), ['none']);
  assert.ok(css.includes('.viewctl #roadwrap[hidden]{display:none}\n.viewctl #bumpswrap[hidden]{display:none}\n'));
  // the key is the checkbox's own; drawMoment reads the box, nothing else reads the key
  assert.equal(src.split("'bumpsbox'").length, 3, 'the checkbox and drawMoment only');
  assert.equal(src.split('BUMPS_KEY').length, 4, 'declared, read and written');
});

test('drive round 97: the factor is BUMPS_K (5), or the trial aid\'s number from 1 to 20 in its place; RP keeps it for the drawing, the label and the help', () => {
  assert.equal(constant('BUMPS_K'), '\nconst BUMPS_K = 5;\n');
  const factor = kept => scoped(`${constant('BUMPS_K')}${constant('BUMPS_K_KEY')}${body('bumpsFactor')}`,
    { localStorage: { getItem: k => kept[k] ?? null } }, 'bumpsFactor()');
  assert.equal(factor({}), 5, 'no key');
  for (const v of ['abc', '', '0', '0.5', '21', '-3', 'NaN', 'Infinity', '5x']) assert.equal(factor({ 'acr-car-lab-bumps-k': v }), 5, `'${v}'`);
  for (const [v, want] of [['1', 1], ['3', 3], ['10', 10], ['20', 20], ['2.5', 2.5]]) assert.equal(factor({ 'acr-car-lab-bumps-k': v }), want, `'${v}'`);
  // marked as a trial aid; RP reads it once, and the label, the help and the drawing all take RP's
  const at = src.indexOf("const BUMPS_K_KEY = 'acr-car-lab-bumps-k';");
  assert.match(src.slice(at - 260, at), /A trial aid, to be removed when the factor is settled/);
  assert.match(src, /\n {2}bumpsK: bumpsFactor\(\), plane: \{ a: 0, b: 0, c: 0 \} \};\n/);
  assert.equal(src.split(/bumpsFactor\(\)(?! \{)/).length, 2, 'called once');
  assert.ok(body('layout').includes("tr('Bumps ×{0}', RP.bumpsK)"));
  assert.ok(body('showHelp').includes("A steady slope is drawn as it is.', RP.bumpsK)"));
  assert.ok(body('drawMoment').includes('const k = RP.bumpsK,'));
  const code = src.replace(/\/\*[^]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.equal(code.match(/\bBUMPS_K\b/g).length, 2, 'BUMPS_K: declared, and used in bumpsFactor only');
  assert.equal(code.match(/\bBUMPS_K_KEY\b/g).length, 2, 'BUMPS_K_KEY: declared, and read in bumpsFactor only');
  assert.ok(!/Bumps ×\d|凹凸 ×\d/.test(src), 'no factor written out in a text');
  // the README names the factor of the constant, not the trial aid
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(readme.includes('**Bumps ×5**, next to\n  **Road** (off at first, the choice kept), draws bigger what differs from the flat plane under the car'));
  assert.ok(!readme.includes('bumps-k'), 'not the trial aid');
});

test('drive round 97: the help\'s line of Bumps, with the factor, in English and in Japanese', () => withTable(LANG_JA, async () => {
  const lines = (bumpsK, lang) => {
    const h = (tag, attrs, ...kids) => ({ tag, attrs, kids });
    const panel = { hidden: true, kids: [], replaceChildren(...k) { this.kids = k; } };
    const $ = sel => ({ '#simhelp': panel, '#helpbtn': { setAttribute() {} } })[sel];
    scoped(`const fitHelps = () => {};\n${body('showHelp')}`, { h, $, S: { replay: {} }, RP: { bumpsK } }, 'showHelp(true)');
    return panel.kids.map(p => p.kids.join(''));
  };
  const ja = lines(7);
  assert.ok(ja.includes('凹凸 ×7：車の下の平面からのずれを7倍に大きく描きます。路面の凹凸、各ホイールのストローク、ボディのロールとピッチです。一定の勾配はそのまま描きます。'), ja.join('\n'));
  assert.equal(i18n.tr("Draws the road's bumps and the car's reactions bigger. The numbers stay real."), '路面の凹凸と車の反応を大きく描きます。数値は実際のままです。');
  assert.equal(i18n.tr('Bumps ×{0}', 5), '凹凸 ×5');
}));
