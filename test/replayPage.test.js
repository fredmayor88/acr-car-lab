// The Setups page's replay of a recorded drive (js/setups/page.js), read as text like
// companionPage.test.js does: the page needs a browser to run, these rules do not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as i18n from '../js/i18n.js';
import { charUnits } from '../js/svg.js';
import { playKey, clickUndo, fastDoubleClick } from '../js/setups/telemetry.js';

const src = readFileSync(new URL('../js/setups/page.js', import.meta.url), 'utf8');
const tele = readFileSync(new URL('../js/setups/telemetry.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');

// page.js's functions call tr and the other helpers they take from js/i18n.js: a harness made with
// pageFunction (as new Function: the names, then the code) gets the real ones
const I18N = ['tr', 'sentences', 'withNodes', 'dateLocale', 'isWide', 'gameText'];
const pageFunction = (...args) => new Function(...I18N,
  `return function (${args.slice(0, -1).join(', ')}) {\n${args.at(-1)}\n};`)(...I18N.map(n => i18n[n]));

/** A top-level function's source, from `function name(` to its closing brace at column 0. */
function body(name) {
  const m = new RegExp(`\\n(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `function ${name} exists`);
  return src.slice(m.index, src.indexOf('\n}\n', m.index) + 2);
}

/**
 * Round 88: page.js's code as it reads in English, for the rules below that look for an approved text in the code. A
 * `tr` of one literal (no value) is that literal, and `sentences` of such `tr`s the one text they make, written as a
 * literal in single quotes. Each replacement is checked against what the real tr and sentences give in English, so it
 * is the text the page shows. Every other piece of code is left as it is.
 */
const TR_LITERAL = String.raw`tr\((?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\)`;
function shown(code) {
  const literal = text => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const english = call => {
    const text = new Function('tr', 'sentences', `return ${call};`)(i18n.tr, i18n.sentences);
    assert.equal(typeof text, 'string', call);
    return literal(text);
  };
  return code.replace(new RegExp(String.raw`\bsentences\(\s*${TR_LITERAL}(?:,\s*${TR_LITERAL})*\s*\)`, 'g'), english)
    .replace(new RegExp(String.raw`\b${TR_LITERAL}`, 'g'), english)
    // a space and a label joined (' ' + tr('G chart') after a span): the one literal they make
    .replace(/' ' \+ ('(?:[^'\\]|\\.)*')/g, (_, text) => literal(` ${new Function(`return ${text};`)()}`));
}
/** The whole page as it reads in English (shown). */
const srcShown = shown(src);
/** Round 88: the lines of the table's help panel, a drive loaded ('drive') or not ('rest'), as the page makes them. */
const readoutHelp = mode => pageFunction(`${body('readoutHelpLines')}\nreturn readoutHelpLines;`)()(mode);
/** The same, as round 87's constants held them: the first lines of each mode, and the lines both modes share. */
// fix 1 of round 98: a line can be a list of texts and { strong } parts: here as the text it shows
const helpText = item => [item].flat().map(k => (typeof k === 'string' ? k : k.strong)).join('');
// (round 102: the lines after the first are the panel's, its headings { head } left out here)
const READOUT_HELP = () => ({ rest: readoutHelp('rest').slice(0, 1).map(helpText), drive: readoutHelp('drive').slice(0, 2).map(helpText),
  common: readoutHelp('rest').slice(1).filter(k => !k.head).map(helpText) });

// round 102: the panel of values takes its words and its details' widths from panelWords (the old table's readoutWords is
// gone); these are its declarations, and what it gives, run as the page runs it
const PANEL_WORDS = () => `${['SQUASH_CH', 'STIFFNESS_WIDEST', 'SLIP_MOST'].map(n => src.match(new RegExp(`\\nconst ${n} = [^\\n]*\\n`))[0]).join('')}`
  + `let panelLook = null;\n${body('panelWords')}\n`;
const panelLook = () => pageFunction('charUnits', `${PANEL_WORDS()}return panelWords();`)(charUnits);

test('every text of the replay is the approved wording, exactly', () => {
  for (const text of [
    'Replay a drive from the game: needs the companion app connected.',
    'This companion app is too old for replays. Get the current one.',
    'Replay is not available for this car yet.',
    // round 96: the check's warning, three keys joined by sentences
    'This is most likely not the setup you drove. The replay may not be exact. Select the setup you drove in the list on the left.',
    'This is the recorded motion drawn with your edited setup, not a prediction of how the car would drive.',
    'The companion app could not hand over the drives. Try again, or restart the app.',
    'Close this drive',
    'Replay a drive',
    'Close',
  ]) assert.ok(shown(src).includes(`'${text}'`), text);
  // the ones with a value in them
  // the line of another car's drive: its fallback sentence lives with the function that builds the line
  assert.ok(tele.includes("tr('{0}: replay is not available for this car yet.', carModel)"));
  // round 88: two keys, the first with the setup's name and the tyres; round 96: the second only without the warning
  // round 92: the setup's name as shown (a default setup's in the game's words)
  assert.match(src, /const drawnWith = tr\('Drawn with the setup and tyres selected here: "\{0\}", \{1\}\.', shownName\(S\.current\), tyres\);/);
  assert.match(src, /const drawn = check \? drawnWith : sentences\(drawnWith, tr\('Select what you drove in this run\.'\)\);/);
  // the wording the owner replaced does not come back
  for (const gone of ['It fits this recording', 'the springs sit', 'no standstill to check', 'It does not fit this recording']) {
    assert.ok(!src.includes(gone), gone);
  }
  assert.doesNotMatch(src, /title: '[^']*press and lift/);
});

test('the README says the check line warns, not whether the setup fits', () => {
  // as one line of text: the paragraph is wrapped in the file
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('and a line under it warns when that is most likely not the setup that was driven (the check sees the adjuster ring, the spring rate and the anti-roll bars only)'));
  assert.ok(!readme.includes('says whether that setup fits'));
  // round 96: what the warning also says, and that it is shown whole
  assert.ok(readme.includes('The warning also says that the replay may not be exact and to select the setup that was driven in the list on the left, and it is always shown whole: where it does not fit on one line it wraps onto more.'));
});

test('a list or a load that fails shows one fixed line; the detail goes to the console', () => {
  assert.doesNotMatch(src, /RL\.error/);
  const list = shown(body('replayList'));
  assert.match(list, /RL\.state === 'failed'\) \{\s*return h\('p', \{ class: 'replayline bad' \},\s*'The companion app could not hand over the drives\. Try again, or restart the app\.'\)/);
  for (const name of ['openReplayList', 'loadDrive']) {
    const b = body(name);
    const failed = b.indexOf("'failed'");
    assert.ok(failed > 0, name);
    assert.match(b.slice(failed - 200, failed + 200), /console\.warn\([^)]*\be\)/, `${name} warns with the error`);
  }
});

test('the check line: shown only when the setup is most likely not the one driven, as a whole element', () => {
  const r = body('replayLines');
  assert.match(r, /const check = checkText\(R\.check\);/);
  // round 88: the space before it as sentences puts one (none after a wide character)
  assert.match(r, /\.\.\.\(check \? \[\.\.\.\(isWide\(drawn\.slice\(-1\)\) \? \[\] : \[' '\]\), h\('span', \{ class: 'bad' \}, check\)\] : \[\]\)/);
});

test('a setup that failed is tried again once another one was drawn', () => {
  const f = body('replayFrame');
  const clear = f.indexOf('if (RP.failed !== null && RP.failed !== key) RP.failed = null;');
  const guard = f.indexOf('if (RP.failed === key) return;');
  assert.ok(clear > 0 && guard > clear, 'cleared for another setup, before the guard');
});

test('a rebuild sets the replay, its marks and its check together, or none of them', () => {
  const b = body('rebuildReplay');
  const build = b.indexOf('buildReplay('), check = b.indexOf('checkSetup('), assign = b.indexOf('R.replay =');
  assert.ok(build > 0 && check > build && assign > check, 'all three built before any is set');
  assert.match(b, /R\.replay = replay;\s*R\.marks = mk;\s*R\.check = check;/);
});

test('the speeds, and the one a run starts at', () => {
  assert.match(src, /const REPLAY_SPEEDS = \[0\.01, 0\.02, 0\.05, 0\.1, 0\.25, 0\.5, 1\];/);
  assert.match(src, /const REPLAY_FIRST_SPEED = 0\.1;/);
  // remembered once chosen; the first speed while nothing is
  const speed = body('replaySpeed');
  assert.match(speed, /REPLAY_SPEEDS\.includes\(/);
  assert.match(speed, /REPLAY_FIRST_SPEED/);
  // the select offers exactly these
  assert.match(body('renderReplayBar'), /REPLAY_SPEEDS\.map\(/);
});

test('nothing asks the app for recordings but opening the list and loading a drive', () => {
  const asks = [...src.matchAll(/\btelemetryIndex\(/g)];
  assert.ok(asks.length >= 1);
  const list = body('openReplayList');
  const load = body('loadDrive');
  const listAt = src.indexOf(list), loadAt = src.indexOf(load);
  for (const m of asks) {
    const inList = m.index > listAt && m.index < listAt + list.length;
    const inLoad = m.index > loadAt && m.index < loadAt + load.length;
    assert.ok(inList || inLoad, `telemetryIndex( at ${m.index} is in openReplayList or loadDrive`);
  }
  for (const m of src.matchAll(/\btelemetryRecords\(/g)) {
    const inList = m.index > listAt && m.index < listAt + list.length;
    const inLoad = m.index > loadAt && m.index < loadAt + load.length;
    assert.ok(inList || inLoad, `telemetryRecords( at ${m.index} is in openReplayList or loadDrive`);
  }
  // the overviews, then the drives
  assert.match(list, /every: 100/);
  assert.match(list, /drives\(/);
  // loading: every record, a part at a time, columns per part, then one join
  assert.match(load, /every: 1\b/);
  assert.match(load, /columns\(/);
  assert.match(load, /join\(/);
  assert.match(load, /trackEvent\('setups-replay-load'\)/);
});

test('the car\'s replay switch is checked before any replay control, and the not-available line is built', () => {
  const b = shown(body('renderReplayBar'));
  const sw = b.indexOf('S.game?.replay');
  const line = b.indexOf("'Replay is not available for this car yet.'");
  const button = b.indexOf("'Replay a drive'");
  assert.ok(sw > 0 && line > sw && button > line, 'switch, then the line, then the controls');
  assert.match(b.slice(sw, button), /return;/);
  // the list and the load, and the kept run, ask for it too
  for (const name of ['openReplayList', 'loadDrive', 'restoreReplay']) assert.match(body(name), /S\.game\?\.replay/, name);
});

test('with a run loaded press and lift is off: the two loops never both request frames', () => {
  // press and lift does not start while a run is loaded
  assert.match(body('startSim'), /if \(SIM\.on \|\| !S\.measures \|\| S\.replay\) return;/);
  // the replay loop stops it first
  const start = body('startReplay');
  const stop = start.indexOf('stopSim();'), frame = start.indexOf('requestAnimationFrame(replayFrame)');
  assert.ok(stop > 0 && frame > stop, 'startReplay stops press and lift before it asks for a frame');
  const s = body('stopSim');
  assert.match(s, /SIM\.on = false;/);
  assert.match(s, /cancelAnimationFrame\(SIM\.frame\);/);
  assert.match(s, /view\.mode = 'orbit';/);
  // each loop asks for its own frames only while it is on
  assert.match(body('simFrame'), /if \(!SIM\.on\) return;/);
  assert.match(body('replayFrame'), /if \(!RP\.on\) return;/);
  assert.equal([...src.matchAll(/requestAnimationFrame\(simFrame\)/g)].length, 2);
  assert.equal([...src.matchAll(/requestAnimationFrame\(replayFrame\)/g)].length, 2);
  // renderAll starts one or the other
  assert.match(body('renderAll'), /if \(S\.replay\) startReplay\(\);\s*else startSim\(\);/);
  // Close: the replay loop stops and the run is forgotten
  const close = body('closeReplay');
  assert.match(close, /RP\.on = false;/);
  assert.match(close, /store\.remove\('replay'\)/);
});

test('the kept run comes back only on the page of the car it was driven with', () => {
  const b = body('restoreReplay');
  const get = b.indexOf("store.get('replay')");
  const same = b.indexOf('kept?.carModel !== S.game.replay.carModel');
  const use = b.indexOf('useReplay(');
  assert.ok(get > 0 && same > get && use > same, 'read, compare the car, then use');
  // kept: the columns and the drive, never the raw records
  const keep = body('keepReplay');
  assert.match(keep, /store\.put\('replay', \{ version: REPLAY_KEPT_VERSION, carModel: S\.game\.replay\.carModel, track: [^}]+, started: [^}]+, cols: [^}]+\}\)/);
});

test('a kept run of another format, or with no records, is dropped and never shown', () => {
  assert.match(src, /\nconst REPLAY_KEPT_VERSION = \d+;/);
  const b = body('restoreReplay');
  const version = b.indexOf('kept?.version !== REPLAY_KEPT_VERSION'), use = b.indexOf('useReplay(');
  assert.ok(version > 0 && use > version, 'the version is checked before the run is used');
  assert.match(b.slice(version, use), /store\.remove\('replay'\)/);
  assert.match(b, /!kept\?\.cols\?\.n/);
});

test('a held step button stops repeating when the bar is rebuilt or the run is closed', () => {
  // one repeat timer for the page, not one per button: a rebuilt bar can still stop it
  assert.match(src, /\nlet stepTimer = 0;/);
  const step = body('stepButton');
  assert.doesNotMatch(step, /let timer/);
  assert.match(step, /isConnected/);
  assert.match(body('renderReplayBar'), /stopStepRepeat\(\);/);
  assert.match(body('closeReplay'), /stopStepRepeat\(\);/);
});

test('a moment that cannot be built or drawn pauses the replay once, until the setup changes', () => {
  const f = body('replayFrame');
  assert.match(f, /if \(RP\.failed === key\) return;/);
  assert.match(f, /try \{[\s\S]*rebuildReplay\(\);[\s\S]*drawMoment\(\);[\s\S]*\} catch \(e\) \{[\s\S]*RP\.failed = key;[\s\S]*playing = false;[\s\S]*console\.warn\(/);
  // a transient failure never forgets the kept run
  assert.doesNotMatch(f, /closeReplay\(/);
  // a new run, or Close, starts again
  assert.match(body('useReplay'), /RP\.failed = null;/);
  assert.match(body('closeReplay'), /RP\.failed = null;/);
});

test('the setup check line: the three sentences when it does not fit, nothing otherwise', () => {
  const checkText = pageFunction(`${body('checkText')}; return checkText;`)();
  const off = 'This is most likely not the setup you drove. The replay may not be exact. Select the setup you drove in the list on the left.';
  for (const mm of [null, 0.5, 3, 3.4, 20.2]) assert.equal(checkText({ state: 'off', mm }), off, `off, mm ${mm}`);
  assert.equal(checkText({ state: 'fits', mm: 0.5 }), '');
  assert.equal(checkText({ state: 'unchecked', mm: null }), '');
  assert.equal(checkText(null), '');
});

test('a drive with no records is not loaded: the list is made again', () => {
  assert.match(body('loadDrive'), /const cols = join\(pieces\);\s*if \(!cols\.n\) \{[^}]*openReplayList\(\);[^}]*return;\s*\}[\s\S]*?useReplay\(\{ cols,/);
});

test('an app whose records are of another size is treated as too old', () => {
  const list = body('openReplayList');
  const size = list.indexOf('index.recordBytes !== undefined && index.recordBytes !== RECORD_BYTES');
  assert.ok(size > 0 && size < list.indexOf('every: 100'), 'checked before any records are asked for');
  assert.match(list.slice(size, list.indexOf('every: 100')), /RL\.state = 'old';/);
});

test('floating, the view leaves room for the replay row and its list on a short window', () => {
  const s = body('sizeView');
  assert.match(s, /\$\('#replaybar'\)\?\.getBoundingClientRect\(\)\.height/);
  assert.match(s, /\* 0\.75 - bar/);
  // and the row asks for it whenever its height changes
  assert.match(body('renderReplayBar'), /sizeView\(\);/);
});

/**
 * Round 89: the view's height as the page sizes it, run with stand-ins: sizeView, the least height and the bar under
 * the view (resizeBar) with its real drag, on a window of `width` × `height`. `drag(to)` drags the bar from the view's
 * present height to `to`; `load()` and `close()` load and close a drive (S.replay); `float(on, visible, bar)` pins the
 * view, with the visible part of the window that high and the replay row under the canvas that high. Round 119 fix 1:
 * `defaultHeight`, when given, stands in for the page's default (px), for a default under the least height, which no
 * window width gives any more.
 */
function viewSizing({ width = 1280, height = 900, defaultHeight } = {}) {
  const fromPage = name => src.match(new RegExp(`\\n((?:let|const) ${name} = [^\\n]*)\\n`))[1];
  const decl = name => (name === 'defaultViewHeight' && defaultHeight !== undefined ? `const defaultViewHeight = () => ${defaultHeight};` : fromPage(name));
  const make = pageFunction('$', 'h', 'document', 'window', 'innerWidth', 'innerHeight', 'S',
    `${['viewHeight', 'PHONE_MAX_WIDTH', 'PHONE_DEFAULT_FLOOR', 'defaultViewHeight', 'VIEW_MIN_HEIGHT', 'VIEW_MIN_HEIGHT_REPLAY'].map(decl).join('\n')}
${body('viewMinHeight')}${body('draggedViewHeight')}${body('sizeView')}${body('resizeBar')}
return { sizeView, resizeBar };`);
  const canvas = { style: {}, getBoundingClientRect: () => ({ height: parseFloat(canvas.style.height) }) };
  let floating = false, replaybar = 0;
  const viewer = { style: {}, classList: { contains: c => c === 'floating' && floating }, getBoundingClientRect: () => ({ height: 0 }) };
  const els = { '.viewer': viewer, '#view': canvas, '#replaybar': { getBoundingClientRect: () => ({ height: replaybar }) } };
  const listeners = {};
  const el = () => ({ addEventListener: (type, f) => { listeners[type] = f; }, removeEventListener: () => {}, setPointerCapture: () => {} });
  const win = { visualViewport: { offsetTop: 0, height } };
  const S = { replay: null };
  const page = make(sel => els[sel] ?? null, el, { body: { classList: { add: () => {}, remove: () => {} } } }, win, width, height, S);
  page.resizeBar();
  const shown = () => { page.sizeView(); return parseFloat(canvas.style.height); };
  shown();
  return {
    shown,
    drag(to) {
      const from = parseFloat(canvas.style.height);
      listeners.pointerdown({ button: 0, clientY: 1000, pointerId: 1, preventDefault: () => {} });
      listeners.pointermove({ clientY: 1000 + to - from });
      listeners.pointerup();
      return shown();
    },
    reset() { listeners.dblclick(); return shown(); },
    load() { S.replay = {}; return shown(); },
    close() { S.replay = null; return shown(); },
    float(on, visible = height, bar = 0) { floating = on; win.visualViewport.height = visible; replaybar = bar; return shown(); },
  };
}

test('drive round 89: with nothing dragged, and after a double-click on the bar, the view has its default height, drive or no drive', () => {
  const v = viewSizing({ width: 1280 }); // default: 540
  assert.equal(v.shown(), 540);
  assert.equal(v.load(), 540);
  assert.equal(v.close(), 540);
  const narrow = viewSizing({ width: 800 }); // default: 496 (round 119: 700 px is a phone's width now, see below)
  assert.equal(narrow.shown(), 496);
  assert.equal(narrow.load(), 496);
  // dragged, then double-clicked: the default again
  assert.equal(v.drag(320), 320);
  assert.equal(v.reset(), 540);
  v.load();
  assert.equal(v.drag(800), 800);
  assert.equal(v.reset(), 540);
});

test('drive round 89: the bar drags the view down to 300 px, 380 px while a drive is loaded; the dragged height comes back when the drive is closed', () => {
  // dragged to 100 px: 300 with no drive, 380 with one
  const v = viewSizing();
  assert.equal(v.drag(100), 300);
  assert.equal(v.load(), 380);
  const d = viewSizing();
  d.load();
  assert.equal(d.drag(100), 380);
  // dragged to 320 px: 320 with no drive; 380 while a drive is loaded; 320 again once it is closed
  const w = viewSizing();
  assert.equal(w.drag(320), 320);
  assert.equal(w.load(), 380);
  assert.equal(w.close(), 320);
  // dragged to 900 px: 900, drive or no drive (not floating); the upper limit, twice the window's height, stays
  const t = viewSizing({ height: 900 });
  assert.equal(t.drag(900), 900);
  assert.equal(t.load(), 900);
  assert.equal(t.drag(5000), 1800);
});

test('drive round 89: on a narrow window, where the default is lower than the least height, the view is never above the default (round 119 fix 1: no width gives such a default now, so a stand-in default of 248 px, round 89\'s at 400 px)', () => {
  const v = viewSizing({ width: 400, defaultHeight: 248 });
  assert.equal(v.shown(), 248);
  assert.equal(v.load(), 248);
  assert.equal(v.drag(100), 248);
  assert.equal(v.close(), 248);
  assert.equal(v.drag(100), 248);
  assert.equal(v.load(), 248);
});

test('drive round 119 fix 1: no window width gives a default under the least heights now (a phone 430 px at the least, wider 447 px), so the least heights are 300 px and 380 px at every width', () => {
  const decl = name => src.match(new RegExp(`\\n((?:let|const) ${name} = [^\\n]*)\\n`))[1];
  const least = pageFunction('innerWidth', 'S', `${['PHONE_MAX_WIDTH', 'PHONE_DEFAULT_FLOOR', 'defaultViewHeight', 'VIEW_MIN_HEIGHT', 'VIEW_MIN_HEIGHT_REPLAY'].map(decl).join('\n')}
${body('viewMinHeight')}return [defaultViewHeight(), viewMinHeight(), (S.replay = {}, viewMinHeight())];`);
  for (let w = 1; w <= 2000; w++) {
    const [def, none, drive] = least(w, { replay: null });
    assert.ok(def >= 380, `${w} px: the default ${def}`);
    assert.deepEqual([none, drive], [300, 380], `${w} px`);
  }
});

test('drive round 119: the default height is 1.1 times the window\'s width on a phone (at most 720 px wide; fix 1: at least 430 px; at most 540 px), 0.62 times it above, as before', () => {
  const decl = name => src.match(new RegExp(`\\n((?:let|const) ${name} = [^\\n]*)\\n`))[1];
  const at = w => pageFunction('innerWidth', `${decl('PHONE_MAX_WIDTH')}\n${decl('PHONE_DEFAULT_FLOOR')}\n${decl('defaultViewHeight')}\nreturn defaultViewHeight();`)(w);
  // a phone: the new rule (393 px: the owner's phone); fix 1: never under 430 px, where the whole car is clear
  for (const [w, want] of [[320, 430], [360, 430], [390, 430], [393, 432.3], [500, 540], [720, 540]]) {
    assert.ok(Math.abs(at(w) - want) < 1e-9, `${w} px: ${at(w)}, not ${want}`);
    assert.equal(at(w), Math.min(Math.max(w * 1.1, 430), 540), `${w} px`);
  }
  assert.match(decl('PHONE_DEFAULT_FLOOR'), /^const PHONE_DEFAULT_FLOOR = 430;/);
  // wider: the old rule, to the pixel
  for (const [w, want] of [[721, 447.02], [800, 496], [1400, 540]]) {
    assert.equal(at(w), Math.min(w * 0.62, 540), `${w} px`);
    assert.ok(Math.abs(at(w) - want) < 1e-9, `${w} px: ${at(w)}`);
  }
  // as the page sizes it (rounded to the pixel)
  for (const [w, want] of [[320, 430], [360, 430], [393, 432], [500, 540], [720, 540], [721, 447], [800, 496], [1400, 540]]) {
    assert.equal(viewSizing({ width: w }).shown(), want, `${w} px`);
  }
  // the breakpoint is the site's phone breakpoint
  assert.equal(decl('PHONE_MAX_WIDTH'), 'const PHONE_MAX_WIDTH = 720;');
  assert.ok(css.includes('@media (max-width:720px)'));
  // the least heights at 320 px: 300 and 380, both under the default (430)
  const least = replay => pageFunction('innerWidth', 'S', `${['PHONE_MAX_WIDTH', 'PHONE_DEFAULT_FLOOR', 'defaultViewHeight', 'VIEW_MIN_HEIGHT', 'VIEW_MIN_HEIGHT_REPLAY'].map(decl).join('\n')}
${body('viewMinHeight')}return viewMinHeight();`)(320, { replay });
  assert.equal(least(null), 300);
  assert.equal(least({}), 380);
});

test('drive round 119: a phone turned or a window resized across 720 px: the default follows the width at once; the dragged height and the double-click as before', () => {
  // the page's sizing with a window whose width changes (innerWidth read at each sizing)
  const decl = name => src.match(new RegExp(`\\n((?:let|const) ${name} = [^\\n]*)\\n`))[1];
  const win = { innerWidth: 393, innerHeight: 800, S: { replay: null } };
  const canvas = { style: {}, getBoundingClientRect: () => ({ height: parseFloat(canvas.style.height) }) };
  const viewer = { style: {}, classList: { contains: () => false }, getBoundingClientRect: () => ({ height: 0 }) };
  const listeners = {};
  const page = pageFunction('live', '$', 'h', 'document', 'window', `with (live) {
${['viewHeight', 'PHONE_MAX_WIDTH', 'PHONE_DEFAULT_FLOOR', 'defaultViewHeight', 'VIEW_MIN_HEIGHT', 'VIEW_MIN_HEIGHT_REPLAY'].map(decl).join('\n')}
${body('viewMinHeight')}${body('draggedViewHeight')}${body('sizeView')}${body('resizeBar')}
return { sizeView, resizeBar };
}`)(win, sel => ({ '.viewer': viewer, '#view': canvas }[sel] ?? null),
    () => ({ addEventListener: (type, f) => { listeners[type] = f; }, removeEventListener: () => {}, setPointerCapture: () => {} }),
    { body: { classList: { add: () => {}, remove: () => {} } } }, { visualViewport: { offsetTop: 0, height: 800 } });
  page.resizeBar();
  const shown = () => { page.sizeView(); return parseFloat(canvas.style.height); };
  assert.equal(shown(), 432, 'a 393 px phone, upright');
  win.innerWidth = 852; // turned: wider than 720 px
  assert.equal(shown(), 528, 'the old rule at once: 852 x 0.62');
  win.innerWidth = 393;
  assert.equal(shown(), 432, 'upright again');
  win.innerWidth = 320;
  assert.equal(shown(), 430, 'a 320 px phone: 430 (fix 1), not 352');
  win.innerWidth = 393;
  assert.equal(shown(), 432);
  // dragged on the phone: kept across the turn; a double-click: the phone's default again
  listeners.pointerdown({ button: 0, clientY: 1000, pointerId: 1, preventDefault: () => {} });
  listeners.pointermove({ clientY: 1000 + 500 - 432 });
  listeners.pointerup();
  assert.equal(shown(), 500, 'dragged to 500');
  win.innerWidth = 852;
  assert.equal(shown(), 500, 'kept when turned');
  win.innerWidth = 393;
  listeners.dblclick();
  assert.equal(shown(), 432, 'double-click: the phone\'s default');
});

test('drive round 89: floating on a short window, the cap of the visible part still wins over the least height', () => {
  // visible part 400 px high, replay row 60 px: the cap is 400 * 0.75 - 60 = 240
  const v = viewSizing({ width: 1280, height: 900 });
  assert.equal(v.float(true, 400, 60), 240);
  assert.equal(v.load(), 240);
  assert.equal(v.drag(900), 240);
  assert.equal(v.float(false), 900);
  // not under 120 however short the window
  assert.equal(v.float(true, 100, 60), 120);
  // and with room enough, the least height as without floating
  const w = viewSizing();
  w.drag(100);
  assert.equal(w.float(true, 900, 60), 300);
  assert.equal(w.load(), 380);
});

test('drive round 89: the view is sized again when a drive is loaded and when it is closed (through renderAll and the replay row)', () => {
  // the least height reads whether a drive is loaded from S.replay, as renderAll and renderReplayBar do
  assert.match(body('viewMinHeight'), /S\.replay \? VIEW_MIN_HEIGHT_REPLAY : VIEW_MIN_HEIGHT/);
  for (const f of ['useReplay', 'closeReplay']) assert.match(body(f), /\n {2}renderAll\(\);\n\}$/, `${f} ends with renderAll`);
  assert.match(body('renderAll'), /renderReplayBar\(\);/);
  // the replay row sizes the view at its end, a drive loaded or not
  assert.match(body('renderReplayBar'), /\n {2}sizeView\(\); \/\/ the panel's height changed with the row\n\}$/);
});

test('Close lets go of the run, its trace included', () => {
  assert.match(body('closeReplay'), /RP\.trace = null;/);
});

test('the replay is rebuilt for a changed setup only once the value stops changing', () => {
  const f = body('replayFrame');
  assert.match(f, /now - RP\.changedAt < 300/);
  assert.match(f, /rebuildReplay\(\);/);
  const key = body('replayKey');
  for (const k of ['AdjusterRing', 'SpringStiffness', 'Toe', 'TyrePressure', 'ARBStiffness', 'S.compound']) assert.ok(key.includes(k), k);
});

test('drive round 68: the setup check gets each axle\'s anti-roll bar rate, from the same source as the simulation', () => {
  const g = body('replayGiven');
  assert.match(g, /setup\[w\] = \{ ring: a\.ring, k: a\.k, rod: rodOf\(w\), arb: setupFor\(w\)\.arb \};/);
  assert.match(body('setupFor'), /arb: v\[`Axles\.\$\{A\}\.ARBStiffness`\] \?\? S\.game\.arb\?\.\[w\] \?\? 0,/);
});

test('drive round 2: the controls row is back, reverse, play, forward; the three titles exactly', () => {
  const b = shown(body('renderReplayBar'));
  const at = id => b.indexOf(`'${id}'`);
  assert.ok(at('replay-back') > 0 && at('replay-rev') > at('replay-back') && at('replay-play') > at('replay-rev') && at('replay-fwd') > at('replay-play'),
    'back, reverse, play, forward');
  assert.ok(src.includes("'Play backwards (Shift+Space)'"));
  assert.ok(src.includes("'Play (Space)'"));
  assert.ok(src.includes("'Pause (Space)'"));
  // the button of the direction being played shows the pause, the other its arrow
  assert.match(body('updateReplayControls'), /R\.dir/);
});

test('drive round 2: the loop moves the time with playStep, and the direction starts forward', () => {
  assert.match(body('replayFrame'), /playStep\(/);
  assert.match(src, /import \{[^}]*playStep[^}]*\} from '\.\/telemetry\.js'/);
  assert.match(body('useReplay'), /dir: 1/);
  assert.doesNotMatch(body('keepReplay'), /dir/);
});

test('drive round 2: Space and Shift+Space act through playKey with the set direction, and the one tracked call', () => {
  const k = body('replayKeys');
  assert.match(k, /const key = playKey\(R\.playing, e\.shiftKey, R\.dir\);/);
  // the same path the buttons use, with the direction playKey says
  assert.match(k, /togglePlay\(key\.dir\)/);
  assert.match(src, /import \{[^}]*playKey[^}]*\} from '\.\/telemetry\.js'/);
  assert.equal([...src.matchAll(/trackEvent\('setups-replay-play'\)/g)].length, 1);
  assert.equal([...src.matchAll(/trackEvent\(/g)].length, 21, "round 99: and the suspension chart's tab");
});

test('drive round 7: the five titles of the two play buttons, and the direction set is pressed', () => {
  for (const t of ['Play (Space)', 'Play backwards (Space)', 'Pause (Space)', 'Play backwards (Shift+Space)', 'Play (Shift+Space)']) {
    assert.ok(src.includes(`'${t}'`), t);
  }
  const u = body('updateReplayControls');
  // the button of the set direction: Space; the other: Shift+Space (round 88: the labels are looked up once, in playLabels)
  const labels = shown(body('playLabels'));
  assert.match(labels, /\['replay-rev', -1, '◀', 'Play backwards \(Space\)', 'Play backwards \(Shift\+Space\)'\]/);
  assert.match(labels, /\['replay-play', 1, '▶', 'Play \(Space\)', 'Play \(Shift\+Space\)'\]/);
  assert.match(u, /for \(const \[id, dir, arrow, play, other\] of words\.buttons\)/);
  // aria-pressed follows R.dir, set only when it changed
  assert.match(u, /const set = R\.dir === dir;/);
  assert.match(u, /String\(set\)/);
  assert.match(u, /getAttribute\('aria-pressed'\) !== /);
  assert.match(u, /setAttribute\('aria-pressed'/);
  // the pressed look of the page's other push buttons, in the bar too
  assert.match(css, /\.replaybar \.pushbtn\[aria-pressed="true"\][^{]*\{[^}]*color:var\(--accent-text\);[^}]*border-color:var\(--accent\);[^}]*background:var\(--accent-wash\)/);
});

test('drive round 2: the help of the timeline, its four lines and its label exactly', () => {
  for (const text of [
    'The timeline is the whole drive, from start to end. The vertical line is the time shown now.',
    'Grey shape: how far the suspension is pressed in, for the wheel that is pressed in the most. Higher means further in.',
    'Along the top: a wheel is in the air.',
    'Along the bottom: a wheel is on its bump stop, with the setup selected here.',
    'What the timeline shows',
  ]) assert.ok(shown(src).includes(`'${text}'`), text);
  const b = shown(body('renderReplayBar'));
  assert.match(b, /id: 'replay-helpbtn'/);
  assert.match(b, /'aria-controls': 'replay-help'/);
  assert.match(b, /id: 'replay-help'/);
  assert.match(b, /RP\.help/);
  // closed by default, closed with the run
  assert.match(src, /help: false/);
  assert.match(body('closeReplay'), /RP\.help = false;/);
  assert.match(body('useReplay'), /RP\.help = false;/);
  // the swatches take the marks' own colours, as the timeline does
  assert.match(src, /class: 'swatch air'/);
  assert.match(src, /class: 'swatch bump'/);
  const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');
  assert.match(css, /\.swatch\.air\{[^}]*var\(--accent\)/);
  assert.match(css, /\.swatch\.bump\{[^}]*var\(--warn\)/);
});

test('drive round 2: gear, speed and revs in the view', () => {
  const l = shown(body('layout'));
  assert.match(l, /id: 'replaydash'/);
  assert.match(l, /id: 'replaydash'[^)]*hidden: true|hidden: true[^)]*id: 'replaydash'/);
  const f = body('renderAll');
  assert.match(f, /\$\('#replaydash'\)\.hidden = !S\.replay;/); // hidden without a run
  const d = body('drawMoment');
  assert.match(d, /gearText\(/);
  assert.match(d, /speedKmh/);
  assert.match(d, /rpms/);
  assert.match(d, /moment\.index|mo\.index/);
  assert.match(src, /import \{[^}]*gearText[^}]*\} from '\.\/telemetry\.js'/);
  assert.match(d, /\.textContent !== /);
});

// ------------------------------------------------------------------ drive round 3

test('drive round 3: the map of the driven line, top right under the view buttons, drawn with the moment', () => {
  const l = shown(body('layout'));
  assert.ok(shown(src).includes("'aria-label': 'Map of the driven line around the car'"));
  assert.match(l, /h\('canvas', \{ class: 'replaymap', id: 'replaymap', role: 'img', 'aria-label': 'Map of the driven line around the car' \}\)/);
  // in the first .viewctl, after its row of buttons
  const top = l.slice(l.indexOf("h('div', { class: 'viewctl' }"), l.indexOf("class: 'viewctl viewopts'"));
  assert.ok(top.indexOf("id: 'replaymap'") > top.indexOf("class: 'viewrow'"), 'under the buttons');
  assert.doesNotMatch(top, /replaydash/);
  // drawn from mapAround, at the record of the moment, with the scale of the brief
  assert.match(src, /\nconst MAP_RADIUS_M = 80;/);
  const d = body('drawMoment');
  assert.match(d, /mapAround\(R\.cols, mo\.index, frame, \{ radius: RP\.mapRadius \}\)/);
  assert.match(d, /drawMap\(\)/);
  const m = body('drawMap');
  assert.match(m, /devicePixelRatio/);
  assert.match(m, /RP\.mapRadius/);
  for (const v of ['--fg-strong', '--muted-text', '--accent']) assert.ok(m.includes(`'${v}'`), v);
  assert.ok(m.indexOf('behind') < m.indexOf('ahead'), 'the driven part first');
  // shown only with a run, redrawn with the theme, no pointer events
  assert.match(body('renderAll'), /\$\('#replaymapbox'\)\.hidden = !S\.replay;/);
  assert.match(l, /onThemeChange\(\(\) => \{[^}]*drawMap\(\);[^}]*\}\)/);
  assert.match(css, /\.replaymap\{[^}]*pointer-events:none/);
  assert.match(css, /\.replaymapbox\{[^}]*width:150px;height:150px/);
  // on a narrow view, where the readout would reach under it: the bottom left corner
  assert.ok(css.includes('.viewstage{container-type:inline-size}'));
  assert.ok(css.includes('.replaymapbox{position:absolute;bottom:0;right:calc(100cqw - 172px)}'));
  assert.match(src, /import \{[^}]*mapAround[^}]*\} from '\.\/telemetry\.js'/);
});

test('drive round 3: gear, speed and revs bottom right above the options, the warnings above them', () => {
  const l = shown(body('layout'));
  const opts = l.slice(l.indexOf("class: 'viewctl viewopts'"), l.indexOf("id: 'viewempty'"));
  const warn = opts.indexOf("id: 'warnbox'"), dash = opts.indexOf("id: 'replaydash'"), row = opts.indexOf("class: 'viewrow'");
  assert.ok(warn > 0 && dash > warn && row > dash, 'warnings, then the dash, then the row of options, in one column');
  // the warning box is in the column's flow, not placed by a guess of the row's height
  assert.match(css, /\.viewopts \.warnbox\{position:static\}/);
  // the column itself takes no pointer events (the view stays draggable beside the boxes), its rows do
  assert.match(css, /\.viewctl\{[^}]*pointer-events:none/);
  assert.match(css, /\.viewctl \.viewrow\{pointer-events:auto\}/);
});

test('drive round 3: the wheel zooms the timeline; the page does not scroll', () => {
  const b = shown(body('renderReplayBar'));
  assert.match(b, /timeline\.addEventListener\('wheel', timelineWheel, \{ passive: false \}\);/);
  const w = body('timelineWheel');
  const prevent = w.indexOf('e.preventDefault();');
  assert.ok(prevent > 0, 'preventDefault');
  assert.ok(!/return/.test(w.slice(0, prevent)), 'before any return');
  assert.match(w, /zoomSpan\(/);
  assert.match(w, /1\.25 \*\*/);
  assert.match(w, /panSpan\(/);
  assert.match(w, /e\.shiftKey/);
  assert.match(w, /deltaX/);
  // the visible span is used to seek and to draw, and follows the time
  for (const name of ['seekTo', 'drawTimeline']) assert.match(body(name), /RP\.zoom/, name);
  assert.match(body('updateReplayControls'), /RP\.zoom = followSpan\(RP\.zoom, R\.time\)/);
  // the trace is kept per visible span and width; its height scale is the whole drive's
  const draw = body('drawTimeline');
  assert.match(draw, /RP\.trace\.from !== from \|\| RP\.trace\.to !== to/);
  assert.match(draw, /\{ lo, hi \} = RP\.peaks/);
  // zoomed in: the strip along the bottom, and the bottom row of marks just above it
  assert.match(draw, /const strip = RP\.zoom \? 2 : 0;/);
  assert.match(draw, /H - 5 - strip/);
  assert.match(draw, /col\('--fg'\)/);
  // a new run, a restored one and Close start at the whole drive
  assert.match(src, /zoom: null/);
  for (const name of ['useReplay', 'closeReplay']) assert.match(body(name), /RP\.zoom = null;/, name);
  assert.match(src, /import \{[^}]*zoomSpan[^}]*\} from '\.\/telemetry\.js'/);
});

test('drive round 3: the timeline\'s title, label and the help\'s fifth line exactly', () => {
  // round 88: each sentence its own key; the label's line break is the code's only
  assert.ok(shown(src).includes("title: 'Click or drag to set the time. Scroll to zoom.'"));
  assert.ok(shown(src).replace(/tabindex: 0,\s*/, 'tabindex: 0, ').includes("'aria-label': 'Timeline. Click or drag to set the time. Scroll to zoom.'"));
  const b = shown(body('renderReplayBar'));
  const help = b.slice(b.indexOf("id: 'replay-help'"));
  assert.ok(help.includes("h('p', {}, 'Scroll over the timeline to zoom in and out. Shift and scroll moves it, and so does a drag with the right mouse button.')"));
  assert.ok(help.indexOf('Along the bottom') >= 0 && help.indexOf('Scroll over the timeline') > help.indexOf('Along the bottom'), 'the fifth line');
});

test('drive round 3: the trace of a span, per pixel column, is the largest compression of its records', () => {
  const fns = ['atOrBefore', 'countBelow', 'tracePeaks', 'traceColumns'].map(body).join('\n');
  const { tracePeaks, traceColumns } = new Function(`const TRACE_BLOCK = 32;\n${fns}\nreturn { tracePeaks, traceColumns };`)();
  // 5000 records 3 ms apart, travel that wanders
  const n = 5000, t = Float64Array.from({ length: n }, (_, i) => i * 0.003);
  const cols = { n, t, suspensionTravel: Float32Array.from({ length: n * 4 }, (_, k) => Math.sin(k * 0.37) * 0.03 + Math.sin(k * 0.011) * 0.05) };
  const peaks = tracePeaks(cols);
  const each = i => Math.max(...[0, 1, 2, 3].map(w => cols.suspensionTravel[i * 4 + w]));
  for (const [from, to, w] of [[0, t[n - 1], 300], [2.5, 4.1, 300], [7, 8, 777], [10, 10.2, 300]]) {
    const peak = traceColumns(peaks, t, from, to, w);
    // column p: the records from from + p x (to - from) / w on, up to the next column's (the last: up to to)
    const want = new Float32Array(w).fill(-Infinity), at = p => from + p * (to - from) / w;
    for (let i = 0; i < n; i++) {
      for (let p = 0; p < w; p++) if (t[i] >= at(p) && (p === w - 1 ? t[i] <= to : t[i] < at(p + 1))) want[p] = Math.max(want[p], each(i));
    }
    for (let p = 0; p < w; p++) {
      if (want[p] === -Infinity) want[p] = p ? want[p - 1] : each(Math.max(0, Math.ceil(from / 0.003) - 1));
      assert.ok(Math.abs(peak[p] - want[p]) < 1e-6, `${from}-${to}, column ${p}: ${peak[p]} is not ${want[p]}`);
    }
  }
  // the height scale: the whole drive's
  let lo = Infinity, hi = -Infinity;
  for (const v of cols.suspensionTravel) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert.ok(Math.abs(peaks.lo - lo) < 1e-9 && Math.abs(peaks.hi - hi) < 1e-9);
});

test('drive round 5: the direction of travel to the view; the slide angle is at the arrow, not in the box', () => {
  const d = body('drawMoment');
  assert.match(d, /const frame = levelFrame\(R\.cols, mo\.index\), motion = travel\(R\.cols, mo\.index, frame\);/);
  assert.match(d, /view\.set\(\{[^;]*travel: motion[,} ][^;]*\}\);/); // [^;]: the call has { states } inside since round 6
  assert.match(src, /import \{[^}]*\btravel\b[^}]*\} from '\.\/telemetry\.js'/);
  // motion is { dir, angle }: the view gets both, and draws the angle
  const tel = readFileSync(new URL('../js/setups/telemetry.js', import.meta.url), 'utf8');
  assert.match(tel, /return \{ dir: \[x \/ l, 0, z \/ l\], angle: /);
  // no Slide row in the box any more
  const l = shown(body('layout'));
  const dash = l.slice(l.indexOf("id: 'replaydash'"), l.indexOf("class: 'viewrow'", l.indexOf("id: 'replaydash'")));
  assert.doesNotMatch(dash, /Slide|slide/);
  assert.doesNotMatch(d, /'slide'/);
  assert.match(d, /\.textContent !== /);
});

test('drive round 6: the ground lines take the marks\' states, built and set with the replay', () => {
  const b = body('rebuildReplay');
  const states = b.indexOf('wheelStates('), assign = b.indexOf('R.replay =');
  assert.ok(states > 0 && assign > states, 'built before any is set');
  assert.match(b, /const states = wheelStates\(R\.cols, mk\);/);
  assert.match(b, /R\.replay = replay;\s*R\.marks = mk;\s*R\.check = check;\s*R\.states = states;/);
  assert.match(src, /import \{[^}]*wheelStates[^}]*\} from '\.\/telemetry\.js'/);
  // round 94: with the ground beside the tracks too
  // (round 94: while Road is ticked)
  assert.match(body('drawMoment'), /const road = document\.getElementById\('roadbox'\)\?\.checked \? ground\(R\.cols, mo\.index, \{ states: R\.states, beside: GROUND_BESIDE_M \}\) : null;/);
  assert.match(body('drawMoment'), /view\.set\(\{[^;]*ground: road, /);
  // the help line: round 84c moved it from the timeline's help to the 3D view's, as its own sentence, directly after the
  // tracks line it colours
  const r = shown(body('renderReplayBar'));
  assert.ok(!src.includes('The ground lines under the car have the same colours at those places.'), 'the old line is gone');
  const sh = shown(body('showHelp'));
  const tracks = "h('p', {}, 'The lines in front of the car are the tracks of the front wheels. The lines behind the car are the tracks of the rear wheels.'),";
  const line = "h('p', {}, 'A track is blue where its wheel is in the air, and red where the wheel is on its bump stop. The timeline marks the same places.'),";
  // round 94: the line of the ground beside the tracks comes between them
  const beside = "h('p', {}, 'The fainter lines beside the tracks continue the ground 0.75 m to each side, with the slope under each wheel.'),";
  assert.ok(sh.includes(tracks + '\n      ' + beside + '\n      ' + line), 'after the tracks line and the line of the ground beside them');
  assert.equal(srcShown.split(line).length, 2, 'once');
  assert.ok(!r.includes('A track is blue'), 'not in the timeline\'s help');
  // its two colours are the timeline's marks' and the view's: --accent in the air, --warn on the bump stop
  assert.match(body('drawTimeline'), /col\(m\.kind === 'air' \? '--accent' : '--warn'\)/);
  const v3 = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  assert.match(v3, /air: col\('--accent'\), bump: col\('--warn'\)/);
});

// ------------------------------------------------------------------ drive round 7: g values and the g-g chart

test('drive round 7: the g of the moment, from gAt at the moment\'s record (round 104: on the G chart, not in the gear box)', () => {
  const l = shown(body('layout'));
  // round 104: the gear box ends with Revs
  assert.match(l, /\[\['gear', 'Gear'\], \['speed', 'Speed'\], \['revs', 'Revs'\]\]\.map/);
  const d = body('drawMoment');
  assert.match(d, /gAt\(R\.cols, mo\.index\)/);
  assert.match(d, /const latNow = latText\(g\.lat\), longNow = longText\(g\.long\);/);
  // lateral: two decimals and the side, a plain 0.00 under 0.005; longitudinal: signed, no sign for zero
  // round 88: latText looks its words up only when its value changed, in latLast (pageFunction)
  const text = pageFunction('signed', `${body('longText')}
${src.match(/\nconst latLast = [^\n]*\n/)[0]}${body('latText')}
return { longText, latText };`)(
    (x, d = 0) => { const r = Number(x.toFixed(d)); return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(d)}`; });
  assert.equal(text.longText(0.35), '+0.35');
  assert.equal(text.longText(-0.9), '−0.90');
  assert.equal(text.longText(0.0004), '0.00');
  assert.equal(text.longText(-0.0004), '0.00');
  assert.equal(text.latText(0.64), '0.64 L');
  assert.equal(text.latText(-0.64), '0.64 R');
  assert.equal(text.latText(0.004), '0.00');
  assert.equal(text.latText(-0.004), '0.00');
  assert.match(src, /import \{[^}]*\bgAt\b[^}]*\} from '\.\/telemetry\.js'/);
  assert.match(d, /\.textContent !== /);
});

test('drive round 7: the chart box is built in layout with its exact titles and labels, hidden at first', () => {
  const l = shown(body('layout'));
  assert.ok(srcShown.includes("'G-G chart of the part of the drive played so far'"));
  assert.ok(srcShown.includes("'Make the chart bigger'"));
  assert.ok(srcShown.includes("'Make the chart smaller'"));
  assert.match(l, /h\('div', \{ class: 'replayggbox', id: 'replayggbox', hidden: true \}/);
  assert.match(l, /id: 'ggwhole'[^]*'Whole drive'/);
  assert.match(l, /id: 'ggsize'/);
  // round 101: no title (the tooltip shows the value under the mouse), its label stays
  assert.match(l, /h\('canvas', \{ class: 'replaygg', id: 'replaygg', role: 'img',\s*'aria-label': 'G-G chart of the part of the drive played so far' \}\)/);
  // header first (checkbox left, button right), the canvas under it; the box is in the stage, not in the column that lets the pointer through
  assert.ok(l.indexOf("id: 'ggwhole'") < l.indexOf("id: 'ggsize'") && l.indexOf("id: 'ggsize'") < l.indexOf("id: 'replaygg'"));
  assert.ok(l.indexOf("id: 'replayggbox'") < l.indexOf("class: 'viewctl viewopts'"));
  assert.match(l, /\$\('#replaygg'\)\.addEventListener\('dblclick', clearGG\);/);
  assert.match(l, /onThemeChange\(\(\) => \{[^}]*drawGG\(\);[^}]*\}\)/);
  const size = shown(body('setGGSize'));
  assert.match(size, /'Make the chart bigger'/);

  assert.match(size, /'Make the chart smaller'/);
  assert.match(size, /'−'/);
  assert.match(size, /GG_SIZE_KEY/);
  // 150 and 300 px, the big one held to the view's width, above the options row, beside the map when narrow
  assert.match(css, /\.replaygg\{[^}]*width:150px;aspect-ratio:1/);
  assert.match(css, /\.replayggbox\.big \.replaygg\{width:min\(300px, max\(150px, calc\(100cqw - 180px\)\)\)\}/);
  // round 42: both chart boxes stand together; round 60: in one column, its bottom where the view's ? was (10 px up)
  assert.match(css, /\.replayboxes\{[^}]*left:10px;bottom:10px/);
  assert.match(css, /\.replayggbox\[hidden\]\{display:none\}/);
  assert.match(css, /@container \(max-width:800px\)\{[^@]*\.replayboxes\{left:170px\}/);
});

test('drive round 7, round 60: the G chart opens from its tab (no checkbox now), shown with a run, remembered', () => {
  const l = shown(body('layout'));
  const opts = l.slice(l.indexOf("class: 'viewctl viewopts'"), l.indexOf("id: 'viewempty'"));
  assert.ok(!opts.includes("'G chart'") && !src.includes("id: 'ggwrap'") && !src.includes("id: 'ggbox'"), 'round 60: the checkbox is gone');
  assert.match(l, /id: 'ggtab'[^]*h\('span', \{ class: 'sign' \}, '▸'\), ' G chart'/);
  for (const k of ['GG_KEY = \'acr-car-lab-ggchart\'', 'GG_WHOLE_KEY = \'acr-car-lab-ggwhole\'', 'GG_SIZE_KEY = \'acr-car-lab-ggsize\'']) {
    assert.ok(src.includes(`const ${k};`), k);
  }
  assert.match(body('setChartOpen'), /localStorage\.setItem\(key, open \? 'shown' : 'hidden'\);/);
  assert.match(l, /localStorage\.setItem\(GG_WHOLE_KEY/);
  // round 99: open when kept 'shown', for every chart of CHARTS, the G chart's under GG_KEY
  assert.match(src, /gg: \['ggtab', 'ggstrip', GG_KEY, \(\) => drawGG\(\)\]/);
  assert.match(src, /const CHART_OPEN = Object\.fromEntries\(Object\.entries\(CHARTS\)\.map\(\(\[name, \[, , key\]\]\) => \[name, localStorage\.getItem\(key\) === 'shown'\]\)\);/);
  assert.match(l, /checked: localStorage\.getItem\(GG_WHOLE_KEY\) !== 'hidden'/);
  const r = body('renderAll');
  assert.match(r, /showCharts\(\);/);
  assert.match(body('showCharts'), /\$\('#replayggbox'\)\.hidden = !\(on && CHART_OPEN\.gg\);/);
  assert.doesNotMatch(css, /#ggwrap/);
});

test('drive round 7: drawMoment marks the pieces shown with ggSpan, drawn or not; a double-click, Close and a new run clear', () => {
  const d = body('drawMoment');
  assert.match(d, /ggSpan\(/);
  assert.ok(d.indexOf('ggSpan(') < d.indexOf('drawGG()'), 'marked, then drawn');
  for (const f of ['ggSpan', 'ggPoints', 'ggScale']) assert.ok(new RegExp(String.raw`import \{[^}]*\b${f}\b[^}]*\} from '\./telemetry\.js'`).test(src), f);
  assert.match(body('clearGG'), /\.seen\.fill\(0\)/);
  assert.match(body('useReplay'), /RP\.gg = null;/);
  assert.match(body('closeReplay'), /RP\.gg = null;/);
  assert.match(src, /\bgg: null\b/);
  // the scale follows the drive, worked out once with the run's state
  assert.match(body('ggState'), /ggScale\(/);
  // the dots live on offscreen canvases; the frame draws them and the dot for now, never every piece
  const g = body('drawGG');
  assert.equal([...g.matchAll(/drawImage\(/g)].length, 2, 'cloud and gathered dots');
  assert.match(g, /gAt\(/);
  for (const v of ['--accent', '--muted-text', '--line', '--fg-strong']) assert.ok(g.includes(`'${v}'`), v);
  assert.match(g, /devicePixelRatio/);
  assert.match(g, /stale/);
  assert.match(g, /\.checked/); // the cloud only when Whole drive is ticked
  assert.doesNotMatch(src.slice(src.indexOf('function drawGG'), src.indexOf('function drawGG') + 4000), /for \(let p = 0; p < [^)]*\.n\b[^)]*\) \{\s*if \(g\.seen/);
});

test('review: no line of the replay\'s own help is muted, and the README words are plain', () => {
  assert.match(css, /#replay-help p:last-child\{color:var\(--fg\)\}/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('around the car top right (bottom left on a narrow view;'));
  assert.ok(readme.includes('with Shift to move it left and right, or drag it with the right mouse button;'));
  assert.ok(!readme.includes('move along'));
});

test('drive round 8: ggXY goes through ggClamp; the help ends with the line about clearing the chart', () => {
  assert.match(src, /const ggXY = [^]*?ggClamp\(lat, long, edge\)/);
  assert.match(src, /import \{[^}]*\bggClamp\b[^}]*\} from '\.\/telemetry\.js'/);
  const b = shown(body('renderReplayBar'));
  const help = b.slice(b.indexOf("id: 'replay-help'"));
  const scroll = help.indexOf("'Scroll over the timeline to zoom in and out. Shift and scroll moves it, and so does a drag with the right mouse button.'");
  // round 26: the G chart and map lines moved to their own panels; the scrolling line is the last again, seven lines in all
  assert.ok(scroll > 0);
  for (const gone of ['Double-click the G chart', 'Map colours:', 'Click the line on the map']) assert.ok(!help.includes(gone), gone);
  assert.ok(!help.slice(scroll + 10).includes("h('p'"), 'the last line');
  assert.equal([...help.matchAll(/h\('p', \{\}/g)].length, 6, 'six lines in all (round 27 added the tracks line, round 51 the slides line, round 52 the pedals line; round 84c moved the ground lines, pedals and tracks lines to the 3D view\'s help)');
  // only the last line has a colour rule, and it is the normal one, so the scrolling line is normal too
  assert.match(css, /#replay-help p:last-child\{color:var\(--fg\)\}/);
  assert.doesNotMatch(css, /#replay-help p:(?!last-child)[^{]*\{[^}]*muted/);
});

test('drive round 8: the README says how to clear the chart', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('(open **G chart** at the left for a chart of the g over the part played so far; double-click it to clear)'));
  assert.ok(!readme.includes('tick **G chart**') && !readme.includes('tick **Sideways chart**'), 'round 60: no checkbox to tick');
});

test('drive round 9: the replay\'s keys hang on the document, ask keyForReplay, and touch only their own keys', () => {
  assert.match(src, /document\.addEventListener\('keydown', replayKeys\);/);
  assert.match(src, /document\.addEventListener\('keyup', replayKeyUp\);/);
  assert.doesNotMatch(src, /onkeydown: replayKeys|onkeyup: replayKeyUp/);
  assert.match(src, /import \{[^}]*\bkeyForReplay\b[^}]*\} from '\.\/telemetry\.js'/);
  const k = body('replayKeys');
  assert.match(k, /keyForReplay\(\{/);
  assert.match(k, /closest\?\.\('\.replayctl'\)/);
  assert.match(k, /e\.defaultPrevented/);
  // no run, or a key that is not its own: returns before anything is prevented or asked
  const guard = k.indexOf('if (!R'), first = k.indexOf('preventDefault()');
  assert.ok(guard > 0 && first > guard, 'returns without a run first');
  assert.ok(k.indexOf("e.key === ' '") > 0 && k.indexOf("e.key === 'ArrowLeft'") > 0);
  assert.ok(k.indexOf('keyForReplay(') < first, 'the rule is asked before anything is prevented');
  // Space taken on press: its release is the replay's too, and only then
  assert.match(k, /spaceTaken = true/);
  const up = body('replayKeyUp');
  assert.match(up, /if \(e\.key !== ' ' \|\| !spaceTaken\) return;/);
  assert.match(up, /spaceTaken = false;\s*e\.preventDefault\(\);/);
});

test('drive round 9: the README does not say the keys need the focus on the controls', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(!readme.includes('while the controls have focus'));
  assert.ok(readme.includes('Keys anywhere on the page, except in a field or on a control reached with Tab: Space pauses'));
});

test('drive round 9 fix: the page tracks whether the focus was last moved with Tab, and passes it as byKeyboard', () => {
  assert.doesNotMatch(src, /focus-visible/);
  assert.match(src, /\nlet focusByKeyboard = false;/);
  assert.match(src, /document\.addEventListener\('pointerdown', \(\) => \{ focusByKeyboard = false; \}, true\);/);
  assert.match(src, /document\.addEventListener\('keydown', e => \{ if \(e\.key === 'Tab'\) focusByKeyboard = true; \}, true\);/);
  assert.match(body('replayKeys'), /byKeyboard: focusByKeyboard/);
  assert.doesNotMatch(body('replayKeys'), /focusVisible/);
});

test('drive round 10: the g the rows show is handed to the view as accel, from the one gAt call', () => {
  const d = body('drawMoment');
  assert.equal([...d.matchAll(/gAt\(/g)].length, 1);
  assert.match(d, /view\.set\(\{[^;]*accel: g[ ,}]/);
});

test('drive round 10: the recorded brake goes to the view, and --brake is in every theme block that has --warn', () => {
  assert.match(body('drawMoment'), /view\.set\(\{[^;]*brake: R\.cols\.brake\[mo\.index\]/);
  const warn = [...css.matchAll(/--warn:#[0-9A-Fa-f]{6};/g)].length;
  const brake = [...css.matchAll(/--brake:#[0-9A-Fa-f]{6};/g)].length;
  assert.ok(warn >= 3 && brake === warn, `${brake} --brake for ${warn} --warn`);
  assert.ok(css.includes('--brake:#D0321F;') && css.includes('--brake:#FF4A36;'));
  // each --brake sits in the same block as a --warn
  for (const block of css.split('}')) if (block.includes('--warn:#')) assert.ok(block.includes('--brake:#'), block.slice(0, 60));
});

test('drive round 10: the map is in a box with a Colours checkbox; red where the car slows down, green where it speeds up', () => {
  const l = shown(body('layout'));
  assert.match(l, /h\('div', \{ class: 'replaymapbox', id: 'replaymapbox', hidden: true \},\s*h\('canvas', \{ class: 'replaymap', id: 'replaymap'/);
  assert.match(l, /h\('label', \{ class: 'mapcolwrap', id: 'mapcolwrap', title: 'Red: the car slows down\. Green: it speeds up\.' \},\s*h\('input', \{ type: 'checkbox', id: 'mapcol'[^]*'Colours'\)/);
  assert.ok(src.includes("const MAPCOL_KEY = 'acr-car-lab-mapcolours';"));
  assert.match(l, /checked: localStorage\.getItem\(MAPCOL_KEY\) !== '0'/);
  assert.match(l, /localStorage\.setItem\(MAPCOL_KEY, e\.target\.checked \? '1' : '0'\)/);
  const m = body('drawMap');
  assert.ok(m.includes("'--brake'") && m.includes("'--ok'"));
  assert.match(m, /getElementById\('mapcol'\)\?\.checked/);
  assert.match(m, /RP\.map\[`\$\{part\}Kinds`\]/); // behindKinds, aheadKinds
  assert.match(m, /globalAlpha = [^;]*0\.55/);
  assert.doesNotMatch(m, /forEach\([^\n]*stroke\(\)/);
  assert.doesNotMatch(m, /for \([^\n]*\) [^\n]*stroke\(\)/);
  assert.match(css, /\.replaymapbox\[hidden\]\{display:none\}/);
  assert.match(css, /\.mapcolwrap\{[^}]*font-size:11px[^}]*background:var\(--surface\)/);
});

test('drive round 10: the README names the g arrow, the brake lights and the map colours', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  for (const phrase of ['a second arrow for the g on the car', 'red brake lights on the rear of the body', 'red where the car slows down and green where it speeds up, and unticking **Colours** on the map turns that off']) {
    assert.ok(readme.includes(phrase), phrase);
  }
});

test('drive round 11: the details\' spring column is named Spring (round 64; was Spring force), and Spring holds is nowhere', () => {
  // round 102: the heads are panelWords', and the details' head row is built from them after the names column's empty head
  assert.ok(body('detailCells').includes("h('thead', {}, h('tr', {}, h('th', {}, ''), ...look.heads.map(t => h('th', {}, t))))"));
  assert.deepEqual(panelLook().heads, ['Spring', 'Stiffness', 'Tyre: load, squash', 'Stops', 'Spin / lock']);
  assert.equal(panelLook().folded, 'Suspension', 'the collapsed bar\'s word');
  assert.ok(!src.includes("'Spring force'"), 'the old head is gone');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(!src.includes('Spring holds') && !readme.includes('Spring holds'));
  for (const f of ['js/setups/view3d.js', 'js/setups/telemetry.js', 'js/setups/replay.js']) {
    assert.ok(!readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').includes('Spring holds'), f);
  }
});

test('drive round 12: --gforce is in every theme block that has --brake; the README names the g number and the Colours wording is plain', () => {
  const brake = [...css.matchAll(/--brake:#[0-9A-Fa-f]{6};/g)].length;
  assert.ok(brake >= 3 && [...css.matchAll(/--gforce:#[0-9A-Fa-f]{6};/g)].length === brake);
  assert.ok(css.includes('--gforce:#9A7400;') && css.includes('--gforce:#F2C230;'));
  for (const block of css.split('}')) if (block.includes('--brake:#')) assert.ok(block.includes('--gforce:#'), block.slice(0, 60));
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('and unticking **Colours** on the map turns that off'));
  assert.ok(!readme.includes('box on the map'));
  assert.ok(readme.includes('a second arrow for the g on the car, with its size at the tip'));
});

test('drive round 14: the scroll wheel zooms the map, caught on the stage before the 3D view sees it', () => {
  assert.ok(src.includes("const MAPRADIUS_KEY = 'acr-car-lab-mapradius';"));
  assert.match(src, /mapRadius: storedMapRadius\(\)/);
  assert.match(body('storedMapRadius'), /MAPRADIUS_KEY/);
  assert.match(body('storedMapRadius'), /mapZoom\(/);
  assert.match(body('layout'), /\$\('\.viewstage'\)\.addEventListener\('wheel', mapWheel, \{ passive: false, capture: true \}\);/);
  const w = body('mapWheel');
  const guardRun = w.indexOf('!S.replay'), rect = w.indexOf('getBoundingClientRect()'), prevent = w.indexOf('e.preventDefault()'), stop = w.indexOf('e.stopPropagation()');
  assert.ok(guardRun > 0 && rect > guardRun && prevent > rect && stop > rect, 'run and rectangle are checked before anything is prevented');
  assert.match(w, /replaymapbox/);
  assert.match(w, /mapZoom\(RP\.mapRadius, e\.deltaY, e\.deltaMode, mapReach\(S\.replay\.cols\)\)/);
  // stored and redrawn only when the radius changed
  const changed = w.indexOf('!== RP.mapRadius') > 0 ? w.indexOf('!== RP.mapRadius') : w.indexOf('=== RP.mapRadius');
  assert.ok(changed > w.indexOf('e.stopPropagation()'), 'checked after the event is taken');
  assert.ok(w.indexOf('localStorage.setItem(MAPRADIUS_KEY') > changed && w.indexOf('RP.dirty = true') > changed, 'stored and redrawn after the check');
  // the canvas keeps letting the pointer through
  assert.match(css, /\.replaymap\{[^}]*pointer-events:none/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('scroll over it to zoom it, drag with the right mouse button to move it, double-click an empty place to put the car back in the middle; its line is red where'));
});

test('drive round 21: drawMoment hands each wheel\'s turn to the view; the view draws spokes in the rim circle\'s colour', () => {
  const d = body('drawMoment');
  assert.match(d, /wheelTurns\(R\.cols\)/);
  assert.match(d, /view\.set\(\{[^;]*spin[,: }]/);
  assert.match(src, /import \{[^}]*\bwheelTurns\b[^}]*\} from '\.\/telemetry\.js'/);
  assert.match(src, /import \{[^}]*\bWHEELS\b[^}]*\} from '\.\/replay\.js'/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes("The wheels turn with each wheel's own recorded speed, so a spinning or a locked wheel shows."));
});

test('drive round 22: the - and + keys step the speed through one function the select shares', () => {
  const k = body('replayKeys');
  for (const key of ["'-'", "'_'", "'+'", "'='"]) assert.ok(k.includes(key), key);
  assert.match(k, /speedStep\(REPLAY_SPEEDS, R\.speed, /);
  assert.ok(k.indexOf('keyForReplay(') < k.indexOf('speedStep('), 'the check comes before the step');
  assert.ok(k.indexOf('keyForReplay(') < k.indexOf('e.preventDefault()'));
  const set = body('setReplaySpeed');
  assert.match(set, /R\.speed = /);
  assert.match(set, /localStorage\.setItem\(SPEED_KEY/);
  assert.match(set, /getElementById\('replay-speed'\)/);
  assert.match(body('renderReplayBar'), /onchange: e => setReplaySpeed\(Number\(e\.target\.value\)\)/);
  assert.match(k, /setReplaySpeed\(/);
  assert.ok(srcShown.includes("title: 'Speed (- slower, + faster)'"));
  assert.ok(srcShown.includes("'aria-label': 'Speed'"));
  assert.match(src, /import \{[^}]*\bspeedStep\b[^}]*\} from '\.\/telemetry\.js'/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('Left and Right step, with Shift 0.1 s, - and + make it slower and faster.'));
});

test('drive round 23: a click on the map\'s line jumps there, with a snap point', () => {
  assert.match(src, /const MAP_SNAP_PX = 12;/);
  assert.match(src, /import \{[^}]*\bmapPick\b[^}]*\} from '\.\/telemetry\.js'/);
  const stage = src.slice(src.indexOf("$('.viewstage').addEventListener('wheel'"));
  assert.match(stage, /\$\('\.viewstage'\)\.addEventListener\('pointermove', mapPointerMove, \{ capture: true \}\)/);
  assert.match(stage, /\$\('\.viewstage'\)\.addEventListener\('pointerdown', mapPointerDown, \{ capture: true \}\)/);
  assert.match(stage, /\$\('\.viewstage'\)\.addEventListener\('pointerleave', mapPointerLeave\)/);
  const down = body('mapPointerDown');
  const checks = Math.max(down.indexOf('e.button'), down.indexOf('RP.mapSnap'), down.indexOf('pointInMap(e)'));
  assert.ok(down.indexOf('e.button') >= 0 && down.indexOf('S.replay') >= 0 && down.indexOf('RP.mapSnap') >= 0 && down.indexOf('pointInMap(e)') >= 0);
  assert.ok(down.indexOf('e.preventDefault()') > checks, 'prevent only after the checks');
  assert.ok(down.indexOf('e.stopPropagation()') > checks, 'stop only after the checks');
  assert.match(down, /RP\.mapSnap\.time/);
  assert.match(down, /R\.cols\.t\[0\]/);
  assert.match(down, /R\.cols\.t\[R\.cols\.n - 1\]/);
  assert.match(down, /RP\.dirty = true/);
  assert.match(down, /updateReplayControls\(\)/);
  assert.doesNotMatch(down, /R\.playing\s*=|togglePlay|pause/, 'playing is not touched');
  const move = body('mapPointerMove');
  assert.doesNotMatch(move, /stopPropagation|preventDefault/);
  assert.match(move, /e\.buttons === 0/);
  assert.match(move, /pointInMap\(e\)/);
  const inside = body('pointInMap');
  assert.match(inside, /replaymapbox/);
  assert.match(inside, /mapcolwrap/);
  assert.match(body('mapPointerLeave'), /RP\.mapPointer = null/);
  const draw = body('drawMap');
  assert.match(draw, /mapPick\(R\.cols, RP\.map, [^)]*MAP_SNAP_PX \/ scale\)/);
  assert.match(draw, /RP\.mapSnap = null/);
  const snapAt = draw.indexOf('if (RP.mapSnap) {'), carAt = draw.indexOf('ctx.moveTo(cx, cy - 11)');
  assert.ok(snapAt > 0 && carAt > snapAt);
  assert.match(draw.slice(snapAt, carAt), /ctx\.arc\([^\n]*\);[^]*fillStyle = col\('--accent'\)/, 'the snap point is the accent');
  assert.match(draw.slice(carAt - 80, carAt), /fillStyle = col\('--accent'\)/, 'and so is the triangle of the car');
  assert.match(draw, /style\.cursor = /);
  assert.ok(draw.indexOf('mapPick(') < draw.indexOf('ctx.moveTo(cx, cy - 11)'), 'the car triangle is drawn after the snap');
  assert.match(body('closeReplay'), /RP\.mapSnap = null/);
  assert.match(body('closeReplay'), /RP\.mapPointer = null/);
  assert.match(css, /\.replaymap\{[^}]*pointer-events:none/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('A click on the line jumps there'));
});

test('drive round 24: buttons that jump 1 second back and forward, without touching the playing', () => {
  assert.match(src, /const REPLAY_SKIP_S = 1;/);
  const bar = shown(body('renderReplayBar'));
  const row = bar.slice(bar.indexOf("h('div', { class: 'replayctl' }"));
  const at = id => row.indexOf(`'${id}'`);
  assert.ok(at('replay-skipback') > 0 && at('replay-skipback') < at('replay-back'), 'first in the row');
  assert.ok(at('replay-skipfwd') > at('replay-fwd') && at('replay-skipfwd') < row.indexOf('speed,'), 'after the forward step, before the speed');
  assert.ok(row.includes('`−${REPLAY_SKIP_S} s`') && row.includes('`+${REPLAY_SKIP_S} s`'));
  assert.ok(row.includes("'Back 1 second (Ctrl+Left arrow)'") && row.includes("'Forward 1 second (Ctrl+Right arrow)'"));
  assert.match(row, /skipButton\(-REPLAY_SKIP_S, `−\$\{REPLAY_SKIP_S\} s`, 'replay-skipback', 'Back 1 second \(Ctrl\+Left arrow\)'\)/);
  assert.match(row, /skipButton\(REPLAY_SKIP_S, `\+\$\{REPLAY_SKIP_S\} s`, 'replay-skipfwd', 'Forward 1 second \(Ctrl\+Right arrow\)'\)/);
  const skip = body('skipBy');
  assert.doesNotMatch(skip, /playing/);
  assert.match(skip, /R\.time = Math\.max\(R\.cols\.t\[0\], Math\.min\(R\.cols\.t\[R\.cols\.n - 1\], R\.time \+ dt\)\);/);
  assert.match(skip, /RP\.dirty = true/);
  assert.match(skip, /updateReplayControls\(\)/);
  assert.match(body('skipButton'), /skipBy\(dt\)/);
  assert.match(body('jumpBy'), /R\.playing = false/, 'the arrow keys still pause');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('-1 s and +1 s buttons jump 1 second'));
});

test('drive round 63: Ctrl+Left and Ctrl+Right skip 1 second, through the same skipBy as the buttons', () => {
  const k = body('replayKeys');
  assert.match(k, /const skip = arrow && e\.ctrlKey && !e\.shiftKey;/, 'Shift excluded');
  assert.match(k, /keyForReplay\(\{[^}]*\bskip\b[^}]*\}\)/, 'the fact is handed to the rule');
  assert.ok(k.indexOf('keyForReplay(') < k.indexOf('skipBy('), 'the rule is asked before the skip');
  assert.ok(k.indexOf('keyForReplay(') < k.indexOf('e.preventDefault()'), 'and before preventDefault');
  assert.match(k, /if \(skip\) skipBy\(dir \* REPLAY_SKIP_S\);/);
  assert.ok(k.indexOf('skipBy(') < k.indexOf('jumpBy('), 'the skip comes before the Shift step');
  assert.doesNotMatch(k, /e\.repeat[^;]*skip|skip[^;]*e\.repeat/, 'held, the key repeats');
  const doc = src.slice(src.indexOf('The replay\'s keys, from anywhere'), src.indexOf('function replayKeys('));
  assert.ok(doc.includes('Ctrl+Left and Ctrl+Right'), 'the comment names the pair');
  assert.ok(src.includes("'Back 1 second (Ctrl+Left arrow)'") && src.includes("'Forward 1 second (Ctrl+Right arrow)'"));
  assert.match(srcShown, /skipButton\(-REPLAY_SKIP_S, `−\$\{REPLAY_SKIP_S\} s`, 'replay-skipback', 'Back 1 second \(Ctrl\+Left arrow\)'\)/);
  assert.match(srcShown, /skipButton\(REPLAY_SKIP_S, `\+\$\{REPLAY_SKIP_S\} s`, 'replay-skipfwd', 'Forward 1 second \(Ctrl\+Right arrow\)'\)/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('The -1 s and +1 s buttons jump 1 second back and forward, and so do Ctrl+Left and Ctrl+Right.'));
});

test('drive round 95: the skip buttons\' labels, titles, Japanese and README all name REPLAY_SKIP_S', () => {
  // the labels are made from the constant; the titles are whole keys (a sentence is never built from parts), so this
  // holds them to it: a change of the constant alone fails here until every text that names it follows
  const n = Number(src.match(/^const REPLAY_SKIP_S = (\d+(?:\.\d+)?);/m)[1]);
  const seconds = `${n} second${n === 1 ? '' : 's'}`;
  const row = shown(body('renderReplayBar'));
  const back = `Back ${seconds} (Ctrl+Left arrow)`, fwd = `Forward ${seconds} (Ctrl+Right arrow)`;
  assert.ok(row.includes(`skipButton(-REPLAY_SKIP_S, \`−\${REPLAY_SKIP_S} s\`, 'replay-skipback', '${back}')`), back);
  assert.ok(row.includes(`skipButton(REPLAY_SKIP_S, \`+\${REPLAY_SKIP_S} s\`, 'replay-skipfwd', '${fwd}')`), fwd);
  const ja = JSON.parse(readFileSync(new URL('../lang/ja.json', import.meta.url), 'utf8'));
  assert.deepEqual([ja[back], ja[fwd]], [`${n}秒戻る（Ctrl+←）`, `${n}秒進む（Ctrl+→）`]);
  const es = JSON.parse(readFileSync(new URL('../lang/es.json', import.meta.url), 'utf8'));
  const segundos = `${n} segundo${n === 1 ? '' : 's'}`;
  assert.deepEqual([es[back], es[fwd]], [`Atrás ${segundos} (Ctrl+flecha izquierda)`, `Adelante ${segundos} (Ctrl+flecha derecha)`]);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes(`The -${n} s and +${n} s buttons jump ${seconds} back and forward, and so do Ctrl+Left and Ctrl+Right.`));
  assert.match(body('replayKeys'), /if \(skip\) skipBy\(dir \* REPLAY_SKIP_S\);/, 'the keys follow the constant');
});

test('drive round 25: a drag with the right button moves the zoomed timeline', () => {
  assert.match(src, /import \{[^}]*\bdragSpan\b[^}]*\} from '\.\/telemetry\.js'/);
  const bar = shown(body('renderReplayBar'));
  const from = bar.indexOf("const timeline = h('canvas'");
  const tl = bar.slice(from, bar.indexOf('bar.replaceChildren(', from));
  const down = tl.slice(tl.indexOf("addEventListener('pointerdown'"), tl.indexOf("addEventListener('pointermove'"));
  assert.match(down, /e\.button === 2/);
  assert.match(down, /RP\.tlDrag = \{[^}]*x: e\.clientX[^}]*span: RP\.zoom/);
  assert.match(down, /setPointerCapture/);
  assert.match(down, /e\.button !== 0/);
  const right = down.slice(down.indexOf('e.button === 2'), down.indexOf('e.button !== 0'));
  assert.doesNotMatch(right, /seekTo/, 'the right button sets no time');
  assert.match(down, /seekTo\(e\)/, 'the left button still seeks');
  const move = tl.slice(tl.indexOf("addEventListener('pointermove'"), tl.indexOf("addEventListener('wheel'"));
  const drag = move.indexOf('dragSpan(RP.tlDrag.span, e.clientX - RP.tlDrag.x');
  assert.ok(drag > 0 && move.indexOf('seekTo(e)') > drag, 'dragSpan during the right drag, seekTo only otherwise');
  assert.match(move, /RP\.tlDrag[^]*?else[^]*?seekTo\(e\)/);
  assert.match(move, /drawTimeline\(\)/);
  assert.match(tl, /for \(const ev of \['pointerup', 'pointercancel', 'lostpointercapture'\]\) timeline\.addEventListener\(ev, endTimelineDrag\)/);
  assert.match(body('endTimelineDrag'), /RP\.tlDrag = null/);
  assert.match(tl, /addEventListener\('contextmenu', e => e\.preventDefault\(\)\)/);
  assert.match(src, /style\.cursor = 'grabbing'/);
  const upd = body('updateReplayControls');
  assert.match(upd, /if \(!RP\.tlDrag\) RP\.zoom = followSpan\(/);
  assert.match(upd, /RP\.followed = R\.time/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('with Shift to move it left and right, or drag it with the right mouse button;'));
});

test('drive round 26: the map and the G chart have their own help panels', () => {
  const layoutSrc = shown(body('layout'));
  // the timeline's help lost the three lines (see the round-8 rule, adapted)
  const gg = layoutSrc.slice(layoutSrc.indexOf("id: 'replayggbox'"), layoutSrc.indexOf("id: 'replayslidebox'"));
  const bar = gg.slice(gg.indexOf("class: 'ggbar'"), gg.indexOf("h('canvas', { class: 'replaygg'"));
  assert.ok(bar.indexOf("id: 'gg-helpbtn'") > 0 && bar.indexOf("id: 'gg-helpbtn'") < bar.indexOf("id: 'ggsize'"), 'before the size button, in the bar');
  assert.ok(bar.includes("'aria-controls': 'gg-help'") && bar.includes("'aria-label': 'What the G chart shows'") && bar.includes("'aria-expanded': 'false'"));
  const ggPanel = gg.slice(gg.indexOf("id: 'gg-help'"));
  assert.match(ggPanel, /^id: 'gg-help', hidden: true/);
  assert.equal([...ggPanel.matchAll(/h\('p', \{\}/g)].length, 2); // round 84c follow-up 1: the axes' line first
  assert.ok(ggPanel.includes("h('p', {}, 'Double-click the G chart to clear the part you have played.')"));
  // round 99: up to the suspension chart's tab, which stands under the map in its column
  const mapSrc = layoutSrc.slice(layoutSrc.indexOf("id: 'replaymapbox'"), layoutSrc.indexOf("id: 'susptab'"));
  assert.ok(mapSrc.includes("id: 'map-helpbtn'") && mapSrc.includes("id: 'map-help'"));
  assert.ok(mapSrc.includes("'aria-controls': 'map-help'") && mapSrc.includes("'aria-label': 'What the map shows'") && mapSrc.includes("'aria-expanded': 'false'"));
  const mapPanel = mapSrc.slice(mapSrc.indexOf("id: 'map-help'"));
  assert.equal([...mapPanel.matchAll(/h\('p', \{\}/g)].length, 7); // round 31: a fifth line, round 43: a sixth, round 84c follow-up 1: the Slides line
  const m1 = mapPanel.indexOf("'Map colours: red where the car slows down, green where it speeds up.'");
  const m1b = mapPanel.indexOf("'Orange edge on the line: the best slides of the drive, 7 at most. The stronger the colour, the higher that slide\\'s score.'");
  assert.ok(m1b > m1 && m1b < mapPanel.indexOf("'Click the line"), 'round 43: the slides line straight after the colours line');
  const m2 = mapPanel.indexOf("'Click the line on the map to jump to that place.'");
  const m3 = mapPanel.indexOf("'Scroll over the map to zoom in and out.'");
  const m4 = mapPanel.indexOf("'Drag with the right mouse button to move the map.'");
  const m5 = mapPanel.indexOf("'Double-click an empty place on the map to put the car back in the middle.'");
  assert.ok(m1 > 0 && m2 > m1 && m3 > m2 && m4 > m3 && m5 > m4, 'five lines in order, the double-click line last');
  // the map's pointer rules leave out the button as they do the Colours label
  const pm = body('pointInMap');
  assert.match(pm, /map-helpbtn/);
  assert.match(pm, /mapcolwrap/);
  // toggles, and closing or loading a drive closes both
  assert.match(body('toggleBoxHelp'), /aria-expanded/);
  const shut = body('closeBoxHelps');
  for (const id of ['gg-help', 'map-help', 'gg-helpbtn', 'map-helpbtn', 'slide-help', 'slide-helpbtn', 'susp-help', 'susp-helpbtn']) assert.ok(shut.includes(id), id);
  assert.match(shut, /hidden = true/);
  assert.match(shut, /'aria-expanded', 'false'/);
  assert.match(body('closeReplay'), /closeBoxHelps\(\)/);
  assert.match(body('useReplay'), /closeBoxHelps\(\)/);
  // css
  assert.match(css, /#map-helpbtn\{[^}]*pointer-events:auto/);
  assert.match(css, /\.replaymap\{[^}]*pointer-events:none/);
  assert.match(css, /\.boxhelp\{[^}]*position:absolute/);
  assert.match(css, /\.boxhelp p:last-child\{[^}]*margin:0/);
  assert.doesNotMatch(css, /\.boxhelp p[^{]*\{[^}]*muted/);
  assert.ok(!layoutSrc.includes("class: 'simhelp', id: 'gg-help'") && !layoutSrc.includes("class: 'simhelp', id: 'map-help'"), 'not .simhelp, whose last line is muted');
  assert.match(css, /\.minihelp\{[^}]*width:18px/);
  assert.match(css, /\.minihelp\[aria-expanded="true"\]/);
  assert.match(css, /\.minihelp:focus-visible/);
});

test('drive round 25 fix: the drag guard, the cursor reset, the clean-ups and the seek branch are pinned', () => {
  const bar = shown(body('renderReplayBar'));
  const from = bar.indexOf("const timeline = h('canvas'");
  const tl = bar.slice(from, bar.indexOf('bar.replaceChildren(', from));
  const down = tl.slice(tl.indexOf("addEventListener('pointerdown'"), tl.indexOf("addEventListener('pointermove'"));
  const stale = down.indexOf('if (RP.tlDrag && !RP.tlDrag.el.isConnected) RP.tlDrag = null;');
  const guard = down.indexOf('if (RP.tlDrag) return;');
  assert.ok(stale > 0 && guard > stale, 'a drag left on a canvas that is gone is dropped before the guard');
  assert.ok(down.indexOf('e.button === 2') > guard, 'the guard comes first');
  const move = tl.slice(tl.indexOf("addEventListener('pointermove'"), tl.indexOf("addEventListener('wheel'"));
  const other = move.indexOf('} else if (timeline.hasPointerCapture(e.pointerId)) seekTo(e);');
  assert.ok(other > move.indexOf('dragSpan('), 'seekTo only in the else branch');
  assert.equal(move.split('seekTo(').length, 2, 'seekTo once');
  assert.match(body('endTimelineDrag'), /RP\.tlDrag\.el\.style\.cursor = '';\s*RP\.tlDrag = null;/);
  assert.match(body('closeReplay'), /RP\.tlDrag = null;/);
  assert.match(body('updateReplayControls'), /if \(RP\.tlDrag && !RP\.tlDrag\.el\.isConnected\) RP\.tlDrag = null;/);
});

test('drive round 26 fix: the map\'s help button gets the .minihelp look past `.viewctl button`', () => {
  // `.viewctl button` (specificity 0,1,1) sets the map button's font, padding and radius; `.minihelp` alone (0,1,0) loses to it
  assert.match(css, /\.viewctl button\{[^}]*padding:4px 8px/);
  const look = css.match(/\.minihelp,\.viewctl \.minihelp\{([^}]*)\}/);
  assert.ok(look, 'a rule at least as specific as .viewctl button');
  assert.match(look[1], /width:18px/);
  assert.match(look[1], /height:18px/);
  assert.match(look[1], /border-radius:50%/);
  assert.match(look[1], /padding:0/);
  assert.match(look[1], /font:600 11px/);
  assert.match(look[1], /color:var\(--accent-text\)/);
  assert.match(look[1], /border:1px solid var\(--accent-edge\)/);
  const open = css.match(/\.minihelp\[aria-expanded="true"\],\.viewctl \.minihelp\[aria-expanded="true"\]\{([^}]*)\}/);
  assert.ok(open, 'open look as specific');
  assert.match(open[1], /background:var\(--accent-wash\)/);
  assert.ok(css.indexOf('.viewctl .minihelp[aria-expanded') > css.indexOf('.minihelp,.viewctl .minihelp{'), 'open after closed');
});

test('drive round 27: the help says whose tracks the ground lines are', () => {
  const b = shown(body('renderReplayBar'));
  const help = b.slice(b.indexOf("id: 'replay-help'"));
  const tracks = "h('p', {}, 'The lines in front of the car are the tracks of the front wheels. The lines behind the car are the tracks of the rear wheels.'),";
  const scroll = "h('p', {}, 'Scroll over the timeline";
  // round 84c: the tracks line is the 3D view's, the first of its replay lines; follow-up 1: those come before the
  // anti-roll bar's line, directly after the line of the dot to grab (left out in a replay)
  const sh = shown(body('showHelp'));
  const grab = "...(S.replay ? [] : [h('p', {}, 'Grab a dot over a wheel, or anywhere on the dashed centre line, and drag to move the suspension.')]),";
  assert.ok(sh.includes(grab + '\n    // a drive loaded: what the view draws of it (ground lines, the two arrows), before the anti-roll bar\'s\n'
    + '    // line, which stays last in both modes (the panel\'s last line is the muted one)\n    ...(S.replay ? [\n      ' + tracks), 'the first line of a replay, after the grab line');
  assert.equal(srcShown.split(tracks).length, 2, 'once');
  assert.ok(!help.includes(tracks), 'not in the timeline\'s help');
  assert.equal([...help.matchAll(/h\('p', \{\}/g)].length, 6);
  assert.ok(!help.slice(help.indexOf(scroll) + 10).includes("h('p'"), 'the scrolling line is still the last');
});

test('drive round 30: a drag with the right button moves the map', () => {
  assert.match(src, /import \{[^}]*\bmapPan\b[^}]*\} from '\.\/telemetry\.js'/);
  assert.match(src, /mapPan: \{ x: 0, y: 0 \}, mapDrag: null/);
  const draw = body('drawMap');
  const sc = draw.indexOf('const scale = Math.min(W, H) / 2 / RP.mapRadius;');
  const cc = draw.indexOf('const cx = W / 2 - RP.mapPan.x * scale, cy = H / 2 + RP.mapPan.y * scale;');
  assert.ok(sc > 0 && cc > sc, 'cx, cy from the pan, after the scale');
  assert.ok(draw.includes("view.style.cursor = RP.mapDrag ? 'grabbing' : RP.mapSnap ? 'pointer' : '';"), 'the draw does not undo the grabbing cursor');
  // the press
  const down = body('mapDragDown');
  const branch = down.match(/if \(e\.button === 2 && R\?\.replay && pointInMap\(e\)\) \{([^]*?)\n  \}/);
  assert.ok(branch, 'right button, a drive, over the map');
  assert.match(branch[1], /e\.preventDefault\(\)/);
  assert.match(branch[1], /e\.stopPropagation\(\)/);
  assert.match(branch[1], /e\.currentTarget\.setPointerCapture\(e\.pointerId\)/);
  assert.match(branch[1], /RP\.mapDrag = \{ id: e\.pointerId, x: e\.clientX, y: e\.clientY, pan: RP\.mapPan \}/);
  assert.match(branch[1], /setMapDragCursor\(true\)/);
  assert.ok(!/preventDefault|stopPropagation/.test(down.replace(branch[0], '')), 'nothing is stopped outside that branch');
  assert.doesNotMatch(down, /if \(RP\.mapDrag\)[^\n]*return/, 'a stale drag blocks nothing');
  assert.match(src, /\$\('\.viewstage'\)\.addEventListener\('pointerdown', mapDragDown, \{ capture: true \}\)/);
  // the move
  const move = body('mapPointerMove');
  const held = move.match(/if \(RP\.mapDrag && e\.pointerId === RP\.mapDrag\.id\) \{([^]*?)\n  \}/);
  assert.ok(held, 'only while a drag is held, and for its pointer');
  assert.match(held[1], /RP\.mapPan = mapPan\(RP\.mapDrag\.pan, e\.clientX - RP\.mapDrag\.x, e\.clientY - RP\.mapDrag\.y, Math\.min\(c\.clientWidth, c\.clientHeight\) \/ 2 \/ RP\.mapRadius, RP\.mapRadius\)/);
  assert.match(held[1], /RP\.dirty = true/);
  assert.match(held[1], /e\.buttons === 0/, 'a drag whose release was missed ends at the next move');
  assert.equal(move.split('mapPan(').length, 2, 'mapPan once');
  // the end
  assert.match(src, /for \(const ev of \['pointerup', 'pointercancel', 'lostpointercapture'\]\) \$\('\.viewstage'\)\.addEventListener\(ev, endMapDrag\)/);
  const end = body('endMapDrag');
  assert.match(end, /e\.pointerId !== RP\.mapDrag\.id/);
  assert.match(end, /RP\.mapDrag = null/);
  assert.match(end, /setMapDragCursor\(false\)/);
  assert.ok(end.indexOf('RP.mapDrag = null') < end.indexOf('setMapDragCursor(false)'));
  // zoom keeps the pan inside, close and load reset
  assert.match(body('mapWheel'), /RP\.mapRadius = radius;\s*RP\.mapPan = mapPan\(RP\.mapPan, 0, 0, 1, radius\)/);
  for (const name of ['closeReplay', 'useReplay']) {
    assert.match(body(name), /RP\.mapPan = \{ x: 0, y: 0 \};/, name);
    assert.match(body(name), /RP\.mapDrag = null;/, name);
    assert.match(body(name), /setMapDragCursor\(false\);/, `${name} resets the drag cursor`);
  }
  assert.match(css, /\.replaymap\{[^}]*pointer-events:none/);
});

test('drive round 30 fix: the grabbing cursor is set on the element that holds the pointer, and on the view', () => {
  const set = body('setMapDragCursor');
  assert.match(set, /document\.querySelector\('\.viewstage'\)/, 'the stage holds the capture');
  assert.match(set, /document\.getElementById\('view'\)/, 'and the view under it keeps it too');
  assert.match(set, /style\.cursor = on \? 'grabbing' : ''/);
  assert.doesNotMatch(body('drawMap'), /viewstage/, 'drawMap leaves the stage alone');
});

test('drive round 31: a double-click on an empty place of the map centres the car again', () => {
  assert.match(src, /\$\('\.viewstage'\)\.addEventListener\('dblclick', mapDoubleClick, \{ capture: true \}\)/);
  const dbl = body('mapDoubleClick');
  const branch = dbl.match(/if \(R\?\.replay && pointInMap\(e\) && !RP\.mapSnap\) \{([^]*?)\n  \}/);
  assert.ok(branch, 'a drive, over the map, off the line');
  assert.match(branch[1], /RP\.mapPan = \{ x: 0, y: 0 \};/);
  assert.match(branch[1], /RP\.dirty = true;/);
  assert.match(branch[1], /e\.preventDefault\(\);/);
  assert.match(branch[1], /e\.stopPropagation\(\);/);
  assert.ok(!/preventDefault|stopPropagation|RP\.mapPan|RP\.dirty/.test(dbl.replace(branch[0], '')), 'nothing outside that branch');
});

test('drive round 32: the panel of values says when the setup is not the one driven, and greys what depends on it', () => {
  // round 96: the warning's three sentences, each written once (in checkText), so every place shows the same three
  for (const s of ['This is most likely not the setup you drove.', 'The replay may not be exact.', 'Select the setup you drove in the list on the left.']) {
    assert.equal(src.split(s).length, 2, `written once: ${s}`);
    assert.ok(body('checkText').includes(`tr('${s}')`), `in checkText: ${s}`);
  }
  // round 102: drawReadout, on every car
  const b = body('drawReadout');
  assert.match(b, /const warn = S\.replay \? checkText\(S\.replay\.check\) : '';/);
  assert.match(b, /box\.classList\.toggle\('offsetup', Boolean\(warn\)\);/);
  // open: the line over the row of the two panels, only when the text is not empty
  assert.ok(b.includes("box.replaceChildren(...(warn ? [h('p', { class: 'readwarn bad' }, warn)] : []), parts.row);"), 'the line before the panels');
  assert.ok(b.indexOf('const warn') < b.indexOf('box.replaceChildren('));
  // css
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]).filter(([sel]) => sel.includes('.offsetup'));
  const grey = rules.filter(([, body]) => body.includes('var(--muted-text)') && body.includes('opacity:.55'));
  const names = grey.flatMap(([sel]) => sel.split(',').map(s => s.trim()));
  // the details' value cells: Spring, Stiffness, Tyre, Stops, Spin / lock (round 105 fix 4)
  for (const n of [2, 3, 4, 5, 6]) assert.ok(names.includes(`.readout.offsetup .simtable td:nth-child(${n})`), `cell ${n}`);
  assert.ok(names.includes('.readout.offsetup .arbline'));
  assert.ok(!rules.some(([sel]) => /nth-child\(1\)|thead|\bth\b|\.readwarn/.test(sel)), 'the names, the head and the warning stay');
  // round 66: the tyre column is greyed through the same rule (one rule with these declarations), and `in the air` loses its accent
  assert.equal(grey.length, 1, 'one grey rule, no second rule with the same declarations');
  const air = rules.find(([sel]) => /\.air\b/.test(sel));
  assert.ok(air, 'a rule under .offsetup for .air');
  assert.match(air[0], /^\.readout\.offsetup \.simtable \.air$/); // 0,4,0 against .simtable .air 0,2,0
  assert.match(air[1], /color:var\(--muted-text\)/);
  assert.doesNotMatch(air[1], /opacity/, 'the cell is greyed already');
  const stop = rules.find(([sel]) => sel.includes('td.onstop'));
  assert.ok(stop, 'a stop cell rule under .offsetup');
  assert.match(stop[0], /^\.readout\.offsetup \.simtable td\.onstop$/); // 0,4,1 against .simtable td.onstop 0,2,1
  assert.match(stop[1], /font-weight:400/);
  assert.match(stop[1], /color:var\(--muted-text\)/);
  // round 98: the main panel's drawing greyed as well
  assert.match(css, /\.readout\.offsetup \.readsvg\{opacity:\.55;filter:grayscale\(1\)\}/);
  // round 60: no margin; open, the line is 24 px high under its text (see the round 35 test)
  assert.match(css, /\.readout \.readwarn\{[^}]*margin:0[;}]/);
  assert.doesNotMatch(css.match(/\.readout \.readwarn\{[^}]*\}/)[0], /color/, 'the colour is .bad\'s');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('the panel of values says it too and greys the values worked out from the setup.'));
  assert.ok(!readme.includes('table of values'), 'round 102: no table of values in the README');
});

test('drive round 33: the panel of values has its own help, kept apart from the redrawn numbers', () => {
  const lay = shown(body('layout'));
  // the wrapper holds the box and, beside it (not in it), the button and the panel
  const wrap = lay.slice(lay.indexOf("class: 'readoutwrap', id: 'readoutwrap'"));
  const box = wrap.indexOf("class: 'readout', id: 'readout', hidden: true }),");
  const btn = wrap.indexOf("id: 'readout-helpbtn'");
  const panel = wrap.indexOf("id: 'readout-help'");
  assert.ok(box > 0 && btn > box && panel > btn, 'readout, then the button, then the panel, as siblings');
  assert.match(wrap, /class: 'minihelp', id: 'readout-helpbtn', 'aria-expanded': 'false',\s*'aria-controls': 'readout-help', 'aria-label': 'What the table shows', onclick: \(\) => toggleBoxHelp\('readout-helpbtn', 'readout-help'\) \}, '\?'\)/);
  assert.match(wrap, /h\('div', \{ class: 'boxhelp', id: 'readout-help', hidden: true \}\)/);
  assert.ok(!/class: '[^']*simhelp[^']*', id: 'readout-help'/.test(wrap), 'not .simhelp');
  // the redraw works on #readout only, and builds neither (round 102: drawReadout, on every car)
  const r = body('drawReadout');
  assert.match(r, /const box = \$\('#readout'\);/);
  assert.ok(!r.includes('readout-helpbtn') && !r.includes("class: 'minihelp'") && !r.includes("class: 'boxhelp'"), 'the redraw builds neither');
  assert.match(r, /syncReadoutHelp\(\);/);
  assert.ok(r.indexOf('syncReadoutHelp();') < r.indexOf('box.replaceChildren('));
  // the panel's first lines, as readoutHelpLines makes them (round 88), each sentence its own key
  const { rest, drive, common } = READOUT_HELP();
  assert.deepEqual(rest, ["These values are worked out from the car's data and the setup selected here, for the car at rest or as you drag its suspension."]);
  assert.deepEqual(drive, ['In a replay the game recorded two of these values: how far each spring is compressed, and the load on each tyre.',
    'The rest is worked out from them with the setup selected here: the travel from rest, the spring force, the stops and the anti-roll bars. They are right only with the setup you drove. That is why it is very important to select the correct setup.']);
  // fix 1 of round 98: the last sentence of the drive's second line in bold, after a space
  assert.deepEqual(readoutHelp('drive')[1].slice(1), [{ strong: 'That is why it is very important to select the correct setup.' }]);
  assert.ok(readoutHelp('drive')[1][0].endsWith('you drove. '));
  // round 102: after them only the panel's lines, under its two headings (all of them: setupsPageText.test.js, round 98
  // fix 1); none of the old table's
  assert.deepEqual(readoutHelp('rest').filter(k => k.head), [{ head: 'Main panel' }, { head: 'Details panel' }]);
  assert.deepEqual(readoutHelp('rest')[1], { head: 'Main panel' });
  for (const gone of ['droop stop on the left, bump stop on the right', "Weight: the share of the car's weight that is on the front tyres."]) {
    assert.ok(!common.some(s => s.includes(gone)), gone);
  }
  // (shown writes a ' in a text as \'; the page's own literals of these lines had none escaped)
  const parts = ['The rest is worked out from them with the setup selected here: the travel from rest, the spring force, the stops and the anti-roll bars. They are right only with the setup you drove.',
    'That is why it is very important to select the correct setup.'];
  for (const s of [...rest, drive[0], ...parts]) assert.equal(srcShown.replace(/\\'/g, "'").split(s).length, 2, `once: ${s}`);
  const sync = body('syncReadoutHelp');
  assert.match(sync, /const mode = S\.replay \? 'drive' : 'rest';/);
  assert.match(sync, /readoutHelpLines\(mode\)\.map\(helpNode\)/); // fix 1 of round 98: a heading, or a line with its bold parts
  assert.match(body('helpNode'), /h\('strong', \{\}, k\.strong\)/);
  assert.match(sync, /readoutHelpMode === mode/);
  assert.match(sync, /\$\('#readout-help'\)\.replaceChildren\(/);
  assert.ok(!body('closeBoxHelps').includes('readout-help'), 'a drive loaded or closed leaves it as it is');
  // css: round 103 (A9) the ? in the box's bottom left corner, with or without the warning, so nothing hands the
  // warning's height over any more (round 102: --readwarn-h gone with the table)
  assert.match(css, /#readout-helpbtn\{position:absolute;left:5px;bottom:5px;pointer-events:auto\}/);
  assert.ok(!css.includes('--readwarn-h') && !src.includes('--readwarn-h'));
  assert.ok(!/#readout-helpbtn\{[^}]*top:/.test(css) && !css.includes('.readout.offsetup ~ #readout-helpbtn'));
  assert.match(css, /#readout-help\{[^}]*pointer-events:auto/);
  assert.match(css, /#readout-help\{[^}]*width:360px/);
  assert.match(css, /#readout-help\{[^}]*top:100%/);
  assert.match(css, /#readout-help\{[^}]*left:0/);
  assert.match(css, /\.readout\[hidden\] ~ \.minihelp,\.readout\[hidden\] ~ \.boxhelp\{display:none\}/);
  assert.match(css, /\.readout\{position:static;/, 'the wrapper is the positioned one');
  assert.match(css, /\.readoutwrap\{position:absolute;left:10px;top:10px;pointer-events:none\}/);
  // #simhelp's lines are as they were
  assert.equal(src.split("h('div', { class: 'simhelp', id: 'simhelp', hidden: true })").length, 2);
});

test('drive round 34: the details\' table is right-aligned in its value columns', () => {
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
  const rule = sel => rules.find(([s]) => s.split(',').map(x => x.trim()).includes(sel));
  // value cells and heads from column 2: right; the first column: left
  const right = rule('.simtable td:nth-child(n+2)');
  assert.ok(right, 'a rule for the value cells');
  assert.ok(right[0].split(',').map(x => x.trim()).includes('.simtable thead th:nth-child(n+2)'), 'and for the heads, in the same rule');
  assert.match(right[1], /text-align:right/);
  assert.match(right[1], /padding-right:0/);
  const left = rule('.simtable th:first-child');
  assert.ok(left && /text-align:left/.test(left[1]), 'the names column stays left');
  // it wins over `.simtable th,.simtable td{text-align:left}` (0,1,1): `.simtable td:nth-child(n+2)` is (0,2,1), `.simtable thead th:nth-child(n+2)` (0,2,2)
  assert.match(css, /\.simtable th,\.simtable td\{[^}]*text-align:left/);
  // round 102: no rule sets the head of column 2 apart any more (the old table's Suspension head, over its bar)
  assert.ok(!rules.some(([s]) => /thead th:nth-child\(2\)/.test(s)));
  // the widths: panelWords' (their values: setupsPageText.test.js, round 106), one per column; the table has no width of its own
  assert.ok(body('detailCells').includes("h('colgroup', {}, ...look.widths.map(w => h('col', { style: `width:${w}` }))),"));
  const widths = panelLook().widths;
  assert.equal(widths.length, 1 + panelLook().heads.length, 'the names and the five value columns');
  for (const w of widths) assert.match(w, /^\d+(\.5)?ch$/);
  assert.doesNotMatch(css, /\.simtable\{[^}]*width:/, 'the table is as wide as its columns');
});

test('drive round 60: a wheel\'s travel is a signed number of whole millimetres', () => {
  const t = body('travelText');
  const travelText = new Function('signed', `${t}\nreturn travelText;`)(
    new Function(`${src.slice(src.indexOf('const signed = '), src.indexOf('\n};\n', src.indexOf('const signed = ')) + 3)}\nreturn signed;`)());
  // compressed is +, extended is − (U+2212, as in the page's −2 s), whole millimetres as before
  assert.equal(travelText(48), '+48 mm');
  assert.equal(travelText(-15), '−15 mm');
  assert.equal(travelText(47.6), '+48 mm');
  assert.equal(travelText(-15.4), '−15 mm');
  assert.equal(travelText(100), '+100 mm');
  // within 0.5 mm of rest: 0 mm, never +0 or −0
  assert.equal(travelText(0), '0 mm');
  assert.equal(travelText(0.4), '0 mm');
  assert.equal(travelText(-0.4), '0 mm');
  assert.equal(travelText(-0), '0 mm');
  assert.equal(travelText(0.5), '+1 mm');
  assert.equal(travelText(-0.5), '−1 mm');
  for (let d = -3; d <= 3; d += 0.01) assert.doesNotMatch(travelText(d), /^[+−±]0 /, `${d}`);
  // round 102: the main panel writes it beside each wheel's bar, from the travel in metres (and the suspension chart's
  // tooltip uses it); the old words are gone
  assert.ok(body('updatePanel').includes('putText(bar.num, travelText(c.fromRest * 1000));'));
  for (const gone of ["'at rest'", 'mm compressed', "'compressed' : 'extended'"]) assert.ok(!src.includes(gone), gone);
});

test('drive round 60: the panel collapses to a short bar with its button, which the redraw never builds', () => {
  const lay = shown(body('layout'));
  const wrap = lay.slice(lay.indexOf("class: 'readoutwrap', id: 'readoutwrap'"));
  // the button is beside the box, before the ?, like the ? outside the part drawReadout rebuilds
  const box = wrap.indexOf("class: 'readout', id: 'readout', hidden: true }),");
  const fold = wrap.indexOf("id: 'readout-fold'");
  assert.ok(box > 0 && fold > box && fold < wrap.indexOf("id: 'readout-helpbtn'"), 'box, then the button, then the ?');
  assert.match(wrap, /h\('button', \{ type: 'button', class: 'readfold', id: 'readout-fold', 'aria-controls': 'readout', onclick: \(\) => setReadoutOpen\(!readoutOpen\) \}\)/);
  const r = body('drawReadout');
  assert.ok(!r.includes('readout-fold') && !r.includes('readfold') && !r.includes('setReadoutOpen'), 'the redraw neither builds nor touches it');
  // the choice: kept under its key, 'closed' or 'open'; anything else is open; read once when the page is laid out
  assert.ok(src.includes("const READOUT_KEY = 'acr-car-lab-readout';"));
  assert.match(lay, /setReadoutOpen\(localStorage\.getItem\(READOUT_KEY\) !== 'closed', false\);/);
  assert.equal([...src.matchAll(/localStorage\.setItem\(READOUT_KEY/g)].length, 1, 'stored in setReadoutOpen only');
  // setReadoutOpen run on stand-ins: the two states of the button, the wrapper's class, the help closed, the choice, a redraw
  const fn = pageFunction('document', 'localStorage', 'READOUT_KEY', 'drawReadout', 'lastReadout', 'hideChartTip', // round 98: the redraw asks drawReadout
    `let readoutOpen = true;\n${body('setReadoutOpen')}\nreturn { set: setReadoutOpen, open: () => readoutOpen };`);
  const attrs = {}, btn = { textContent: '', title: '', setAttribute: (k, v) => { attrs[k] = v; } };
  const helpAttrs = {}, help = { hidden: false }, helpBtn = { setAttribute: (k, v) => { helpAttrs[k] = v; } };
  const classes = new Set(), wrapEl = { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
  const doc = { getElementById: id => ({ 'readout-fold': btn, readoutwrap: wrapEl, 'readout-help': help, 'readout-helpbtn': helpBtn })[id] ?? null };
  const kept = {}, store = { setItem: (k, v) => { kept[k] = v; } };
  let redraws = 0;
  const last = ['snap', 'arb'];
  const hidden = []; // round 101: the car's tooltip hidden when the table folds
  const f = fn(doc, store, 'acr-car-lab-readout', (...a) => { redraws++; assert.deepEqual(a, last); }, last, o => hidden.push(o));
  f.set(false);
  assert.equal(f.open(), false);
  assert.deepEqual([btn.textContent, btn.title, attrs['aria-label'], attrs['aria-expanded']], ['▾', 'Show the table', 'Show the table', 'false']);
  assert.ok(classes.has('folded'));
  assert.equal(help.hidden, true, 'an open help panel closes');
  assert.equal(helpAttrs['aria-expanded'], 'false');
  assert.equal(kept['acr-car-lab-readout'], 'closed');
  assert.equal(redraws, 1, 'drawn again as the bar, with the numbers drawn last');
  assert.deepEqual(hidden, ['car'], "round 101: folded, the car's tooltip goes");
  f.set(true);
  assert.deepEqual(hidden, ['car'], 'opened: nothing hidden');
  assert.deepEqual([btn.textContent, btn.title, attrs['aria-label'], attrs['aria-expanded']], ['▴', 'Hide the table', 'Hide the table', 'true']);
  assert.ok(!classes.has('folded'));
  assert.equal(kept['acr-car-lab-readout'], 'open');
  assert.equal(redraws, 2);
  help.hidden = false;
  delete kept['acr-car-lab-readout'];
  f.set(true, false);
  assert.equal(help.hidden, false, 'opening leaves the help as it is');
  assert.ok(!('acr-car-lab-readout' in kept), 'keep = false stores nothing');
  // collapsed: one line, the button's room, the word, and the warning after it whenever there is one; nothing else
  const bar = r.slice(r.indexOf('if (!readoutOpen)'), r.indexOf('return;', r.indexOf('if (!readoutOpen)')));
  assert.ok(bar.length > 0, 'a branch for the collapsed bar');
  assert.match(bar, /box\.replaceChildren\(h\('div', \{ class: 'readbar' \}, h\('span', \{\}, look\.folded\), \.\.\.\(warn \? \[h\('span', \{ class: 'readwarn bad' \}, warn\)\] : \[\]\)\)\);/);
  assert.equal(panelLook().folded, 'Suspension', 'the word (round 102: panelWords\')');
  assert.ok(r.indexOf('const warn = ') < r.indexOf('if (!readoutOpen)'), 'the warning is worked out first, at every redraw');
  assert.ok(r.indexOf('if (!readoutOpen)') < r.indexOf('drawPanel('), 'before the panel is drawn');
  // css: the button at the box's top left corner, the same place open or collapsed, with or without a warning
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
  const decl = (sel, prop) => {
    const m = rules.filter(([s]) => s.split(',').map(x => x.trim()).includes(sel)).map(([, b]) => b.match(new RegExp(`(?:^|;)${prop}:([^;]+)`))).find(Boolean);
    return m && m[1].trim();
  };
  assert.equal(decl('#readout-fold', 'position'), 'absolute');
  assert.equal(decl('#readout-fold', 'left'), '10px');
  assert.equal(decl('#readout-fold', 'top'), '7px'); // fix 1: centred on the first 18 px text line, 7..25 px
  assert.equal(decl('#readout-fold', 'pointer-events'), 'auto');
  const fw = Number.parseFloat(decl('#readout-fold', 'width'));
  assert.equal(Number.parseFloat(decl('#readout-fold', 'height')), 18);
  // round 103 (A10): only the open graphical panel moves it, into the box's top left corner
  const PANEL_OPEN = '.readout:has(> .readpanel) ~ #readout-fold'; // round 102: every car's
  assert.ok(!rules.some(([s, b]) => s.includes('#readout-fold') && s !== '#readout-fold' && s !== PANEL_OPEN && /(^|;)(top|left|position|margin)/.test(b)), 'no other rule moves it');
  assert.deepEqual([decl(PANEL_OPEN, 'left'), decl(PANEL_OPEN, 'top')], ['1px', '1px']);
  // round 103 (A9): the ? in the box's bottom left corner, never beside the fold button
  assert.deepEqual([decl('#readout-helpbtn', 'left'), decl('#readout-helpbtn', 'bottom'), decl('#readout-helpbtn', 'top')], ['5px', '5px', undefined]);
  // the open warning line starts after the button and is as high as the head row; the bar's line too
  assert.equal(Number.parseFloat(decl('.readout > .readwarn', 'padding-left')), fw + 4);
  // fix 1: the bar's line is the button's height, so the box is 1 + 6 + 18 + 6 + 1 = 32 px tall (was 44 measured)
  assert.equal(Number.parseFloat(decl('.readbar', 'line-height')), 18);
  assert.ok(1 + 6 + Number.parseFloat(decl('.readbar', 'line-height')) + 6 + 1 <= 32, 'the collapsed bar at most 32 px');
  assert.ok(Number.parseFloat(decl('.readbar', 'padding-left')) >= fw + 4, 'the word after the button');
  assert.equal(decl('.readbar', 'flex-wrap'), 'wrap', 'a warning that does not fit goes on the next line, never cut off');
  assert.ok(!rules.some(([s, b]) => /readbar|readwarn/.test(s) && /overflow|text-overflow|nowrap/.test(b)), 'nothing cuts the warning');
  // collapsed: the ? and its panel are not shown; with no table at all, neither is the button
  assert.match(css, /\.readoutwrap\.folded #readout-helpbtn,\.readoutwrap\.folded #readout-help\{display:none\}/);
  assert.match(css, /\.readout\[hidden\] ~ #readout-fold\{display:none\}/);
  // the wrapper and the box still let the pointer through
  assert.match(css, /\.readoutwrap\{position:absolute;left:10px;top:10px;pointer-events:none\}/);
  assert.match(css, /\.readout\{[^}]*pointer-events:none/);
});

test('drive round 35 (round 102: the details\' head row and the warning line, the ? in its corner)', () => {
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
  const decl = (sel, prop) => {
    const r = rules.filter(([s]) => s.split(',').map(x => x.trim()).includes(sel)).map(([, b]) => b.match(new RegExp(`(?:^|;)${prop}:([^;]+)`))).find(Boolean);
    return r && r[1].trim();
  };
  // round 60 fix 1: the head row is 24 px: its text on an 18 px line at the top, and 6 px under it before the first row of
  // values; no vertical padding
  assert.equal(Number.parseFloat(decl('.simtable thead th', 'height')), 24);
  assert.equal(decl('.simtable thead th', 'padding-top'), '0');
  assert.equal(decl('.simtable thead th', 'padding-bottom'), '0');
  assert.equal(decl('.simtable thead th', 'vertical-align'), 'top');
  assert.equal(Number.parseFloat(decl('.simtable thead th', 'line-height')), 18);
  // the fold button as high as the ?, 18 px; folded, on the bar's first text line, 7..25 px
  const button = Number.parseFloat(decl('.minihelp', 'height'));
  assert.equal(button, 18);
  assert.equal(Number.parseFloat(decl('#readout-fold', 'height')), button);
  assert.equal(Number.parseFloat(decl('#readout-fold', 'top')), 7);
  // the warning line: 18 px lines and 6 px under them, no margin
  assert.equal(Number.parseFloat(decl('.readout > .readwarn', 'line-height')), 18);
  assert.equal(decl('.readout .readwarn', 'margin'), '0');
  assert.equal(18 + Number.parseFloat(decl('.readout > .readwarn', 'padding-bottom')), 24);
  // round 103 (A9): the ? stands on the box's bottom edge, so a warning over the panels never moves it onto them
  assert.equal(decl('#readout-helpbtn', 'bottom'), '5px');
  assert.equal(decl('#readout-helpbtn', 'top'), undefined);
});

// Round 96: the warning is always shown whole. The browser lays it out, so these hold the rules that let it wrap and grow,
// and work out with an estimate how many lines it takes at a width: charUnits (a wide character is two units), one unit
// of the 11.5 px text taken as 5.75 px; a line breaks at a space, or anywhere between two wide characters.
const WARN_EN = 'This is most likely not the setup you drove. The replay may not be exact. Select the setup you drove in the list on the left.';
const WARN_JA = 'これはおそらく、走ったときのセットアップではありません。リプレイは正確でない可能性があります。左のリストから、走ったときのセットアップを選んでください。';
function warnLines(text, room, unit = 5.75) {
  let lines = 1, used = 0;
  for (const piece of text.match(/[⺀-￿]|[^\s⺀-￿]+\s*/g)) {
    const w = charUnits(piece.trimEnd()) * unit;
    if (used > 0 && used + w > room) { lines++; used = 0; }
    used += charUnits(piece) * unit;
  }
  return lines;
}

test('drive round 96: the warning never makes the panel wider; it wraps, and each line it needs makes the box 18 px taller', () => {
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
  const decl = (sel, prop) => {
    const m = rules.filter(([s]) => s.split(',').map(x => x.trim()).includes(sel)).map(([, b]) => b.match(new RegExp(`(?:^|;)${prop}:([^;]+)`))).find(Boolean);
    return m && m[1].trim();
  };
  // open: width 0 and at least the box's whole width, as the anti-roll bars' line: it adds nothing to the box's width, which
  // the panels decide (panelWords knows nothing of the warning), and it wraps inside it; on a view narrower than the
  // panels it is held to what the view shows (the box starts 20 px in, and 20 px are kept at the right)
  assert.equal(decl('.readout > .readwarn', 'width'), '0');
  assert.equal(decl('.readout > .readwarn', 'min-width'), 'min(100%, calc(100cqw - 40px))');
  assert.equal(decl('.readout > .readwarn', 'box-sizing'), 'border-box', 'the button\'s room inside that width');
  assert.equal(decl('.readout .readwarn', 'white-space'), 'normal');
  assert.doesNotMatch(body('panelWords'), /warn|checkText/);
  // folded: the warning on lines of its own under the word; the bar at most 74ch, and never wider than the view shows
  assert.equal(decl('.readbar', 'max-width'), 'min(74ch, calc(100cqw - 62px))');
  assert.equal(decl('.readbar', 'flex-wrap'), 'wrap');
  // nothing holds the height or cuts the text, in either state (drive round 98 fix 2: the main panel's drawing has
  // its own fixed size, readsvg; the box around it still grows with the warning's lines)
  assert.ok(!rules.some(([s, b]) => /readout|readwarn|readbar/.test(s) && !/simtable|arbline|helpbtn|readout-help|readout-fold|readoutwrap|^\.readout \.(readsvg|readpedals)$/.test(s)
    && /(^|;)(height|max-height|overflow|text-overflow|white-space:nowrap)/.test(b)), 'no height and no overflow on the box, the warning or the bar');
  // the sizes: open, the details closed, the row is the drawing (PANEL.W), 4 px and the details button's 15 px (app.css
  // .readmore), the same on every car; the text after the button's 22 px and before the 9 px at the right; a view 360 px
  // wide (the warning held to 320 px); folded, 74ch of the sans text (about 6.4 px each)
  const W = Number(src.match(/\nconst PANEL = \{ W: (\d+),/)[1]);
  assert.equal(decl('.readout .readmore', 'width'), '15px');
  assert.equal(decl('.readout .readmore', 'margin-left'), '4px');
  const open = W + 4 + 15;
  const line = Number.parseFloat(decl('.readout > .readwarn', 'line-height'));
  const under = Number.parseFloat(decl('.readout > .readwarn', 'padding-bottom'));
  const barLine = Number.parseFloat(decl('.readbar', 'line-height'));
  assert.equal(decl('.readout:has(> .readpanel) > .readwarn', 'padding-right'), '9px');
  for (const [text, room, folded, want] of [[WARN_EN, open - 9, 74 * 6.4, [3, 2]], [WARN_JA, open - 9, 74 * 6.4, [3, 2]],
    [WARN_EN, 320, 360 - 62, [3, 3]], [WARN_JA, 320, 360 - 62, [4, 4]]]) {
    const n = [warnLines(text, room - 22), warnLines(text, folded)];
    assert.deepEqual(n, want, `${text.slice(0, 10)}… at ${Math.round(room)} px`);
    // open: the warning is 18 px a line and 6 under it; the box is that much taller than with no warning, and the
    // panels move down by it (the ? with the box's bottom)
    assert.equal(n[0] * line + under, 18 * n[0] + 6);
    // folded: the word's line, then the warning's lines: 32 px and 18 px a line
    assert.equal(1 + 6 + barLine * (1 + n[1]) + 6 + 1, 32 + 18 * n[1]);
  }
});

test('drive round 96: the ? stands under the warning however many lines it takes (round 102: in the box\'s bottom left corner); the replay row sizes the view again', () => {
  let sized = 0, fitted = 0, susp = 0;
  const f = pageFunction('sizeView', 'fitHelps', 'fitSusp', `${body('readoutResized')}\nreturn readoutResized;`)(
    () => { sized++; }, () => { fitted++; }, () => { susp++; });
  f([{ target: { id: 'readout' } }]);
  assert.equal(sized, 0, 'the panel alone does not size the view');
  f([{ target: { id: 'replaybar' } }]);
  assert.equal(sized, 1, 'the replay row does');
  // round 96 fix 1: whatever changed size, the open help panels are fitted again, and the big suspension chart
  assert.equal(fitted, 2, 'at every call');
  assert.equal(susp, 2);
  // the ? is placed from the box's bottom (round 103, A9), so it stands under the warning whatever its height; nothing is
  // handed over for it
  assert.match(css, /#readout-helpbtn\{position:absolute;left:5px;bottom:5px;pointer-events:auto\}/);
  assert.ok(!body('readoutResized').includes('setProperty') && !src.includes('--readwarn-h'));
  // the one observer, made when the page is laid out, watches both, and (fix 1) the stage and the chart boxes (round 99: three)
  assert.match(body('layout'), /const resized = new ResizeObserver\(readoutResized\);\s*resized\.observe\(\$\('#readout'\)\);\s*resized\.observe\(\$\('#replaybar'\)\);\s*(?:\/\/[^\n]*\n\s*)?for \(const box of \['\.viewstage', '#replayggbox', '#replayslidebox', '#replaysuspbox', '#replaymapbox'\]\) resized\.observe\(\$\(box\)\);/);
});

// ---- round 96 fix 1: the table over the charts while the warning shows; the help panels never cut, scrolled when long

const cssRules = () => [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
const cssDecl = (sel, prop) => {
  const m = cssRules().filter(([s]) => s.split(',').map(x => x.trim()).includes(sel)).map(([, b]) => b.match(new RegExp(`(?:^|;)${prop}:([^;]+)`))).find(Boolean);
  return m && m[1].trim();
};

test('drive round 96 fix 1: while the warning shows, and only then, the panel of values lies over the chart column', () => {
  // the chart column over the view at z-index 1 (round 60); the panel's wrapper over it only with the box marked offsetup,
  // which drawReadout sets exactly when there is a warning (round 32), open or folded (before the folded branch)
  const charts = Number(cssDecl('.replayboxes', 'z-index'));
  assert.equal(charts, 1);
  const over = cssRules().filter(([s, b]) => /\.readoutwrap/.test(s) && /(^|;)z-index:/.test(b));
  assert.deepEqual(over.map(([s]) => s), ['.readoutwrap:has(> .readout.offsetup)'], 'one rule, and it needs the warning');
  assert.ok(Number(cssDecl('.readoutwrap:has(> .readout.offsetup)', 'z-index')) > charts);
  assert.equal(cssDecl('.readoutwrap', 'z-index'), undefined, 'no z-index without the warning');
  const r = body('drawReadout');
  assert.ok(r.indexOf("box.classList.toggle('offsetup', Boolean(warn));") < r.indexOf('if (!readoutOpen)'), 'folded too');
  // the wrapper and the box still let the pointer through to the charts under them; the buttons and the panel take it
  assert.equal(cssDecl('.readoutwrap', 'pointer-events'), 'none');
  assert.equal(cssDecl('.readout', 'pointer-events'), 'none');
  for (const sel of ['#readout-fold', '#readout-helpbtn', '#readout-help']) assert.equal(cssDecl(sel, 'pointer-events'), 'auto', sel);
});

test('drive round 96 fix 1: every help panel over the view is listed, and each scrolls its text rather than run out', () => {
  // the panels the page lays out over the 3D view: each .boxhelp, and the view's own .simhelp; the timeline's is under it
  const lay = body('layout');
  const panels = [...lay.matchAll(/h\('div', \{ class: '(?:boxhelp|simhelp)', id: '([\w-]+)'/g)].map(m => m[1]);
  assert.deepEqual(panels.sort(), ['gg-help', 'map-help', 'readout-help', 'simhelp', 'slide-help', 'susp-help'], "round 99: and the suspension chart's");
  const list = pageFunction(`${src.match(/\nconst VIEW_HELPS = [^;]*;/)[0]}\nreturn VIEW_HELPS;`)();
  assert.deepEqual(list.map(([id]) => id).sort(), panels.sort());
  // the way each opens and the side it is fixed by are the ones app.css places it by
  for (const [id, way, side] of list) {
    assert.equal(cssDecl(`#${id}`, way === 'down' ? 'top' : 'bottom'), '100%', `${id} opens ${way}`);
    assert.ok(cssDecl(`#${id}`, side) !== undefined && cssDecl(`#${id}`, side === 'left' ? 'right' : 'left') === undefined, `${id} fixed by its ${side}`);
  }
  assert.match(body('renderReplayBar'), /h\('div', \{ class: 'simhelp', id: 'replay-help'/);
  // every one: its text scrolls in it, the wheel stays in it, and it takes the pointer (so the wheel reaches it)
  for (const sel of ['.boxhelp', '.simhelp']) {
    assert.equal(cssDecl(sel, 'overflow-y'), 'auto', sel);
    assert.equal(cssDecl(sel, 'overscroll-behavior'), 'contain', sel);
    assert.equal(cssDecl(sel, 'pointer-events'), 'auto', sel);
  }
  // the timeline's, in the flow: at most half the window's height
  assert.equal(cssDecl('#replay-help', 'max-height'), '50vh');
  // nothing cuts them or fixes their height
  assert.ok(!cssRules().some(([s, b]) => /boxhelp|simhelp|-help\b/.test(s) && /(^|;)(overflow:hidden|overflow-y:hidden|height:|max-height:(?!50vh))/.test(b)), 'no fixed height, nothing hidden');
  // fitted when one opens, when its lines change, and when what holds it moves (readoutResized)
  assert.match(body('toggleBoxHelp'), /fitHelps\(\);/);
  assert.match(body('showHelp'), /fitHelps\(\);/);
  assert.match(body('syncReadoutHelp'), /fitHelps\(\);/);
  assert.match(body('readoutResized'), /fitHelps\(\);/);
});

/**
 * fitHelps run on stand-ins: a stage 600 x 380 at (100, 50). Each panel: its fixed edge's x (`at`, by its `side`), its
 * natural width (with `fit`, no wider than its text on one line), `chars` of text (6 px each, 18 px a line) wrapped at
 * its width less 2 x (8 + 1) px of padding and border, which its height counts too; border-box unless `content`. Its holder's padding box from `holder.top` to `holder.bottom`
 * (a 1 px border round it); app.css's 6 px gap on the side it opens to; placed by style.top (from the holder's padding box,
 * plus its top margin) when that is set. Every style write is counted. -> { els, run, writes(), looked() }
 */
function fitPage(panels, { stage = { left: 100, top: 50, right: 700, bottom: 430 } } = {}) {
  let writes = 0, looked = 0;
  const els = {};
  const px = v => Number.parseFloat(v) || 0;
  for (const [id, p] of Object.entries(panels)) {
    const style = new Proxy({ maxWidth: '', maxHeight: '', top: '', bottom: '', ...p.style }, {
      set(t, k, v) { writes++; t[k] = v; return true; },
    });
    const margin = { top: p.way === 'down' ? 6 : 0, bottom: p.way === 'up' ? 6 : 0 };
    const el = els[id] = { hidden: !!p.hidden, style, textContent: p.text ?? 'x'.repeat(p.chars) };
    const pad = 18, extra = p.content ? pad : 0;
    el.box = () => {
      if (p.none) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
      const chars = el.textContent.length;
      const natural = p.fit ? Math.min(p.width, chars * 6 + pad) : p.width; // fit: as wide as its text, up to its width
      const width = Math.min(natural, style.maxWidth ? px(style.maxWidth) + extra : Infinity);
      const full = Math.ceil(chars * 6 / (width - pad)) * 18 + pad;
      const height = Math.min(full, style.maxHeight ? px(style.maxHeight) + extra : Infinity);
      const top = style.top ? p.holder.top + px(style.top) + margin.top
        : p.way === 'down' ? p.holder.bottom + margin.top : p.holder.top - margin.bottom - height;
      const left = p.side === 'left' ? p.at : p.at - width;
      return { left, top, right: left + width, bottom: top + height, width, height, full };
    };
    el.getBoundingClientRect = () => { looked++; return el.box(); };
    Object.defineProperty(el, 'scrollHeight', { get: () => el.box().full - 2 });
    el.offsetParent = { clientTop: 1, clientHeight: p.holder.bottom - p.holder.top,
      getBoundingClientRect: () => ({ left: 0, right: 0, top: p.holder.top - 1, bottom: p.holder.bottom + 1 }) };
    el.cs = { get boxSizing() { return p.content ? 'content-box' : 'border-box'; },
      get width() { return `${el.box().width - pad}px`; }, get height() { return `${el.box().height - pad}px`; },
      paddingTop: '8px', paddingBottom: '8px', borderTopWidth: '1px', borderBottomWidth: '1px',
      marginTop: `${margin.top}px`, marginBottom: `${margin.bottom}px` };
  }
  const stageEl = { getBoundingClientRect: () => { looked++; return stage; } };
  const run = pageFunction('document', 'getComputedStyle',
    `${src.match(/\nconst VIEW_HELPS = [^;]*;/)[0]}\n${src.match(/\nconst HELP_MARGIN = [^;]*;/)[0]}\n${src.match(/\nconst HELP_FLOOR = [^;]*;/)[0]}\n`
    + `${src.match(/\nconst helpWidths = [^;]*;/)[0]}\n${body('fitHelps')}\n${body('fitHelp')}\nreturn fitHelps;`)(
    { querySelector: sel => { looked++; return sel === '.viewstage' ? stageEl : null; }, getElementById: id => els[id] ?? null }, el => el.cs);
  return { els, run, writes: () => writes, looked: () => looked, rect: id => els[id].box() };
}
const styleOf = el => ({ maxWidth: el.style.maxWidth, maxHeight: el.style.maxHeight, top: el.style.top, bottom: el.style.bottom });
const AS_IS = { maxWidth: '', maxHeight: '', top: '', bottom: '' };

test('drive round 96 fix 1 and fix 2: a panel that fits where it opens is left as it is; one with at least 160 px of room there is held to it, as before', () => {
  // the table's help: opens down under a table that ends at y 294 (its top at 300), 360 wide; 60 chars fit (3 lines)
  const short = fitPage({ 'readout-help': { width: 360, chars: 60, at: 110, holder: { top: 20, bottom: 294 }, way: 'down', side: 'left' } });
  short.run();
  assert.deepEqual(styleOf(short.els['readout-help']), AS_IS, 'it fits: no limit, as before');
  assert.equal(short.writes(), 0, 'nothing written');
  // 1200 chars under a table ending at 194: 422 - 200 = 222 px down there, at least the 160 px of text it must show
  const long = fitPage({ 'readout-help': { width: 360, chars: 1200, at: 110, holder: { top: 20, bottom: 194 }, way: 'down', side: 'left' } });
  long.run();
  assert.deepEqual(styleOf(long.els['readout-help']), { ...AS_IS, maxHeight: `${430 - 8 - 200}px` });
  // the view's help: opens up from the options row at y 386 at the right; its padding left out of the limits (content-box)
  const up = fitPage({ simhelp: { width: 360, chars: 1200, at: 690, holder: { top: 386, bottom: 412 }, way: 'up', side: 'right', content: true } });
  up.run();
  assert.deepEqual(styleOf(up.els.simhelp), { ...AS_IS, maxHeight: `${380 - (50 + 8) - 18}px` });
  // a chart's help at x 600, 240 wide on a stage that ends at 700: narrowed to 92 px, then as tall as its room
  const narrow = fitPage({ 'gg-help': { width: 240, chars: 300, at: 600, holder: { top: 406, bottom: 420 }, way: 'up', side: 'left' } });
  narrow.run();
  assert.equal(narrow.els['gg-help'].style.maxWidth, `${700 - 8 - 600}px`);
  assert.equal(narrow.els['gg-help'].style.maxHeight, `${400 - 58}px`, 'its many lines at that width do not fit either');
  assert.equal(narrow.els['gg-help'].style.top, '');
});

test('drive round 96 fix 2: with less than 160 px of room on its side a panel opens to the other side of what holds it', () => {
  // the map's help, down from a map box at the bottom (y 270 to 420): 2 px of room under it, 200 over it
  const map = fitPage({ 'map-help': { width: 240, chars: 296, at: 690, holder: { top: 270, bottom: 420 }, way: 'down', side: 'right' } });
  map.run();
  const r = map.rect('map-help');
  assert.equal(r.full, 162, 'all its text: 8 lines');
  assert.deepEqual(styleOf(map.els['map-help']), { ...AS_IS, top: `${270 - 6 - 162 - 270 - 6}px`, bottom: 'auto' }, 'above, its top margin counted');
  assert.deepEqual([r.top, r.bottom], [270 - 6 - 162, 270 - 6], 'its bottom 6 px over the map box, as it would be 6 px under it');
  // a chart's help, up from a chart box whose top is at y 90 (32 px over it): 274 px under its bottom (140)
  const gg = fitPage({ 'gg-help': { width: 240, chars: 600, at: 110, holder: { top: 90, bottom: 140 }, way: 'up', side: 'left' } });
  gg.run();
  assert.deepEqual(styleOf(gg.els['gg-help']), { ...AS_IS, maxHeight: `${430 - 8 - 146}px`, top: `${146 - 90}px`, bottom: 'auto' });
  assert.equal(gg.rect('gg-help').top, 146, '6 px under the box');
  // just 160 px of text on its own side is enough: it stays (178 px with padding and border, the room 178)
  const edge = fitPage({ 'map-help': { width: 240, chars: 2000, at: 690, holder: { top: 100, bottom: 238 }, way: 'down', side: 'right' } });
  edge.run();
  assert.deepEqual(styleOf(edge.els['map-help']), { ...AS_IS, maxHeight: '178px' });
  // one pixel less (177 px), and 36 px over it: neither side; inside the stage, from under it (more room), pushed up
  const less = fitPage({ 'map-help': { width: 240, chars: 2000, at: 690, holder: { top: 100, bottom: 239 }, way: 'down', side: 'right' } });
  less.run();
  assert.deepEqual(styleOf(less.els['map-help']), { ...AS_IS, maxHeight: '364px', top: `${58 - 100 - 6}px`, bottom: 'auto' });
});

test('drive round 96 fix 2: with that room on neither side a panel lies inside the stage over what holds it, from the side with more room, 8 px from the stage\'s edges', () => {
  // the G chart big, the view at its least height: the box from y 120 to 420; 56 px over it, none under it
  const gg = fitPage({ 'gg-help': { width: 240, chars: 210, at: 110, holder: { top: 120, bottom: 420 }, way: 'up', side: 'left' } });
  gg.run();
  // all of its text (6 lines, 126 px): from over the box, pushed down to 8 px under the stage's top
  assert.deepEqual(styleOf(gg.els['gg-help']), { ...AS_IS, top: `${58 - 120}px`, bottom: 'auto' });
  assert.deepEqual([gg.rect('gg-help').top, gg.rect('gg-help').bottom], [58, 58 + 126]);
  // more text than the stage holds: the stage less its margins, scrolled
  const long = fitPage({ 'gg-help': { width: 240, chars: 9000, at: 110, holder: { top: 120, bottom: 420 }, way: 'up', side: 'left' } });
  long.run();
  assert.deepEqual(styleOf(long.els['gg-help']), { ...AS_IS, maxHeight: `${380 - 16}px`, top: `${58 - 120}px`, bottom: 'auto' });
  // more room under: from under its holder, pushed up to 8 px over the stage's bottom (content-box: its padding off)
  const down = fitPage({ 'readout-help': { width: 360, chars: 600, at: 110, holder: { top: 140, bottom: 300 }, way: 'down', side: 'left', content: true } });
  down.run();
  const r = down.rect('readout-help');
  assert.equal(r.full, 216);
  assert.deepEqual([r.top, r.bottom], [430 - 8 - 216, 430 - 8]);
  assert.deepEqual(styleOf(down.els['readout-help']), { ...AS_IS, top: `${430 - 8 - 216 - 140 - 6}px`, bottom: 'auto' });
});

test('drive round 96 fix 2: fitHelps does nothing with no panel open, writes nothing unchanged, and measures a narrowed panel\'s width again only when its text changes', () => {
  const closed = fitPage({ 'map-help': { width: 240, chars: 9000, at: 690, holder: { top: 100, bottom: 200 }, way: 'down', side: 'right', hidden: true },
    simhelp: { width: 360, chars: 9000, at: 690, holder: { top: 386, bottom: 412 }, way: 'up', side: 'right', hidden: true } });
  closed.run();
  assert.deepEqual([closed.looked(), closed.writes()], [0, 0], 'nothing looked at, nothing written');
  // every case above, run again: not one write
  const cases = [
    { 'readout-help': { width: 360, chars: 1200, at: 110, holder: { top: 20, bottom: 194 }, way: 'down', side: 'left' } },
    { 'map-help': { width: 240, chars: 296, at: 690, holder: { top: 270, bottom: 420 }, way: 'down', side: 'right' } },
    { 'gg-help': { width: 240, chars: 9000, at: 110, holder: { top: 120, bottom: 420 }, way: 'up', side: 'left' } },
    { 'gg-help': { width: 240, chars: 300, at: 600, holder: { top: 406, bottom: 420 }, way: 'up', side: 'left' } },
  ];
  for (const panels of cases) {
    const p = fitPage(panels);
    p.run();
    const [id] = Object.keys(panels), first = styleOf(p.els[id]), n = p.writes();
    assert.ok(n > 0, `${id}: written the first time`);
    p.run();
    assert.equal(p.writes(), n, `${id}: nothing written again`);
    assert.deepEqual(styleOf(p.els[id]), first);
  }
  // narrowed: the text changes (another language): measured again without the limit, then narrowed as before
  const narrow = fitPage({ 'gg-help': { width: 240, chars: 300, at: 600, holder: { top: 406, bottom: 420 }, way: 'up', side: 'left' } });
  narrow.run();
  narrow.els['gg-help'].textContent = 'y'.repeat(100);
  narrow.run();
  assert.equal(narrow.els['gg-help'].style.maxWidth, '92px');
  assert.equal(narrow.els['gg-help'].style.maxHeight, '', '100 chars at 92 px: 9 lines, 180 px, fit');
  // the view's help, as wide as its text: held to 192 px, then a short text that fits there takes the limit off
  const short = fitPage({ simhelp: { width: 360, fit: true, chars: 600, at: 300, holder: { top: 386, bottom: 412 }, way: 'up', side: 'right' } });
  short.run();
  assert.equal(short.els.simhelp.style.maxWidth, `${300 - 108}px`);
  short.els.simhelp.textContent = 'z'.repeat(20);
  short.run();
  assert.deepEqual(styleOf(short.els.simhelp), AS_IS, 'its own 138 px fit');
  // and a panel placed before goes back where app.css places it once its own side has the room
  const back = fitPage({ 'map-help': { width: 240, chars: 30, at: 690, holder: { top: 100, bottom: 200 }, way: 'down', side: 'right',
    style: { maxHeight: '20px', top: '-90px', bottom: 'auto' } } });
  back.run();
  assert.deepEqual(styleOf(back.els['map-help']), AS_IS, 'the old limit and place taken off: it fits now');
  // hidden, or not shown (a folded table hides its panel): untouched
  const none = fitPage({ 'readout-help': { width: 360, chars: 9000, at: 110, holder: { top: 20, bottom: 300 }, way: 'down', side: 'left', none: true } });
  none.run();
  assert.equal(none.writes(), 0);
});

test('drive round 96 fix 2: a press on any open help panel is not the map\'s; a closed one takes nothing', () => {
  const rect = (left, top, right, bottom) => ({ getBoundingClientRect: () => ({ left, top, right, bottom }) });
  const els = { replaymapbox: { hidden: false, ...rect(500, 200, 650, 350) } };
  const ids = ['readout-help', 'map-help', 'gg-help', 'slide-help', 'simhelp'];
  const pointInMap = pageFunction('document', 'S',
    `${src.match(/\nconst VIEW_HELPS = [^;]*;/)[0]}\n${body('pointInMap')}\nreturn pointInMap;`)({ getElementById: id => els[id] ?? null }, { replay: {} });
  const at = { clientX: 560, clientY: 260 };
  assert.equal(pointInMap(at), true, 'the map, nothing over it');
  for (const id of ids) {
    els[id] = { hidden: false, ...rect(540, 240, 600, 300) };
    assert.equal(pointInMap(at), false, `${id} open over the map: the panel's`);
    assert.equal(pointInMap({ clientX: 620, clientY: 330 }), true, `${id}: beside it, the map's`);
    els[id].hidden = true;
    assert.equal(pointInMap(at), true, `${id} closed: the map's`);
    delete els[id];
  }
  // the map's press, drag, double-click and snap all ask pointInMap first (the timeline moves only through them)
  for (const f of ['mapPointerMove', 'mapPointerDown', 'mapDragDown', 'mapDoubleClick']) assert.match(body(f), /pointInMap\(e\)/, f);
});

test('drive round 96 fix 2: the options row is watched too, so the view\'s help is fitted again when checkboxes show or hide; an open chart help lies over the table', () => {
  assert.match(body('layout'), /resized\.observe\(\$\(box\)\);\s*\/\/[^\n]*\n\s*resized\.observe\(\$\('#simhelp'\)\.parentElement\);/);
  // the row is the positioned box that holds the panel
  assert.equal(cssDecl('.viewopts .viewrow', 'position'), 'relative');
  // readoutResized fits every open panel whatever was resized
  assert.match(body('readoutResized'), /\n {2}fitHelps\(\);\n\}/);
  // the chart column over the table while one of its panels is open, over the warning's 2 too
  assert.equal(cssDecl('.replayboxes:has(.boxhelp:not([hidden]))', 'z-index'), '3');
  assert.equal(cssDecl('.readoutwrap:has(> .readout.offsetup)', 'z-index'), '2');
  assert.equal(cssDecl('.replayboxes', 'z-index'), '1');
});

test('drive round 96 fix 1: the wheel over a help panel scrolls the panel, never the map under it', () => {
  let looked = 0;
  const mapWheel = pageFunction('document', 'S', `${body('mapWheel')}\nreturn mapWheel;`)(
    { getElementById: () => { looked++; return null; } }, { replay: {} });
  const inHelp = { closest: sel => (sel === '.boxhelp, .simhelp' ? {} : null) };
  let stopped = 0;
  mapWheel({ target: inHelp, clientX: 1, clientY: 1, preventDefault: () => { stopped++; }, stopPropagation: () => { stopped++; } });
  assert.deepEqual([looked, stopped], [0, 0], 'left alone: the panel scrolls');
  mapWheel({ target: { closest: () => null }, clientX: 1, clientY: 1, preventDefault() {}, stopPropagation() {} });
  assert.equal(looked, 1, 'anywhere else the map is asked as before');
  // the 3D view and the timeline listen on their own canvases, which no panel is inside
  assert.match(readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8'), /canvas\.addEventListener\('wheel'/);
  assert.match(body('renderReplayBar'), /timeline\.addEventListener\('wheel', timelineWheel/);
});

test('drive round 36: the tyre\'s load and squash each line up, inside the one cell', () => {
  const b = body('drawReadout');
  // round 102: the details' Tyre cell: in the air as before; otherwise the load and ", " as text, then the squash in its own element
  assert.ok(b.includes("const load = force(c.tyre), squash = `${(c.squash * 1000).toFixed(1)} mm`;"));
  assert.ok(b.includes("() => (c.airborne ? [h('span', { class: 'air' }, look.air)] : [`${load}, `, h('span', { class: 'sq' }, squash)]));"));
  assert.equal(panelLook().air, 'in the air', 'the words from panelWords');
  assert.match(body('detailCells'), /r\.spring, r\.stiff, r\.tyre, r\.stop, r\.slip\)/, 'the Tyre cell after Spring and Stiffness, before Stops');
  // css: the squash's place is fixed, right-aligned, and holds "50.0 mm" (7 characters)
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
  const sq = rules.find(([s]) => s === '.simtable .sq');
  assert.ok(sq, 'a rule for the squash');
  assert.match(sq[1], /display:inline-block/);
  assert.match(sq[1], /text-align:right/);
  const w = Number(sq[1].match(/width:(\d+)ch/)[1]);
  assert.ok(w >= '50.0 mm'.length, `${w}ch holds 50.0 mm`);
  // panelWords holds the same width for the squash's place in the Tyre column's least width
  assert.match(src, new RegExp(`\\nconst SQUASH_CH = ${w};`));
  assert.ok(body('panelWords').includes('charUnits(`${f}, `) + SQUASH_CH'));
  const col = Number.parseFloat(panelLook().widths[3]);
  assert.ok(col >= '12.00 kN, '.length + w, 'the longest tyre text fits its column');
  assert.match(css, /\.simtable \.air\{/, 'in the air keeps its colour rule');
});

test('drive round 37: the 3D view\'s help is there in a replay too, without the line about grabbing a dot', () => {
  const r = body('renderAll');
  assert.match(r, /for \(const id of \['#weldbox', '#dampbox'\]\) \$\(id\)\.hidden = !!S\.replay;/);
  assert.match(r, /\$\('#helpbtn'\)\.hidden = false;/);
  assert.ok(!/'#helpbtn'\]\)/.test(r), 'a loaded drive does not hide the button');
  // the lines: today's four, or the three without the grab line, each sentence once
  const sh = shown(body('showHelp')).replace(/\s+/g, ' ');
  // round 62 added the keys' sentence to this line
  // round 136: the click sentence between the two, only in a replay
  const line1 = "'Drag to turn the view, right-drag to move it, scroll to zoom, double-click to reset.', S.replay ? 'Click the view to play or pause.' : '', 'Keys: W A S D turn the view, Q zooms out, E zooms in.'";
  const grab = "'Grab a dot over a wheel, or anywhere on the dashed centre line, and drag to move the suspension.'";
  const u = "'The bold white U across each axle is its anti-roll bar.'";
  // round 88 fix 1: the weight sentence is one literal now; its words are looked for without a quote at a literal's edge,
  // and every place is found before the places are compared
  const weight = 'aboard (drawn where they sit), so it rests as low as it does there';
  const at = [line1, weight, grab, u].map(t => sh.indexOf(t));
  assert.ok(at.every(i => i >= 0), 'each line is there');
  assert.ok(at[0] > 0 && at[2] > at[1] && at[3] > at[2], 'today\'s order');
  assert.match(sh, /\.\.\.\(S\.replay \? \[\] : \[h\('p', \{\}, 'Grab a dot over a wheel, or anywhere on the dashed centre line, and drag to move the suspension\.'\)\]\)/);
  // round 88: the weight sentence is one key now, no longer split over two literals
  for (const s of [line1, grab, u, "'The car weighs what it does in the game, with 46 litres of fuel and the driver and co-driver aboard "]) assert.equal(srcShown.replace(/\s+/g, ' ').split(s).length, 2, s);
  assert.ok(!sh.includes('localStorage'), 'showHelp stores nothing');
  assert.match(sh, /setAttribute\('aria-expanded', String\(on\)\)/);
  // loading a drive closes the panel (and says so), keeping the stored choice
  const rp = body('startReplay');
  assert.match(rp, /showHelp\(false\);/);
  assert.ok(!rp.includes("$('#simhelp').hidden = true"));
  assert.ok(!rp.includes('localStorage'));
  assert.match(body('useReplay'), /showHelp\(false\);/);
  // closing a drive: the sim starts again and shows the help as the stored choice says (as before)
  assert.match(body('startSim'), /showHelp\(localStorage\.getItem\('acr-car-lab-pushhelp'\) === 'shown'\)/);
  // a press on the button or the panel is not the map's
  assert.match(body('pointInMap'), /\['mapcolwrap', 'mapslidewrap', 'map-helpbtn', 'helpbtn', \.\.\.VIEW_HELPS\.map\(\(\[id\]\) => id\)\]/);
  assert.match(css, /#simhelp\{[^}]*z-index:6/);
});

test('drive round 38: a drive is saved to a file and opened again, all in the page', () => {
  const bar = shown(body('renderReplayBar'));
  // the open button in both no-drive rows (one row, the connected one adds Replay a drive before it)
  const noDrive = bar.slice(bar.indexOf('if (!R) {'), bar.indexOf('} else {'));
  assert.match(noDrive, /h\('button', \{ type: 'button', class: 'pushbtn', id: 'replay-openfile', onclick: openDriveFile \}, 'Open a drive file…'\)/);
  assert.match(noDrive, /h\('div', \{ class: 'replayrow' \},\s*\.\.\.\(connected \? \[h\('button'[^]*?'Replay a drive'\)\] : \[\]\),\s*openFile\)/, 'the open button in the row, with or without the app');
  assert.match(noDrive, /\.\.\.\(connected \? \[\] : \[h\('p', \{ class: 'replayline hint' \}, 'Replay a drive from the game: needs the companion app connected\.'\)\]\)/);
  assert.equal(src.split("'Replay a drive from the game: needs the companion app connected.'").length, 2);
  assert.ok(!src.includes("'Replay a drive: needs the companion app connected.'"), 'the old hint is gone');
  assert.match(noDrive, /DF\.loading && DF\.loading === replayRun \? h\('p', \{ class: 'replayline hint', role: 'status' \}, 'Loading…'\)/);
  assert.match(noDrive, /DF\.error \? h\('p', \{ class: 'replayline bad' \}, DF\.error\)/);
  // the save button directly before Close, in the control row; the open button is not there
  const ctl = bar.slice(bar.indexOf('} else {'));
  assert.match(ctl, /h\('button', \{ type: 'button', class: 'linkbtn', id: 'replay-save', title: 'Save this drive to a file', onclick: saveDrive \}, 'Save to a file…'\),\s*h\('button', \{ type: 'button', class: 'linkbtn', id: 'replay-close'/);
  assert.ok(!ctl.includes('replay-openfile'), 'not shown with a drive');
  // the four sentences, the labels and the dialog's type name, each once
  // round 88: read in English (shown); the one with the car is a key with its value
  for (const s of ["'This file is not a saved drive.'", "'This file was saved by a newer version of this page. Reload the page, then open the file again.'",
    "tr('This drive was recorded with another car: {0}.', drive.carModel)", "'The drive could not be saved to that file.'", "'Open a drive file…'", "'Save to a file…'",
    "'Save this drive to a file'", "'ACR Car Lab drive'"]) assert.equal(srcShown.split(s).length, 2, s);
  // opening: the picker takes the extension from the module, one file; the car before useReplay; keepReplay; run guard; no app
  const open = body('openDriveFile');
  assert.match(open, /await pickFiles\(DRIVE_FILE_EXT, false\)/);
  assert.ok(open.indexOf('S.game.replay.carModel') > 0 && open.indexOf('S.game.replay.carModel') < open.indexOf('useReplay('), 'the car is compared before useReplay');
  assert.ok(open.indexOf('keepReplay()') > open.indexOf('useReplay('));
  assert.match(open, /if \(run !== replayRun\) return;/);
  assert.equal(open.split('run !== replayRun').length, 3, 'guarded after the read and in the catch');
  assert.match(open, /e\.code === 'newer'/);
  assert.ok(!/companion\./.test(open), 'the app is asked nothing');
  assert.deepEqual([...open.matchAll(/trackEvent\(('[^']*')\)/g)].map(m => m[1]), ["'setups-replay-open-file'"], 'the one event of round 58, no other');
  assert.match(src, /import \{ DRIVE_FILE_EXT, DriveFileError, appVersionText, decodeDrive, driveFileName, encodeDrive, readDriveSetup \} from '\.\/drivefile\.js';/);
  // saving: the dialog before the bytes, the name from the module, the download otherwise, an abort shows nothing
  const save = shown(body('saveDrive'));
  const dialog = save.indexOf('window.showSaveFilePicker({ suggestedName: driveFileName(drive),');
  assert.ok(dialog > 0 && dialog < save.indexOf('encodeDrive('), 'the dialog is opened before the bytes are built');
  assert.match(save, /typeof window\.showSaveFilePicker === 'function'/);
  assert.match(save, /types: \[\{ description: 'ACR Car Lab drive', accept: \{ 'application\/octet-stream': \[DRIVE_FILE_EXT\] \} \}\]/);
  assert.match(save, /createWritable\(\)[^]*?\.write\(encodeDrive\(drive\)\)[^]*?\.close\(\)/);
  assert.match(save, /URL\.createObjectURL\(new Blob\(\[encodeDrive\(drive\)\][^]*?download: driveFileName\(drive\)[^]*?URL\.revokeObjectURL/);
  assert.match(save, /if \(e\?\.name === 'AbortError'\) return;/);
  assert.ok(save.indexOf("e?.name === 'AbortError'") < save.indexOf("DF.saveError = 'The drive could not be saved"), 'an abort sets no line');
  assert.match(save, /console\.warn\(/);
  assert.match(save, /const drive = \{ cols: R\.cols, carModel: S\.game\.replay\.carModel, track: R\.drive\.track, started: R\.drive\.started, setup, setupName: setup\?\.name, app: R\.drive\.app \};/);
  assert.ok(!/companion\./.test(save), 'the app is asked nothing');
  // no file handle or anything of the save is kept in the page's state or storage
  assert.ok(!/(?:S|RL|RP)\.[a-zA-Z]*(?:handle|file|save)[a-zA-Z]* =/i.test(save + open), 'nothing stored in S, RL or RP');
  assert.ok(!/store\.|localStorage/.test(save), 'nothing in store or localStorage from the save');
  assert.ok(!/localStorage|store\.put|DF\.name|file\.name/.test(open), 'nothing about the opened file is kept');
  assert.match(save, /const handle = await window\.showSaveFilePicker/, 'the handle is a local');
  assert.ok(!/\.\s*handle\s*=|DF\.handle|\[[^\]]*handle[^\]]*\]\s*=/.test(save), 'and is not stored anywhere');
  // the lines go with a new file, a drive loaded or closed, the list opening or closing
  for (const name of ['useReplay', 'closeReplay']) {
    assert.match(body(name), /DF\.error = '';\s*DF\.saveError = '';\s*DF\.loading = 0;/, name);
  }
  assert.match(body('toggleReplayList'), /DF\.error = '';/);
  assert.match(body('openReplayList'), /DF\.error = '';/);
  assert.match(open, /DF\.error = '';\s*DF\.loading = run;/);
  assert.match(save, /DF\.saveError = '';\s*showSaveError\(\);/, 'gone at the next save');
  assert.match(body('replayLines'), /DF\.saveError && h\('p', \{ class: 'replayline bad' \}, DF\.saveError\)/);
  // css: Save sits right with Close after it; the old rule that pushed only Close is gone
  assert.match(css, /#replay-save\{margin-left:auto\}/);
  assert.ok(!css.includes('#replay-close{margin-left:auto}'));
  // the section's comment says what is new
  assert.match(src, /A loaded drive can also be saved to a file the player chooses/);
});

test('drive round 39: the car triangle on the map is 13 px wide and 18 px high, nose up', () => {
  const draw = body('drawMap');
  assert.ok(/ctx\.moveTo\(cx, cy - 11\);\s+ctx\.lineTo\(cx \+ 6\.5, cy \+ 7\);\s+ctx\.lineTo\(cx - 6\.5, cy \+ 7\);\s+ctx\.closePath\(\);\s+ctx\.fill\(\);/.test(draw), 'the three points');
  assert.ok(!/small triangle/.test(draw), 'the comment does not say small');
});

test('drive round 38 fix 1: a chosen file takes over cleanly, a drive that cannot be shown is a refused file, the lines look right', () => {
  const open = body('openDriveFile');
  const take = open.slice(open.indexOf('++replayRun'));
  // B: what the file cancels leaves nothing behind, and only once a file is chosen
  assert.ok(open.indexOf('pickFiles(') < open.indexOf('RL.progress = null'), 'nothing is cancelled before a file is chosen');
  assert.match(take, /listRun\+\+;[\s\S]*RL\.progress = null;/);
  assert.match(take, /if \(RL\.state === 'loading'\) RL\.state = 'closed';/);
  assert.ok(take.indexOf('RL.progress = null') < take.indexOf('renderReplayBar()'), 'before the first draw');
  // C: useReplay throwing ends as a refused file
  const caught = open.slice(open.indexOf('} catch (e) {'));
  assert.match(caught, /if \(S\.replay\) \{[\s\S]*?S\.replay = null;[\s\S]*?store\.remove\('replay'\)[\s\S]*?renderAll\(\);[\s\S]*?\} else renderReplayBar\(\);/);
  assert.ok(caught.indexOf('DF.error =') < caught.indexOf('renderAll()'), 'the line is set before the page is drawn again');
  assert.ok(open.indexOf('useReplay(') < open.indexOf('keepReplay()'), 'kept only after it was shown');
  // E and F
  assert.match(css, /\.replayline\.bad\{[^}]*color:var\(--warn-text\)/);
  assert.ok(css.indexOf('.replayline{') < css.indexOf('.replayline.bad{'), 'after .replayline');
  assert.match(css, /\.replayline\.hint\{margin:0\}/);
  assert.match(css, /\.replayrow \+ \.replayline\.hint\{margin:6px 0 0\}/);
  assert.ok(css.indexOf('.replayline.hint{margin:0}') < css.indexOf('.replayrow + .replayline.hint{'), 'the row rule comes later');
});

// ------------------------------------------------------------------ round 42: the sideways chart

test('drive round 42: the sideways box is built in layout beside the G chart box, with its exact texts', () => {
  const l = shown(body('layout'));
  const row = l.slice(l.indexOf("class: 'replayboxes'"), l.indexOf("class: 'viewctl viewopts'"));
  assert.match(l, /h\('div', \{ class: 'replayboxes', id: 'replayboxes' \}/);
  assert.ok(row.indexOf("id: 'replayggbox'") > 0 && row.indexOf("id: 'replayggbox'") < row.indexOf("id: 'replayslidebox'"), 'the G chart first, the sideways chart under it (round 60: a column)');
  assert.ok(l.indexOf("class: 'replayboxes'") < l.indexOf("class: 'viewctl viewopts'") && l.indexOf("class: 'replayboxes'") > l.indexOf("id: 'replaymapbox'"));
  const box = row.slice(row.indexOf("id: 'replayslidebox'"));
  assert.match(box, /^id: 'replayslidebox', hidden: true/);
  assert.match(row, /h\('div', \{ class: 'replayslidebox', id: 'replayslidebox', hidden: true \}/);
  assert.match(box, /id: 'slidewhole'[^]*'Whole drive'/);
  assert.match(box, /checked: localStorage\.getItem\(SLIDE_WHOLE_KEY\) !== 'hidden'/);
  assert.match(box, /localStorage\.setItem\(SLIDE_WHOLE_KEY/);
  const bar = box.slice(box.indexOf("class: 'ggbar'"), box.indexOf("h('canvas'"));
  assert.ok(bar.indexOf("id: 'slidewhole'") < bar.indexOf("id: 'slide-helpbtn'") && bar.indexOf("id: 'slide-helpbtn'") < bar.indexOf("id: 'slidesize'"), 'whole, ?, size');
  assert.ok(bar.includes("'aria-controls': 'slide-help'") && bar.includes("'aria-label': 'What the sideways chart shows'") && bar.includes("'aria-expanded': 'false'"));
  assert.match(bar, /onclick: \(\) => toggleBoxHelp\('slide-helpbtn', 'slide-help'\)/);
  assert.match(bar, /onclick: \(\) => setSlideSize\(!\$\('#replayslidebox'\)\.classList\.contains\('big'\)\)/);
  // round 101: no title (the tooltip shows the value under the mouse), its label stays
  assert.match(box, /h\('canvas', \{ class: 'replayslide', id: 'replayslide', role: 'img',\s*'aria-label': 'Sideways chart of the part of the drive played so far' \}\)/);
  assert.ok(box.indexOf("id: 'replayslide'") < box.indexOf("id: 'slidescore'"), 'the score line under the canvas');
  // round 88: the words and the value's span are one key, put together by withNodes
  assert.match(box, /h\('div', \{ class: 'slidescore', id: 'slidescore' \}, \.\.\.withNodes\('Sideways score: \{0\}', h\('span', \{ id: 'slidescoreval' \}, '–'\)\),/);
  assert.deepEqual(i18n.withNodes('Sideways score: {0}', 'SPAN'), ['Sideways score: SPAN'], 'the words, then the span');
  assert.deepEqual(i18n.withNodes('Sideways score: {0}', { span: 1 }), ['Sideways score: ', { span: 1 }]);
  const panel = box.slice(box.indexOf("id: 'slide-help'"));
  assert.match(panel, /^id: 'slide-help', hidden: true/);
  assert.equal([...panel.matchAll(/h\('p', \{\}/g)].length, 4); // round 50: a paragraph on the list of the best slides
  const p1 = panel.indexOf("'The triangle at the bottom is the car. The dot moves away from it when the car slides: to the left in a left turn, to the right in a right turn. The dot\\'s angle from the middle line is the slide angle, and its distance from the triangle is how fast the car moves laterally, in km/h.'");
  const p2 = panel.indexOf("'Sideways score: one number for the whole drive. Every slide adds to it: the bigger the slide angle and the higher the speed, the more it adds. A smooth slide counts in full: the angle goes up once and comes down once. If the angle goes up and down more than that, the slide loses part of its score. A slide counts when its angle is over 5° for at least 0.3 s. A slide that ends with the car stopped scores nothing.'");
  // round 52: the list holds every slide of the drive
  const p2b = panel.indexOf("h('p', {}, 'The arrow next to the score opens the list of all the slides of the drive, the best first. Click a slide to jump to its start.')");
  const p3 = panel.indexOf("'Double-click the sideways chart to clear the part you have played.'");
  assert.ok(p1 > 0 && p2 > p1 && p2b > p2 && p3 > p2b, 'four paragraphs in order, the list one between the score and the double-click');
  assert.ok(!l.includes("class: 'simhelp', id: 'slide-help'"));
  assert.match(l, /\$\('#replayslide'\)\.addEventListener\('dblclick', clearSlide\);/);
  assert.match(l, /onThemeChange\(\(\) => \{[^}]*drawSlide\(\);[^}]*\}\)/);
  assert.match(l, /RP\.slide\) RP\.slide\.stale = RP\.slide\.cloudStale = true/);
  assert.match(l, /setSlideSize\(localStorage\.getItem\(SLIDE_SIZE_KEY\) === 'big' && !ggBig, false\);/); // round 60: one big at a time
  const size = body('setSlideSize');
  for (const t of ["'Make the chart bigger'", "'Make the chart smaller'", "'−'", 'SLIDE_SIZE_KEY', 'drawSlide()']) assert.ok(size.includes(t), t);
});

test('drive round 42, round 60: the sideways chart opens from its tab (no checkbox now), shown with a run, remembered, collapsed at first', () => {
  const l = shown(body('layout'));
  const opts = l.slice(l.indexOf("class: 'viewctl viewopts'"), l.indexOf("id: 'viewempty'"));
  assert.ok(!opts.includes("'Sideways chart'") && !src.includes("id: 'slidewrap'") && !src.includes("id: 'slidebox'"), 'round 60: the checkbox is gone');
  assert.match(l, /id: 'slidetab'[^]*h\('span', \{ class: 'sign' \}, '▸'\), ' Sideways chart'/);
  for (const k of ["SLIDE_KEY = 'acr-car-lab-slidechart'", "SLIDE_WHOLE_KEY = 'acr-car-lab-slidewhole'", "SLIDE_SIZE_KEY = 'acr-car-lab-slidesize'"]) assert.ok(src.includes(`const ${k};`), k);
  // open only when kept as 'shown': collapsed at first (round 99: CHART_OPEN reads every chart of CHARTS so)
  assert.match(src, /slide: \['slidetab', 'slidestrip', SLIDE_KEY, \(\) => drawSlide\(\)\]/);
  assert.match(src, /const CHART_OPEN = Object\.fromEntries\(Object\.entries\(CHARTS\)\.map\(\(\[name, \[, , key\]\]\) => \[name, localStorage\.getItem\(key\) === 'shown'\]\)\);/);
  const set = body('setChartOpen');
  // round 99: the tab, the strip, the key and the drawing from CHARTS, by the chart's name
  assert.match(set, /const \[tab, strip, key, draw\] = CHARTS\[name\];/);
  assert.match(set, /localStorage\.setItem\(key, open \? 'shown' : 'hidden'\);\s*showCharts\(\);/);
  assert.match(set, /if \(open\) draw\(\);/);
  assert.match(body('renderAll'), /showCharts\(\);/);
  assert.match(body('showCharts'), /\$\('#replayslidebox'\)\.hidden = !\(on && CHART_OPEN\.slide\);/);
  assert.doesNotMatch(css, /#slidewrap/);
});

test('drive round 42: drawMoment marks the sideways pieces with ggSpan, drawn or not; a double-click, Close and a new run clear', () => {
  const d = body('drawMoment');
  assert.ok(d.includes('const sl = slideState(R.cols);'));
  assert.match(d, /ggSpan\(sl\.time \?\? R\.time, R\.time, R\.cols\.t\[0\], sl\.pts\.step, sl\.pts\.side\.length\)/);
  assert.match(d, /if \(!sl\.seen\[p\]\) markSlide\(sl, p\)/);
  assert.ok(d.indexOf('markSlide(') < d.indexOf('drawSlide()') && d.indexOf('drawGG()') < d.indexOf('slideState('));
  for (const f of ['slideAt', 'slidePoints', 'slideScale', 'slideRing', 'sidewaysScore']) assert.ok(new RegExp(String.raw`import \{[^}]*\b${f}\b[^}]*\} from '\./telemetry\.js'`).test(src), f);
  assert.match(body('clearSlide'), /\.seen\.fill\(0\)/);
  assert.match(body('useReplay'), /RP\.slide = null;/);
  assert.match(body('closeReplay'), /RP\.slide = null;/);
  assert.match(src, /\bslide: null\b/);
  const st = body('slideState');
  assert.match(st, /slidePoints\(cols\)/);
  // round 52: the edge is worked out by drawSlide for the size drawn, not here
  assert.match(st, /edge: null/);
  assert.doesNotMatch(st, /slideScale\(/);
  assert.match(st, /sidewaysScore\(cols\)/);
  // a piece is marked even when the box is hidden, but nothing is measured then
  const m = body('markSlide');
  assert.match(m, /c\.offsetParent === null\) \{ sl\.stale = true; return; \}/);
  assert.match(m, /slideXY\(/);
});

test('drive round 42: drawSlide places every layer with one helper, the car at the bottom middle, rays and rings from the car', () => {
  assert.match(src, /const slideXY = \(side, ahead, W, H, edge\) => \{/);
  const xy = src.slice(src.indexOf('const slideXY'), src.indexOf('const slideXY') + 600);
  assert.match(xy, /cx = W \/ 2, cy = H - 14, k = \(cy - 8\) \/ edge/);
  assert.match(xy, /Math\.max\(2, Math\.min\(W - 2, cx \+ ux \* k\)\)/);
  assert.match(xy, /Math\.max\(2, Math\.min\(cy, cy - uy \* k\)\)/);
  // round 44: the distance from the car is the sideways speed, the direction is where the car goes
  const fn = new Function(`${src.slice(src.indexOf('const slideXY'), src.indexOf('\n};\n', src.indexOf('const slideXY')) + 3)}\nreturn slideXY;`)();
  const W = 150, H = 128, edge = 40, cx = 75, cy = 114, k = (cy - 8) / edge; // the small canvas
  const at = (side, ahead) => fn(side, ahead, W, H, edge);
  const near2 = (p, x, y, m) => assert.ok(Math.abs(p[0] - x) < 1e-9 && Math.abs(p[1] - y) < 1e-9, `${m}: ${p}`);
  near2(at(0, 100), cx, cy, 'straight and fast: at the car');
  near2(at(0, 0), cx, cy, 'standing: at the car');
  const r30 = Math.PI / 6;
  near2(at(30, 30 / Math.tan(r30)), cx + 30 * Math.sin(r30) * k, cy - 30 * Math.cos(r30) * k, '30 degrees at 60 km/h: 30 km/h out, on the 30 degree ray');
  near2(at(15, 15 / Math.tan(r30)), cx + 15 * Math.sin(r30) * k, cy - 15 * Math.cos(r30) * k, '30 degrees at 30 km/h: 15 km/h out');
  near2(at(-10, 10), cx - 10 * Math.SQRT1_2 * k, cy - 10 * Math.SQRT1_2 * k, 'the car goes to its right: the chart shows it on the left (a slide in a right turn)');
  near2(at(20, -20), cx + 20 * Math.SQRT1_2 * k, cy, 'backwards: on the base line');
  near2(at(500, 0), W - 2, cy, 'beyond the edge: on the border');
  near2(at(NaN, 5), cx, cy, 'not a number: at the car');
  const g = body('drawSlide');
  assert.equal([...g.matchAll(/drawImage\(/g)].length, 2, 'cloud and played pieces');
  assert.equal([...g.matchAll(/slideXY\(/g)].length, 2, 'the layers and the dot now go through the helper (the layer loop and the moment)');
  assert.match(g, /slideAt\(R\.cols, sl\.index\)/);
  for (const v of ['--accent', '--muted-text', '--line', '--fg-strong']) assert.ok(g.includes(`'${v}'`), v);
  assert.match(g, /devicePixelRatio/);
  assert.match(g, /stale/);
  assert.match(g, /\.checked/);
  // the base line, a half ring at every ring step with its number, a ray every 15 degrees from -75 to 75
  assert.match(g, /ctx\.moveTo\(0, cy\); ctx\.lineTo\(W, cy\)/);
  assert.match(g, /const ring = slideRing\(edge\);\s*for \(let v = ring; v <= edge \+ 1e-9; v \+= ring\)/);
  assert.match(g, /ctx\.arc\(cx, cy, v \* k, Math\.PI, 2 \* Math\.PI\)/);
  assert.match(g, /ctx\.fillText\(String\(v\), cx \+ 3, cy - v \* k \+ 10\)/);
  assert.match(g, /for \(let a = -75; a <= 75; a \+= 15\) \{\s*if \(a === 0\) \{ ctx\.moveTo\(cx, cy\); ctx\.lineTo\(cx, cy - R0\); continue; \}/);
  assert.match(g, /cx - Math\.sin\(a \* Math\.PI \/ 180\) \* R0, cy - Math\.cos\(a \* Math\.PI \/ 180\) \* R0/);
  // the labels: 15, 30 and 45 on a big chart (W of 200 and more), 30 only on a small one, inside the box
  assert.match(g, /const labels = W >= 200 \? \[15, 30, 45\] : \[30\]/);
  assert.match(g, /ctx\.measureText\(text\)\.width/);
  assert.match(g, /`\$\{m\}°`/);
  assert.match(g, /Math\.min\(R0 - 10, \(cx - half\) \/ Math\.abs\(sin\)\)/);
  // round 88: the charts' font, with Japanese's fonts before the generic family
  assert.match(g, /ctx\.font = CANVAS_FONT;/);
  assert.match(src, /\nconst CANVAS_FONT = '10px -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif';\n/);
  // the car: a small triangle
  assert.match(g, /ctx\.moveTo\(cx, cy - 6\); ctx\.lineTo\(cx \+ 4, cy \+ 5\); ctx\.lineTo\(cx - 4, cy \+ 5\); ctx\.closePath\(\); ctx\.fill\(\)/);
  assert.match(g, /ctx\.arc\(x, y, 3, 0, 2 \* Math\.PI\)/);
  // the score line: set only when it changed, a dash without a score
  assert.match(g, /sl\.score \? String\(sl\.score\.score\) : '–'/);
  assert.match(g, /textContent !== /);
  assert.doesNotMatch(src.slice(src.indexOf('function drawSlide'), src.indexOf('function drawSlide') + 6000), /for \(let p = 0; p < [^)]*\.n\b/);
});

test('drive round 42: the sideways chart\'s css: the column (round 60), the square canvas in two sizes, the score line, the help panel', () => {
  assert.match(css, /\.replayboxes\{[^}]*position:absolute[^}]*display:flex;flex-direction:column;align-items:flex-start;gap:8px/);
  assert.match(css, /\.replayggbox,\.replayslidebox\{[^}]*position:relative/);
  assert.match(css, /\.replayslidebox\[hidden\]\{display:none\}/);
  // the width is the G chart canvas's (150 px, big the same min(...)); the height is in the next test
  assert.match(css, /\.replayslidebox\{--sw:150px\}/);
  assert.match(css, /\.replayslidebox\.big\{--sw:min\(300px, max\(150px, calc\(100cqw - 180px\)\)\)\}/);
  assert.match(css, /@container \(max-width:800px\)\{[^@]*\.replayslidebox\.big\{--sw:min\(300px, max\(150px, calc\(100cqw - 340px\)\)\)\}/);
  assert.match(css, /\.slidescore\{[^}]*font-size:11\.5px[^}]*color:var\(--muted-text\)[^}]*border-top:1px solid var\(--line\)[^}]*padding:2px 6px/);
  assert.match(css, /\.slidescore span\{[^}]*color:var\(--fg-strong\)/);
  assert.match(css, /#slide-help\{left:-1px;bottom:100%;margin-bottom:6px\}/);
});

test('drive round 42: the README names the sideways chart and its score', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('**Sideways chart**'));
  assert.ok(readme.includes('sideways score'));
  assert.ok(readme.includes('how fast the car moves sideways'), 'the dot is the sideways speed');
  assert.ok(readme.includes('every slide adds to it, more for a bigger slide angle and a higher speed'), 'the score is a score, not a length');
  assert.ok(!readme.includes('metres moved sideways'), 'not metres');
  assert.ok(!readme.includes('every minute'), 'not per minute');
  assert.ok(!readme.includes('against where its nose points'), 'the first wording is gone');
  // round 50: smooth slides count in full; a slide is over 5° for at least 0.3 s
  assert.ok(readme.includes('a smooth slide counts in full'), 'smooth');
  assert.ok(readme.includes('over 5° for at least 0.3 s'), 'what counts as a slide');
  assert.ok(!readme.includes('counting only a slide angle over 5°'), 'the old wording is gone');
});

test('drive round 42 fix 1: the sideways box is as tall as the G chart box: its canvas is shorter by the score line\'s fixed height', () => {
  const line = /\.slidescore\{[^}]*box-sizing:border-box[^}]*;height:(\d+)px/.exec(css);
  assert.ok(line, 'the score line has a fixed height, border box');
  assert.match(css, /\.slidescore\{[^}]*line-height:\d+px/);
  assert.match(css, new RegExp(String.raw`\.replayslide\{[^}]*display:block[^}]*width:var\(--sw\)[^}]*height:calc\(var\(--sw\) - ${line[1]}px\)`));
  assert.doesNotMatch(css, /\.replayslide\{[^}]*aspect-ratio/);
  // the G chart canvas stays square at the same width, so the boxes' heights differ by nothing
  assert.match(css, /\.replaygg\{[^}]*width:150px;aspect-ratio:1/);
  assert.match(css, /\.replayggbox\.big \.replaygg\{width:min\(300px, max\(150px, calc\(100cqw - 180px\)\)\)\}/);
  // the drawing takes its scale and base line from the height, labels from the width
  const g = body('drawSlide');
  assert.match(g, /cy = H - 14, k = \(cy - 8\) \/ edge/);
  // round 45: two labels under the base line, the shorter words when the long ones would come near the car
  // round 88: the words in the language in force, looked up once (turnWords) and measured as they are drawn
  assert.match(g, /const \[leftTurn, rightTurn, left, right\] = turnWords\(\);/);
  assert.match(g, /const wide = Math\.max\(ctx\.measureText\(leftTurn\)\.width, ctx\.measureText\(rightTurn\)\.width\) > cx - 14;/);
  assert.match(g, /const names = wide \? \[left, right\] : \[leftTurn, rightTurn\];/);
  assert.match(shown(body('turnWords')), /turnWordsSeen = \['Left turn', 'Right turn', 'Left', 'Right'\];/);
  assert.match(g, /ctx\.textAlign = 'left';\s*ctx\.fillText\(names\[0\], 4, H - 3\);\s*ctx\.textAlign = 'right';\s*ctx\.fillText\(names\[1\], W - 4, H - 3\);/);
  assert.ok(g.indexOf("names[0]") > g.indexOf("ctx.fillStyle = col('--muted-text')"), 'in the muted colour');
  assert.match(g, /\(cx - half\) \/ Math\.abs\(sin\)/);
});

test('drive round 42 fix 1: the column of boxes lets the pointer through; the two boxes and the tabs take it', () => {
  assert.match(css, /\.replayboxes\{[^}]*pointer-events:none/);
  assert.match(css, /\.replayggbox,\.replayslidebox\{[^}]*pointer-events:auto/);
  assert.match(css, /\.charttab\{[^}]*pointer-events:auto/);
  // the help panels and every control are inside the column
  const l = shown(body('layout'));
  const row = l.slice(l.indexOf("class: 'replayboxes'"), l.indexOf("class: 'viewctl viewopts'"));
  for (const id of ['ggtab', 'ggstrip', 'ggwhole', 'gg-helpbtn', 'ggsize', 'replaygg', 'gg-help', 'slidetab', 'slidestrip', 'slidewhole', 'slide-helpbtn', 'slidesize', 'replayslide', 'slide-help']) assert.ok(row.includes(`id: '${id}'`), id);
});

test('drive round 43: the best slides are an orange band under the line of the map, with a Slides checkbox beside Colours and a line in the help', () => {
  const l = shown(body('layout'));
  // the checkbox: directly after Colours, the same look, its key and its title
  assert.match(l, /h\('label', \{ class: 'mapcolwrap', id: 'mapslidewrap',\s*title: 'Orange edge: the best slides of the drive\. The stronger the colour, the higher the slide\\'s score\.' \},\s*h\('input', \{ type: 'checkbox', id: 'mapslides'[^]*'Slides'\)/);
  assert.ok(l.indexOf("'Colours'") >= 0 && l.indexOf("id: 'mapslidewrap'") > l.indexOf("'Colours'") &&l.indexOf("id: 'mapslidewrap'") < l.indexOf("id: 'map-helpbtn'"), 'between Colours and the ?');
  assert.ok(src.includes("const MAPSLIDES_KEY = 'acr-car-lab-mapslides';"));
  assert.match(l, /checked: localStorage\.getItem\(MAPSLIDES_KEY\) === '1'/);
  assert.doesNotMatch(l, /MAPSLIDES_KEY\) !== '0'/, 'round 58: nothing stored is not ticked');
  assert.ok(src.includes("const MAPSLIDES_KEY = 'acr-car-lab-mapslides'; // localStorage: '1' = the map with the band on the best slides"));
  assert.match(l, /localStorage\.setItem\(MAPSLIDES_KEY, e\.target\.checked \? '1' : '0'\)/);
  // the help: one more paragraph straight after the colours one (round 84c follow-up 1: then the Slides checkbox's line)
  const mapSrc = l.slice(l.indexOf("id: 'replaymapbox'"), l.indexOf("id: 'replayggbox'"));
  const panel = mapSrc.slice(mapSrc.indexOf("id: 'map-help'"));
  assert.match(panel, /'Map colours: red where the car slows down, green where it speeds up\.'\),\s*h\('p', \{\}, 'Orange edge on the line: the best slides of the drive, 7 at most\. The stronger the colour, the higher that slide\\'s score\.'\),\s*h\('p', \{\}, 'Slides: this checkbox shows or hides the orange edge\.'\),\s*h\('p', \{\}, 'Click the line/);
  assert.ok(!src.includes('the more the car moved sideways'), 'round 50: the old texts are gone');
  // the drawing: before the line; --slide, 9.5 px, round joins and caps; alpha 0.4 + 0.55 v on both parts
  const m = body('drawMap');
  assert.match(m, /getElementById\('mapslides'\)\?\.checked/);
  assert.match(m, /RP\.map\[`\$\{part\}Slides`\]/);
  assert.match(m, /lineWidth = 9\.5/);
  assert.match(m, /strokeStyle = col\('--slide'\)/);
  assert.doesNotMatch(m.slice(m.indexOf('lineWidth = 9.5'), m.indexOf("for (const [part, colour]")), /--accent/, 'the band is not the accent');
  assert.ok(m.indexOf('lineWidth = 9.5') > 0 && m.indexOf('lineWidth = 9.5') < m.indexOf("['behind', '--muted-text']"), 'the band is drawn before the line');
  const band = m.slice(m.indexOf('lineWidth = 9.5'), m.indexOf("for (const [part, colour]"));
  assert.match(band, /lineJoin = 'round'/);
  assert.match(band, /lineCap = 'round'/);
  assert.match(band, /globalAlpha = 0\.4 \+ 0\.55 \* value;/);
  assert.doesNotMatch(band, /0\.6|'behind' \?|\* \(part/, 'no factor for the part driven: one strength');
  assert.match(band, /if \(!v\)/, 'only the marked segments');
  assert.doesNotMatch(band, /forEach\([^\n]*stroke\(/);
  assert.doesNotMatch(band, /for \([^\n]*\) [^\n]*stroke\(/);
  assert.equal([...band.matchAll(/\.stroke\(/g)].length, 1, 'one stroke call, for a whole run');
  // neighbouring segments of one value are one subpath: moveTo only when a run starts
  assert.match(band, /v !== value/);
  assert.equal([...band.matchAll(/\.moveTo\(/g)].length, 1, 'one moveTo, where a run starts');
  // everything after the band is as before
  const after = m.slice(m.indexOf('lineWidth = 9.5'));
  assert.match(after, /ctx\.globalAlpha = 1;\s*ctx\.lineCap = 'butt';\s*\}\s*ctx\.lineWidth = 1\.5;\s*ctx\.lineJoin = 'round';/);
  // the colour: --slide, an orange, in each of the three blocks that set --accent
  assert.equal([...css.matchAll(/--accent:#[0-9A-Fa-f]{6};/g)].length, 3);
  assert.equal([...css.matchAll(/--accent:#[0-9A-Fa-f]{6}; --slide:#(?:D9580B|FF8A1F);/g)].length, 3, '--slide next to every --accent');
  assert.equal([...css.matchAll(/--slide:#D9580B;/g)].length, 1, 'light');
  assert.equal([...css.matchAll(/--slide:#FF8A1F;/g)].length, 2, 'dark, twice');
  assert.match(css.slice(0, css.indexOf('@media')), /--slide:#D9580B/);
  // the pointer rules leave the label out as they do Colours
  assert.match(body('pointInMap'), /\['mapcolwrap', 'mapslidewrap', 'map-helpbtn', 'helpbtn', \.\.\.VIEW_HELPS\.map\(\(\[id\]\) => id\)\]/);
  // the css: the two labels in one row on the map's bottom edge, the row lets the pointer through, the ? stays right
  assert.match(css, /\.mapchecks\{[^}]*position:absolute[^}]*left:1px[^}]*bottom:1px[^}]*display:flex[^}]*pointer-events:none/);
  assert.match(css, /#map-helpbtn\{position:absolute;right:1px;bottom:1px/);
  assert.match(l, /h\('div', \{ class: 'mapchecks' \},\s*h\('label', \{ class: 'mapcolwrap', id: 'mapcolwrap'/);
});

test('drive round 48: the map zooms out to the drive\'s own size: the wheel and a kept radius are limited by mapReach', () => {
  assert.match(src, /import \{[^}]*\bmapReach\b[^}]*\} from '\.\/telemetry\.js'/);
  // the wheel
  assert.match(body('mapWheel'), /mapZoom\(RP\.mapRadius, e\.deltaY, e\.deltaMode, mapReach\(S\.replay\.cols\)\)/);
  // a kept radius is read without an upper limit (no drive yet), then limited when a drive is loaded
  assert.match(body('storedMapRadius'), /mapZoom\([^\n]*, 0, 0, MAP_RADIUS_KEPT_MAX\);/);
  assert.ok(src.includes('const MAP_RADIUS_KEPT_MAX = 1e6;'));
  assert.match(body('useReplay'), /RP\.mapRadius = mapZoom\(RP\.mapRadius, 0, 0, mapReach\(cols\)\);/);
  // the kept value is written only after a wheel turn, as before
  assert.equal([...src.matchAll(/localStorage\.setItem\(MAPRADIUS_KEY/g)].length, 1);
  assert.ok(body('mapWheel').includes('localStorage.setItem(MAPRADIUS_KEY'));
  // no other call of mapZoom
  assert.equal([...src.matchAll(/mapZoom\(/g)].length, 3, 'storedMapRadius, mapWheel, useReplay');
});

test('drive round 48, round 52, round 60, round 84b, round 94, round 102, round 117, round 129 (and its fix 1): the options row, from the left: Road, Arrows, Wheels welded, Tyres, Floor, Crew, Heavy parts, then the view\'s ?', () => {
  const l = shown(body('layout'));
  const opts = l.slice(l.indexOf("class: 'viewctl viewopts'"), l.indexOf("id: 'viewempty'"));
  const row = opts.slice(opts.indexOf("h('div', { class: 'viewrow' }"));
  // round 84b: Float moved to the top row, Heavy parts added after Tyres;
  // its follow-up 1: kN and Dampers off moved to the top row too; round 94: Road right after Pedals; round 102: Pedals gone;
  // round 117: Arrows right after Road; round 123: Collision boxes gone; round 129: Floor between Tyres and Heavy parts;
  // its fix 1: Crew between Floor and Heavy parts
  const names = ['Road', 'Arrows', 'Wheels welded', 'Tyres', 'Floor', 'Crew', 'Heavy parts'];
  const seen = [...row.matchAll(/\}\), '([^']+)'\)/g)].map(m => m[1]);
  assert.deepEqual(seen, names, 'round 60: the two chart checkboxes are gone, nothing else in between');
  const labels = [...row.matchAll(/h\('label', \{ class: 'exag[^']*'[^}]*\}/g)].map(m => m[0]);
  assert.equal(labels.length, 7);
  assert.match(labels[0], /id: 'roadwrap'/, 'round 102: the first label of the row');
  assert.match(labels[1], /id: 'arrowswrap'/, 'round 117');
  assert.match(labels[2], /id: 'weldbox'/);
  // round 88 fix 1: read as it shows in English, so a label wrapped in tr is seen too
  assert.ok(!srcShown.includes("'Sideways chart'),") && !srcShown.includes("'G chart'),"), 'no label G chart or Sideways chart anywhere');
  for (const id of ['slidewrap', 'ggwrap', 'slidebox', 'ggbox']) assert.ok(!src.includes(`'${id}'`) && !src.includes(`#${id}`) && !css.includes(`#${id}`), id);
  // round 60: after the last checkbox (round 84b follow-up 1: Heavy parts), in the same row, the panel of the view's help (out of the row's flow) and its ? last
  const tail = row.slice(row.indexOf("'Heavy parts')"));
  assert.match(tail, /^'Heavy parts'\),\s*(?:\/\/[^\n]*\s*)?h\('div', \{ class: 'simhelp', id: 'simhelp', hidden: true \}\),\s*h\('button', \{ type: 'button', class: 'helpbtn', id: 'helpbtn', hidden: true, 'aria-expanded': 'false',\s*'aria-controls': 'simhelp', 'aria-label': 'How the 3D view works', onclick: toggleHelp \}, '\?'\)\)\),\s*h\('div', \{ class: 'viewempty', $/, 'the last item of the row, and of the options');
  assert.equal(src.split("id: 'helpbtn'").length, 2, 'one ? of the view');
  // its look as before (round, 26 px, over .viewctl button), but in the row's flow; the panel above the row, right edges level
  // fix 1: the shared rules carry the look only; each place is set where it is used (no declaration that nothing uses)
  assert.match(css, /\.helpbtn,\.viewctl \.helpbtn\{width:26px;height:26px;border-radius:50%;padding:0;/);
  assert.match(css, /#helpbtn\{margin-left:8px\}/);
  assert.match(css, /\.viewopts \.viewrow\{position:relative\}/);
  assert.match(css, /#simhelp\{position:absolute;z-index:6;right:0;bottom:100%;margin-bottom:6px;width:max-content\}/);
  assert.match(css, /\.simhelp\{max-width:360px;font-size:12px;/);
  const shared = css.replace(/\/\*[^]*?\*\//g, '').match(/(?:^|\})\s*(\.simhelp|\.helpbtn,\.viewctl \.helpbtn)\{[^}]*\}/g);
  assert.equal(shared.length, 2);
  for (const r of shared) assert.doesNotMatch(r, /(position|left|right|top|bottom):/, r);
  // the timeline's ? and help stay where they are
  assert.match(css, /\.replaybar \.helpbtn\{position:absolute;right:10px;bottom:10px\}/);
  assert.match(css, /\.replaybar \.simhelp\{max-width:520px;margin-top:8px\}/);
  // round 60: the chart boxes in one column, the G chart's before (over) the sideways chart's, each with its tab before it
  const col = l.slice(l.indexOf("class: 'replayboxes'"), l.indexOf("class: 'viewctl viewopts'"));
  const at = id => col.indexOf(`id: '${id}'`);
  assert.ok(at('ggtab') > 0 && at('ggtab') < at('replayggbox') && at('replayggbox') < at('slidetab') && at('slidetab') < at('replayslidebox'), 'G chart tab, G chart box, sideways tab, sideways box');
});

test('drive round 123: the page has no Collision boxes checkbox (#boxes) and the view no showBoxes, boxSegs or box colour; the data stays for the brake lights', () => {
  const v3 = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  assert.ok(!src.includes("id: 'boxes'") && !src.includes('#boxes') && !srcShown.includes('Collision boxes'), 'no checkbox, no label');
  assert.ok(!src.includes('showBoxes') && !v3.includes('showBoxes'), 'no flag');
  assert.ok(!v3.includes('boxSegs') && !/\bbox: col\(/.test(v3) && !v3.includes("kind === 'box'"), 'no drawing of the boxes');
  assert.ok(src.includes('game.boxes = body.boxes;'), 'the boxes stay in the car, for the brake lights\' height');
  for (const f of ['es', 'ja']) assert.ok(!('Collision boxes' in JSON.parse(readFileSync(new URL(`../lang/${f}.json`, import.meta.url), 'utf8'))), f);
});

// ------------------------------------------------------------------ round 50: the list of the best slides

test('drive round 50: the score line ends with a button that opens and closes the list of the best slides', () => {
  const l = shown(body('layout'));
  const row = l.slice(l.indexOf("class: 'replayboxes'"), l.indexOf("class: 'viewctl viewopts'"));
  const box = row.slice(row.indexOf("id: 'replayslidebox'"));
  // the button after the number, inside the score line
  assert.match(box, /h\('div', \{ class: 'slidescore', id: 'slidescore' \}, \.\.\.withNodes\('Sideways score: \{0\}', h\('span', \{ id: 'slidescoreval' \}, '–'\)\),\s*h\('button', \{ type: 'button', class: 'ggsize', id: 'slidelistbtn', 'aria-controls': 'slidelist', 'aria-expanded': 'false',\s*'aria-label': 'List of the slides', title: 'List of the slides', onclick: \(\) => \{ const open = \$\('#slidelist'\)\.hidden; setSlideList\(open\); if \(open\) trackEvent\('setups-slide-list-open'\); \} \}, '▸'\)\),/);
  // the panel: in the box, after the score line, hidden at first
  assert.match(box, /h\('div', \{ class: 'slidelist', id: 'slidelist', hidden: true \}\)/);
  assert.ok(box.indexOf("id: 'slidescore'") < box.indexOf("id: 'slidelist'") && box.indexOf("id: 'slidelist'") < box.indexOf("id: 'slide-help'"));
  assert.ok(row.includes("id: 'slidelist'"), 'inside the row of boxes');
  // the key, closed when there is no value
  assert.ok(src.includes("const SLIDE_LIST_KEY = 'acr-car-lab-slidelist';"));
  assert.match(l, /setSlideList\(localStorage\.getItem\(SLIDE_LIST_KEY\) === 'open', false\);/);
  assert.equal([...src.matchAll(/localStorage\.setItem\(SLIDE_LIST_KEY/g)].length, 1, 'stored in setSlideList only');
  // setSlideList run on stand-ins of the panel, the button and the storage: the two states
  const fn = new Function('document', 'localStorage', 'SLIDE_LIST_KEY', `${body('setSlideList')}\nreturn setSlideList;`);
  const list = { hidden: true }, attrs = {}, btn = { textContent: '▸', setAttribute: (k, v) => { attrs[k] = v; } }, kept = {};
  const doc = { getElementById: id => ({ slidelist: list, slidelistbtn: btn })[id] ?? null };
  const store = { setItem: (k, v) => { kept[k] = v; } };
  const set = fn(doc, store, 'acr-car-lab-slidelist');
  set(true);
  assert.deepEqual([list.hidden, attrs['aria-expanded'], btn.textContent, kept['acr-car-lab-slidelist']], [false, 'true', '◂', 'open']);
  set(false);
  assert.deepEqual([list.hidden, attrs['aria-expanded'], btn.textContent, kept['acr-car-lab-slidelist']], [true, 'false', '▸', 'closed']);
  delete kept['acr-car-lab-slidelist'];
  set(true, false);
  assert.deepEqual([list.hidden, attrs['aria-expanded'], btn.textContent], [false, 'true', '◂']);
  assert.ok(!('acr-car-lab-slidelist' in kept), 'the stored choice is not written when the page starts');
  // no panel on the page: nothing happens
  assert.doesNotThrow(() => fn({ getElementById: () => null }, store, 'k')(true));
});

test('drive round 50: the rows are built from slides() once per drive, not when a frame is drawn; the empty line', () => {
  assert.match(src, /import \{[^}]*\bslides\b[^}]*\} from '\.\/telemetry\.js'/);
  const f = shown(body('fillSlideList'));
  // round 52: every slide the drive has (slides(..., Infinity)), headed Slides
  assert.match(f, /const best = slides\(cols, Infinity\);/);
  assert.match(f, /h\('div', \{ class: 'slidelisthead' \}, 'Slides'\)/);
  assert.ok(!src.includes("'Best slides'"), 'the old heading and button text are gone');
  assert.match(f, /h\('button', \{ type: 'button', class: 'sliderow', title: 'Jump to the start of this slide', onclick: \(\) => \{ trackEvent\('setups-slide-jump'\); jumpToSlide\(cols\.t\[s\.from\]\); \} \}/);
  assert.match(f, /slideRowTexts\(k, cols\.t\[s\.from\] - cols\.t\[0\], s\.score\)/);
  assert.match(f, /h\('span', \{ class: 'place' \}, place\), h\('span', \{\}, start\), h\('span', \{ class: 'score' \}, score\)/);
  assert.match(f, /best\.length \?[^]*: \[h\('div', \{ class: 'slidenone' \}, 'No slides in this drive\.'\)\]/);
  assert.match(f, /list\.replaceChildren\(/);
  // once per loaded drive: when the drive is taken on, and nowhere else
  assert.match(body('useReplay'), /fillSlideList\(cols\);/);
  assert.equal([...src.matchAll(/fillSlideList\(/g)].length, 2, 'its definition and useReplay');
  assert.equal([...src.matchAll(/\bslides\(/g)].length, 2, 'slides() is called in fillSlideList and, round 51, in drawTimeline (telemetry caches the list per drive)');
  for (const name of ['drawSlide', 'drawMoment', 'slideState', 'markSlide']) assert.ok(!body(name).includes('slides('), name);
  // the texts of a row, run: the place, the start as m:ss like the replay bar's clock, the score rounded
  const texts = new Function(`${body('clockText')}\n${src.slice(src.indexOf('const slideRowTexts'), src.indexOf('\n', src.indexOf('const slideRowTexts')))}\nreturn slideRowTexts;`)();
  assert.deepEqual(texts(0, 0, 35.4), ['1', '0:00', '35']);
  assert.deepEqual(texts(6, 75.4, 20.5), ['7', '1:15', '21']);
  assert.deepEqual(texts(2, 600.2, 3.49), ['3', '10:00', '3']);
  assert.deepEqual(texts(1, 59.9, 12), ['2', '0:59', '12'], 'the seconds as the replay clock shows them, not rounded up');
});

test('drive round 50: a click on a row sets the replay time to the slide\'s start as a click on the map\'s line does', () => {
  const j = body('jumpToSlide');
  assert.match(j, /R\.time = Math\.max\(R\.cols\.t\[0\], Math\.min\(R\.cols\.t\[R\.cols\.n - 1\], t\)\);\s*RP\.dirty = true;\s*updateReplayControls\(\);/);
  assert.match(body('mapPointerDown'), /R\.time = Math\.max\(R\.cols\.t\[0\], Math\.min\(R\.cols\.t\[R\.cols\.n - 1\], RP\.mapSnap\.time\)\);\s*RP\.dirty = true;\s*updateReplayControls\(\);/);
  assert.doesNotMatch(j, /playing/, 'playing or paused stays');
  // run on stand-ins
  let updates = 0;
  const S = { replay: { cols: { t: [10, 20, 30], n: 3 }, time: 10, playing: true } }, RP = { dirty: false };
  const jump = new Function('S', 'RP', 'updateReplayControls', `${j}\nreturn jumpToSlide;`)(S, RP, () => updates++);
  jump(25);
  assert.deepEqual([S.replay.time, RP.dirty, updates, S.replay.playing], [25, true, 1, true]);
  jump(5);
  assert.equal(S.replay.time, 10, 'not before the drive');
  jump(99);
  assert.equal(S.replay.time, 30, 'not after it');
  S.replay = null;
  assert.doesNotThrow(() => jump(15), 'no drive: nothing');
});

test('drive round 50: the css: the button at the right end of the 22 px score line, the panel right of the box, bottom-aligned, no taller, scrolling', () => {
  // the button looks like the size button and sits at the right end of the score line, out of its flow
  assert.match(css, /\.ggbar \.ggsize,\.slidescore \.ggsize\{font:12px -apple-system,"Segoe UI","Hiragino Sans","Yu Gothic UI","Meiryo",sans-serif;color:var\(--muted-text\)/);
  assert.match(css, /\.ggbar \.ggsize:hover,\.slidescore \.ggsize:hover\{color:var\(--accent-text\);border-color:var\(--accent-edge\)\}/);
  assert.match(css, /\.ggbar \.ggsize:focus-visible,\.slidescore \.ggsize:focus-visible\{outline:2px solid var\(--accent\)/);
  assert.match(css, /\.slidescore\{box-sizing:border-box;height:22px;[^}]*position:relative\}/);
  assert.match(css, /#slidelistbtn\{position:absolute;right:4px;top:2px;height:17px;line-height:15px\}/);
  // the panel
  const p = /\n\.slidelist\{([^}]*)\}/.exec(css);
  assert.ok(p, 'the panel has a rule');
  for (const d of ['position:absolute', 'z-index:4', 'left:calc(100% + 5px)', 'bottom:-1px', 'width:132px', 'max-height:calc(100% + 2px)',
    'overflow-y:auto', 'box-sizing:border-box', 'background:var(--surface)', 'border:1px solid var(--line)', 'border-radius:2px', 'pointer-events:auto']) {
    assert.ok(p[1].includes(d), d);
  }
  assert.ok(Number(/z-index:(\d+)/.exec(p[1])[1]) < Number(/\.boxhelp\{[^}]*z-index:(\d+)/.exec(css)[1]), 'under the help panels');
  assert.match(css, /\.slidelist\[hidden\]\{display:none\}/);
  assert.match(css, /\.slidelisthead\{[^}]*font-size:11\.5px[^}]*color:var\(--muted-text\)/);
  // the rows: as wide as the panel, tabular figures, the place muted, the score at the right end, hover and focus visible
  assert.match(css, /\.sliderow\{[^}]*display:flex[^}]*width:100%[^}]*font-variant-numeric:tabular-nums/);
  assert.match(css, /\.sliderow \.place\{[^}]*color:var\(--muted-text\)/);
  assert.match(css, /\.sliderow \.score\{margin-left:auto\}/);
  assert.match(css, /\.sliderow:hover\{color:var\(--accent-text\);background:var\(--accent-wash\)\}/);
  assert.match(css, /\.sliderow:focus-visible\{outline:2px solid var\(--accent\)/);
  assert.match(css, /\.slidenone\{[^}]*color:var\(--muted-text\)/);
});

test('drive round 51: the timeline marks the best slides in the colour of the map band while Slides on the map is ticked', () => {
  const t = body('drawTimeline');
  // the gate: the map's checkbox, then the same list as the map
  assert.match(t, /getElementById\('mapslides'\)\?\.checked/);
  assert.match(t, /slides\(R\.cols\)/);
  const at = t.indexOf("getElementById('mapslides')");
  const grey = t.indexOf("ctx.fillStyle = col('--muted');");
  assert.ok(at > 0 && grey > at, 'drawn before the grey shape');
  assert.ok(at > t.indexOf('const band = H - 14'), 'after the band is known');
  const b = t.slice(at, grey);
  // the colour: the map band's variable, read like the others
  assert.match(b, /ctx\.fillStyle = col\('--slide'\)/);
  // across: the times of the first and last record through the own span, at least 3 px (slideBlock)
  assert.match(b, /slideBlock\(T\[s\.from\], T\[s\.to\], from, to, W\)/);
  assert.match(b, /if \(!blk\) continue;/);
  // strength: the map band's formula, the best being the first of the list, and back to 1 after
  assert.match(b, /globalAlpha = 0\.4 \+ 0\.55 \* \(s\.score \/ list\[0\]\.score\)/);
  assert.match(b, /globalAlpha = 1;/);
  assert.ok(b.lastIndexOf('globalAlpha = 1;') > b.indexOf('globalAlpha = 0.4'), 'reset after the blocks');
  // down: the whole main band, between the two rows of marks, above the strip
  assert.match(b, /ctx\.fillRect\(blk\.x, 7, blk\.w, band - strip\)/);
  // the grey shape, the marks, the time now and the strip are as before, after it
  const rest = t.slice(grey);
  assert.match(rest, /m\.kind === 'air' \? 0 : H - 5 - strip, Math\.max\(2, x\(m\.to\) - a\), 5\)/);
  assert.match(rest, /ctx\.fillRect\(Math\.round\(x\(R\.time\)\) - 1, 0, 2, H\)/);
  assert.match(src, /import \{[^}]*\bslideBlock\b[^}]*\} from '\.\/telemetry\.js'/);
});

test('drive round 51: ticking or unticking Slides draws the timeline again at once', () => {
  const l = shown(body('layout'));
  assert.match(l, /localStorage\.setItem\(MAPSLIDES_KEY, e\.target\.checked \? '1' : '0'\); drawMap\(\); drawTimeline\(\);/);
  // the Colours checkbox does not touch the timeline
  assert.match(l, /localStorage\.setItem\(MAPCOL_KEY, e\.target\.checked \? '1' : '0'\); drawMap\(\); \}/);
});

test('drive round 51: the help of the timeline has a line for the orange blocks, with an orange swatch, right after the bump stop line', () => {
  const b = shown(body('renderReplayBar'));
  const help = b.slice(b.indexOf("id: 'replay-help'"));
  const bump = "h('p', {}, h('span', { class: 'swatch bump' }), 'Along the bottom: a wheel is on its bump stop, with the setup selected here.'),";
  const slide = "h('p', {}, h('span', { class: 'swatch slide' }), 'Orange: the best slides of the drive, the same as on the map. The Slides checkbox on the map turns them on.'),";
  assert.ok(help.includes(bump + '\n        ' + slide), 'directly after the bump stop line');
  assert.match(css, /\.swatch\.slide\{[^}]*background:var\(--slide\)/);
});

// ------------------------------------------------------------------ round 84b: the top row's checkboxes; Heavy parts

test('drive round 84b and its follow-up 1 (round 89: in two rows; round 97: Angles ×10 gone): top right, 3D, Front, Side, Top, then Float, kN, Dampers off; each unchanged but Float\'s name and title; none left in the options row', () => {
  const l = shown(body('layout'));
  const top = l.slice(l.indexOf("h('div', { class: 'viewctl' }"), l.indexOf("class: 'replaymapbox'"));
  const row = top.slice(top.indexOf("h('div', { class: 'viewrow' }"));
  assert.deepEqual([...row.matchAll(/\}\), '([^']+)'\)/g)].map(m => m[1]), ['Float', 'kN', 'Dampers off'], 'the checkboxes of the rows');
  // the four view buttons first, then (round 89: in the next row) Float
  assert.match(row, /^h\('div', \{ class: 'viewrow' \},\s*\.\.\.\['three', 'front', 'side', 'top'\]\.map\(v => h\('button', [^\n]*\n\s*\{ three: '3D', front: 'Front', side: 'Side', top: 'Top' \}\[v\]\)\)\),\s*(?:\/\/[^\n]*\s*)*h\('div', \{ class: 'viewrow' \},\s*h\('label', \{ class: 'exag', title: 'Keep the 3D view at the top of the window while the page scrolls' \},\s*h\('input', \{ type: 'checkbox', id: 'float',\s/);
  // each in a label.exag, its input, handler and ids as before (Float: its new name and title; Dampers off
  // still hidden at first), and Dampers off the last item of the row
  assert.match(row, /h\('div', \{ class: 'viewrow' \},\s*h\('label', \{ class: 'exag', title: 'Keep the 3D view at the top of the window while the page scrolls' \},\s*h\('input', \{ type: 'checkbox', id: 'float',\s*onchange: e => setFloat\(e\.target\.checked\) \}\), 'Float'\),\s*h\('label', \{ class: 'exag' \},\s*h\('input', \{ type: 'checkbox', id: 'units', onchange: \(\) => drawReadout\(\.\.\.lastReadout\) \}\), 'kN'\),\s*h\('label', \{ class: 'exag', id: 'dampbox', hidden: true \},\s*h\('input', \{ type: 'checkbox', id: 'nodamp', onchange: e => \{\s*if \(SIM\.sim\) \{ SIM\.sim\.dampers = !e\.target\.checked; SIM\.dirty = true; \}\s*\} \}\), 'Dampers off'\)\),\s*\/\/ the map of the line/);
  const opts = l.slice(l.indexOf("class: 'viewctl viewopts'"), l.indexOf("id: 'viewempty'"));
  for (const t of ["id: 'float'", "id: 'units'", "id: 'dampbox'", "id: 'nodamp'", "'Float'", "'kN'", "'Dampers off'"]) assert.ok(!opts.includes(t), `${t}: not in the options row`);
  for (const id of ['float', 'units', 'dampbox', 'nodamp']) assert.equal(src.split(`id: '${id}'`).length, 2, `one ${id}`);
  // what reads, shows and hides them finds them by their ids, as before
  assert.match(src, /SIM\.sim\.dampers = !\$\('#nodamp'\)\.checked;/);
  assert.match(src, /const inKN = \$\('#units'\)\?\.checked;/);
  assert.match(body('renderAll'), /for \(const id of \['#weldbox', '#dampbox'\]\) \$\(id\)\.hidden = !!S\.replay;/);
  // drive round 113 (the owner's ask): Float unticked at first and the view not floating at start, on every car
  assert.match(l, /\n {2}setFloat\(false\);\n/, 'not floating at start');
  assert.ok(!/setFloat\(true\)/.test(src), 'nothing makes it float but the checkbox');
  assert.ok(!/id: 'float', checked/.test(src) && !/checked: [^,]+,\s*onchange: e => setFloat\(/.test(src), 'Float unticked at first');
  // the old name nowhere: not in js/, the README, the stylesheet or the tests
  const old = 'Float' + ' on top';
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(!readme.includes(old) && !css.includes(old), 'README.md, app.css');
  for (const dir of ['../js/', './']) {
    for (const f of readdirSync(new URL(dir, import.meta.url), { recursive: true }).filter(f => f.endsWith('.js'))) {
      assert.ok(!readFileSync(new URL(dir + f.replaceAll('\\', '/'), import.meta.url), 'utf8').includes(old), `${dir}${f}`);
    }
  }
});

test('drive round 84b (round 129: after Floor; its fix 1: after Crew): Heavy parts directly after Crew, its title, ticked only when kept shown (round 98 fix 1: off at first), the view redrawn at once, no tracking', () => {
  const l = shown(body('layout'));
  const opts = l.slice(l.indexOf("class: 'viewctl viewopts'"), l.indexOf("id: 'viewempty'"));
  // follow-up 1: Dampers off moved to the top row, so the label is followed by the view's help (the slice ends at its id)
  const label = opts.slice(opts.indexOf("'Crew'),"), opts.indexOf("id: 'simhelp'"));
  assert.match(label, /^'Crew'\),\s*(?:\/\/[^\n]*\s*)*h\('label', \{ class: 'exag', title: 'The engine, the gearbox and the fuel tank' \},\s*h\('input', \{ type: 'checkbox', id: 'parts', checked: localStorage\.getItem\(PARTS_KEY\) === 'shown',\s*onchange: e => \{\s*localStorage\.setItem\(PARTS_KEY, e\.target\.checked \? 'shown' : 'hidden'\);\s*view\.showParts = e\.target\.checked;\s*view\.draw\(\);\s*\} \}\), 'Heavy parts'\),\s*(?:\/\/[^\n]*\s*)*h\('div', \{ class: 'simhelp', $/, 'directly after Crew, the last checkbox of the row');
  assert.doesNotMatch(label, /trackEvent/, 'no tracking event');
  assert.ok(src.includes("const PARTS_KEY = 'acr-car-lab-parts';"));
  assert.equal([...src.matchAll(/localStorage\.setItem\(PARTS_KEY/g)].length, 1);
  assert.equal([...src.matchAll(/localStorage\.getItem\(PARTS_KEY\)/g)].length, 1, 'read once, by the checkbox');
  assert.equal(src.split("id: 'parts'").length, 2, 'one Heavy parts');
  // round 98 fix 1: nothing kept is off; a choice made by hand ('shown' or 'hidden') is kept
  const checked = src.match(/id: 'parts', checked: ([^,]+),/)[1];
  const tick = v => new Function('localStorage', 'PARTS_KEY', `return ${checked};`)({ getItem: k => (k === 'acr-car-lab-parts' ? v : 'x') }, 'acr-car-lab-parts');
  assert.deepEqual([null, 'shown', 'hidden', 'yes'].map(tick), [false, true, false, false]);
  assert.ok(readFileSync(new URL('../README.md', import.meta.url), 'utf8').includes('**Heavy parts** (off at first, the choice kept)'));
  // the view starts in the stored state: as soon as it is made, from the checkbox
  assert.match(l, /\n {2}view = new View3D\(\$\('#view'\)\);\n {2}view\.showParts = \$\('#parts'\)\.checked;/);
});

test('drive round 129 (fix 1): Floor between Tyres and Crew, shown at rest and with a drive loaded, ticked unless kept hidden (nothing kept: ticked), kept as Heavy parts keeps its own, the view at rest drawn again (renderView: fix 1, without the floor\'s contact) and redrawn at once without its floor, no tracking', () => {
  const l = shown(body('layout'));
  const opts = l.slice(l.indexOf("class: 'viewctl viewopts'"), l.indexOf("id: 'viewempty'"));
  const label = opts.slice(opts.indexOf("'Tyres'),"), opts.indexOf("'Crew'),"));
  assert.match(label, /^'Tyres'\),\s*(?:\/\/[^\n]*\s*)*h\('label', \{ class: 'exag' \},\s*h\('input', \{ type: 'checkbox', id: 'floorbox', checked: localStorage\.getItem\(FLOOR_KEY\) !== 'hidden',\s*onchange: e => \{\s*localStorage\.setItem\(FLOOR_KEY, e\.target\.checked \? 'shown' : 'hidden'\);\s*view\.showFloor = e\.target\.checked;\s*renderView\(\);\s*view\.draw\(\);\s*\} \}\), 'Floor'\),\s*(?:\/\/[^\n]*\s*)*h\('label', \{ class: 'exag' \},\s*h\('input', \{ type: 'checkbox', id: 'crewbox', checked: [^\n]*\n(?:[^\n]*\n){4}\s*\} \}\), $/, 'between Tyres and Crew');
  // no id and no hidden on its label: shown at rest and with a drive loaded, as Tyres and Heavy parts
  assert.doesNotMatch(label.slice(label.indexOf("'Tyres'),") + 9), /hidden: true|id: '\w+wrap'/);
  assert.doesNotMatch(label, /trackEvent/, 'no tracking event');
  assert.ok(src.includes("const FLOOR_KEY = 'acr-car-lab-floor';"));
  assert.equal([...src.matchAll(/localStorage\.setItem\(FLOOR_KEY/g)].length, 1);
  assert.equal([...src.matchAll(/localStorage\.getItem\(FLOOR_KEY\)/g)].length, 1, 'read once, by the checkbox');
  assert.equal(src.split("id: 'floorbox'").length, 2, 'one Floor');
  // nothing kept or 'shown': ticked; 'hidden': not
  const checked = src.match(/id: 'floorbox', checked: ([^,]+),/)[1];
  const tick = v => new Function('localStorage', 'FLOOR_KEY', `return ${checked};`)({ getItem: k => (k === 'acr-car-lab-floor' ? v : 'x') }, 'acr-car-lab-floor');
  assert.deepEqual([null, 'shown', 'hidden'].map(tick), [true, true, false]);
  assert.ok(readFileSync(new URL('../README.md', import.meta.url), 'utf8').includes('**Floor** (on at first, the choice kept)'));
  // the view starts in the stored state: as soon as it is made, from the checkbox, after Heavy parts'
  assert.match(l, /\n {2}view\.showParts = \$\('#parts'\)\.checked;[^\n]*\n {2}view\.showFloor = \$\('#floorbox'\)\.checked;/);
});

test('drive round 129 fix 1: Crew between Floor and Heavy parts, shown whenever Heavy parts is, ticked unless kept hidden (nothing kept: ticked), kept, the view redrawn at once without the driver and co-driver, no tracking', () => {
  const l = shown(body('layout'));
  const opts = l.slice(l.indexOf("class: 'viewctl viewopts'"), l.indexOf("id: 'viewempty'"));
  const label = opts.slice(opts.indexOf("'Floor'),"), opts.indexOf("'Heavy parts'),"));
  assert.match(label, /^'Floor'\),\s*(?:\/\/[^\n]*\s*)*h\('label', \{ class: 'exag' \},\s*h\('input', \{ type: 'checkbox', id: 'crewbox', checked: localStorage\.getItem\(CREW_KEY\) !== 'hidden',\s*onchange: e => \{\s*localStorage\.setItem\(CREW_KEY, e\.target\.checked \? 'shown' : 'hidden'\);\s*view\.showCrew = e\.target\.checked;\s*view\.draw\(\);\s*\} \}\), 'Crew'\),\s*(?:\/\/[^\n]*\s*)*h\('label', \{ class: 'exag', title: 'The engine, the gearbox and the fuel tank' \},\s*h\('input', \{ type: 'checkbox', id: 'parts', checked: [^\n]*\n(?:[^\n]*\n){4}\s*\} \}\), $/, 'between Floor and Heavy parts');
  // no id and no hidden on its label: shown whenever Heavy parts is (neither is ever hidden)
  assert.doesNotMatch(label.slice(label.indexOf("'Floor'),") + 9), /hidden: true|id: '\w+wrap'/);
  assert.doesNotMatch(label, /trackEvent/, 'no tracking event');
  assert.ok(src.includes("const CREW_KEY = 'acr-car-lab-crew';"));
  assert.equal([...src.matchAll(/localStorage\.setItem\(CREW_KEY/g)].length, 1);
  assert.equal([...src.matchAll(/localStorage\.getItem\(CREW_KEY\)/g)].length, 1, 'read once, by the checkbox');
  assert.equal(src.split("id: 'crewbox'").length, 2, 'one Crew');
  const checked = src.match(/id: 'crewbox', checked: ([^,]+),/)[1];
  const tick = v => new Function('localStorage', 'CREW_KEY', `return ${checked};`)({ getItem: k => (k === 'acr-car-lab-crew' ? v : 'x') }, 'acr-car-lab-crew');
  assert.deepEqual([null, 'shown', 'hidden'].map(tick), [true, true, false]);
  assert.ok(readFileSync(new URL('../README.md', import.meta.url), 'utf8').includes('**Crew** (on at first, the choice kept)'));
  // the view starts in the stored state, after the Floor's
  assert.match(l, /\n {2}view\.showFloor = \$\('#floorbox'\)\.checked;[^\n]*\n {2}view\.showCrew = \$\('#crewbox'\)\.checked;/);
});

// Follow-up 2: `.viewctl .exag{display:flex}` is an author rule, so it beats the browser's own
// [hidden]{display:none}; a label of the view's rows that the page hides through `hidden` needs its own rule.
test('drive round 84b follow-up 2: every label of the 3D view\'s rows hidden through `hidden` has a [hidden]{display:none} rule that beats .viewctl .exag{display:flex}', () => {
  const l = shown(body('layout'));
  const ctl = l.slice(l.indexOf("h('div', { class: 'viewctl' }"), l.indexOf("id: 'viewempty'"));
  // the labels of both rows that start hidden, with their classes (taken from the page, not listed by hand)
  const hidden = [...ctl.matchAll(/h\('label', \{ class: '([^']*)', id: '([^']+)', hidden: true/g)].map(m => ({ id: m[2], classes: m[1].split(' ') }));
  assert.deepEqual(hidden.map(h => h.id).sort(), ['arrowswrap', 'dampbox', 'roadwrap', 'weldbox']); // round 102: no pedalwrap; round 117: arrowswrap
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m, at) => ({ sels: m[1].split(',').map(s => s.trim()), decl: m[2], at }));
  // specificity [ids, classes + attributes]; no element selectors in these rules
  const spec = sel => [(sel.match(/#[\w-]+/g) || []).length, (sel.match(/\.[\w-]+/g) || []).length + (sel.match(/\[[^\]]*\]/g) || []).length];
  const flex = rules.find(r => r.sels.includes('.viewctl .exag') && /display:flex/.test(r.decl));
  assert.ok(flex, 'the rule that shows the labels');
  const beats = (s, at) => { const [a, b] = spec(s), [fa, fb] = spec('.viewctl .exag'); return a > fa || (a === fa && (b > fb || (b === fb && at > flex.at))); };
  for (const { id, classes } of hidden) {
    const hits = rules.filter(r => /(^|;)\s*display:none\s*(;|$)/.test(r.decl)).flatMap(r => r.sels.map(s => ({ s, at: r.at })))
      .filter(({ s }) => s.startsWith('.viewctl ') && s.endsWith('[hidden]'))
      .filter(({ s }) => { const last = s.slice('.viewctl '.length, -'[hidden]'.length); return last === `#${id}` || classes.some(c => last === `.${c}`); })
      .filter(({ s, at }) => beats(s, at));
    assert.ok(hits.length > 0, `#${id}: no [hidden]{display:none} rule that beats .viewctl .exag`);
  }
  assert.match(css, /\.viewctl #dampbox\[hidden\]\{display:none\}/);
});

// ------------------------------------------------------------------ round 52: the pedals (round 102: the panel's, on every car)

test('drive round 52 (round 102): no Pedals checkbox: the pedals are the panel\'s on every car, shown while a drive is loaded', () => {
  const l = shown(body('layout'));
  assert.ok(!/pedalwrap|pedalbox/.test(l), 'no label and no checkbox');
  assert.ok(!src.includes('PEDAL_KEY') && !src.includes('acr-car-lab-pedals'), 'its key neither read nor written');
  assert.ok(!body('renderAll').includes('pedalwrap'));
  assert.ok(!css.includes('pedalwrap'));
  assert.ok(!src.includes("'The brake and throttle pedals as two bars next to the car, while a drive is played'"), 'nor its title');
});

test('drive round 52 (round 102): the moment drawn gives the panel the pedals of the record shown, and the 3D view none', () => {
  const d = body('drawMoment');
  assert.match(d, /snap\.pedals = \{ gas: R\.cols\.gas\[mo\.index\], brake: R\.cols\.brake\[mo\.index\] \};/);
  const set = d.slice(d.indexOf('view.set('), d.indexOf(');', d.indexOf('view.set(')));
  assert.ok(set.length > 0 && !set.includes('pedals'), 'the view is given no pedals');
  // the same record as the readout's gear, speed and revs
  assert.match(d, /gearText\(R\.cols\.gear\[mo\.index\]\)/);
  assert.match(d, /R\.cols\.speedKmh\[mo\.index\]/);
  assert.ok(d.indexOf('snap.pedals') < d.indexOf('drawReadout('));
  // drawReadout hands them on (updatePedals shows them only with a drive: setupsPageText.test.js, round 107 fix 1)
  assert.match(body('drawReadout'), /const pedals = snap\?\.pedals \?\? null;/);
  assert.match(body('drawReadout'), /updatePedals\(parts, pedals\);/);
});

test('drive round 52 (round 102): the 3D view\'s help has no pedals paragraph (the panel\'s help has their line); --throttle beside every --brake', () => {
  const sh = shown(body('showHelp'));
  const ground = "h('p', {}, 'A track is blue where its wheel is in the air, and red where the wheel is on its bump stop. The timeline marks the same places.'),";
  assert.ok(sh.includes(ground + "\n      h('p', {}, 'Yellow arrow:"), 'the ground lines paragraph, then the yellow arrow\'s');
  assert.ok(!srcShown.includes('The two bars next to the car are the pedals'));
  assert.ok(srcShown.includes("'A full bar is a pedal pressed all the way.'") || src.includes("tr('A full bar is a pedal pressed all the way.')"), 'the panel\'s sentence stays');
  // the colour: in every block that sets --brake, green, light and dark
  const brake = [...css.matchAll(/--brake:#[0-9A-Fa-f]{6};/g)].length;
  assert.ok(brake >= 3);
  assert.equal([...css.matchAll(/--throttle:#[0-9A-Fa-f]{6};/g)].length, brake);
  for (const block of css.split('}')) if (block.includes('--brake:#')) assert.ok(block.includes('--throttle:#'), block.slice(0, 60));
  assert.equal([...css.matchAll(/--throttle:#2E9E55;/g)].length, 1, 'light');
  assert.equal([...css.matchAll(/--throttle:#3CCF6E;/g)].length, 2, 'dark, twice');
  assert.match(css.slice(0, css.indexOf('@media')), /--throttle:#2E9E55;/);
});

test('drive round 52: the README names the two pedal bars (round 102: in the panel, no checkbox)', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('In the panel of values, two bars in the bottom right corner of the main panel show the pedals: red the brake, green the throttle, and a full bar is a pedal pressed all the way.'));
  assert.ok(!readme.includes('**Pedals**') && !readme.includes('Two bars to the right of the car'));
});

// ------------------------------------------------------------------ round 52: the sideways chart's edge

test('drive round 52: the sideways chart takes its edge with the aspect of the size drawn, again when the size changes', () => {
  // the aspect: the fan's height over the half width the picture offers, as slideXY places a moment
  const line = src.slice(src.indexOf('const slideAspect'), src.indexOf('\n', src.indexOf('const slideAspect')));
  assert.match(line, /^const slideAspect = \(W, H\) => \(H - 14 - 8\) \/ \(W \/ 2 - 2\);$/);
  const aspect = new Function(`${line}\nreturn slideAspect;`)();
  assert.equal(aspect(150, 128), 106 / 73, 'small: 106 px up, 73 px to each side');
  assert.equal(aspect(300, 278), 256 / 148, 'big: 256 px up, 148 px to each side');
  const xy = src.slice(src.indexOf('const slideXY'), src.indexOf('\n};\n', src.indexOf('const slideXY')));
  assert.match(xy, /cx = W \/ 2, cy = H - 14, k = \(cy - 8\) \/ edge/, 'the same cy and k as slideXY');
  assert.match(xy, /Math\.min\(W - 2, /, 'the clamp stays as a guard');
  // drawSlide: when the size drawn is not the one the edge was worked out for, the edge is worked out again
  // and both layers are drawn again with it; before the layers, the rings and the moment use it
  const g = body('drawSlide');
  assert.match(g, /if \(sl\.W !== W \|\| sl\.H !== H\) \{\s*sl\.edge = slideScale\(pts, slideAspect\(W, H\)\);\s*sl\.stale = sl\.cloudStale = true;\s*\}/);
  const at = g.indexOf('sl.edge = slideScale(');
  assert.ok(at > g.indexOf('const W = ') || at > g.indexOf('W = c.clientWidth'), 'with the size as drawn');
  assert.ok(at < g.indexOf("layer('cloud'") && at < g.indexOf("layer('off'"), 'before the layers are rebuilt');
  assert.ok(at < g.indexOf('const { edge } = sl;'), 'the edge is read after it is worked out');
  assert.ok(g.indexOf('const { edge } = sl;') < g.indexOf('const layer = '), 'the layers use it');
  assert.ok(at < g.indexOf('sl.W = W; sl.H = H;'), 'the size is kept after');
  // once per size, not at every frame: the only call of slideScale in the page
  assert.equal([...src.matchAll(/slideScale\(/g)].length, 1);
  // the size button and a resize reach drawSlide with the new size
  assert.match(body('setSlideSize'), /drawSlide\(\);/);
});

// ------------------------------------------------------------------ round 52: the list shows every slide

test('drive round 52: the list holds every ranked slide, the map and the timeline keep their 7', () => {
  assert.match(body('fillSlideList'), /slides\(cols, Infinity\)/);
  // the timeline and the map: the default of slides (7)
  assert.match(body('drawTimeline'), /const list = slides\(R\.cols\);/);
  const tel = readFileSync(new URL('../js/setups/telemetry.js', import.meta.url), 'utf8');
  const map = tel.slice(tel.indexOf('export function mapSlides('), tel.indexOf('\n}\n', tel.indexOf('export function mapSlides(')));
  assert.match(map, /list = slides\(cols\);/);
  assert.match(tel, /export function slides\(cols, most = 7\)/);
  // the help says so; the old line is gone
  assert.ok(srcShown.includes("h('p', {}, 'The arrow next to the score opens the list of all the slides of the drive, the best first. Click a slide to jump to its start.')"));
  assert.ok(!srcShown.includes('7 at most. Click a slide'), 'round 88 fix 1: read as it shows, its sentences joined');
  // the row's title and the empty line stay
  assert.ok(srcShown.includes("title: 'Jump to the start of this slide'") && srcShown.includes("'No slides in this drive.'"));
});

test('drive round 52: the list scrolls under a sticky, opaque heading; the place is a right-aligned column three digits wide', () => {
  const p = /\n\.slidelist\{([^}]*)\}/.exec(css);
  assert.ok(p[1].includes('overflow-y:auto') && p[1].includes('max-height:calc(100% + 2px)'), 'its largest height, scrolling');
  const head = /\n\.slidelisthead\{([^}]*)\}/.exec(css);
  assert.ok(head, 'the heading has a rule');
  for (const d of ['position:sticky', 'top:0', 'z-index:1', 'background:linear-gradient(var(--surface),var(--surface)),var(--bg)']) assert.ok(head[1].includes(d), d);
  // the rows do not make a stacking context of their own above it
  assert.doesNotMatch(/\n\.sliderow\{([^}]*)\}/.exec(css)[1], /z-index|position/);
  const place = /\n\.sliderow \.place\{([^}]*)\}/.exec(css);
  for (const d of ['flex:0 0 3ch', 'text-align:right', 'color:var(--muted-text)']) assert.ok(place[1].includes(d), d);
  assert.doesNotMatch(place[1], /min-width/);
});

// ------------------------------------------------------------------ round 58: three more counted events

test('drive round 58: a drive put on the page from a file sends setups-replay-open-file, once, right after keepReplay()', () => {
  const f = body('openDriveFile');
  assert.equal([...src.matchAll(/'setups-replay-open-file'/g)].length, 1);
  assert.equal([...f.matchAll(/trackEvent\(/g)].length, 1);
  const keep = f.indexOf('keepReplay();');
  const ev = f.indexOf("trackEvent('setups-replay-open-file');");
  assert.ok(keep > 0 && ev > keep, 'after keepReplay()');
  assert.match(f.slice(keep, ev), /^keepReplay\(\);\s*$/, 'directly after it');
  // not before a file is known, not before the other-car return, not in the catch
  assert.ok(ev > f.indexOf('if (!file) return;'), 'a file was picked');
  assert.ok(ev > f.indexOf('another car'), 'after the other-car return');
  assert.ok(ev > f.indexOf('useReplay('), 'after the drive is on the page');
  assert.ok(ev < f.indexOf('} catch (e) {'), 'not in the catch');
});

test('drive round 58: the click that opens the slide list sends setups-slide-list-open, a click that closes it does not, the page itself does not', () => {
  assert.equal([...src.matchAll(/'setups-slide-list-open'/g)].length, 1);
  const l = shown(body('layout'));
  assert.match(l, /id: 'slidelistbtn'[^]*?onclick: \(\) => \{ const open = \$\('#slidelist'\)\.hidden; setSlideList\(open\); if \(open\) trackEvent\('setups-slide-list-open'\); \} \}, '▸'\)\),/);
  // setSlideList is also what the page calls from the kept choice: it sends nothing
  assert.doesNotMatch(body('setSlideList'), /trackEvent/);
  assert.match(l, /setSlideList\(localStorage\.getItem\(SLIDE_LIST_KEY\) === 'open', false\);/);
});

test('drive round 58: a click on a row of the slide list sends setups-slide-jump, jumpToSlide itself does not', () => {
  assert.equal([...src.matchAll(/'setups-slide-jump'/g)].length, 1);
  assert.match(shown(body('fillSlideList')), /class: 'sliderow', title: 'Jump to the start of this slide', onclick: \(\) => \{ trackEvent\('setups-slide-jump'\); jumpToSlide\(cols\.t\[s\.from\]\); \} \}/);
  assert.doesNotMatch(body('jumpToSlide'), /trackEvent/);
});

// ------------------------------------------------------------------ round 59: three more counted events (a box ticked)

test('drive round 59, round 60: opening the G chart or the sideways chart from its tab, or ticking the map\'s Slides, sends one event each, only from that control', () => {
  const l = shown(body('layout'));
  const cases = [
    // round 60: from the tab's click only; not the strip that collapses the box, not setChartOpen, not the kept choice
    // round 104: the tab's numbers follow the name
    ['setups-gchart-on', "id: 'ggtab'", /onclick: \(\) => \{ setChartOpen\('gg', true\); trackEvent\('setups-gchart-on'\); \} \},\s*h\('span', \{ class: 'sign' \}, '▸'\), ' G chart',/],
    ['setups-sideways-chart-on', "id: 'slidetab'", /onclick: \(\) => \{ setChartOpen\('slide', true\); trackEvent\('setups-sideways-chart-on'\); \} \},\s*h\('span', \{ class: 'sign' \}, '▸'\), ' Sideways chart'\)/],
    ['setups-map-slides-on', "id: 'mapslides'", /localStorage\.setItem\(MAPSLIDES_KEY, e\.target\.checked \? '1' : '0'\); drawMap\(\); drawTimeline\(\); if \(e\.target\.checked\) trackEvent\('setups-map-slides-on'\); \} \}\), 'Slides'\)/],
  ];
  for (const [name, id, rule] of cases) {
    assert.equal([...src.matchAll(new RegExp(`'${name}'`, 'g'))].length, 1, `${name} is in the page once`);
    const at = l.indexOf(id);
    assert.ok(at > 0, id);
    assert.match(l.slice(at, at + 700), rule, name);
    assert.ok(l.slice(at, at + 700).indexOf(name) > 0);
  }
  // nothing else ticks the map's Slides box, so nothing else could send its event (the two charts' events: the tabs, below)
  assert.doesNotMatch(src, /#?mapslides'\)(\??)\.checked = /);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('`setups-gchart-on` (the G chart opened)'));
  assert.ok(readme.includes('`setups-sideways-chart-on` (the sideways chart opened)'));
  assert.ok(readme.includes('It also sends twenty-two events'));
  // round 60: the strips collapse without an event; setChartOpen and showCharts send none
  for (const name of ['setChartOpen', 'showCharts', 'renderAll']) assert.ok(!body(name).includes('trackEvent'), name);
  for (const strip of ['ggstrip', 'slidestrip']) {
    const at = l.indexOf(`id: '${strip}'`);
    const btn = l.slice(at, l.indexOf('}, \'◂\')', at));
    assert.match(btn, /onclick: \(\) => setChartOpen\('(gg|slide)', false\) $/, strip);
  }
});

test('drive round 60: each chart box has a strip along its left side that collapses it to a tab; the tab opens it', () => {
  const l = shown(body('layout'));
  const col = l.slice(l.indexOf("class: 'replayboxes'"), l.indexOf("class: 'viewctl viewopts'"));
  for (const [name, box, tab, strip, title] of [['gg', 'replayggbox', 'ggtab', 'ggstrip', 'G chart'], ['slide', 'replayslidebox', 'slidetab', 'slidestrip', 'sideways chart']]) {
    const text = name === 'gg' ? 'G chart' : 'Sideways chart';
    assert.ok(col.includes(`h('button', { type: 'button', class: 'charttab', id: '${tab}', hidden: true, 'aria-expanded': 'false', 'aria-controls': '${box}',\n                title: 'Show the ${title}', 'aria-label': 'Show the ${title}', onclick: () => { setChartOpen('${name}', true); trackEvent(`), tab);
    // fix 1: the sign in its own element, so it can be bigger than the name; the button's text is still "▸ G chart"
    // round 104: on the G chart's tab the numbers follow the name, in the same button
    assert.ok(col.includes(`h('span', { class: 'sign' }, '▸'), ' ${text}'${name === 'gg' ? ',' : '),'}`), `${tab}: the sign, then the name`);
    // the strip: the box's first child, before its header
    const b = col.slice(col.indexOf(`h('div', { class: '${box}', id: '${box}', hidden: true },`));
    assert.match(b, new RegExp(String.raw`^h\('div', \{ class: '${box}', id: '${box}', hidden: true \},\s*h\('button', \{ type: 'button', class: 'chartstrip', id: '${strip}', 'aria-expanded': 'true', 'aria-controls': '${box}',\s*title: 'Hide the ${title}', 'aria-label': 'Hide the ${title}', onclick: \(\) => setChartOpen\('${name}', false\) \}, '◂'\),\s*h\('div', \{ class: 'ggbar' \}`), strip);
  }
  // setChartOpen run on stand-ins: the choice kept under the old keys and values, the boxes and tabs as it says, focus moved along
  const store = {}, ls = { setItem: (k, v) => { store[k] = v; }, getItem: k => store[k] ?? null };
  const el = id => ({ id, hidden: false, focus() { focused = id; } });
  let focused = null, drawn = [];
  const els = Object.fromEntries(['replayggbox', 'ggtab', 'ggstrip', 'replayslidebox', 'slidetab', 'slidestrip'].map(id => [id, el(id)]));
  // round 99: the page's own CHARTS and CHART_OPEN; the suspension chart's box and tab stand in
  const susp = { replaysuspbox: el('replaysuspbox'), susptab: el('susptab') };
  const doc = { getElementById: id => els[id] ?? null, activeElement: null };
  const make = replay => new Function('document', 'localStorage', '$', 'S', 'GG_KEY', 'SLIDE_KEY', 'SUSP_KEY', 'drawGG', 'drawSlide', 'drawSusp', 'hideChartTip',
    `${src.match(/\nconst CHARTS = [^;]*;/)[0]}\n${src.match(/\nconst CHART_OPEN = [^\n]*\n/)[0]}\n${body('setChartOpen')}\n${body('showCharts')}\nreturn { setChartOpen, showCharts, CHART_OPEN };`)(
    doc, ls, sel => els[sel.slice(1)] ?? susp[sel.slice(1)], { replay }, 'acr-car-lab-ggchart', 'acr-car-lab-slidechart', 'acr-car-lab-suspchart',
    () => drawn.push('gg'), () => drawn.push('slide'), () => drawn.push('susp'), () => {});
  // nothing kept: both collapsed; no drive: neither the boxes nor the tabs
  let f = make(null);
  f.showCharts();
  assert.deepEqual(Object.values(els).filter(e => !e.id.endsWith('strip')).map(e => e.hidden), [true, true, true, true]);
  f = make({});
  f.showCharts();
  assert.deepEqual([els.replayggbox.hidden, els.ggtab.hidden, els.replayslidebox.hidden, els.slidetab.hidden], [true, false, true, false], 'with a drive: two tabs');
  doc.activeElement = els.ggtab;
  f.setChartOpen('gg', true);
  assert.equal(store['acr-car-lab-ggchart'], 'shown');
  assert.deepEqual([els.replayggbox.hidden, els.ggtab.hidden], [false, true]);
  assert.equal(focused, 'ggstrip', 'the focus goes from the tab to the strip of the opened box');
  assert.deepEqual(drawn, ['gg']);
  doc.activeElement = null; focused = null;
  f.setChartOpen('slide', true);
  assert.equal(store['acr-car-lab-slidechart'], 'shown');
  assert.equal(focused, null, 'no focus moved when the button had none');
  assert.deepEqual(drawn, ['gg', 'slide']);
  doc.activeElement = els.slidestrip;
  f.setChartOpen('slide', false);
  assert.equal(store['acr-car-lab-slidechart'], 'hidden');
  assert.deepEqual([els.replayslidebox.hidden, els.slidetab.hidden], [true, false]);
  assert.equal(focused, 'slidetab');
  assert.deepEqual(drawn, ['gg', 'slide'], 'nothing drawn when collapsed');
  // kept from before: read with the old values, so each visitor's choice carries over
  assert.equal(make({}).CHART_OPEN.gg, true);
  assert.equal(make({}).CHART_OPEN.slide, false);
  // round 99: from CHARTS, each chart's key read the same way
  assert.match(src, /const CHART_OPEN = Object\.fromEntries\(Object\.entries\(CHARTS\)\.map\(\(\[name, \[, , key\]\]\) => \[name, localStorage\.getItem\(key\) === 'shown'\]\)\);/);
  // css: the column at the left edge, bottom 10 px, on top of the table; the strip along the box's left side; the tab
  assert.match(css, /\.replayboxes\{position:absolute;left:10px;bottom:10px;z-index:1;display:flex;flex-direction:column;align-items:flex-start;gap:8px;pointer-events:none\}/);
  assert.match(css, /\.replayggbox,\.replayslidebox\{[^}]*padding-left:15px/);
  assert.match(css, /\.chartstrip\{position:absolute;left:0;top:0;bottom:0;width:15px;box-sizing:border-box;[^}]*border-right:1px solid var\(--line\)/);
  assert.match(css, /\.charttab\[hidden\]\{display:none\}/);
  assert.match(css, /@container \(max-width:800px\)\{[^@]*\.replayboxes\{left:170px\}/);
});

test('drive round 60 fix 1: the arrows of the fold button, the strips and the tabs are drawn big enough to see', () => {
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
  const body = sel => rules.find(([s]) => s === sel)?.[1] ?? '';
  const size = sel => Number.parseFloat((body(sel).match(/(?:^|;)\s*font(?:-size)?:(?:[^;]*?\s)?(\d+(?:\.\d+)?)px/) ?? [])[1]);
  // the small triangles (▴ ▾ ◂ ▸) take about half their font size: at 17px they are about as big as the + of the size
  // button at 12px; the buttons keep their sizes
  const plus = size('.ggbar .ggsize,.slidescore .ggsize');
  assert.equal(plus, 12);
  for (const sel of ['#readout-fold', '.chartstrip', '.charttab .sign']) assert.equal(size(sel), 17, sel);
  assert.match(body('#readout-fold'), /width:18px;height:18px/);
  assert.match(body('.chartstrip'), /width:15px/);
  // centred in their buttons; the tab's sign takes no extra height, so the tab is as tall as before
  assert.match(body('#readout-fold'), /display:flex;align-items:center;justify-content:center/);
  assert.match(body('.chartstrip'), /display:flex;align-items:center;justify-content:center/);
  assert.match(body('.charttab'), /display:inline-flex;align-items:center;gap:4px/);
  assert.match(body('.charttab .sign'), /line-height:0/);
  // muted, the accent on hover
  for (const sel of ['#readout-fold', '.chartstrip', '.charttab']) {
    assert.match(body(sel), /color:var\(--muted-text\)/, sel);
    assert.match(body(`${sel}:hover`), /color:var\(--accent-text\)/, `${sel}:hover`);
  }
  assert.ok(!/(^|;)color:/.test(body('.charttab .sign')), 'the sign takes the tab\'s colour, also on hover');
});

test('drive round 60: only one chart is big at a time', () => {
  for (const [fn, other, otherFn] of [['setGGSize', 'replayslidebox', 'setSlideSize'], ['setSlideSize', 'replayggbox', 'setGGSize']]) {
    assert.match(body(fn), new RegExp(String.raw`if \(big && document\.getElementById\('${other}'\)\?\.classList\.contains\('big'\)\) ${otherFn}\(false, keep\);`), fn);
  }
  // run on stand-ins: making one big makes the other small, and its kept size follows
  const kept = {};
  const box = () => { const c = new Set(); return { classList: { toggle: (k, on) => (on ? c.add(k) : c.delete(k)), contains: k => c.has(k) } }; };
  const btn = () => ({ setAttribute() {} });
  const els = { replayggbox: box(), ggsize: btn(), replayslidebox: box(), slidesize: btn() };
  const { setGGSize, setSlideSize } = pageFunction('document', 'localStorage', 'GG_SIZE_KEY', 'SLIDE_SIZE_KEY', 'drawGG', 'drawSlide',
    `${body('setGGSize')}\n${body('setSlideSize')}\nreturn { setGGSize, setSlideSize };`)(
    { getElementById: id => els[id] }, { setItem: (k, v) => { kept[k] = v; } }, 'gg', 'slide', () => {}, () => {});
  setGGSize(true);
  assert.deepEqual([els.replayggbox.classList.contains('big'), els.replayslidebox.classList.contains('big'), kept.gg], [true, false, 'big']);
  setSlideSize(true);
  assert.deepEqual([els.replayggbox.classList.contains('big'), els.replayslidebox.classList.contains('big'), kept.gg, kept.slide], [false, true, 'small', 'big']);
  setSlideSize(false);
  setGGSize(false);
  assert.deepEqual([els.replayggbox.classList.contains('big'), els.replayslidebox.classList.contains('big')], [false, false]);
  // both kept big from before: the sideways chart opens small
  const l = shown(body('layout'));
  assert.match(l, /const ggBig = localStorage\.getItem\(GG_SIZE_KEY\) === 'big';\s*setGGSize\(ggBig, false\);[^\n]*\n[^\n]*\n?\s*setSlideSize\(localStorage\.getItem\(SLIDE_SIZE_KEY\) === 'big' && !ggBig, false\);/);
});

// ------------------------------------------------------------------ round 61: the drive file holds the setup selected

test('drive round 61: a saved drive holds the setup on screen when Save is pressed, and its name is in the file\'s name, unless the check says off', async () => {
  const save = body('saveDrive');
  assert.match(save, /const setup = R\.check\?\.state === 'off' \? null\s*: \{ name: S\.current\.name, surface: S\.current\.surface \?\? '', values: \{ \.\.\.S\.current\.values \}, compound: S\.compound \};/);
  // run on stand-ins, with the real file module
  const { decodeDrive, driveFileName, encodeDrive, DRIVE_FILE_EXT } = await import('../js/setups/drivefile.js');
  const { columns } = await import('../js/setups/telemetry.js');
  const cols = columns(readFileSync(new URL('./fixtures/replay-drive.bin', import.meta.url)));
  const run = async (check, during = () => {}) => {
    const got = {};
    const S = { replay: { cols, check, drive: { track: 'Greece Loutraki - Aghii Theodori', started: new Date(2026, 11, 7, 23, 35) } },
      game: { replay: { carModel: 'Lancia Stratos HF' } },
      current: { kind: 'save', key: 'k', name: 'Gravel · Balanced', surface: 'Gravel', values: { a: 1, b: 'X' }, base: { a: 2, b: 'X' } },
      compound: 'GravelHard' };
    const window = { showSaveFilePicker: async ({ suggestedName }) => {
      got.name = suggestedName;
      during(S);
      return { createWritable: async () => ({ write: async b => { got.bytes = b; }, close: async () => {} }) };
    } };
    const saveDrive = pageFunction('S', 'DF', 'showSaveError', 'driveFileName', 'encodeDrive', 'DRIVE_FILE_EXT', 'window', 'h', 'console',
      `${save}\nreturn saveDrive;`)(S, { saveError: '' }, () => {}, driveFileName, encodeDrive, DRIVE_FILE_EXT, window, () => ({}), console);
    await saveDrive();
    return { name: got.name, setup: decodeDrive(got.bytes).setup };
  };
  const named = 'Lancia Stratos HF - Greece Loutraki - Aghii Theodori - Gravel · Balanced 2026-12-07 23-35.acrdrive';
  const held = { name: 'Gravel · Balanced', surface: 'Gravel', values: { a: 1, b: 'X' }, compound: 'GravelHard' };
  for (const check of [{ state: 'fits' }, { state: 'unchecked' }, null]) {
    // an edit made while the dialog is open is not in the file: the setup is the one on screen at the press
    const r = await run(check, S => { S.current.values.a = 99; S.current.name = 'Other'; S.compound = 'GravelSoft'; });
    assert.equal(r.name, named, JSON.stringify(check));
    assert.deepEqual(r.setup, held, JSON.stringify(check));
  }
  const off = await run({ state: 'off' });
  assert.equal(off.name, 'Lancia Stratos HF - Greece Loutraki - Aghii Theodori 2026-12-07 23-35.acrdrive');
  assert.equal(off.setup, null);
});

// ------------------------------------------------------------------ round 61: opening a drive file selects its setup

test('drive round 61: the drive file\'s setup is an entry first in the list, with its one line, picked as an own setup', () => {
  const list = body('renderList');
  assert.match(list, /const fromDrive = driveEntries\(\)\.map\(e => item\(\{ kind: 'drive', key: e\.key \}, e\.name, tr\('From the drive file'\)\)\);/);
  // round 79: a link's setups come before it; the drive file's still before the defaults
  assert.match(list, /h\('div', \{ class: 'listbody' \},\s*fromLink\.length \? h\('ul', \{\}, \.\.\.fromLink\) : null,\s*fromDrive\.length \? h\('ul', \{\}, \.\.\.fromDrive\) : null,\s*h\('h3', \{\}, tr\('Game defaults'\)\)/, 'first in the list, before the defaults');
  assert.equal(src.split("'From the drive file'").length, 2, 'the line under it, once');
  // marked like the others; a click counts as setups-pick-own and goes through pick (the same question)
  assert.match(list, /const on = S\.current && S\.current\.kind === src\.kind && S\.current\.key === src\.key;/);
  assert.match(list, /trackEvent\(src\.kind === 'default' \? 'setups-pick-default' : 'setups-pick-own'\); pick\(src\);/);
  // the one new visible text, also as the editor's line for such a setup
  assert.match(body('renderEditor'), /S\.current\.kind === 'drive' \? tr\('From the drive file\.'\)/);
});

test('drive round 61: the entries: the loaded drive\'s (unless the list has it) and the one on screen, once each, loaded first', () => {
  const entries = (loaded, current) => new Function('loadedDriveChoice', 'S', `${body('driveEntries')}\nreturn driveEntries();`)(() => loaded, { current });
  const A = { key: 'a', name: 'A' }, B = { key: 'b', name: 'B' };
  assert.deepEqual(entries(null, { kind: 'default', key: 'x' }), [], 'no drive loaded, a default on screen');
  assert.deepEqual(entries({ src: { kind: 'default', key: 'x' }, compound: 'c' }, { kind: 'default', key: 'x' }), [], 'found in the list: no entry');
  assert.deepEqual(entries({ src: { kind: 'drive', key: 'a' }, compound: 'c', entry: A }, { kind: 'default', key: 'x' }), [A]);
  assert.deepEqual(entries({ src: { kind: 'drive', key: 'a' }, compound: 'c', entry: A }, { kind: 'drive', key: 'a', entry: A }), [A], 'once');
  assert.deepEqual(entries({ src: { kind: 'drive', key: 'a' }, compound: 'c', entry: A }, { kind: 'drive', key: 'b', entry: B }), [A, B]);
  assert.deepEqual(entries(null, { kind: 'drive', key: 'b', entry: B }), [B], 'closed, still on screen');
  assert.deepEqual(entries(null, null), []);
  // the loaded drive's: from S.replay.setup, against the page's list (defaults, then own setups)
  assert.match(src, /const loadedDriveChoice = \(\) => \(S\.replay\?\.setup \? driveSetupChoice\(S\.replay\.setup, driveCar\(\), listForDrive\(\), S\.replay\.drive\?\.track\) : null\);/);
  assert.match(body('listForDrive'), /\[\.\.\.S\.data\.setups\.map\(d => \(\{ kind: 'default', key: d\.name \}\)\), \.\.\.S\.mine\.map\(s => \(\{ kind: 'save', key: s\.time\.getTime\(\) \+ s\.name \}\)\)\]/);
  assert.match(body('driveCar'), /surfaces: \[\.\.\.new Set\(\[\.\.\.S\.data\.setups\.map\(d => d\.surface\), \.\.\.allSurfaces\(\)\]\)\], stages: S\.stages,/);
});

test('drive round 131: opening a file whose setup was saved with an empty surface puts it on screen with the surface and tyres found', async () => {
  const { driveSetupChoice } = await import('../js/setups/drivesetup.js');
  const { settle } = await import('../js/setups/model.js');
  const data = JSON.parse(readFileSync(new URL('../setups-data/lancia-stratos.json', import.meta.url), 'utf8'));
  const paramsFor = surface => data.params.map(p => (p.bySurface?.[surface ?? ''] ? { ...p, ...p.bySurface[surface ?? ''] } : p));
  const compoundFor = s => data.defaultCompound[s];
  const gravel = data.setups.find(d => d.surface === 'Gravel');
  const list = data.setups.map(d => ({ src: { kind: 'default', key: d.name }, name: d.name, surface: d.surface, values: { ...d.values } }));
  const stages = [{ id: 'g1', name: 'Loutraki', location: 'Greece', surfaces: ['Gravel'] }];
  const open = (setup, track) => {
    const picked = [];
    const S = { data, stages, replay: { setup, drive: { track } } };
    const f = pageFunction('S', 'driveSetupChoice', 'listForDrive', 'allSurfaces', 'paramsFor', 'compoundFor', 'pick',
      `${body('driveCar')}\n${src.match(/\nconst loadedDriveChoice = .*;\n/)[0]}\n${body('selectDriveSetup')}\nreturn { selectDriveSetup, loadedDriveChoice };`)(
      S, driveSetupChoice, () => list, () => ['Snow'], paramsFor, compoundFor, (src, o) => picked.push({ src, o }));
    f.selectDriveSetup();
    return { picked, choice: f.loadedDriveChoice() };
  };
  // the same as the gravel default: that default, on the gravel tyres, not the file's
  const same = open({ name: gravel.name, surface: '', values: { ...gravel.values }, compound: 'TarmacSoft' }, 'Greece Loutraki - Aghii Theodori');
  assert.deepEqual(same.picked, [{ src: { kind: 'default', key: gravel.name }, o: { compound: 'GravelSoft' } }]);
  // another setup of that stage (a name the list does not have): the file's own entry, on the stage's gravel
  const values = { ...gravel.values, 'Suspensions.Front.SpringStiffness': 57500 };
  const own = open({ name: 'Mine', surface: '', values, compound: 'TarmacSoft' }, 'Greece Loutraki - Aghii Theodori');
  assert.equal(own.picked.length, 1);
  assert.equal(own.picked[0].src.kind, 'drive');
  assert.equal(own.picked[0].o.compound, 'GravelSoft');
  assert.deepEqual([own.choice.entry.surface, own.choice.entry.compound], ['Gravel', 'GravelSoft']);
  assert.deepEqual(own.choice.entry.values, settle(paramsFor('Gravel'), values));
  // no stage found: the first default setup's surface
  assert.equal(open({ name: 'Mine', surface: '', values, compound: 'GravelHard' }, 'Finland Nowhere').choice.entry.surface, data.setups[0].surface);
  // a file that names its surface keeps its own tyres
  assert.equal(open({ name: gravel.name, surface: 'Gravel', values: { ...gravel.values }, compound: 'GravelHard' }, 'x').picked[0].o.compound, 'GravelHard');
});

test('drive round 61: opening a file puts its setup on screen through pick (asked first), before the run is built; nothing else does', () => {
  const open = body('openDriveFile');
  assert.match(open, /useReplay\(\{ cols: drive\.cols, drive: \{ track: drive\.track, started: drive\.started, app: drive\.app \}, setup: drive\.setup \}, \{ choose: true \}\);/);
  const use = body('useReplay');
  assert.match(use, /function useReplay\(\{ cols, drive, setup = null \}, \{ choose = false \} = \{\}\)/);
  assert.match(use, /S\.replay = \{ cols, drive, setup, replay: null,/);
  const chosen = use.indexOf('if (choose) selectDriveSetup();');
  assert.ok(chosen > 0 && chosen < use.indexOf('compute();') && chosen < use.indexOf('rebuildReplay()'), 'chosen before the run is built');
  assert.equal(src.split('selectDriveSetup()').length, 3, 'defined once, called only from useReplay');
  assert.match(src, /\{ choose: true \}/);
  assert.equal(src.split('{ choose: true }').length, 2, 'only a drive file just opened chooses');
  assert.match(body('selectDriveSetup'), /const choice = loadedDriveChoice\(\);\s*if \(choice\) pick\(choice\.src, \{ compound: choice\.compound \}\);/);
  // the question comes before anything changes, and a refusal changes nothing; a gone entry is not asked about (fix 1)
  const pick = body('pick');
  const asked = pick.indexOf("confirm(sentences(tr('Your changes to this setup are not saved.'), tr('Switch anyway?')))");
  assert.ok(pick.indexOf('if (!own) return false;') < asked && asked < pick.indexOf('S.current = {'));
  // the app's drives have no setup; the kept drive brings its own back and selects nothing
  assert.match(body('loadDrive'), /useReplay\(\{ cols, drive: \{ track: d\.track, started: d\.started, app \} \}\);/);
  assert.match(body('restoreReplay'), /useReplay\(\{ cols: kept\.cols, drive: \{ track: kept\.track, started: new Date\(kept\.started\), app: appVersionText\(kept\.app\) \}, setup: readDriveSetup\(kept\.setup\) \}\);/);
  assert.match(body('keepReplay'), /cols: R\.cols,\s*setup: R\.setup, app: R\.drive\.app \}\)/);
  assert.match(src, /const REPLAY_KEPT_VERSION = 1;/, 'an old kept drive reads as one without a setup');
  // no new counted event
  assert.deepEqual([...open.matchAll(/trackEvent\(('[^']*')\)/g)].map(m => m[1]), ["'setups-replay-open-file'"]);
  assert.doesNotMatch(body('selectDriveSetup') + body('driveEntries') + body('useReplay'), /trackEvent\(/);
});

test('drive round 61: pick takes the tyres given, else a drive setup\'s own, else the surface\'s; a refusal or a gone entry switches nothing', () => {
  const run = (src, opts, { answer = true, edited = false, own } = {}) => {
    const calls = [];
    const S = { current: { kind: 'default', key: 'x', values: { a: edited ? 2 : 1 }, base: { a: 1 } }, compound: 'Before' };
    const pick = pageFunction('S', 'P', 'changed', 'confirm', 'setupOf', 'compoundFor', 'renderAll', 'rememberCurrent', 'shareGearing',
      `${body('pick')}\nreturn pick;`)(S, () => [{ id: 'a' }], (ps, v, b) => new Set(ps.filter(p => v[p.id] !== b[p.id]).map(p => p.id)),
      () => { calls.push('asked'); return answer; }, () => own, s => `${s}Soft`, () => calls.push('render'), () => calls.push('remember'), () => calls.push('share'));
    return { ok: pick(src, opts), S, calls };
  };
  const drive = { name: 'D', values: { a: 5 }, surface: 'Gravel', track: null, version: null, index: null, entry: { key: 'k', compound: 'GravelHard' } };
  const def = { name: 'T', values: { a: 7 }, surface: 'Tarmac', track: null, version: null, index: null };
  assert.equal(run({ kind: 'drive', key: 'k' }, {}, { own: drive }).S.compound, 'GravelHard');
  assert.equal(run({ kind: 'drive', key: 'k' }, { compound: 'GravelMedium' }, { own: drive }).S.compound, 'GravelMedium');
  assert.equal(run({ kind: 'default', key: 'T' }, {}, { own: def }).S.compound, 'TarmacSoft');
  assert.equal(run({ kind: 'default', key: 'T' }, { compound: 'TarmacHard' }, { own: def }).S.compound, 'TarmacHard');
  const d = run({ kind: 'drive', key: 'k' }, {}, { own: drive }).S.current;
  assert.deepEqual([d.kind, d.key, d.base, d.values, d.entry.key], ['drive', 'k', { a: 5 }, { a: 5 }, 'k'], 'nothing shows as an edit');
  // unsaved changes: asked; No keeps the setup and its tyres
  const no = run({ kind: 'drive', key: 'k' }, { compound: 'GravelHard' }, { answer: false, edited: true, own: drive });
  assert.deepEqual([no.ok, no.S.current.key, no.S.compound, no.calls], [false, 'x', 'Before', ['asked']]);
  const yes = run({ kind: 'drive', key: 'k' }, {}, { edited: true, own: drive });
  assert.deepEqual([yes.ok, yes.S.current.key, yes.calls], [true, 'k', ['asked', 'render', 'remember', 'share']]);
  // an entry that is gone: nothing switches, nothing throws
  const gone = run({ kind: 'drive', key: 'k' }, {}, { own: null });
  assert.deepEqual([gone.ok, gone.S.current.key, gone.calls], [false, 'x', []]);
  // fix 1: with unsaved changes too, and the question is not asked for it
  const goneEdited = run({ kind: 'drive', key: 'k' }, {}, { edited: true, own: null });
  assert.deepEqual([goneEdited.ok, goneEdited.S.current.key, goneEdited.calls], [false, 'x', []]);
});

test('drive round 61: a drive file\'s setup on screen comes back after a reload with its edits, kept with itself', async () => {
  const { readDriveSetup } = await import('../js/setups/drivefile.js');
  const { acceptedValues, driveSetupOwn: realOwn } = await import('../js/setups/drivesetup.js');
  const { settle } = await import('../js/setups/model.js');
  const data = JSON.parse(readFileSync(new URL('../setups-data/lancia-stratos.json', import.meta.url), 'utf8'));
  const paramsFor = () => data.params;
  const compoundFor = s => data.defaultCompound[s];
  let stored = null, throwing = false;
  const driveSetupOwn = (...a) => { if (throwing) throw new Error('rebuild failed'); return realOwn(...a); };
  const warned = [];
  const S = { data, mine: [], current: null, compound: null, notes: {}, errors: {}, saved: '', saveName: null };
  const fns = new Function('S', 'slug', 'writeCurrent', 'readDriveSetup', 'driveSetupOwn', 'acceptedValues', 'settle', 'paramsFor', 'compoundFor', 'allSurfaces', 'setupOf', 'standIn', 'console',
    'forgetShareFallback', // round 79 fix 1 (tested in shareLinkPage.test.js)
    `${body('rememberCurrent')}\n${body('restoreCurrent')}\n${body('driveCar')}\n${body('driveSetupAsOwn')}\nreturn { rememberCurrent, restoreCurrent, driveSetupAsOwn, driveCar };`)(
    S, 'car', (_, v) => { stored = JSON.parse(JSON.stringify(v)); }, readDriveSetup, driveSetupOwn, acceptedValues, settle, paramsFor, compoundFor, () => ['Snow'],
    () => { throw new Error('setupOf is not for a drive setup'); }, null, { warn: (...a) => warned.push(a) }, () => {});
  const gravel = data.setups.find(d => d.surface === 'Gravel');
  const entry = driveSetupOwn({ name: 'From a file', surface: 'Gravel', values: { ...gravel.values, 'Suspensions.Front.SpringStiffness': 57500 }, compound: 'GravelHard' }, fns.driveCar());
  const own = fns.driveSetupAsOwn(entry);
  S.current = { kind: 'drive', key: entry.key, ...own, base: { ...own.values }, values: { ...own.values, 'Suspensions.Rear.SpringStiffness': 50000 } };
  S.compound = 'GravelMedium';
  fns.rememberCurrent();
  assert.deepEqual(stored.setup, { name: 'From a file', surface: 'Gravel', values: entry.values, compound: 'GravelHard' });
  assert.equal(stored.kind, 'drive');
  S.current = null; S.compound = null;
  fns.restoreCurrent(stored);
  assert.equal(S.current.kind, 'drive');
  assert.equal(S.current.key, entry.key);
  assert.equal(S.current.name, 'From a file');
  assert.deepEqual(S.current.base, entry.values);
  assert.equal(S.current.values['Suspensions.Rear.SpringStiffness'], 50000, 'the edit is back, as an edit');
  assert.equal(S.current.base['Suspensions.Rear.SpringStiffness'], entry.values['Suspensions.Rear.SpringStiffness']);
  assert.equal(S.compound, 'GravelMedium');
  assert.deepEqual(S.current.entry, entry);
  // a kept setup that is not well formed, or of a surface the car does not have: nothing is restored
  for (const setup of [undefined, null, { ...stored.setup, values: 'x' }, { ...stored.setup, surface: 'Moon' }]) {
    S.current = null;
    fns.restoreCurrent({ ...stored, setup });
    assert.equal(S.current, null, JSON.stringify(setup));
  }
  // fix 1: kept values the page would not accept (kept before the fix) are not restored: the setup's and the edits'
  const bad = JSON.parse(JSON.stringify(stored));
  bad.setup.values['Wheels.Front.TyrePressure'] = -1e6;
  bad.values['Suspensions.Front.SpringStiffness'] = 1e308;
  bad.values['Gearbox.GearboxMain.GearsSet'] = 'NoSuchSet';
  fns.restoreCurrent(bad);
  assert.equal(S.current.base['Wheels.Front.TyrePressure'], gravel.values['Wheels.Front.TyrePressure']);
  assert.equal(S.current.values['Suspensions.Front.SpringStiffness'], 57500, 'a refused edit keeps the setup\'s own value');
  assert.equal(S.current.values['Gearbox.GearboxMain.GearsSet'], entry.values['Gearbox.GearboxMain.GearsSet']);
  assert.equal(S.current.values['Suspensions.Rear.SpringStiffness'], 50000, 'the good edit stays');
  // fix 1: a rebuild that throws at boot: as if nothing was kept, and the page goes on
  throwing = true;
  S.current = null;
  assert.doesNotThrow(() => fns.restoreCurrent(stored));
  assert.equal(S.current, null);
  assert.equal(warned.length, 1);
  throwing = false;
  // the other kinds keep no setup with them
  S.current = { kind: 'default', key: 'Gravel · Balanced', values: {}, entry: undefined };
  fns.rememberCurrent();
  assert.ok(!('setup' in stored));
});

test('drive round 61 fix 1: no name longer than the name box allows reaches the save', () => {
  assert.match(src, /\nconst SAVE_NAME_MAX = 40;/);
  const dlg = body('openSaveDialog');
  assert.match(dlg, /maxlength: SAVE_NAME_MAX,/);
  assert.match(dlg, /saveToGame\(\{ name: fitSaveName\(name\.value\), track:/);
  assert.equal(src.split('saveToGame(').length, 3, 'defined once, called only from the dialog, which cuts the name');
  const fit = new Function('SAVE_NAME_MAX', `${body('fitSaveName')}\nreturn fitSaveName;`)(40);
  assert.equal(fit('  abc  '), 'abc');
  assert.equal(fit('x'.repeat(50)), 'x'.repeat(40));
  assert.equal(fit(`${'y'.repeat(39)}  zz`), 'y'.repeat(39), 'cut, then no space at the end');
  // the first name: at most 40 for every kind; the setup's own name is cut, "(edited)" and "Car Lab" stay whole
  const first = current => new Function('S', 'SAVE_NAME_MAX', `${body('defaultSaveName')}\nreturn defaultSaveName();`)({ current }, 40);
  for (const kind of ['save', 'drive']) {
    assert.equal(first({ kind, name: 'Loose' }), 'Loose (edited)');
    assert.equal(first({ kind, name: 'n'.repeat(31) }), `${'n'.repeat(31)} (edited)`);
    assert.equal(first({ kind, name: 'n'.repeat(100) }), `${'n'.repeat(31)} (edited)`);
    assert.equal(first({ kind, name: `${'n'.repeat(30)} more` }), `${'n'.repeat(30)} (edited)`, 'no space before the ending');
  }
  assert.equal(first({ kind: 'default', name: 'Gravel · Balanced' }), 'Car Lab Gravel · Balanced');
  assert.equal(first({ kind: 'default', name: 'd'.repeat(60) }), `Car Lab ${'d'.repeat(32)}`);
  for (const kind of ['save', 'drive', 'default']) for (const n of [0, 1, 31, 32, 33, 100, 109]) {
    assert.ok(first({ kind, name: 'q'.repeat(n) }).length <= 40, `${kind} ${n}`);
  }
});

test('drive round 61: every place that reads a setup\'s kind knows the drive file\'s', () => {
  assert.match(body('setupOf'), /if \(src\.kind === 'drive'\) return driveSetupAsOwn\(driveEntries\(\)\.find\(e => e\.key === src\.key\)\);/);
  assert.match(body('pick'), /const own = setupOf\(src\);\s*if \(!own\) return false;/);
  assert.match(body('defaultSaveName'), /const own = S\.current\.kind === 'save' \|\| S\.current\.kind === 'drive';/);
  // Close of the save file and Disconnect leave it on screen: it is not in the save file
  for (const name of ['closeSaveFile', 'disconnectCompanion']) assert.match(body(name), /if \(S\.current\?\.kind === 'save'\) \{/, name);
  // saved into the game like an own setup: no template of its own, then showSaved makes it the saved setup
  assert.match(body('templateIn'), /if \(S\.current\.kind !== 'save'\) return undefined;/);
  assert.match(body('restoreCurrent'), /kept\.kind !== 'default' && kept\.kind !== 'save' && kept\.kind !== 'drive'/);
});

test('drive round 62: the camera keys hang on the document, by event.code, not with Ctrl, Alt or Meta, nor while typing', () => {
  assert.match(src, /document\.addEventListener\('keydown', camKeyDown\);/);
  assert.match(src, /document\.addEventListener\('keyup', camKeyUp\);/);
  assert.match(src, /import \{[^}]*\bORBIT_KEYS\b[^}]*\} from '\.\/view3d\.js'/);
  assert.match(src, /import \{[^}]*\btypingIn\b[^}]*\} from '\.\/telemetry\.js'/);
  const k = body('camKeyDown');
  // the six physical keys (ORBIT_KEYS, tested in view3d.test.js), never the character
  assert.match(k, /!ORBIT_KEYS\[e\.code\]/);
  assert.doesNotMatch(k, /e\.key\b/);
  assert.match(k, /if \(!view \|\|/, 'nothing without the 3D view');
  // the modifiers; Shift makes no difference
  assert.match(k, /if \(e\.ctrlKey \|\| e\.altKey \|\| e\.metaKey\) return;/);
  assert.doesNotMatch(k, /shiftKey/);
  // the typing rule is the replay's (typingIn), not written here again
  assert.match(k, /if \(typingIn\(\{ tag: t\.tagName \?\? '', type: t\.type \?\? '', editable: Boolean\(t\.isContentEditable\) \}\)\) return;/);
  assert.doesNotMatch(src, /'TEXTAREA'|'SELECT'|isContentEditable\) \|\|/);
  // prevented only once taken, after every check
  const prevent = k.indexOf('e.preventDefault()');
  for (const s of ['!ORBIT_KEYS[e.code]', 'e.metaKey', 'typingIn(']) assert.ok(k.indexOf(s) > 0 && k.indexOf(s) < prevent, s);
  // no drive needed, and none of the replay's or the view's state in the way
  assert.doesNotMatch(k, /S\.replay|RP\.|SIM\.|mode/);
  // the browser's repeats of a held key do not start it again
  assert.match(k, /if \(CAM\.keys\.get\(e\.code\)\?\.down\) return;/);
  assert.match(k, /CAM\.keys\.set\(e\.code, \{ moved: 0, down: true \}\);/);
  assert.match(body('camKeyUp'), /k\.down = false/);
});

test('drive round 62: losing the window\'s focus or hiding the page stops the camera keys', () => {
  assert.match(src, /window\.addEventListener\('blur', camKeysStop\);/);
  assert.match(src, /document\.addEventListener\('visibilitychange', \(\) => \{ if \(document\.hidden\) camKeysStop\(\); \}\);/);
  const stop = body('camKeysStop');
  assert.match(stop, /CAM\.keys\.clear\(\);/);
  assert.match(stop, /cancelAnimationFrame\(CAM\.frame\);/);
});

test('drive round 62: the camera keys\' frame moves by the time passed, and draws once: not where a loop draws anyway', () => {
  const f = body('camKeyFrame');
  assert.match(f, /const dt = Math\.max\(0, Math\.min\(0\.1, \(ts - CAM\.last\) \/ 1000\)\);/);
  assert.match(f, /CAM\.last = ts;/);
  assert.match(f, /view\.turnByKeys\(CAM\.keys, dt\);/);
  assert.match(f, /if \(k\.down\) k\.moved \+= dt;\s*else CAM\.keys\.delete\(code\);/);
  // a drive playing draws the view every frame (replayFrame), the car moving on its springs too (simFrame)
  assert.match(f, /const drawnByLoop = \(RP\.on && S\.replay\?\.playing\) \|\| \(SIM\.on && SIM\.sim && !SIM\.sim\.atRest\(\)\);/);
  assert.match(f, /if \(!drawnByLoop\) view\.draw\(\);/);
  assert.equal(f.split('view.draw()').length, 2, 'one draw');
  assert.match(f, /if \(CAM\.keys\.size\) CAM\.frame = requestAnimationFrame\(camKeyFrame\);/);
  // one loop: started by a key only when not running
  assert.match(body('camKeyDown'), /if \(!CAM\.frame\) \{ CAM\.last = performance\.now\(\); CAM\.frame = requestAnimationFrame\(camKeyFrame\); \}/);
  // the replay's loop is not touched
  assert.doesNotMatch(body('replayFrame'), /CAM\b|turnByKeys/);
});

test('drive round 62: the view\'s help and the README name the keys', () => {
  const sh = shown(body('showHelp')).replace(/\s+/g, ' ');
  assert.ok(sh.includes("h('p', {}, sentences('Drag to turn the view, right-drag to move it, scroll to zoom, double-click to reset.', S.replay ? 'Click the view to play or pause.' : '', 'Keys: W A S D turn the view, Q zooms out, E zooms in.')),"));
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('The keys W, A, S and D turn the view, Q zooms out and E zooms in (not while typing in a field).'));
});

test('drive round 102: the README describes the panel of values on every car: the main panel, the details, the wheels, the weight trail, the suspension chart, the tooltips', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  for (const phrase of [
    'The panel of values in the top left is always there, on every car.',
    'The main panel has a standing bar for each wheel, the rear wheels on the left and the front wheels on the right, with the wheel\'s travel from rest in mm beside it.',
    'A bar is the wheel\'s whole travel, droop stop at the bottom and bump stop at the top,',
    'The arrow at the right edge of the main panel opens the details beside it (the choice kept): for each wheel the Spring value, which is the force of the spring alone at the wheel (a stop\'s force is not in it),',
    'The mouse over the car shows the two shares at that place.',
    'The four wheels of the car in the panel are spin and lock meters: a wheel fills toward the front of the car in green when it spins, and toward the rear in red when it locks.',
    'A wheel filled to its end is 100%: a locked wheel stands still, and a spinning wheel turns twice as fast as the ground under it moves.',
    '**Trail**, over the car, makes the weight\'s dot leave a dot at each place it has been while the drive plays,',
    'The **Suspension chart**, opened from its tab under the map, shows how much of its travel each wheel uses',
    'Over the G chart, the sideways chart and the suspension chart the mouse shows the value under it:',
    '**Road**, first in the row of options in the bottom right (on at first, the choice kept),',
  ]) assert.ok(readme.includes(phrase), phrase);
  for (const gone of ['table of values', 'droop stop on the left', 'untick **Pedals**', '**Road**, next to', 'Lancia Stratos only', 'The numbers in the top left']) {
    assert.ok(!readme.includes(gone), gone);
  }
  // the Spin / lock percent as the panel's help says it
  assert.ok(readme.includes('how much faster (spin) or slower (lock) the wheel turns than the ground under it moves, in percent of the ground\'s speed (below 20 km/h, a spin is in percent of 20 km/h)'));
});

// ------------------------------------------------------------------ round 65: the setup's values are locked while a drive is loaded

/** The names of the top-level functions whose source asks the question `q`. */
const askers = q => [...src.matchAll(/\n(?:async )?function (\w+)\(/g)].map(m => m[1]).filter(n => body(n).includes(q));

test('drive round 65: one shared question, true exactly while a drive is loaded, asked by every path that writes a value or the tyres', () => {
  assert.match(src, /\nconst setupLocked = \(\) => Boolean\(S\.replay\);/);
  assert.equal(src.split('const setupLocked =').length, 2, 'defined once');
  // asked in these places and nowhere else: the list, Save setup… and its dialog are not gated
  assert.deepEqual(askers('setupLocked()').sort(), ['applyGearing', 'control', 'renderEditor', 'scrubbable', 'setLive', 'setValue', 'tyrePicker']);
  for (const name of ['pick', 'renderList', 'renderStatus', 'saveClicked', 'openSaveDialog', 'selectDriveSetup', 'showSaved']) {
    assert.doesNotMatch(body(name), /setupLocked/, name);
  }
  // the question, not the condition written out in each place (setLive's readout line is older and not about the lock)
  for (const name of ['setValue', 'setLive', 'applyGearing', 'tyrePicker', 'control', 'scrubbable', 'renderEditor']) {
    assert.doesNotMatch(body(name).replace('if (!S.replay) drawReadout();', ''), /S\.replay/, name);
  }
  // asked first: before anything is counted or written
  const first = (name, re) => assert.match(body(name), re, name);
  first('setValue', /function setValue\(id, v\) \{\s*if \(setupLocked\(\)\) return;[^\n]*\n\s*trackEvent\('setups-edit-value'\);/);
  first('setLive', /function setLive\(p, v\) \{\s*if \(setupLocked\(\) \|\| v === S\.current\.values\[p\.id\]\) return;[^\n]*\n\s*trackEvent\('setups-edit-value'\);/);
  first('applyGearing', /function applyGearing\(rec\) \{\s*if \(!rec \|\| !S\.current \|\| setupLocked\(\)\) return null;/);
  // the tyre selector's handler and the number's typed text: nothing written, not even an error
  assert.match(body('tyrePicker'), /onchange: e => \{ if \(setupLocked\(\)\) return; S\.compound = e\.target\.value;/);
  assert.match(body('control'), /onchange: e => \{\s*if \(setupLocked\(\)\) return;[^\n]*\n\s*const r = parse\(p, e\.target\.value\);/);
  // a scrub does not start: no drag, no capture, no scrubbing cursor on the page
  const scrub = body('scrubbable');
  const gate = scrub.indexOf('if (e.button !== 0 || setupLocked()) return;');
  assert.ok(gate > 0 && gate < scrub.indexOf('drag = {'), 'refused before the drag starts');
  // still one counted event for an edit, in the two places it was
  assert.equal(src.split("trackEvent('setups-edit-value')").length, 3);
});

test('drive round 65: the controls get disabled from the question; the bar keeps only the range in its tooltip', () => {
  const c = body('control');
  assert.match(c, /const locked = setupLocked\(\);/);
  assert.match(c, /h\('select', \{ id: `in-\$\{p\.id\}`, disabled: locked, onchange: e => setValue\(p\.id, e\.target\.value\)/, 'option selectors');
  assert.match(c, /id: `in-\$\{p\.id\}`, class: 'num' \+ \(S\.errors\[p\.id\] \? ' bad' : ''\), type: 'text', inputmode: 'decimal', disabled: locked,/, 'number fields');
  assert.match(c, /disabled: locked \|\| \(dir > 0 \? v >= p\.max : v <= p\.min\),/, '− and +');
  assert.match(c, /h\('span', \{ class: 'rangebar', title: rangeTip\(p, locked\) \}/, 'the bar\'s tooltip');
  assert.match(src, /import \{[^}]*\brangeTip\b[^}]*\} from '\.\/model\.js';/);
  assert.equal(src.split('Click or drag to set.').length, 1, 'the bar\'s text lives in model.js (rangeTip) now');
  const t = body('tyrePicker');
  assert.match(t, /const locked = setupLocked\(\);/);
  assert.match(t, /h\('select', \{ id: 'compound', disabled: locked, onchange:/, 'Tyres fitted');
  const e = body('renderEditor');
  assert.match(e, /const locked = setupLocked\(\);/);
  assert.match(e, /h\('button', \{ type: 'button', class: 'reset', disabled: locked, title: tr\('Back to \{0\}', format\(p, S\.current\.base\[p\.id\]\)\)/, 'reset');
  assert.match(e, /el\.classList\.toggle\('locked', locked\);/);
  // the focus goes back to the field that had it, never into a disabled one
  assert.match(e, /if \(focused && !locked\) document\.getElementById\(focused\)\?\.focus\(\);/);
  assert.doesNotMatch(e, /if \(focused\) document/);
});

test('drive round 65: the editor\'s head while locked: the locked line replaces the how-to sentence, the rest stays', () => {
  const e = body('renderEditor');
  const LOCKED = 'The setup is locked while a drive is loaded. Close the drive to change it.';
  // one key per sentence, joined by sentences (a space between them in English)
  const LOCKED_KEYS = "sentences(tr('The setup is locked while a drive is loaded.'), tr('Close the drive to change it.'))";
  assert.equal(`${'The setup is locked while a drive is loaded.'} ${'Close the drive to change it.'}`, LOCKED);
  assert.equal(src.split(LOCKED_KEYS).length, 2, 'the exact text, once');
  assert.ok(e.includes("!locked && tr('Type a value or use − and + (Shift for ten steps, arrow keys in a field).')"), 'the how-to only while not locked');
  assert.ok(e.includes(`...(locked ? [h('p', { class: 'cap lockline' }, ${LOCKED_KEYS})] : [])`), 'a line of its own');
  const head = e.indexOf("S.current.kind === 'default' ? tr(\"The game's default setup, ACR {0}.\", S.data.gameVersion)");
  const lock = e.indexOf(LOCKED_KEYS), changedLine = e.indexOf("h('p', { class: 'cap changedline' }");
  assert.ok(head > 0 && lock > head && changedLine > lock, 'the first sentence, the locked line, then the changed line');
  assert.match(e, /S\.current\.kind === 'drive' \? tr\('From the drive file\.'\)/);
  assert.match(e, /!diff\.size \? '' : diff\.size > 1 \? tr\('\{0\} values changed\.', diff\.size\) : tr\('\{0\} value changed\.', diff\.size\)/);
  // a small notice box in the page's orange (--slide), not the colour of errors
  const rule = css.match(/\.cap\.lockline\{([^}]*)\}/);
  assert.ok(rule, '.cap.lockline');
  assert.match(rule[1], /(?:^|;)color:var\(--slide\)(?:;|$)/, 'text');
  assert.match(rule[1], /font-weight:600/);
  assert.match(rule[1], /font-size:13\.5px/);
  assert.match(rule[1], /line-height:1\.4/);
  assert.match(rule[1], /border-left:3px solid var\(--slide\)/, 'left border only');
  assert.doesNotMatch(rule[1], /(?:^|;)border:/);
  assert.match(rule[1], /background:color-mix\(in srgb, var\(--slide\) 12%, transparent\)/, 'the wash');
  assert.match(rule[1], /padding:7px 10px/);
  assert.match(rule[1], /border-radius:2px/);
  assert.match(rule[1], /display:inline-block/, 'as wide as its text');
  assert.match(rule[1], /margin:2px 0 12px/);
  assert.doesNotMatch(rule[1], /warn/);
  assert.match(css, /\/\*[^*]*--slide[^*]*\*\/\s*\.edhead \.cap\.lockline/, 'a comment says why --slide');
});

test('drive round 65: the lock goes on and off with the drive, the editor drawn again at both; the gearing is read again at Close', () => {
  // S.replay is set in useReplay only, and cleared in Close (and where a drive that cannot be shown is dropped)
  assert.deepEqual(askers('S.replay = {'), ['useReplay']);
  const use = body('useReplay');
  const set = use.indexOf('S.replay = {'), errors = use.indexOf('S.errors = {};'), drawn = use.lastIndexOf('renderAll();');
  assert.ok(set > 0 && errors > set && drawn > errors, 'an unfinished text\'s error is dropped, then the editor is drawn locked');
  assert.match(src, /\nfunction renderAll\(\) \{[^]*?renderEditor\(\);/);
  const close = body('closeReplay');
  const cleared = close.indexOf('S.replay = null;'), applied = close.indexOf('applyGearing(readSharedGearing(slug));');
  const shared = close.indexOf('if (!standIn) { rememberCurrent(); shareGearing(); }'), redrawn = close.lastIndexOf('renderAll();');
  assert.ok(cleared > 0 && applied > cleared && shared > applied && redrawn > shared, 'unlocked, the shared gearing applied as at the start, then drawn');
  assert.equal(close.split('applyGearing(').length, 2, 'applied once, after the lock is off');
  // nothing else unlocks: playing, pausing and picking another setup leave S.replay alone
  for (const name of ['pick', 'togglePlay', 'renderList']) assert.doesNotMatch(body(name), /S\.replay = /, name);
});

test('drive round 65: a locked field looks locked but reads as before; the changed mark stays', () => {
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim().split(',').map(s => s.trim()), m[2]]);
  const rule = sel => rules.filter(([s]) => s.includes(sel)).map(([, b]) => b).join(';');
  const num = rule('.num:disabled');
  assert.match(num, /cursor:default/);
  assert.match(num, /background:transparent/, 'a quieter background');
  assert.match(num, /opacity:1/);
  assert.match(num, /-webkit-text-fill-color:var\(--fg-strong\)/, 'the number keeps its colour');
  assert.doesNotMatch(num, /(?:^|;)color:/, 'the colour of .num stays');
  for (const sel of ['.pctl select:disabled', '.tyrectl select:disabled']) {
    const r = rule(sel);
    assert.match(r, /cursor:default/, sel);
    assert.match(r, /background:transparent/, sel);
    assert.match(r, /opacity:1/, sel);
    assert.match(r, /color:var\(--fg\)/, sel);
  }
  assert.match(rule('.editor.locked .rangebar'), /cursor:default/, 'the bar: no pointer look');
  assert.match(rule('.reset:disabled'), /cursor:default/);
  assert.match(rule('.stepbtn:disabled'), /cursor:default/);
  // nothing of the lock hides the changed mark or the bar's position
  for (const [sels, b] of rules) {
    if (sels.some(s => s.includes('.locked') || s.includes(':disabled'))) assert.doesNotMatch(b, /display:none|visibility:hidden/, sels.join(','));
  }
  assert.match(css, /\.prow\.changed \.plabel::after\{/);
});

test('drive round 65: the README says the values are locked while a drive is loaded', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('then calipers, then pads) follow it. While a drive is loaded the values are locked; **Close** the drive to change them.'));
});

test('the sentence of an empty list comes from what the app says it keeps, not from a fixed number', () => {
  assert.match(src, /noDriveText\(RL\.keepSeconds\)/);
  assert.match(src, /import \{[^}]*\bnoDriveText\b[^}]*\} from '\.\/telemetry\.js'/);
  assert.match(src, /RL\.keepSeconds = index\.keepSeconds/);
  assert.ok(!src.includes('keeps the last 15 minutes'));
  assert.ok(!src.includes('No drive recorded yet.'), 'the sentence lives in telemetry.js');
});

test('drive round 77: a drive of another car links to that cars page, from an index fetched once', () => {
  assert.match(src, /import \{[^}]*\botherCarLine\b[^}]*\} from '\.\/telemetry\.js'/);
  const list = body('replayList');
  // the line comes from the pure function, with this page's own slug, and the old text is not built here
  assert.match(list, /otherCarLine\(d\.carModel, [^,]+, slug\)/);
  assert.ok(!src.includes('replay is not available for this car yet.`'), 'the fallback sentence lives in telemetry.js');
  // a link is an ordinary one in the same tab to /<slug>/setups/, built from SITE like the page's fetches
  assert.match(list, /h\('a', \{ href: new URL\(`\$\{p\.slug\}\/setups\/`, SITE\)\.href \}, p\.text\)/);
  assert.ok(!/target:\s*'_blank'/.test(list));
  assert.ok(!/trackEvent\(/.test(list), 'the link is not tracked');
  // fetched once, through json(), the first time the list holds a drive of another car; no error text, no retry
  assert.equal([...src.matchAll(/json\('setups-data\/replay-cars\.json'\)/g)].length, 1);
  const ask = body('askReplayCars');
  assert.match(ask, /if \(RC\.asked\) return;\s*RC\.asked = true;/);
  assert.match(ask, /json\('setups-data\/replay-cars\.json'\)\.then\(/);
  assert.match(ask, /renderReplayBar\(\)/, 'drawn again when it arrives');
  assert.ok(!/setTimeout|retry/i.test(ask));
  const other = list.slice(list.indexOf('d.carModel !== S.game.replay.carModel'));
  assert.ok(other.indexOf('askReplayCars()') > 0 && other.indexOf('askReplayCars()') < other.indexOf('otherCarLine('));
  // the fetch helper is the page's own, shared with boot()
  assert.match(src, /\nconst json = path => fetch\(new URL\(path, SITE\)\)/);
  assert.equal([...src.matchAll(/const json = path =>/g)].length, 1);
  // a link in that line looks like the page's other links
  assert.match(css, /\.replaylist li\.other a\{color:var\(--link-text\);text-decoration:underline;text-decoration-color:var\(--link-line\)\}/);
  // the two lines that stay
  // round 88: the first a key with its value
  assert.ok(src.includes("tr('This drive was recorded with another car: {0}.', drive.carModel)"));
  assert.ok(srcShown.includes("'Replay is not available for this car yet.'"));
});

test('drive round 77: the README says a drive of another car is listed with a link to that car\'s page', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes("a drive of another car is listed with a link to that car's page)"));
  assert.ok(!readme.includes('listed but cannot be loaded here'));
  assert.ok(readme.includes('`setups-data/replay-cars.json`'));
});

test('round 81: the player shows the length of the drive after the stage name, worked out once per drive', () => {
  const bar = shown(body('renderReplayBar'));
  assert.match(bar, /h\('span', \{ class: 'replaylen', id: 'replay-length', title: 'Length of this drive' \}, distanceText\(R\.lengthM\)\)/);
  assert.match(bar, /distanceText\(R\.lengthM\) \? \[h\('span', \{ class: 'replaylen'/); // no element when there is no length
  assert.ok(bar.indexOf("class: 'replaystage'") < bar.indexOf("class: 'replaylen'") && bar.indexOf("class: 'replaylen'") < bar.indexOf("id: 'replay-save'"));
  assert.ok(bar.indexOf("id: 'replay-stage'") < bar.indexOf("class: 'replaylen'"));
  assert.match(body('useReplay'), /S\.replay\.lengthM = driveLengthM\(cols\);/);
  assert.match(src, /import \{[^}]*\bdriveLengthM\b[^}]*\bdistanceText\b[^}]*\} from '\.\/telemetry\.js'/);
  assert.match(css, /\.replaylen\{color:var\(--fg\);white-space:nowrap\}/);
  assert.doesNotMatch(tele.slice(tele.indexOf('export function sidewaysScore')), /dt <= SLIDE_HOLE_S/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes("Next to the stage's name the row shows how long the drive is, in km."));
});

// ------------------------------------------------------------------ round 84: the weight bar (round 102: the panel's two)

test('drive round 84: the numbers of a weight bar, whole percents in fields of three characters that add up to 100', () => {
  // round 88: shareTexts gives the two numbers, each for a field of its own; round 102: the panel writes them at the ends
  // of its two weight bars without the field's spaces (updatePanel)
  const numbers = new Function(`${body('shareTexts')}\nreturn shareTexts;`)();
  assert.deepEqual(numbers(0), ['100%', '  0%']);
  assert.deepEqual(numbers(0.584), [' 42%', ' 58%']);
  assert.deepEqual(numbers(1), ['  0%', '100%']);
  assert.deepEqual(numbers(null), ['  —', '  —']);
  // the share's own is rounded, the other side's is 100 minus it, so they always add up to 100; the lengths never change
  for (let i = 0; i <= 1000; i++) {
    const [other, own] = numbers(i / 1000);
    assert.match(other, /^[ \d]{2}\d%$/);
    assert.match(own, /^[ \d]{2}\d%$/);
    assert.equal(Number(other.slice(0, 3)) + Number(own.slice(0, 3)), 100, `${i / 1000}`);
    assert.equal(Number(own.slice(0, 3)), Math.round(100 * (i / 1000)), `${i / 1000}`);
  }
  assert.match(body('updatePanel'), /const \[rearNum, frontNum\] = shareTexts\(front\), \[rightNum, leftNum\] = shareTexts\(left\);/);
  assert.ok(body('updatePanel').includes('putText(el, text.trim())'));
});

test('drive round 84 (round 102): the anti-roll bars\' line under the details: one text that wraps, adding nothing to their width, greyed off the setup; the old weight bar\'s styles gone', () => {
  const rules = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
  const decl = (sel, prop) => {
    const m = rules.filter(([s]) => s.split(',').map(x => x.trim()).includes(sel)).map(([, b]) => b.match(new RegExp(`(?:^|;)${prop}:([^;]+)`))).find(Boolean);
    return m && m[1].trim();
  };
  const line = '.readout .arbline';
  // fix 1: one text, a block that wraps it; the flex row that set the old weight bar beside the text is gone
  for (const prop of ['display', 'flex-wrap', 'align-items', 'column-gap', 'row-gap']) assert.equal(decl(line, prop), undefined, prop);
  assert.equal(decl(line, 'width'), '0');
  assert.equal(decl(line, 'min-width'), '100%');
  assert.equal(decl(line, 'font'), '11px "SF Mono",Menlo,Consolas,monospace', 'monospace, as before');
  assert.match(body('detailCells'), /const arb = h\('p', \{ class: 'arbline' \}\);/);
  assert.ok(body('drawReadout').includes("putText(cells.arb, tr('Anti-roll bars: front {0}, rear {1}', kn(arb.front), kn(arb.rear)));"));
  assert.ok(rules.some(([s, b]) => s.split(',').map(x => x.trim()).includes('.readout.offsetup .arbline') && b.includes('opacity:.55')));
  // the old table's travel bars and weight bar: no rule and no class left
  const gone = /\.(wshare|wbar|wtext|wnum|wrear|wfront|tbar|tnow|trest|tzone|tnum)\b/;
  assert.ok(!rules.some(([s]) => gone.test(s)), 'no rule');
  assert.ok(!/class: '(wshare|wbar|wtext|wnum|tbar|tnow|trest|tzone|tnum)\b/.test(src), 'no element');
});

// ------------------------------------------------------------------ round 84c: each help text in the help of the thing it explains

const VIEW_HELP_FLOOR = "The shape of the floor under the car is approximated from the game's data."
  + ' The physics simulation takes it into account.';
const VIEW_HELP_REST = [
  'Drag to turn the view, right-drag to move it, scroll to zoom, double-click to reset. Keys: W A S D turn the view, Q zooms out, E zooms in.',
  'The car weighs what it does in the game, with 46 litres of fuel and the driver and co-driver aboard (drawn where they sit), so it rests as low as it does there: heavier and lower than the car\'s own data says.',
  'Grab a dot over a wheel, or anywhere on the dashed centre line, and drag to move the suspension.',
  // drive round 113: the floor's paragraph, the same in both modes, just before the anti-roll bar's line
  VIEW_HELP_FLOOR,
  'The bold white U across each axle is its anti-roll bar.',
];
// follow-up 1: the anti-roll bar's line is the last in both modes (app.css mutes a help panel's last line)
const VIEW_HELP_DRIVE = [
  // drive round 136: the click sentence between the two
  'Drag to turn the view, right-drag to move it, scroll to zoom, double-click to reset. Click the view to play or pause. Keys: W A S D turn the view, Q zooms out, E zooms in.',
  VIEW_HELP_REST[1],
  'The lines in front of the car are the tracks of the front wheels. The lines behind the car are the tracks of the rear wheels.',
  'The fainter lines beside the tracks continue the ground 0.75 m to each side, with the slope under each wheel.',
  'A track is blue where its wheel is in the air, and red where the wheel is on its bump stop. The timeline marks the same places.',
  'Yellow arrow: the car\'s total acceleration, from braking or speeding up together with cornering. It points the way the tyres push the car. The number at its tip is its size in g.',
  'Blue arrow: the direction the car moves in. The number at its tip is the slide angle: the angle between where the car points and where it moves.',
  VIEW_HELP_FLOOR,
  VIEW_HELP_REST[4],
];

/** showHelp, toggleHelp, startSim and startReplay run on stand-ins of the page: the panel, its button, the storage,
 *  S, SIM and RP. h builds { tag, attrs, kids }; a paragraph's text is its string children joined. */
function viewHelpPage() {
  const h = (tag, attrs, ...kids) => ({ tag, attrs, kids });
  const panel = { hidden: true, kids: [], replaceChildren(...k) { this.kids = k; } };
  const btnAttrs = {}, btn = { setAttribute: (k, v) => { btnAttrs[k] = v; } };
  const $ = sel => ({ '#simhelp': panel, '#helpbtn': btn })[sel];
  const kept = {}, localStorage = { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } };
  const S = { replay: null, measures: {} }, SIM = { on: false }, RP = { on: false }, view = {};
  const fns = ['showHelp', 'toggleHelp', 'startSim', 'startReplay'].map(body).join('\n');
  const page = pageFunction('h', '$', 'localStorage', 'S', 'SIM', 'RP', 'view',
    `const stopSim = () => { SIM.on = false; };\nconst fitHelps = () => {};\nconst requestAnimationFrame = () => 1;\nconst simFrame = null, replayFrame = null;\n${fns}\nreturn { showHelp, toggleHelp, startSim, startReplay };`)(h, $, localStorage, S, SIM, RP, view);
  const lines = () => panel.kids.map(p => { assert.equal(p.tag, 'p'); return p.kids.join(''); });
  return { ...page, panel, btnAttrs, kept, S, SIM, RP, lines };
}

test('drive round 84c: the 3D view\'s help, rendered: four lines without a drive, eight with one (round 94: nine; round 102: eight, the pedals paragraph gone; round 113: five and nine, the floor\'s paragraph), in the order and words approved', () => {
  const p = viewHelpPage();
  p.showHelp(true);
  assert.deepEqual(p.lines(), VIEW_HELP_REST);
  assert.equal(p.panel.hidden, false);
  p.S.replay = {};
  p.showHelp(true);
  assert.deepEqual(p.lines(), VIEW_HELP_DRIVE);
  // closed, the panel holds the lines of the mode now all the same
  p.showHelp(false);
  assert.equal(p.panel.hidden, true);
  assert.deepEqual(p.lines(), VIEW_HELP_DRIVE);
  p.S.replay = null;
  p.showHelp(false);
  assert.deepEqual(p.lines(), VIEW_HELP_REST);
  // the litres are written in the source as before, not worked out (round 88: in the one key of the sentence)
  assert.ok(body('showHelp').includes("tr(\"The car weighs what it does in the game, with 46 litres of fuel and the driver and co-driver aboard (drawn"));
});

test('drive round 84c: loading and closing a drive with the 3D view\'s help open switches its lines', () => {
  const p = viewHelpPage();
  p.startSim(); // the page without a drive: the help as stored, none stored is closed
  assert.equal(p.panel.hidden, true);
  p.toggleHelp(); // opened
  assert.equal(p.panel.hidden, false);
  assert.equal(p.kept['acr-car-lab-pushhelp'], 'shown');
  assert.deepEqual(p.lines(), VIEW_HELP_REST);
  // a drive is loaded (useReplay sets S.replay, then renderAll starts the replay): the panel closes as before, and
  // its lines are the replay's at once, so the ? opens the right ones
  p.S.replay = {};
  p.startReplay();
  assert.equal(p.panel.hidden, true);
  assert.equal(p.btnAttrs['aria-expanded'], 'false');
  assert.deepEqual(p.lines(), VIEW_HELP_DRIVE);
  p.toggleHelp();
  assert.equal(p.panel.hidden, false);
  assert.deepEqual(p.lines(), VIEW_HELP_DRIVE);
  // the drive is closed with the help open (closeReplay: RP.on off, S.replay null, then renderAll starts press and lift)
  p.RP.on = false;
  p.S.replay = null;
  p.startSim();
  assert.equal(p.panel.hidden, false, 'open, as stored');
  assert.deepEqual(p.lines(), VIEW_HELP_REST);
  // the page does those steps in that order: S.replay set before useReplay closes the help, and null before
  // closeReplay's renderAll, which starts the replay or press and lift by S.replay
  const use = body('useReplay');
  assert.ok(use.indexOf('S.replay = {') >= 0 && use.indexOf('S.replay = {') < use.indexOf('showHelp(false);'));
  const close = body('closeReplay');
  assert.ok(close.indexOf('S.replay = null;') >= 0 && close.indexOf('S.replay = null;') < close.indexOf('renderAll();'));
  assert.match(body('renderAll'), /if \(S\.replay\) startReplay\(\);\s*else startSim\(\);/);
});

test('drive round 84c: the timeline\'s help is its six lines, in order, without the three that moved to the 3D view\'s', () => {
  const b = shown(body('renderReplayBar'));
  const help = b.slice(b.indexOf("id: 'replay-help'"), b.indexOf('updateReplayControls();'));
  const lines = [...help.matchAll(/h\('p', \{\}, (?:h\('span', \{ class: 'swatch (\w+)' \}\), )?'((?:[^'\\]|\\.)*)'\)/g)].map(m => [m[1] ?? '', m[2]]);
  assert.deepEqual(lines, [
    ['', 'The timeline is the whole drive, from start to end. The vertical line is the time shown now.'],
    ['', 'Grey shape: how far the suspension is pressed in, for the wheel that is pressed in the most. Higher means further in.'],
    ['air', 'Along the top: a wheel is in the air.'],
    ['bump', 'Along the bottom: a wheel is on its bump stop, with the setup selected here.'],
    ['slide', 'Orange: the best slides of the drive, the same as on the map. The Slides checkbox on the map turns them on.'],
    ['', 'Scroll over the timeline to zoom in and out. Shift and scroll moves it, and so does a drag with the right mouse button.'],
  ]);
  assert.equal([...help.matchAll(/h\('p'/g)].length, 6, 'no other line');
  for (const gone of ['ground lines', 'two bars next to the car', 'tracks of the front wheels', 'arrow']) assert.ok(!help.includes(gone), gone);
});

test('drive round 84c: what the new lines say is what the view draws', () => {
  const v3 = readFileSync(new URL('../js/setups/view3d.js', import.meta.url), 'utf8');
  const tel = readFileSync(new URL('../js/setups/telemetry.js', import.meta.url), 'utf8');
  // blue: the direction of travel and a wheel in the air (--accent); red: the bump stop (--warn); yellow: the g (--gforce)
  assert.match(v3, /travel: col\('--accent'\), accel: col\('--gforce'\)/);
  assert.match(v3, /air: col\('--accent'\), bump: col\('--warn'\)/);
  // the g arrow along (lat, long), lat to the car's left where the path bends to the left; its label the size in g
  assert.match(v3, /tip = \[lat \* ACCEL_M_PER_G, 0, long \* ACCEL_M_PER_G\]/);
  assert.match(tel, /k = 0 lateral \(positive: the path bends to the left\)/);
  assert.match(v3, /return \{ text: `\$\{g\.toFixed\(2\)\} g`/);
  // the travel arrow's label: the slide angle in whole degrees
  assert.match(v3, /return \{ text: `\$\{Math\.round\(scene\.travel\.angle\)\}°`/);
  assert.match(body('drawMoment'), /travel: motion, accel: g,/);
});

// ------------------------------------------------------------------ round 84c follow-up 1

test('drive round 94: the 3D view\'s help says what the ground beside the tracks is, in a replay only, right after the tracks; its 0.75 is GROUND_BESIDE_M', () => {
  const sentence = 'The fainter lines beside the tracks continue the ground 0.75 m to each side, with the slope under each wheel.';
  const p = viewHelpPage();
  p.showHelp(true);
  assert.ok(!p.lines().includes(sentence), 'not without a drive');
  p.S.replay = {};
  p.showHelp(true);
  const lines = p.lines();
  assert.equal(lines.filter(l => l === sentence).length, 1, 'once in a replay');
  assert.equal(lines[lines.indexOf(sentence) - 1], VIEW_HELP_DRIVE[2], 'right after the two sentences of the tracks');
  // its own key, written out (not put in from the constant), and the number the page draws with
  assert.ok(body('showHelp').includes(`tr('${sentence}')`));
  const constant = src.match(/\nconst GROUND_BESIDE_M = ([\d.]+);/);
  assert.ok(constant, 'GROUND_BESIDE_M');
  assert.equal(Number(sentence.match(/ ([\d.]+) m to each side/)[1]), Number(constant[1]));
  // the Japanese says the same number, half width, a half-width space before m
  const ja = JSON.parse(readFileSync(new URL('../lang/ja.json', import.meta.url), 'utf8'));
  assert.ok(ja[sentence].includes(`${constant[1]} m`), ja[sentence]);
  // and so does the Spanish, the number written as the code writes it
  const es = JSON.parse(readFileSync(new URL('../lang/es.json', import.meta.url), 'utf8'));
  assert.ok(es[sentence].includes(` ${constant[1]} m `), es[sentence]);
});

test('drive round 84c follow-up 1: the anti-roll bar\'s line is the 3D view\'s last line in both modes, the one app.css mutes', () => {
  assert.match(css, /\.simhelp p:last-child\{margin:0;color:var\(--muted-text\)\}/);
  const p = viewHelpPage();
  p.showHelp(true);
  assert.equal(p.lines().at(-1), 'The bold white U across each axle is its anti-roll bar.');
  p.S.replay = {};
  p.showHelp(true);
  assert.equal(p.lines().at(-1), 'The bold white U across each axle is its anti-roll bar.');
  assert.ok(!p.lines().slice(0, -1).includes('The bold white U across each axle is its anti-roll bar.'), 'once');
});

/** A box help panel's lines, from the layout's source: from `id: '<id>'` to the next `id: '` of another element. */
function boxHelpLines(id, until) {
  const l = shown(body('layout'));
  const panel = l.slice(l.indexOf(`id: '${id}', hidden: true`), l.indexOf(until, l.indexOf(`id: '${id}', hidden: true`)));
  assert.ok(panel.length > 0, id);
  const lines = [...panel.matchAll(/h\('p', \{\}, '((?:[^'\\]|\\.)*)'\)/g)].map(m => m[1].replace(/\\'/g, "'"));
  assert.equal([...panel.matchAll(/h\('p'/g)].length, lines.length, `${id}: every line is plain text`);
  return lines;
}

test('drive round 84c follow-up 1: the map\'s help is its seven lines, the Slides checkbox\'s straight after the orange edge\'s', () => {
  assert.deepEqual(boxHelpLines('map-help', "id: 'susptab'"), [ // round 99: the suspension chart's tab comes next
    'Map colours: red where the car slows down, green where it speeds up.',
    'Orange edge on the line: the best slides of the drive, 7 at most. The stronger the colour, the higher that slide\'s score.',
    'Slides: this checkbox shows or hides the orange edge.',
    'Click the line on the map to jump to that place.',
    'Scroll over the map to zoom in and out.',
    'Drag with the right mouse button to move the map.',
    'Double-click an empty place on the map to put the car back in the middle.',
  ]);
  // the checkbox it names: Slides, on the map, drawing the orange edge
  assert.match(body('layout'), /id: 'mapslides'[^]*?'Slides'\)/);
  assert.match(body('drawMap'), /getElementById\('mapslides'\)\?\.checked/);
});

test('drive round 84c follow-up 1: the G chart\'s help is its two lines, the axes first; up is speeding up, left a left turn', () => {
  assert.deepEqual(boxHelpLines('gg-help', "id: 'slidetab'"), [
    'The chart shows the g on the car. Left and right is sideways g, up is speeding up, down is braking.',
    'Double-click the G chart to clear the part you have played.',
  ]);
  // round 101: the canvas's own title is gone (the tooltip shows the value under the mouse); the help holds what it said
  assert.ok(!shown(body('layout')).includes("'Sideways g across, forward g up (braking is down). Double-click to clear.'"));

  // what the chart draws: ggXY puts positive long (accelerating, gAt) up and positive lat (a left turn) left
  const ggXY = new Function('ggClamp', `${src.slice(src.indexOf('const ggXY = '), src.indexOf('\n};\n', src.indexOf('const ggXY = ')) + 3)}\nreturn ggXY;`)((lat, long) => [lat, long]);
  const [cx, cy] = ggXY(0, 0, 200, 200, 1);
  assert.ok(ggXY(0, 0.5, 200, 200, 1)[1] < cy, 'speeding up: up');
  assert.ok(ggXY(0, -0.5, 200, 200, 1)[1] > cy, 'braking: down');
  assert.ok(ggXY(0.5, 0, 200, 200, 1)[0] < cx, 'a left turn: left');
  assert.ok(ggXY(-0.5, 0, 200, 200, 1)[0] > cx, 'a right turn: right');
  assert.match(body('drawGG'), /ggXY\(pts\.lat\[p\], pts\.long\[p\], W, H, edge\)/);
  assert.match(body('drawGG'), /const now = gAt\(R\.cols, gg\.index\), \[x, y\] = ggXY\(now\.lat, now\.long, W, H, edge\)/);
});

// ------------------------------------------------------------------ round 84 follow-up 1: the weight bar averaged in a replay

test('drive round 84 follow-up 1: in a replay the weight bars get the shares around the record drawn; press and lift their own', () => {
  const d = body('drawMoment');
  // the corners keep the moment's own loads (the details' Tyre column), the bars get the shares over WEIGHT_WINDOW_S
  assert.ok(d.includes('snap.push({ w, side: wh.side, fromRest: wh.travel - M.m.travel, tyre: wh.load,'), 'the Tyre column: the moment\'s load');
  // round 98: through drawReadout, which also takes the left share, from the same window
  assert.ok(d.includes('  const weight = [R.cols.t, R.cols.wheelLoad, mo.index, WEIGHT_WINDOW_S];\n'));
  assert.ok(d.includes('  drawReadout(snap, arb, frontShareAround(...weight), leftShareAround(...weight));\n'));
  assert.equal(d.split('drawReadout(').length, 2, 'drawn once');
  // from the drive and the record only: nothing kept from frame to frame
  const call = d.match(/const weight = \[([^\]]*)\]/)[1];
  assert.doesNotMatch(call, /RP\.|R\.time|lastReadout/);
  // press and lift, and the car at rest: no share given, so the bars show the corners' own (updatePanel)
  assert.ok(src.includes('  drawReadout(snap, SIM.sim.arbForce);\n'));
  assert.match(body('updatePanel'), /if \(front === undefined\) front = frontShare\(snap\);\n {2}if \(left === undefined\) left = leftShare\(snap\);/);
  for (const name of ['setReadoutOpen', 'setReadoutDetails']) assert.ok(body(name).includes('drawReadout(...lastReadout);'), name);
  // round 102: drawReadout is the one entry, on every car
  const r = body('drawReadout');
  assert.match(r, /^\nfunction drawReadout\(snap, arb, front, left\) \{/);
  assert.ok(r.includes('lastReadout = [snap, arb, front, left];'), 'kept for the redraw in the other unit, and open or collapsed');
  // the window is the one constant, used in this one place; round 100: and by the weight trail, whose points are the dot's
  assert.equal(src.replace(/\/\/[^\n]*/g, '').split('WEIGHT_WINDOW_S').length - 1, 3, 'imported, and used here and by the weight trail (comments aside)');
  assert.ok(body('trailState').includes('weightPoints(R.cols, WEIGHT_WINDOW_S)'), 'the weight trail: the same window');
  assert.doesNotMatch(src, /frontShareAround\([^)]*\b0\.\d/, 'no window written out');
});

test('drive round 84 follow-up 1: the share at a moment is the same after playing forward to it, backward to it and jumping to it', async () => {
  const { WEIGHT_WINDOW_S, frontShareAround, Axle } = await import('../js/setups/derived.js');
  const { buildReplay } = await import('../js/setups/replay.js');
  const { columns, playStep } = await import('../js/setups/telemetry.js');
  const cols = columns(readFileSync(new URL('./fixtures/replay-drive.bin', import.meta.url)));
  const car = JSON.parse(readFileSync(new URL('../setups-data/lancia-stratos.game.json', import.meta.url), 'utf8')).car;
  const replay = buildReplay(cols, {
    car, axles: { front: new Axle(car, 'front'), rear: new Axle(car, 'rear') },
    setup: { front: { ring: 0.115, k: 35000, rod: 0 }, rear: { ring: 0.118, k: 35000, rod: 0 } },
    tyres: { front: car.compounds.GravelHard.front.tyre, rear: car.compounds.GravelHard.rear.tyre },
  });
  // the page's own expression, run on the moment the replay gives for a time
  // round 98: the window's arguments in their own line, the front share from them
  const args = body('drawMoment').match(/const weight = (\[[^\]]*\]);/)[1];
  assert.match(body('drawMoment'), /drawReadout\(snap, arb, frontShareAround\(\.\.\.weight\), /);
  const shareAt = new Function('R', 'mo', 'frontShareAround', 'WEIGHT_WINDOW_S', `return frontShareAround(...${args});`);
  const R = { cols };
  const at = time => shareAt(R, replay.at(time), frontShareAround, WEIGHT_WINDOW_S);
  const start = cols.t[0], end = cols.t[cols.n - 1];
  for (const target of [3.03, 17.5, 30, 41.27, end]) {
    // played forward at 60 frames a second from the start, and backward from the end, each frame drawn
    let time = start, seen = [];
    while (time < target) { seen.push(at(time)); time = Math.min(target, playStep(time, 1 / 60, 1, 1, start, end).time); }
    const forward = at(time);
    time = end;
    while (time > target) { seen.push(at(time)); time = Math.max(target, playStep(time, 1 / 60, -1, 1, start, end).time); }
    const backward = at(time);
    const jumped = at(target);
    assert.ok(seen.length > 0);
    assert.equal(forward, jumped, `${target}: forward`);
    assert.equal(backward, jumped, `${target}: backward`);
    assert.ok(typeof jumped === 'number' && jumped > 0 && jumped < 1, `${target}: ${jumped}`);
  }
  // the function holds nothing between calls: its source runs alone, with only its arguments
  const src2 = readFileSync(new URL('../js/setups/derived.js', import.meta.url), 'utf8');
  const fn = src2.slice(src2.indexOf('export function frontShareAround('), src2.indexOf('\n}\n', src2.indexOf('export function frontShareAround(')) + 2);
  const alone = new Function(`${fn.replace('export ', '')}\nreturn frontShareAround;`)();
  for (const i of [0, 100, 500, cols.n - 1]) assert.equal(alone(cols.t, cols.wheelLoad, i, 0.5), frontShareAround(cols.t, cols.wheelLoad, i, 0.5));
});

// ------------------------------------------------------------------ round 89: the view's checkboxes in a row of their own

/**
 * The arguments of the call whose opening parenthesis is at `at` in `code`, split at its own commas, each without the
 * comments before it. Strings and comments are stepped over, so a comma, a bracket or an apostrophe in them counts for
 * nothing.
 */
function callArgs(code, at) {
  const args = [];
  let depth = 0, start = at + 1;
  for (let i = at; i < code.length; i++) {
    const c = code[i];
    if (c === '/' && code[i + 1] === '/') { i = code.indexOf('\n', i); continue; }
    if (c === "'" || c === '"' || c === '`') {
      for (i++; code[i] !== c; i++) if (code[i] === '\\') i++;
      continue;
    }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth === 0) { args.push(code.slice(start, i)); break; }
    else if (c === ',' && depth === 1) { args.push(code.slice(start, i)); start = i + 1; }
  }
  return args.map(a => a.replace(/^\s*(?:\/\/[^\n]*\s*)*/, '').trim()).filter(Boolean);
}

test('drive round 89: the top right of the view holds, in this order, a row of the four view buttons, a row of the checkboxes (round 97: three, Angles ×10 gone), then the map (round 99: then the suspension chart\'s tab and box)', () => {
  const l = body('layout');
  const open = "h('div', { class: 'viewctl' },";
  assert.equal(l.split(open).length, 2, 'one top .viewctl');
  const [tag, props, ...kids] = callArgs(l, l.indexOf(open) + 1);
  assert.deepEqual([tag, props], ["'div'", "{ class: 'viewctl' }"]);
  assert.equal(kids.length, 5, 'two rows, the map and (round 99) the suspension chart\'s tab and box, nothing else');
  // a call of h: its tag, its props and its children
  const parts = code => { const [t, p, ...c] = callArgs(code, code.indexOf('(')); return { t, p, c }; };
  const [buttons, checks, map, tab, box] = kids.map(parts);
  // the first row: the four view buttons only
  assert.deepEqual([buttons.t, buttons.p], ["'div'", "{ class: 'viewrow' }"]);
  assert.equal(buttons.c.length, 1);
  assert.match(buttons.c[0], /^\.\.\.\['three', 'front', 'side', 'top'\]\.map\(v => h\('button', /);
  // the second row: the checkboxes, each a label.exag with its input, in the order of before
  assert.deepEqual([checks.t, checks.p], ["'div'", "{ class: 'viewrow' }"]);
  for (const label of checks.c) assert.match(label, /^h\('label', \{ class: 'exag'/, label);
  assert.deepEqual(checks.c.map(c => c.match(/h\('input', \{ type: 'checkbox', id: '([^']+)'/)?.[1]), ['float', 'units', 'nodamp']);
  // then the map's box
  assert.equal(map.t, "'div'");
  assert.match(map.p, /^\{ class: 'replaymapbox', id: 'replaymapbox', hidden: true \}$/);
  // round 99: under it, the suspension chart's tab and box
  assert.deepEqual([tab.t, box.t], ["'button'", "'div'"]);
  assert.match(tab.p, /class: 'charttab', id: 'susptab', hidden: true/);
  assert.match(box.p, /^\{ class: 'replaysuspbox', id: 'replaysuspbox', hidden: true \}$/);
});

// ------------------------------------------------------------------ round 99: the suspension chart

test('drive round 99: the suspension chart\'s box is built in layout under the map, with its exact texts, keys and help', () => {
  const l = shown(body('layout'));
  // in the map's column (.viewctl), straight after the map's box: its tab, then its box (round 89's test holds the order)
  const box = l.slice(l.indexOf("id: 'susptab'"), l.indexOf("class: 'replayboxes'"));
  assert.ok(l.indexOf("id: 'replaymapbox'") < l.indexOf("id: 'susptab'") && l.indexOf("id: 'susptab'") < l.indexOf("class: 'replayboxes'"));
  // the tab: "▸ Suspension chart", its event from its click only
  assert.ok(box.startsWith(`id: 'susptab', hidden: true, 'aria-expanded': 'false', 'aria-controls': 'replaysuspbox',
                  title: 'Show the suspension chart', 'aria-label': 'Show the suspension chart', onclick: () => { setChartOpen('susp', true); trackEvent('setups-suspension-chart-on'); } },
                  h('span', { class: 'sign' }, '▸'), ' Suspension chart'),`));
  assert.equal([...src.matchAll(/'setups-suspension-chart-on'/g)].length, 1, 'in the page once');
  // the box: the strip first, then the bar (Whole drive, ?, size), the canvas, the help
  assert.match(box, /h\('div', \{ class: 'replaysuspbox', id: 'replaysuspbox', hidden: true \},\s*h\('button', \{ type: 'button', class: 'chartstrip', id: 'suspstrip', 'aria-expanded': 'true', 'aria-controls': 'replaysuspbox',\s*title: 'Hide the suspension chart', 'aria-label': 'Hide the suspension chart', onclick: \(\) => setChartOpen\('susp', false\) \}, '◂'\),\s*h\('div', \{ class: 'ggbar' \}/);
  const bar = box.slice(box.indexOf("class: 'ggbar'"), box.indexOf("h('canvas'"));
  assert.ok(bar.indexOf("id: 'suspwhole'") < bar.indexOf("'Whole drive'") && bar.indexOf("'Whole drive'") < bar.indexOf("id: 'susp-helpbtn'") && bar.indexOf("id: 'susp-helpbtn'") < bar.indexOf("id: 'suspsize'"));
  assert.match(bar, /checked: localStorage\.getItem\(SUSP_WHOLE_KEY\) !== 'hidden',\s*onchange: e => \{\s*localStorage\.setItem\(SUSP_WHOLE_KEY, e\.target\.checked \? 'shown' : 'hidden'\);\s*if \(RP\.susp\) RP\.susp\.cloudStale = true;\s*drawSusp\(\);/);
  assert.ok(bar.includes("'aria-controls': 'susp-help', 'aria-label': 'What the suspension chart shows', onclick: () => toggleBoxHelp('susp-helpbtn', 'susp-help') }, '?')"));
  assert.match(bar, /onclick: \(\) => setSuspSize\(!\$\('#replaysuspbox'\)\.classList\.contains\('big'\)\)/);
  // round 101: no title (the tooltip shows the value under the mouse), its label stays
  assert.match(box, /h\('canvas', \{ class: 'replaysusp', id: 'replaysusp', role: 'img',\s*'aria-label': 'Chart of the suspension travel used in the part of the drive played so far' \}\)/);
  assert.deepEqual(boxHelpLines('susp-help', "class: 'replayboxes'"), [
    'The chart shows how much of its travel each wheel uses.',
    'Each bar is one wheel, seen from above with the front of the car at the top.',
    'Up is compressed, down is extended. The shaded ends are the bump stop at the top and the droop stop at the bottom.',
    'A wide row of dots: the wheel is often at that height. No dots: the wheel is never there.',
    'The time the car stands still is not counted.',
    'Double-click the chart to clear the part you have played.',
  ]);
  assert.ok(!/average/i.test(box), 'no visible text says average');
  // the three keys, the open state read with the others' rule (collapsed at first), Whole drive ticked at first
  for (const k of ["SUSP_KEY = 'acr-car-lab-suspchart'", "SUSP_WHOLE_KEY = 'acr-car-lab-suspwhole'", "SUSP_SIZE_KEY = 'acr-car-lab-suspsize'"]) assert.ok(src.includes(`const ${k};`), k);
  assert.match(src, /susp: \['susptab', 'suspstrip', SUSP_KEY, \(\) => drawSusp\(\)\]/);
  assert.match(l, /setSuspSize\(localStorage\.getItem\(SUSP_SIZE_KEY\) === 'big', false\);/);
  const size = shown(body('setSuspSize'));
  for (const t of ["'Make the chart bigger'", "'Make the chart smaller'", "'−'", 'SUSP_SIZE_KEY', 'drawSusp()']) assert.ok(size.includes(t), t);
  // the help panel is fitted like the others, opens down from the box with its right edge level, and closes with a drive
  const list = pageFunction(`${src.match(/\nconst VIEW_HELPS = [^;]*;/)[0]}\nreturn VIEW_HELPS;`)();
  assert.deepEqual(list.find(([id]) => id === 'susp-help'), ['susp-help', 'down', 'right']);
  assert.match(body('closeBoxHelps'), /\['susp-helpbtn', 'susp-help'\]/);
  // double-click clears; the theme draws it again with every layer stale; the observer fits the helps when it resizes
  assert.match(l, /\$\('#replaysusp'\)\.addEventListener\('dblclick', clearSusp\);/);
  assert.match(l, /if \(RP\.susp\) RP\.susp\.baseStale = RP\.susp\.stale = RP\.susp\.cloudStale = true;[^\n]*\n\s*drawSusp\(\);\n\s*\}\);/);
  // css: the G chart's box and canvas sizes; past `.viewctl button` for the strip and the tab; greyed off the setup
  assert.equal(cssDecl('.replaysuspbox', 'pointer-events'), 'auto');
  assert.equal(cssDecl('.replaysuspbox', 'padding-left'), '15px');
  assert.equal(cssDecl('.replaysuspbox[hidden]', 'display'), 'none');
  assert.equal(cssDecl('.replaysusp', 'width'), '150px');
  assert.equal(cssDecl('.replaysusp', 'aspect-ratio'), '1');
  // (drive round 98 fix 1: the big size is the G chart's, held to the room fitSusp hands over: the next test)
  assert.equal(cssDecl('.replayggbox.big .replaygg', 'width'), 'min(300px, max(150px, calc(100cqw - 180px)))');
  assert.equal(cssDecl('.replaysuspbox.big .replaysusp', 'width'), 'max(150px, min(300px, calc(100cqw - 180px), var(--susp-room, 300px)))');
  assert.equal(cssDecl('.viewctl .chartstrip', 'padding'), '0');
  assert.equal(cssDecl('.viewctl .chartstrip', 'border'), '0');
  assert.equal(cssDecl('.viewctl .chartstrip', 'border-right'), '1px solid var(--line)');
  assert.equal(cssDecl('.viewctl .chartstrip', 'font'), cssDecl('.chartstrip', 'font'));
  assert.equal(cssDecl('.viewctl .charttab', 'padding'), cssDecl('.charttab', 'padding'));
  assert.equal(cssDecl('.replaysuspbox.offsetup .replaysusp', 'opacity'), cssDecl('.readout.offsetup .readsvg', 'opacity'));
  assert.equal(cssDecl('.replaysuspbox.offsetup .replaysusp', 'filter'), cssDecl('.readout.offsetup .readsvg', 'filter'));
});

test('drive round 98 fix 1: the suspension chart lies over the bottom right column, its help over both; big, it is held inside the view stage', () => {
  // the stacking: the box over .viewctl.viewopts (no z-index on either column), its help panel inside it; over the
  // table of values while its help is open, as the chart column is; #simhelp still over it
  assert.equal(cssDecl('.replaysuspbox', 'position'), 'relative');
  assert.equal(cssDecl('.replaysuspbox', 'z-index'), '2');
  assert.equal(cssDecl('.replaysuspbox:has(.boxhelp:not([hidden]))', 'z-index'), cssDecl('.replayboxes:has(.boxhelp:not([hidden]))', 'z-index'));
  for (const sel of ['.viewctl', '.viewctl.viewopts', '.viewopts .viewrow']) assert.equal(cssDecl(sel, 'z-index'), undefined, sel);
  assert.ok(Number(cssDecl('.boxhelp', 'z-index')) > 0 && Number(cssDecl('#simhelp', 'z-index')) > 3);
  assert.equal(cssDecl('.readoutwrap:has(> .readout.offsetup)', 'z-index'), '2');
  // the room: from the box's top to 10 px above the stage's bottom, less the box's border and bar; written only when it
  // changes, with the chart drawn again for it; nothing while the box is hidden
  const props = {};
  let drawn = 0;
  const box = { hidden: false, getBoundingClientRect: () => ({ top: 222, height: 176 }),
    style: { getPropertyValue: k => props[k] ?? '', setProperty: (k, v) => { props[k] = v; } } };
  const canvas = { getBoundingClientRect: () => ({ height: 150 }) };
  let stageBottom = 540;
  const document = { getElementById: id => ({ replaysuspbox: box, replaysusp: canvas })[id], querySelector: s => (s === '.viewstage' ? { getBoundingClientRect: () => ({ bottom: stageBottom }) } : null) };
  const fit = pageFunction('document', 'drawSusp', `${src.match(/\nconst SUSP_STAGE_MARGIN = [^;]*;/)[0]}\n${body('fitSusp')}\nreturn fitSusp;`)(document, () => { drawn++; });
  fit();
  assert.equal(props['--susp-room'], '282px', '540 - 10 - 222 - (176 - 150)');
  assert.equal(drawn, 1);
  fit();
  assert.equal(drawn, 1, 'the same room: nothing written, nothing drawn');
  stageBottom = 400.6;
  fit();
  assert.equal(props['--susp-room'], '142px', 'a lower stage: less room, whole px down');
  stageBottom = 100;
  fit();
  assert.equal(props['--susp-room'], '0px', 'never below nothing (app.css keeps the small size)');
  box.hidden = true;
  stageBottom = 900;
  fit();
  assert.equal(props['--susp-room'], '0px', 'hidden: nothing done');
  assert.equal(drawn, 3);
  // fitted whenever the helps are, before them; and the map box, under which the box moves, is watched too
  assert.match(body('readoutResized'), /\n {2}fitSusp\(\);\n {2}fitHelps\(\);\n\}/);
  assert.match(body('layout'), /for \(const box of \['\.viewstage', '#replayggbox', '#replayslidebox', '#replaysuspbox', '#replaymapbox'\]\) resized\.observe\(\$\(box\)\);/);
});

test('drive round 99: the suspension chart is there only with a drive (round 102: on every car), collapsed at first, opened from its tab', () => {
  const store = {}, ls = { setItem: (k, v) => { store[k] = v; }, getItem: k => store[k] ?? null };
  let focused = null;
  const el = id => ({ id, hidden: true, focus() { focused = id; } });
  const ids = ['replayggbox', 'ggtab', 'ggstrip', 'replayslidebox', 'slidetab', 'slidestrip', 'replaysuspbox', 'susptab', 'suspstrip'];
  const make = replay => {
    const els = Object.fromEntries(ids.map(id => [id, el(id)])), drawn = [];
    const f = new Function('document', 'localStorage', '$', 'S', 'GG_KEY', 'SLIDE_KEY', 'SUSP_KEY', 'drawGG', 'drawSlide', 'drawSusp', 'hideChartTip',
      `${src.match(/\nconst CHARTS = [^;]*;/)[0]}\n${src.match(/\nconst CHART_OPEN = [^\n]*\n/)[0]}\n${body('setChartOpen')}\n${body('showCharts')}\n`
      + 'return { setChartOpen, showCharts, CHART_OPEN };')(
      { getElementById: id => els[id] ?? null, activeElement: null }, ls, sel => els[sel.slice(1)], { replay },
      'acr-car-lab-ggchart', 'acr-car-lab-slidechart', 'acr-car-lab-suspchart', () => drawn.push('gg'), () => drawn.push('slide'), () => drawn.push('susp'), () => {});
    f.showCharts();
    return { ...f, els, drawn, susp: () => [els.replaysuspbox.hidden, els.susptab.hidden] };
  };
  // with a drive: the tab, collapsed at first, beside the two other charts' tabs; no drive: nothing
  const first = make({});
  assert.deepEqual(first.susp(), [true, false], 'in a replay: its tab');
  assert.deepEqual([first.els.ggtab.hidden, first.els.slidetab.hidden], [false, false], 'the two other charts are there');
  assert.deepEqual(make(null).susp(), [true, true], 'no drive: neither');
  // nothing in it asks which car the page is: the same on every car
  assert.ok(!/\bslug\b/.test(body('showCharts')) && !/\bslug\b/.test(body('setChartOpen')));
  // opened from its tab: kept 'shown' under its key, drawn, the focus to its strip; collapsed: kept 'hidden', not drawn
  const p = make({});
  p.setChartOpen('susp', true);
  assert.equal(store['acr-car-lab-suspchart'], 'shown');
  assert.deepEqual(p.susp(), [false, true]);
  assert.deepEqual(p.drawn, ['susp']);
  p.setChartOpen('susp', false);
  assert.equal(store['acr-car-lab-suspchart'], 'hidden');
  assert.deepEqual(p.susp(), [true, false]);
  assert.deepEqual(p.drawn, ['susp'], 'nothing drawn when collapsed');
  assert.equal(focused, null);
  // kept open from before: open; anything else: collapsed
  store['acr-car-lab-suspchart'] = 'shown';
  assert.equal(make({}).CHART_OPEN.susp, true);
  assert.deepEqual(make({}).susp(), [false, true]);
  store['acr-car-lab-suspchart'] = 'yes';
  assert.equal(make({}).CHART_OPEN.susp, false);
  // round 102: drawMoment works its state out on every car, after the sideways chart's (no switch any more)
  const d = body('drawMoment');
  assert.ok(d.indexOf('drawSlide();') < d.indexOf('suspState(') && !src.includes('suspOn'));
  assert.equal([...src.matchAll(/\bsuspState\(/g)].length, 2, 'defined, and called by drawMoment only');
  assert.match(d, /const \[uFirst, uLast\] = ggSpan\(su\.time \?\? R\.time, R\.time, R\.cols\.t\[0\], su\.step, su\.starts\.length - 1\);\s*for \(let p = uFirst; p <= uLast; p\+\+\) markSusp\(su, p\);/);
  // the strip collapses without an event
  assert.ok(!body('setChartOpen').includes('trackEvent') && !body('showCharts').includes('trackEvent'));
});

test('drive round 99: suspLayout: the rows one dot high and the dots across a bar, at the small and the big size; the car\'s nose up', async () => {
  const { WHEELS } = await import('../js/setups/replay.js');
  const code = src.slice(src.indexOf('const suspLayout = '), src.indexOf('\n};\n', src.indexOf('const suspLayout = ')) + 3);
  const suspLayout = new Function('WHEELS', `${code}\nreturn suspLayout;`)(WHEELS);
  const small = suspLayout(150, 150), big = suspLayout(300, 300);
  assert.deepEqual([small.pitch, small.r, small.rows, small.most, small.barW, small.barH], [3, 1, 18, 19, 57, 54]);
  assert.deepEqual([big.pitch, big.r, big.rows, big.most, big.barW, big.barH], [4, 1.5, 32, 33, 132, 128]);
  for (const [L, W] of [[small, 150], [big, 300], [suspLayout(220, 220), 220], [suspLayout(199, 199), 199]]) {
    assert.equal(L.barH, L.rows * L.pitch, `${W}: whole rows`);
    // the widest pile fits across the bar, one more does not
    assert.ok((L.most - 1) * L.pitch + 2 * L.r <= L.barW && L.most * L.pitch + 2 * L.r > L.barW, `${W}: most`);
    // front left, front right, rear left, rear right: the left wheels on the left, the front on top, all inside
    const [fl, fr, rl, rr] = L.bars;
    assert.ok(fl.x < fr.x && rl.x < rr.x && fl.x === rl.x && fr.x === rr.x, `${W}: left on the left`);
    assert.ok(fl.y === fr.y && rl.y === rr.y && fl.y + L.barH < rl.y, `${W}: front on top, apart`);
    assert.ok(fl.x >= 12 && fr.x + L.barW <= W - 12 && fl.y >= 14 && rl.y + L.barH <= W - 14, `${W}: room for the words`);
  }
  assert.deepEqual(WHEELS.map(([w, s]) => `${w} ${s}`), ['front 1', 'front -1', 'rear 1', 'rear -1']);
});

/**
 * Round 99: the suspension chart's code (suspState, markSusp, clearSusp, drawSusp) run on stand-ins: a made-up drive of
 * 3 s, records 3 ms apart, the car standing in its first 0.3 s; each wheel's travel a slow wave, the front left one
 * once on its bump stop; bars from -0.1 to 0.1 m. Every 2D context records its calls. -> the page's state and stand-ins
 */
async function suspPage() {
  const derived = await import('../js/setups/derived.js');
  const tele = await import('../js/setups/telemetry.js');
  const { WHEELS } = await import('../js/setups/replay.js');
  const n = 1000, t = new Float64Array(n), speedKmh = new Float32Array(n), travel = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    t[i] = i * 0.003;
    speedKmh[i] = i < 100 ? 0 : 60;
    for (let k = 0; k < 4; k++) travel[i * 4 + k] = 0.05 * Math.sin(i / (40 + 9 * k));
  }
  travel[500 * 4] = 0.2; // one record beyond the bump end
  const cols = { n, t, speedKmh };
  const stops = { droopEnd: -0.1, droop: -0.08, bump: 0.08, bumpEnd: 0.1 };
  const standingBar = () => ({ rest: 0, stops, ends: derived.travelEnds(stops, 0), marks: derived.travelBar(stops, 0, 0, 0) });
  // a 2D context that records its calls; its canvas
  const made = [];
  const canvas = () => {
    const log = [], state = {};
    const ctx = new Proxy(state, { get: (s, k) => (k in s ? s[k] : (...a) => log.push([k, ...a])), set: (s, k, v) => { s[k] = v; log.push(['=', k, v]); return true; } });
    const cv = { width: 0, height: 0, log, getContext: () => ctx };
    made.push(cv);
    return cv;
  };
  const classes = new Set(), box = { classList: { contains: k => classes.has(k), toggle: (k, on) => (on ? classes.add(k) : classes.delete(k)) } };
  const c = Object.assign(canvas(), { clientWidth: 150, clientHeight: 150, offsetParent: {}, parentElement: box });
  const whole = { checked: true }, page = { warn: '' };
  const S = { replay: { cols, replay: { travel }, check: {} } }, RP = { susp: null };
  const document = { getElementById: id => ({ replaysusp: c, suspwhole: whole })[id] ?? null, createElement: () => canvas() };
  const names = ['document', 'window', 'getComputedStyle', 'S', 'RP', 'WHEELS', 'standingBar', 'checkText', 'travelBar',
    'ggPieceStarts', 'travelTimes', 'travelDotUnit', 'travelDots', 'pileOffsets', 'CANVAS_FONT'];
  const values = [document, { devicePixelRatio: 1 }, () => ({ getPropertyValue: k => k }), S, RP, WHEELS, standingBar, () => page.warn,
    derived.travelBar, tele.ggPieceStarts, tele.travelTimes, tele.travelDotUnit, tele.travelDots, tele.pileOffsets, '10px sans-serif'];
  const layout = src.slice(src.indexOf('const suspLayout = '), src.indexOf('\n};\n', src.indexOf('const suspLayout = ')) + 3);
  const api = pageFunction(...names, `${layout}\n${body('suspState')}\n${body('markSusp')}\n${body('clearSusp')}\n${body('drawSusp')}\n`
    + 'return { suspState, markSusp, clearSusp, drawSusp };')(...values);
  return { ...api, S, RP, c, box, classes, whole, page, made, cols, travel, tele };
}
/** Round 99: the calls of a recorded context since `from`, by name. */
const callsOf = (log, name, from = 0) => log.slice(from).filter(([k]) => k === name);

test('drive round 99: drawSusp: the whole drive counted at the first draw, three images and four lines a frame, the layers drawn again only when they change', async () => {
  const p = await suspPage();
  const st = p.suspState(p.S.replay);
  assert.strictEqual(p.suspState(p.S.replay), st, 'the same replay: the same state');
  // marked before the first draw: kept, not counted yet
  for (let q = 0; q < 10; q++) p.markSusp(st, q);
  assert.equal(st.played, null);
  st.now = [0, 0.05, -0.2, Number.NaN];
  p.drawSusp();
  // counted for the size drawn: 18 rows at 150 px, the whole drive and the marked pieces
  assert.equal(st.rows, 18);
  const ends = st.ends, whole = p.tele.travelTimes(p.cols, p.travel, ends, 18);
  assert.deepEqual(st.whole.map(a => Array.from(a)), whole.map(a => Array.from(a)));
  const { starts } = p.tele.ggPieceStarts(p.cols);
  assert.deepEqual(st.played.map(a => Array.from(a)), p.tele.travelTimes(p.cols, p.travel, ends, 18, 0, starts[10] - 1).map(a => Array.from(a)), 'pieces 0 to 9');
  assert.equal(st.unit, p.tele.travelDotUnit(whole, 19), 'the whole drive\'s busiest row fills its bar');
  assert.ok(whole[0][17] > 0 && whole[0][17] < 0.01, 'the one record beyond the bump end is in the top row');
  // the layers: three offscreen canvases, each row's dots as travelDots gives them with its layer's own unit (fix 1)
  const [base, cloud, off] = [st.base, st.cloud, st.off];
  assert.ok(base && cloud && off && new Set([base, cloud, off]).size === 3);
  assert.equal(st.playedUnit, p.tele.travelDotUnit(st.played, 19), 'the part played\'s busiest row fills its bar');
  const dots = (times, unit) => times.reduce((sum, a) => sum + Array.from(a).reduce((s, v) => s + p.tele.travelDots(v, unit, 19), 0), 0);
  assert.equal(callsOf(cloud.log, 'arc').length, dots(whole, st.unit));
  assert.equal(callsOf(off.log, 'arc').length, dots(st.played, st.playedUnit));
  assert.ok(dots(whole, st.unit) > 100 && dots(st.played, st.playedUnit) > 0);
  assert.ok(callsOf(cloud.log, 'arc').length > 0 && cloud.log.some(([k, a, b]) => k === '=' && a === 'fillStyle' && b === '--muted-text'));
  assert.ok(off.log.some(([k, a, b]) => k === '=' && a === 'fillStyle' && b === '--fg-strong'));
  // the top row of the front left bar: a short hit beyond the bump end is one dot (with the bar's middle at 12 + 28.5)
  const top = callsOf(cloud.log, 'arc').filter(([, , y]) => y === st.L.bars[0].y + 0.5 * 3);
  assert.equal(top.filter(([, x]) => x < 75).length, 1, 'one dot');
  assert.deepEqual(top.filter(([, x]) => x < 75)[0].slice(1, 4), [12 + 57 / 2, st.L.bars[0].y + 1.5, 1], 'on the middle line');
  // the bars: track, two zones, the rest mark per bar, and the four words
  assert.deepEqual(callsOf(base.log, 'fillText').map(([, w]) => w), ['Front', 'Rear', 'L', 'R']);
  assert.equal(callsOf(base.log, 'fillRect').length, 4 * 4);
  // the frame: the three images, then the line of each wheel now that is a number, in the accent colour
  const main = p.c.log, at = main.length;
  p.drawSusp();
  const again = main.slice(at);
  assert.deepEqual(callsOf(again, 'drawImage').map(([, im]) => im), [base, cloud, off], 'the bars, the whole drive, the part played');
  const lines = callsOf(again, 'fillRect');
  assert.equal(lines.length, 3, 'the fourth wheel\'s travel is not a number: no line');
  assert.ok(again.some(([k, a, b]) => k === '=' && a === 'fillStyle' && b === '--accent'));
  // held 1 px inside the bar: -0.2 m is below the droop end
  const rl = st.L.bars[2];
  assert.deepEqual(lines[2].slice(1), [rl.x, rl.y + st.L.barH - 2, st.L.barW, 2]);
  // nothing changed: no offscreen canvas was drawn on
  const sizes = [base, cloud, off].map(cv => cv.log.length);
  p.drawSusp();
  assert.deepEqual([base, cloud, off].map(cv => cv.log.length), sizes, 'the layers are kept');
  // pieces marked: only the part played's layer is drawn on, with its unit worked out again (what is drawn again, rows or
  // the whole layer: the fix 1 test below)
  const unitBefore = st.unit;
  for (let q = 10; q < 40; q++) p.markSusp(st, q);
  p.drawSusp();
  assert.deepEqual([base, cloud].map(cv => cv.log.length), sizes.slice(0, 2));
  assert.ok(off.log.length > sizes[2]);
  assert.equal(st.unit, unitBefore, 'the whole drive\'s unit is left');
  assert.equal(st.playedUnit, p.tele.travelDotUnit(st.played, 19));
  // Whole drive unticked: the faint layer is not drawn; ticked again: drawn from the kept canvas
  p.whole.checked = false;
  const at2 = main.length;
  p.drawSusp();
  assert.deepEqual(callsOf(main.slice(at2), 'drawImage').map(([, im]) => im), [base, off]);
  p.whole.checked = true;
  const at3 = main.length;
  p.drawSusp();
  assert.deepEqual(callsOf(main.slice(at3), 'drawImage').map(([, im]) => im), [base, cloud, off]);
});

test('drive round 99: drawSusp: double-click clears the part played; another size counts again; a drive off the setup is greyed; a rebuilt replay is a new state', async () => {
  const p = await suspPage();
  let st = p.suspState(p.S.replay);
  st.now = [0, 0, 0, 0];
  p.drawSusp();
  assert.equal(st.seen.length, 60, '3 s: 60 pieces');
  for (let q = 0; q < 60; q++) p.markSusp(st, q);
  p.drawSusp();
  assert.ok(st.played.some(a => a.some(v => v > 0)));
  // double-click: the part played cleared, its layer drawn again empty; the whole drive stays
  const wholeBefore = st.whole.map(a => Array.from(a)), offAt = st.off.log.length;
  p.clearSusp();
  assert.ok(st.played.every(a => a.every(v => v === 0)) && st.seen.every(v => v === 0));
  assert.equal(callsOf(st.off.log, 'arc', offAt).length, 0, 'no dot left');
  assert.ok(callsOf(st.off.log, 'clearRect', offAt).length > 0);
  assert.deepEqual(st.whole.map(a => Array.from(a)), wholeBefore);
  // pieces reached again count again, each once whatever the order: markSusp itself leaves a piece already marked (fix 1)
  for (const q of [25, 23, 24, 23, 25]) p.markSusp(st, q);
  const { starts } = p.tele.ggPieceStarts(p.cols);
  const once = p.tele.travelTimes(p.cols, p.travel, st.ends, 18, starts[23], starts[26] - 1);
  assert.ok(once[0].some(v => v > 0));
  for (let k = 0; k < 4; k++) Array.from(once[k]).forEach((v, r) => assert.ok(Math.abs(st.played[k][r] - v) < 1e-12, `wheel ${k}, row ${r}`));
  // the big size: 32 rows, the whole drive and the marks counted again, every layer drawn again
  p.clearSusp();
  for (const q of [10, 11, 12]) p.markSusp(st, q);
  p.c.clientWidth = p.c.clientHeight = 300;
  const olds = [st.base, st.cloud, st.off], logs = olds.map(cv => cv.log.length);
  p.drawSusp();
  assert.equal(st.rows, 32);
  assert.deepEqual(st.whole.map(a => Array.from(a)), p.tele.travelTimes(p.cols, p.travel, st.ends, 32).map(a => Array.from(a)));
  assert.deepEqual(st.played.map(a => Array.from(a)), p.tele.travelTimes(p.cols, p.travel, st.ends, 32, starts[10], starts[13] - 1).map(a => Array.from(a)));
  assert.equal(st.unit, p.tele.travelDotUnit(st.whole, 33));
  assert.ok([st.base, st.cloud, st.off].every((cv, k) => cv !== olds[k] && cv.width === 300 && cv.log.length > 0), 'all three drawn again, at the new size');
  assert.deepEqual(olds.map(cv => cv.log.length), logs, 'the old ones are left');
  assert.equal(st.base.width, 300);
  // a drive that does not fit the setup: the box greyed (app.css .offsetup), and back
  p.page.warn = 'This is most likely not the setup you drove.';
  p.drawSusp();
  assert.ok(p.classes.has('offsetup'));
  p.page.warn = '';
  p.drawSusp();
  assert.ok(!p.classes.has('offsetup'));
  // the replay built again (another setup): a new state, the whole drive counted again, the part played cleared
  p.S.replay.replay = { travel: p.travel.map(v => v / 2) };
  const fresh = p.suspState(p.S.replay);
  assert.notStrictEqual(fresh, st);
  assert.ok(fresh.seen.every(v => v === 0) && fresh.played === null);
  p.RP.susp = fresh;
  fresh.now = [0, 0, 0, 0];
  p.drawSusp();
  assert.deepEqual(fresh.whole.map(a => Array.from(a)), p.tele.travelTimes(p.cols, fresh.travel, fresh.ends, 32).map(a => Array.from(a)));
  assert.ok(fresh.played.every(a => a.every(v => v === 0)));
  // and rebuildReplay drops the state, as Close and a new drive do
  assert.match(body('rebuildReplay'), /\n {2}RP\.susp = null;\n\}/);
  for (const f of ['useReplay', 'closeReplay']) assert.match(body(f), /RP\.susp = null;/, f);
  // hidden (another car, or collapsed): nothing drawn, nothing counted
  p.c.offsetParent = null;
  const quiet = p.c.log.length;
  p.drawSusp();
  assert.equal(p.c.log.length, quiet);
});

test('drive round 98 fix 1: the part played has its own unit: its busiest row fills its bar, the whole drive is left, clear starts it again, redrawn whole only when the unit changes some row', async () => {
  const p = await suspPage();
  // every wheel at 0 m (row 9 of 18) but in pieces 30 to 59, where it is at 0.05 m (row 13); the first 0.3 s standing
  const { starts } = p.tele.ggPieceStarts(p.cols);
  const travel = new Float32Array(p.cols.n * 4);
  for (let i = starts[30]; i < p.cols.n; i++) for (let k = 0; k < 4; k++) travel[i * 4 + k] = 0.05;
  p.S.replay.replay = { travel };
  const st = p.suspState(p.S.replay), rowY = r => st.L.bars[0].y + st.L.barH - (r + 0.5) * 3;
  st.now = [0, 0, 0, 0];
  p.markSusp(st, 10);
  p.drawSusp();
  const { cloud, off } = st, cloudLog = cloud.log.length, wholeUnit = st.unit;
  assert.equal(wholeUnit, p.tele.travelDotUnit(st.whole, 19));
  // a short part played of a long drive: its one row fills the bar, where the whole drive's unit gives it one dot
  assert.equal(st.playedUnit, p.tele.travelDotUnit(st.played, 19));
  assert.ok(st.playedUnit < wholeUnit / 10, 'the two units are apart');
  assert.equal(p.tele.travelDots(st.played[0][9], wholeUnit, 19), 1);
  const arcsAt = (log, r, from) => callsOf(log, 'arc', from).filter(([, x, y]) => y === rowY(r) && x < 75);
  assert.equal(arcsAt(off.log, 9, 0).length, 19, 'row 9 of the front left bar: full');
  // another piece in the same row: the unit grows, but no row's dots change with it, so nothing is drawn
  let at = off.log.length;
  p.markSusp(st, 11);
  p.drawSusp();
  assert.ok(st.playedUnit > 0 && st.playedUnit === p.tele.travelDotUnit(st.played, 19));
  assert.equal(callsOf(off.log, 'arc', at).length + callsOf(off.log, 'clearRect', at).length, 0, 'nothing to draw');
  // a piece in row 13: the unit is left (row 9 is still the busiest), only the row that changed, in each bar
  const u = st.playedUnit;
  at = off.log.length;
  p.markSusp(st, 30);
  p.drawSusp();
  assert.equal(st.playedUnit, u);
  const rows = callsOf(off.log, 'clearRect', at);
  assert.equal(rows.length, 4, 'one row in each bar');
  assert.deepEqual(rows.map(a => a.slice(1)), st.L.bars.map(b => [b.x, b.y + st.L.barH - 14 * 3, 57, 3]));
  const half = arcsAt(off.log, 13, at).length;
  assert.ok(half >= 8 && half <= 11, `about half a bar: ${half}`);
  // three more: row 13 the busiest, a unit that changes row 9's dots: the layer is drawn again whole
  at = off.log.length;
  for (const q of [31, 32, 33]) p.markSusp(st, q);
  p.drawSusp();
  assert.ok(st.playedUnit > u);
  assert.deepEqual(callsOf(off.log, 'clearRect', at).map(a => a.slice(1)), [[0, 0, 150, 150]], 'the whole layer');
  assert.equal(arcsAt(off.log, 13, at).length, 19, 'row 13 now fills its bar');
  assert.equal(arcsAt(off.log, 9, at).length, p.tele.travelDots(st.played[0][9], st.playedUnit, 19));
  assert.ok(arcsAt(off.log, 9, at).length < 19);
  // the whole drive's picture and unit: left as they were by all that playing
  assert.equal(cloud.log.length, cloudLog);
  assert.equal(st.unit, wholeUnit);
  // double-click: the part played's unit starts again from nothing; the next piece fills its row again
  p.clearSusp();
  assert.equal(st.playedUnit, 0);
  p.markSusp(st, 12);
  at = off.log.length;
  p.drawSusp();
  assert.equal(st.playedUnit, p.tele.travelDotUnit(st.played, 19));
  assert.equal(arcsAt(off.log, 9, at).length, 19);
  assert.equal(arcsAt(off.log, 13, at).length, 0);
  assert.equal(cloud.log.length, cloudLog);
});

test('drive round 99: the chart\'s bars and the main panel\'s share one rule for their ends, zones and rest (standingBar)', () => {
  const s = body('standingBar');
  assert.match(s, /return \{ rest, stops, ends: travelEnds\(stops, rest\), marks: travelBar\(stops, rest, rest, rest\) \};/);
  assert.match(body('drawPanel'), /const \{ rest, stops, ends, marks \} = standingBar\(w\);/);
  assert.equal([...body('drawPanel').matchAll(/travelEnds\(|travelBar\(stops, rest, rest, rest\)/g)].length, 0, 'the panel no longer works them out itself');
  assert.match(body('suspState'), /bars = WHEELS\.map\(\(\[w\]\) => standingBar\(w\)\)/);
  // the line now: travelBar of the bar's own stops and rest, as the panel's updatePanel
  assert.match(body('drawSusp'), /travelBar\(stops, rest, st\.now\[k\], rest\)\.now/);
});

// ------------------------------------------------------------------ round 100: the weight trail on the Stratos panel

test('drive round 100: drawMoment marks the weight trail\'s pieces before the panel draws them; the state is per drive; the double-click on the car is caught before the 3D view', () => {
  const d = body('drawMoment');
  assert.ok(d.includes('  trailMoment(R);\n  drawReadout(snap, arb, frontShareAround(...weight), leftShareAround(...weight));\n'), 'marked, then drawn');
  assert.equal([...src.matchAll(/\btrailMoment\(/g)].length, 2, 'defined, and called by drawMoment only');
  // marked as the G chart's: ggSpan from the last moment's time, a piece marked once; only while Trail is ticked
  const m = body('trailMoment');
  assert.match(m, /if \(!trailOn\(\)\) return;\n {2}const st = trailState\(R\);\n {2}if \(!TRAIL_SHOW\.trail\) return;/);
  assert.match(m, /ggSpan\(st\.time \?\? R\.time, R\.time, R\.cols\.t\[0\], st\.pts\.step, st\.seen\.length\);\n {2}for \(let p = first; p <= last; p\+\+\) if \(!st\.seen\[p\]\) markTrail\(st, p\);/);
  assert.match(src, /\nconst trailOn = \(\) => \(TRAIL_SHOW\.trail \|\| TRAIL_SHOW\.whole\) && Boolean\(S\.replay\);\n/); // round 102: every car
  // the keys, off at first
  for (const k of ["TRAIL_KEY = 'acr-car-lab-weighttrail'", "TRAIL_WHOLE_KEY = 'acr-car-lab-weightwhole'"]) assert.ok(src.includes(`const ${k};`), k);
  assert.match(src, /const TRAIL_SHOW = \{ trail: localStorage\.getItem\(TRAIL_KEY\) === 'shown', whole: localStorage\.getItem\(TRAIL_WHOLE_KEY\) === 'shown' \};/);
  // the state: in RP, dropped by a new drive and by Close, kept by a replay built again for another setup
  assert.match(src, /\bweight: null, mapRadius:/);
  for (const f of ['useReplay', 'closeReplay']) assert.match(body(f), /\n {2}RP\.weight = null;/, f);
  assert.ok(!body('rebuildReplay').includes('RP.weight'));
  // the double-click: on the stage, in the capture phase, as the map's
  assert.match(body('layout'), /\$\('\.viewstage'\)\.addEventListener\('dblclick', trailDoubleClick, \{ capture: true \}\);/);
  // the points: the G chart's dot size, the dot's own mapping and hold
  assert.match(body('trailXY'), /dotInCar\(carAt\.x\(f\), carAt\.y\(l\)\)/);
  assert.match(body('drawPanel'), /\n {2}const at = carAt;\n/);
  assert.ok(!/average/i.test(shown(body('readoutHelpLines'))), 'no visible text says average');
});

// ------------------------------------------------------------------ round 101: the value under the mouse on the charts

/** Round 101: a top-level const's whole statement, from `const name = ` to the `;` that ends a line with every bracket
 *  closed (the consts read here hold no string or comment with a bracket in it). */
function constSrc(name) {
  const at = src.indexOf(`\nconst ${name} = `);
  assert.ok(at >= 0, `const ${name} exists`);
  let depth = 0;
  for (let i = at + 1; i < src.length; i++) {
    const c = src[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ';' && depth === 0 && src[i + 1] === '\n') return `${src.slice(at, i + 1)}\n`;
  }
  throw new Error(`const ${name}: no end`);
}
/** Round 101: the section of the tooltip, as it stands in the page. */
const TIP_SECTION = () => src.slice(src.indexOf('// ------------------------------------------------------------------ round 101: the value under the mouse'),
  src.indexOf('/**\n * The map: the line driven'));

/**
 * Round 101: the tooltip's section of page.js run on stand-ins, with the page's own latText, longText, travelText,
 * suspLayout, suspAt, PANEL, carAt, CHARTS, showCharts, clearGG, clearSlide, clearSusp and trailDoubleClick. The stage at
 * (100, 50), 800 x 400 px; the tip 80 x 18 px, counting the writes of its text. `car`: the page's slug.
 */
async function tipPage(car = 'lancia-stratos') {
  const { ggPlace, slidePlace } = await import('../js/setups/telemetry.js');
  const { travelAtShare } = await import('../js/setups/derived.js');
  const { WHEELS } = await import('../js/setups/replay.js');
  const stage = { getBoundingClientRect: () => ({ left: 100, top: 50, width: 800, height: 400 }) };
  let textNow = '';
  const tip = { hidden: true, style: {}, offsetWidth: 80, offsetHeight: 18, parentElement: stage, writes: 0,
    get textContent() { return textNow; }, set textContent(v) { textNow = v; tip.writes++; } };
  const box = id => ({ id, hidden: false });
  const els = { charttip: tip, readout: { hidden: false }, ...Object.fromEntries(['replayggbox', 'ggtab', 'replayslidebox', 'slidetab',
    'replaysuspbox', 'susptab'].map(id => [id, box(id)])) };
  // fix 1 (amendment): the 3D view's canvas, its classes, and each change of them
  const viewClasses = new Set(), viewEl = { id: 'view', toggles: 0, classList: { contains: c => viewClasses.has(c),
    toggle: (c, on) => { viewEl.toggles++; if (on) viewClasses.add(c); else viewClasses.delete(c); } } };
  els.view = viewEl;
  const document = { getElementById: id => els[id] ?? null };
  const RP = { gg: null, slide: null, susp: null, weight: null };
  const S = { replay: {} }, CHART_OPEN = { gg: true, slide: true, susp: true }, cleared = [];
  // the car's body on screen at (300, 200), as drawn (150 x 64 px); the panel in the box
  const body100 = { getBoundingClientRect: () => ({ left: 300, top: 200, width: 150, height: 64, right: 450, bottom: 264 }) };
  // round 103: and the wheels' spin or lock the panel last drew (shape.slip, WHEELS' order)
  const readoutKept = { shape: { body: body100, slip: [] }, layout: '' };
  const TRAIL_SHOW = { trail: true, whole: false };
  const names = ['document', '$', 'RP', 'S', 'slug', 'CHART_OPEN', 'readoutKept', 'TRAIL_SHOW', 'WHEELS', 'ggPlace', 'slidePlace',
    'travelAtShare', 'signed', 'drawGG', 'drawSlide', 'drawSusp', 'clearTrail'];
  const values = [document, sel => els[sel.slice(1)] ?? null, RP, S, car, CHART_OPEN, readoutKept, TRAIL_SHOW, WHEELS, ggPlace, slidePlace,
    travelAtShare, new Function(`${constSrc('signed')}return signed;`)(), () => {}, () => {}, () => {}, () => cleared.push('car')];
  const code = `${constSrc('PANEL')}${constSrc('carAt')}${constSrc('wheelBox')}${constSrc('SLIP_MOST')}${body('slipText')}\n`
    + `${constSrc('suspLayout')}${constSrc('suspAt')}${constSrc('latLast')}`
    + `${body('latText')}\n${body('longText')}\n${body('travelText')}\n${body('showCharts')}\n`
    + `${body('clearGG')}\n${body('clearSlide')}\n${body('clearSusp')}\n${body('trailDoubleClick')}\n${TIP_SECTION()}\n`
    + 'return { chartTipMove, chartTipLeave, carTipMove, chartTipText, carTipText, carTipAt, hideChartTip, showCharts, tipPlace, suspLayout,'
    + ' clearGG, clearSlide, clearSusp, trailDoubleClick, owner: () => tipOwner, TIP_GAP, carTipAgain, wheelAt, wheelBox, slipText, PANEL };';
  const api = pageFunction(...names, code)(...values);
  // a canvas of a chart at (x, y) on screen, w x h px
  const canvas = (id, x, y, w, h) => ({ id, getBoundingClientRect: () => ({ left: x, top: y, width: w, height: h }) });
  // a mouse event: nothing may stop it or keep its default
  const ev = (target, clientX, clientY, more = {}) => ({ pointerType: 'mouse', currentTarget: target, target, clientX, clientY, buttons: 0,
    preventDefault() { throw new Error('preventDefault'); }, stopPropagation() { throw new Error('stopPropagation'); }, ...more });
  return { ...api, tip, els, RP, S, CHART_OPEN, readoutKept, TRAIL_SHOW, cleared, canvas, ev, view: viewEl, arrow: () => viewClasses.has('overcar') };
}

test('drive round 101: each inverse mapping undoes the chart\'s own mapping on a grid of places, the edges included', async () => {
  const { ggPlace, ggClamp, slidePlace } = await import('../js/setups/telemetry.js');
  const { travelAtShare, travelBar, travelEnds } = await import('../js/setups/derived.js');
  const { WHEELS } = await import('../js/setups/replay.js');
  const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} against ${b}`);
  // the G chart: the page's ggXY, inside the ring a round trip; between the ring and the square's corners on the ring in the
  // same direction; outside the square nothing
  const ggXY = new Function('ggClamp', `${constSrc('ggXY')}return ggXY;`)(ggClamp);
  for (const [W, H, edge] of [[150, 150, 1.5], [300, 300, 2], [160, 150, 1]]) {
    const half = Math.min(W, H) / 2;
    for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) {
      const x = W / 2 - half + i * half / 5, y = H / 2 - half + j * half / 5, p = ggPlace(x, y, W, H, edge);
      assert.ok(p, `${x}, ${y}: inside the square`);
      const [X, Y] = ggXY(p.lat, p.long, W, H, edge);
      if (Math.hypot(p.lat, p.long) <= edge) { near(X, x, 'x'); near(Y, y, 'y'); continue; }
      near(Math.atan2(Y - H / 2, X - W / 2), Math.atan2(y - H / 2, x - W / 2), 'beyond the ring: the same direction');
    }
    assert.equal(ggPlace(W / 2 - half - 0.5, H / 2, W, H, edge), null);
    assert.equal(ggPlace(W / 2, H / 2 + half + 0.5, W, H, edge), null);
    // and from the values: a left turn on the left, speeding up up
    const [x, y] = ggXY(0.56, -0.44, W, H, edge), p = ggPlace(x, y, W, H, edge);
    near(p.lat, 0.56, 'lat'); near(p.long, -0.44, 'long');
  }
  // the sideways chart: the page's slideXY. From the values (going forwards, inside the picture) to the place and back:
  // the place's angle is the slide angle, its distance the sideways speed; from a place off the middle line to the values
  // and back: the same place
  const slideXY = new Function(`${constSrc('slideXY')}return slideXY;`)();
  for (const [W, H, edge] of [[150, 128, 20], [300, 278, 50], [220, 198, 40]]) {
    const cx = W / 2, cy = H - 14, k = (cy - 8) / edge;
    for (let a = -80; a <= 80; a += 10) for (const v of [0.5, edge / 3, edge / 2]) {
      const side = Math.sign(a) * v, ahead = a === 0 ? 30 : v / Math.tan(Math.abs(a) * Math.PI / 180);
      const [x, y] = slideXY(side, ahead, W, H, edge);
      if (x <= 2 || x >= W - 2) continue; // held at the picture's side border
      const p = slidePlace(x, y, W, H, edge);
      near(p.angle, a === 0 ? 0 : a, `${a}°`);
      near(p.speed, a === 0 ? 0 : v, `${a}°, ${v} km/h`);
    }
    for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
      const x = 2 + i * (W - 4) / 12, y = 2 + j * (cy - 2) / 12, p = slidePlace(x, y, W, H, edge);
      if (Math.hypot(x - cx, cy - y) / k > edge) { assert.equal(p, null, `${x}, ${y}: beyond the edge`); continue; }
      if (x === cx) continue; // the middle line: only the car's own place is drawn there
      const t = Math.tan(Math.abs(p.angle) * Math.PI / 180), side = Math.sign(p.angle) * p.speed, ahead = t ? p.speed / t : 0;
      const [X, Y] = slideXY(side, ahead, W, H, edge);
      near(X, x, `${x}, ${y}: x`); near(Y, y, `${x}, ${y}: y`);
    }
    // the base line and the ring belong to the chart; under the base line and past the ring nothing
    assert.ok(slidePlace(cx - 10, cy, W, H, edge));
    assert.ok(slidePlace(cx, cy - (cy - 8), W, H, edge));
    assert.equal(slidePlace(cx - 10, cy + 0.5, W, H, edge), null, 'under the base line');
    assert.equal(slidePlace(cx, cy - (cy - 8) - 0.5, W, H, edge), null, 'past the ring');
  }
  // the suspension chart: the page's suspLayout and drawSusp's place of a share (barY), travelBar's share of a travel
  const suspLayout = new Function('WHEELS', `${constSrc('suspLayout')}return suspLayout;`)(WHEELS);
  const suspAt = new Function(`${constSrc('suspAt')}return suspAt;`)();
  assert.match(body('drawSusp'), /const barY = \(k, s\) => L\.bars\[k\]\.y \+ \(1 - s\) \* L\.barH;/);
  const barY = (L, k, s) => L.bars[k].y + (1 - s) * L.barH;
  const stops = { droopEnd: -0.09, droop: -0.07, bump: 0.08, bumpEnd: 0.11 }, rest = 0.01, ends = travelEnds(stops, rest);
  for (const [W, H] of [[150, 150], [300, 300], [220, 220]]) {
    const L = suspLayout(W, H);
    for (const [k, b] of L.bars.entries()) for (let j = 0; j <= 20; j++) for (const x of [b.x, b.x + L.barW / 2, b.x + L.barW]) {
      const y = b.y + j * L.barH / 20, at = suspAt(L, x, y);
      assert.equal(at.k, k, `${W}: bar ${k}`);
      near(barY(L, k, at.s), y, 'the share back to its place');
      near(travelBar(stops, rest, travelAtShare(ends, at.s), rest).now, at.s, 'the travel back to its share');
    }
    // between the bars, and just off a bar's edge: nothing
    const [a, b] = L.bars;
    assert.equal(suspAt(L, (a.x + L.barW + b.x) / 2, a.y + L.barH / 2), null);
    assert.equal(suspAt(L, a.x - 0.5, a.y + 1), null);
    assert.equal(suspAt(L, a.x + 1, a.y + L.barH + 0.5), null, 'between the rows');
  }
  // the panel's car: carAt and its inverse, the body's corners included
  const { PANEL, carAt } = new Function(`${constSrc('PANEL')}${constSrc('carAt')}return { PANEL, carAt };`)();
  for (let i = 0; i <= 10; i++) {
    const x = PANEL.carX + i * PANEL.carW / 10, y = PANEL.carY + i * PANEL.carH / 10;
    near(carAt.x(carAt.front(x)), x, 'x'); near(carAt.y(carAt.left(y)), y, 'y');
    near(carAt.front(carAt.x(i / 10)), i / 10, 'front'); near(carAt.left(carAt.y(i / 10)), i / 10, 'left');
  }
  assert.equal(carAt.front(PANEL.carX + PANEL.carW), 1, 'the nose: all front');
  assert.equal(carAt.left(PANEL.carY), 1, 'the top: all left');
});

test('drive round 101: the tooltips\' texts, in the owner\'s formats, each one key', async () => {
  const p = await tipPage();
  // the G chart: lateral as the gear box writes it, then longitudinal; the middle 0.00 / 0.00
  p.RP.gg = { W: 150, H: 150, edge: 1.5 }; // 50 px per g
  assert.equal(p.chartTipText('gg', 75 + 28, 75 - 22), '0.56 R / +0.44');
  assert.equal(p.chartTipText('gg', 75 - 28, 75 + 22), '0.56 L / −0.44');
  assert.equal(p.chartTipText('gg', 75, 75), '0.00 / 0.00');
  assert.equal(p.chartTipText('gg', -1, 75), null, 'outside the square');
  // the sideways chart: whole degrees with the side (a place on the left a slide in a left turn), whole km/h
  p.RP.slide = { W: 200, H: 150, edge: 50 }; // the car at (100, 136), 2.56 px per km/h
  const at = (deg, v) => [100 + Math.sin(deg * Math.PI / 180) * v * 2.56, 136 - Math.cos(deg * Math.PI / 180) * v * 2.56];
  assert.equal(p.chartTipText('slide', ...at(-12, 35)), '12° L / 35 km/h');
  assert.equal(p.chartTipText('slide', ...at(30.4, 20.6)), '30° R / 21 km/h');
  assert.equal(p.chartTipText('slide', ...at(0, 10)), '0° L / 10 km/h', 'on the middle line: L, as the car\'s ties go to Left');
  // fix 1: the side of the angle shown: just right of the line (0.1 px, 0.4°) still 0° and L; R from a shown 1°
  assert.equal(p.chartTipText('slide', 100.1, 136 - 25.6), '0° L / 10 km/h', '0.1 px right of the middle line');
  assert.equal(p.chartTipText('slide', ...at(0.4, 10)), '0° L / 10 km/h');
  assert.equal(p.chartTipText('slide', ...at(-0.4, 10)), '0° L / 10 km/h');
  assert.equal(p.chartTipText('slide', ...at(0.6, 10)), '1° R / 10 km/h');
  assert.equal(p.chartTipText('slide', 100, 140), null, 'under the triangle');
  assert.equal(p.chartTipText('slide', ...at(10, 51)), null, 'past the edge');
  p.RP.slide.edge = null;
  assert.equal(p.chartTipText('slide', ...at(-12, 35)), null, 'not drawn yet');
  // the suspension chart: the wheel's two letters, then its travel from rest as the panel writes it; between the bars nothing
  const L = p.suspLayout(150, 150), ends = { lo: 0, hi: 0.2 };
  p.RP.susp = { L, bars: [0, 1, 2, 3].map(() => ({ rest: 0.1, ends })) };
  const y = (k, s) => L.bars[k].y + (1 - s) * L.barH, mid = k => L.bars[k].x + L.barW / 2;
  assert.deepEqual([0, 1, 2, 3].map(k => p.chartTipText('susp', mid(k), y(k, 0.66))), ['FL +32 mm', 'FR +32 mm', 'RL +32 mm', 'RR +32 mm']);
  assert.equal(p.chartTipText('susp', mid(2), y(2, 0.25)), 'RL −50 mm');
  assert.equal(p.chartTipText('susp', mid(0), y(0, 0.5)), 'FL 0 mm');
  assert.equal(p.chartTipText('susp', (L.bars[0].x + L.barW + L.bars[1].x) / 2, y(0, 0.5)), null, 'between the bars');
  // the car: for each axis only the larger share, front or rear first, whole percents adding up to 100; 50 % is Front, Left
  assert.equal(p.carTipText(0.38, 0.55), 'Rear 62% / Left 55%');
  assert.equal(p.carTipText(0.71, 0.2), 'Front 71% / Right 80%');
  assert.equal(p.carTipText(0.5, 0.5), 'Front 50% / Left 50%');
  assert.equal(p.carTipText(0.496, 0.504), 'Front 50% / Left 50%', 'rounded to 50: Front and Left');
  assert.equal(p.carTipText(0.494, 0.494), 'Rear 51% / Right 51%');
  // one key each, the separator inside it; the letters of the wheels outside tr; the car's words passed in
  const sec = TIP_SECTION();
  assert.ok(sec.includes("tr('{0} / {1}', latText(p.lat), longText(p.long))"));
  assert.ok(sec.includes("const deg = Math.round(Math.abs(p.angle));\n    return tr('{0}° {1} / {2} km/h', deg, deg > 0 && p.angle > 0 ? tr('R') : tr('L'), Math.round(p.speed));"));
  assert.ok(sec.includes("tr('{0} {1}% / {2} {3}%', f >= 50 ? tr('Front') : tr('Rear'), f >= 50 ? f : 100 - f, l >= 50 ? tr('Left') : tr('Right'), l >= 50 ? l : 100 - l)"));
  assert.ok(sec.includes("const WHEEL_LETTERS = { 'front 1': 'FL', 'front -1': 'FR', 'rear 1': 'RL', 'rear -1': 'RR' };"));
  assert.ok(!/tr\('F[LR]'|tr\('R[LR]'/.test(src), 'the wheels\' letters are the same in every language');
  const ja = JSON.parse(readFileSync(new URL('../lang/ja.json', import.meta.url), 'utf8'));
  for (const [k, v] of [['{0} / {1}', '{0} / {1}'], ['{0}° {1} / {2} km/h', '{0}° {1} / {2} km/h'], ['{0} {1}% / {2} {3}%', '{0} {1}% / {2} {3}%'],
    ['Left', '左'], ['Right', '右'], ['Front', 'フロント'], ['Rear', 'リア'], ['L', '左'], ['R', '右']]) assert.equal(ja[k], v, k);
  const es = JSON.parse(readFileSync(new URL('../lang/es.json', import.meta.url), 'utf8'));
  for (const [k, v] of [['{0} / {1}', '{0} / {1}'], ['{0}° {1} / {2} km/h', '{0}° {1} / {2} km/h'], ['{0} {1}% / {2} {3}%', '{0} {1}% / {2} {3}%'],
    ['Left', 'Izquierda'], ['Right', 'Derecha'], ['Front', 'Frontal'], ['Rear', 'Trasero'], ['L', 'I'], ['R', 'D']]) assert.equal(es[k], v, k);
  assert.ok(!/average/i.test(sec.replace(/\/\/[^\n]*|\/\*[^]*?\*\//g, '')), 'no visible text says average');
});

test('drive round 101: the tooltip shows on a move over a chart, follows the mouse, hides on leave, on collapse and when the replay closes', async () => {
  const p = await tipPage();
  p.RP.gg = { W: 150, H: 150, edge: 1.5 };
  const gg = p.canvas('replaygg', 110, 300, 150, 150);
  p.chartTipMove(p.ev(gg, 110 + 75 + 28, 300 + 75 - 22));
  assert.equal(p.tip.hidden, false);
  assert.equal(p.tip.textContent, '0.56 R / +0.44');
  assert.equal(p.owner(), 'gg');
  // TIP_GAP right of and above the mouse, from the stage's top left corner (100, 50)
  assert.equal(p.tip.style.transform, `translate(${213 - 100 + p.TIP_GAP}px, ${353 - 50 - p.TIP_GAP - 18}px)`);
  // the same text again: not written again; another place: moved
  const writes = p.tip.writes;
  p.chartTipMove(p.ev(gg, 110 + 75 + 28, 300 + 75 - 22));
  assert.equal(p.tip.writes, writes, 'the text set only when it changed');
  p.chartTipMove(p.ev(gg, 110 + 75, 300 + 75));
  assert.equal(p.tip.textContent, '0.00 / 0.00');
  assert.equal(p.tip.writes, writes + 1);
  // a touch: nothing
  p.chartTipMove(p.ev(gg, 110 + 10, 300 + 10, { pointerType: 'touch' }));
  assert.equal(p.tip.textContent, '0.00 / 0.00');
  // leaving the chart hides it; leaving another chart does not
  p.chartTipLeave(p.ev(p.canvas('replayslide', 0, 0, 1, 1), 0, 0));
  assert.equal(p.tip.hidden, false, 'another chart\'s leave');
  p.chartTipLeave(p.ev(gg, 0, 0));
  assert.equal(p.tip.hidden, true);
  assert.equal(p.owner(), null);
  // collapsed: showCharts hides the box and the tooltip with it; another chart collapsed leaves it
  p.chartTipMove(p.ev(gg, 110 + 75, 300 + 75));
  p.CHART_OPEN.slide = false;
  p.showCharts();
  assert.equal(p.tip.hidden, false, 'the sideways chart collapsed: the G chart\'s tooltip stays');
  p.CHART_OPEN.gg = false;
  p.showCharts();
  assert.equal(p.tip.hidden, true, 'the G chart collapsed: its tooltip goes');
  // the replay closed: the boxes hidden, the tooltip with them, and closeReplay hides it whoever shows it
  p.CHART_OPEN.gg = true;
  p.showCharts();
  p.chartTipMove(p.ev(gg, 110 + 75, 300 + 75));
  p.S.replay = null;
  p.showCharts();
  assert.equal(p.tip.hidden, true);
  assert.match(body('closeReplay'), /\n {2}hideChartTip\(\); \/\/ round 101\n/);
  p.chartTipMove(p.ev(gg, 110 + 75, 300 + 75));
  p.hideChartTip();
  assert.equal(p.tip.hidden, true, 'no owner given: hidden whoever shows it');
  // a place with no value on the chart hides it
  p.chartTipMove(p.ev(gg, 110 + 75, 300 + 75));
  p.RP.gg = null;
  p.chartTipMove(p.ev(gg, 110 + 75, 300 + 75));
  assert.equal(p.tip.hidden, true, 'no value there: hidden');
  // the listeners: on each chart's canvas, a mouse's move and leave, passive; the car's on the stage
  const l = body('layout');
  assert.match(l, /for \(const id of Object\.keys\(TIP_CHARTS\)\) \{\n {4}\$\(`#\$\{id\}`\)\.addEventListener\('pointermove', chartTipMove, \{ passive: true \}\);\n {4}\$\(`#\$\{id\}`\)\.addEventListener\('pointerleave', chartTipLeave, \{ passive: true \}\);\n {2}\}/);
  assert.match(l, /\$\('\.viewstage'\)\.addEventListener\('pointermove', carTipMove, \{ passive: true \}\);\n {2}\$\('\.viewstage'\)\.addEventListener\('pointerleave', \(\) => hideChartTip\('car'\), \{ passive: true \}\);/);
  assert.ok(src.includes("const TIP_CHARTS = { replaygg: 'gg', replayslide: 'slide', replaysusp: 'susp' };"), 'not the map');
  // one element for the page, the last in the stage, hidden at first
  assert.match(l, /h\('div', \{ class: 'boxhelp', id: 'readout-help', hidden: true \}\)\),\n {14}\/\/ round 101[^\n]*\n {14}h\('div', \{ class: 'charttip', id: 'charttip', hidden: true, 'aria-hidden': 'true' \}\)\),\n {12}h\('div', \{ class: 'replaybar'/);
  assert.equal([...src.matchAll(/class: 'charttip'/g)].length, 1, 'made once');
});

test('drive round 101: the tooltip stays inside the view stage, flipped to the mouse\'s other side near an edge', async () => {
  const p = await tipPage(), g = p.TIP_GAP;
  assert.deepEqual(p.tipPlace(100, 100, 80, 18, 800, 400), [100 + g, 100 - g - 18], 'up and right');
  assert.deepEqual(p.tipPlace(790, 100, 80, 18, 800, 400), [790 - g - 80, 100 - g - 18], 'near the right edge: left of the mouse');
  assert.deepEqual(p.tipPlace(100, 5, 80, 18, 800, 400), [100 + g, 5 + g], 'near the top: under the mouse');
  assert.deepEqual(p.tipPlace(795, 395, 80, 18, 800, 400), [795 - g - 80, 395 - g - 18], 'the bottom right corner: left of the mouse, above it');
  assert.deepEqual(p.tipPlace(30, 3, 80, 18, 60, 40), [0, 3 + g], 'a stage narrower than the tooltip: held at its left edge');
  assert.deepEqual(p.tipPlace(30, 3, 20, 18, 60, 15), [30 + g, 0], 'one lower than the tooltip: held at its top edge');
});

test('drive round 101: the car\'s tooltip, from the view under the panel, inside the body only; a double-click on each chart still clears with the tooltip showing', async () => {
  const p = await tipPage();
  const view = { id: 'view' };
  // the car's body at (300, 200), 150 x 64: rear 62 %, left 55 %
  p.carTipMove(p.ev(view, 300 + 0.38 * 150, 200 + 0.45 * 64));
  assert.equal(p.tip.hidden, false);
  assert.equal(p.tip.textContent, 'Rear 62% / Left 55%');
  assert.equal(p.owner(), 'car');
  p.carTipMove(p.ev(view, 300 + 75, 200 + 32));
  assert.equal(p.tip.textContent, 'Front 50% / Left 50%', 'the middle');
  // the corners of its rectangle, and just off it
  p.carTipMove(p.ev(view, 450, 264));
  assert.equal(p.tip.textContent, 'Front 100% / Right 100%');
  p.carTipMove(p.ev(view, 300, 200));
  assert.equal(p.tip.textContent, 'Rear 100% / Left 100%');
  p.carTipMove(p.ev(view, 299, 230));
  assert.equal(p.tip.hidden, true, 'off the body');
  // something between the mouse and the view (a chart box over the car), a button held (a drag of the view), a touch: none
  for (const e of [p.ev({ id: 'replaygg' }, 375, 232), p.ev(view, 375, 232, { buttons: 1 }), p.ev(view, 375, 232, { pointerType: 'touch' })]) {
    p.carTipMove(e);
    assert.equal(p.tip.hidden, true);
  }
  // with or without a drive
  p.S.replay = null;
  p.carTipMove(p.ev(view, 375, 232));
  assert.equal(p.tip.textContent, 'Front 50% / Left 50%');
  assert.equal(p.tip.hidden, false, 'no drive: shown too');
  // a chart's move does not take the car's tooltip away, and the car's leave only its own
  p.S.replay = {};
  p.chartTipLeave(p.ev(p.canvas('replaygg', 0, 0, 1, 1), 0, 0));
  assert.equal(p.tip.hidden, false);
  // the double-click on the car still clears the trail with the tooltip showing, and the tooltip stays
  p.trailDoubleClick(Object.assign(p.ev(view, 375, 232), { preventDefault() {}, stopPropagation() {} }));
  assert.deepEqual(p.cleared, ['car']);
  assert.equal(p.tip.hidden, false);
  // folded or hidden, or the table on another car: none
  p.readoutKept.layout = null;
  p.carTipMove(p.ev(view, 375, 232));
  assert.equal(p.tip.hidden, true, 'folded');
  p.readoutKept.layout = '';
  p.els.readout.hidden = true;
  assert.equal(p.carTipAt(375, 232), null, 'the box hidden');
  p.els.readout.hidden = false;
  assert.equal(p.carTipAt(375, 232), 'Front 50% / Left 50%');
  // each chart's double-click clears with its tooltip showing (the tooltip lets the pointer through: app.css)
  p.RP.gg = { W: 150, H: 150, edge: 1.5, seen: new Uint8Array([1, 1]) };
  p.RP.slide = { W: 200, H: 150, edge: 50, seen: new Uint8Array([1, 1]) };
  const L = p.suspLayout(150, 150);
  p.RP.susp = { L, W: 150, H: 150, bars: [0, 1, 2, 3].map(() => ({ rest: 0.1, ends: { lo: 0, hi: 0.2 } })), seen: new Uint8Array([1, 1]), played: [new Float64Array([1])] };
  for (const [id, x, y, clear] of [['replaygg', 75, 75, p.clearGG], ['replayslide', 100, 100, p.clearSlide],
    ['replaysusp', L.bars[0].x + 2, L.bars[0].y + 2, p.clearSusp]]) {
    // fix 1: each canvas's box the size its chart was drawn at; this chart's own tooltip showing
    const st0 = { replaygg: p.RP.gg, replayslide: p.RP.slide, replaysusp: p.RP.susp }[id];
    p.hideChartTip();
    p.chartTipMove(p.ev(p.canvas(id, 0, 0, st0.W, st0.H), x, y));
    assert.equal(p.tip.hidden, false, id);
    assert.equal(p.owner(), { replaygg: 'gg', replayslide: 'slide', replaysusp: 'susp' }[id]);
    const st = { replaygg: p.RP.gg, replayslide: p.RP.slide, replaysusp: p.RP.susp }[id];
    clear();
    assert.deepEqual([...st.seen], [0, 0], `${id}: cleared`);
    assert.equal(p.tip.hidden, false, `${id}: the tooltip stays`);
  }
  for (const [id, f] of [['replaygg', 'clearGG'], ['replayslide', 'clearSlide'], ['replaysusp', 'clearSusp']]) {
    assert.ok(body('layout').includes(`$('#${id}').addEventListener('dblclick', ${f});`), id);
  }
  assert.ok(body('layout').includes("$('.viewstage').addEventListener('dblclick', trailDoubleClick, { capture: true });"));
  // the box: opaque, over every box in the view, letting the pointer through, the numbers' font, hidden by [hidden]
  assert.match(css, /\.charttip\{position:absolute;left:0;top:0;z-index:7;pointer-events:none;white-space:nowrap;[^}]*font:11\.5px "SF Mono",Menlo,Consolas,"Hiragino Sans","Yu Gothic UI","Meiryo",monospace;[^}]*background:var\(--surface\);border:1px solid var\(--line\)/);
  assert.match(css, /\.charttip\[hidden\]\{display:none\}/);
  const z = [...css.matchAll(/z-index:(\d+)/g)].map(m => Number(m[1])).filter(v => v < 50);
  assert.equal(Math.max(...z), 7, 'above every box over the view (the page\'s own tip box, 50, is fixed and not in the stage)');
  // nothing in the section stops an event or keeps its default
  assert.ok(!/preventDefault|stopPropagation/.test(TIP_SECTION()));
});

test('drive round 101 fix 1: the place under the mouse scaled to the size the chart was drawn at, when its box on screen is another size', async () => {
  const p = await tipPage();
  // each canvas's box twice the size its chart was drawn at (a resize before the next draw), at (10, 20) on screen
  p.RP.gg = { W: 150, H: 150, edge: 1.5 };
  p.chartTipMove(p.ev(p.canvas('replaygg', 10, 20, 300, 300), 10 + 2 * (75 + 28), 20 + 2 * (75 - 22)));
  assert.equal(p.tip.textContent, '0.56 R / +0.44', 'the G chart: the value drawn there');
  p.RP.slide = { W: 200, H: 150, edge: 50 };
  const a = -12 * Math.PI / 180, sx = 100 + Math.sin(a) * 35 * 2.56, sy = 136 - Math.cos(a) * 35 * 2.56;
  p.chartTipMove(p.ev(p.canvas('replayslide', 10, 20, 400, 300), 10 + 2 * sx, 20 + 2 * sy));
  assert.equal(p.tip.textContent, '12° L / 35 km/h', 'the sideways chart');
  const L = p.suspLayout(150, 150);
  p.RP.susp = { L, W: 150, H: 150, bars: [0, 1, 2, 3].map(() => ({ rest: 0.1, ends: { lo: 0, hi: 0.2 } })) };
  const b = L.bars[3];
  p.chartTipMove(p.ev(p.canvas('replaysusp', 10, 20, 300, 300), 10 + 2 * (b.x + L.barW / 2), 20 + 2 * (b.y + 0.34 * L.barH)));
  assert.equal(p.tip.textContent, 'RR +32 mm', 'the suspension chart');
  // only the width doubled: each axis on its own
  p.chartTipMove(p.ev(p.canvas('replaygg', 10, 20, 300, 150), 10 + 2 * (75 + 28), 20 + 75 - 22));
  assert.equal(p.tip.textContent, '0.56 R / +0.44');
  // not drawn yet, or a box of no size: nothing
  p.RP.susp = { L, W: 0, H: 0, bars: p.RP.susp.bars };
  p.hideChartTip();
  p.chartTipMove(p.ev(p.canvas('replaysusp', 10, 20, 300, 300), 10 + 2 * (b.x + 2), 20 + 2 * (b.y + 2)));
  assert.equal(p.tip.hidden, true, 'not drawn: hidden');
  p.chartTipMove(p.ev(p.canvas('replaygg', 10, 20, 150, 150), 10 + 75, 20 + 75));
  assert.equal(p.tip.hidden, false);
  p.chartTipMove(p.ev(p.canvas('replaygg', 10, 20, 0, 0), 10, 20));
  assert.equal(p.tip.hidden, true, 'no box');
  assert.match(TIP_SECTION(), /\(e\.clientX - r\.left\) \* d\.W \/ r\.width, \(e\.clientY - r\.top\) \* d\.H \/ r\.height\)/);
});

test('drive round 101 fix 1: the weight dot in the accent colour, as the charts\' dot of now, greyed with the drawing off the setup', () => {
  // a mark's colour, inline as the charts give theirs (app.css keeps --accent out of its fill rules: text roles only)
  assert.match(body('drawPanel'), /dot = sv\('circle', \{ class: 'rdot', r: P\.dotR, style: 'fill:var\(--accent\)' \}\);/);
  assert.equal([...css.matchAll(/\.rdot\b/g)].length, 0, 'no rule of the sheet over it: one look, in every state');
  assert.equal([...src.matchAll(/'rdot'/g)].length, 1, 'the one dot, made once per drawing');
  assert.match(body('drawGG'), /ctx\.fillStyle = col\('--accent'\);\n {2}ctx\.beginPath\(\);\n {2}ctx\.arc\(x, y, 3,/);
  assert.match(css, /\.readsvg \.rdash\{stroke:var\(--fg-strong\);stroke-width:1;stroke-dasharray:2 2;opacity:\.7\}/, 'the dashed lines keep their style');
  // the layer that holds the dot is a .readsvg, greyed with the rest
  assert.match(css, /\.readout\.offsetup \.readsvg\{opacity:\.55;filter:grayscale\(1\)\}/);
  assert.match(body('readoutParts'), /const top = sv\('svg', \{ class: 'readsvg readtop'/);
  // the help does not name the dot's colour
  assert.ok(!/dot[^.]*\b(white|black|grey|gray|cyan|blue|accent|bright)\b/i.test(shown(body('readoutHelpLines'))));
});

test('drive round 101 (round 102): the suspension chart\'s and the car\'s tooltips on every car, the same places giving the same texts', async () => {
  const s = await tipPage();
  const L = s.suspLayout(150, 150);
  const susp = { L, bars: [0, 1, 2, 3].map(() => ({ rest: 0.1, ends: { lo: 0, hi: 0.2 } })) };
  for (const car of ['lancia-stratos', 'alfa-romeo-gta-1300-junior-1972', 'mini-cooper-s-1964', 'skoda-fabia-rs-rally2-2022']) {
    const p = await tipPage(car);
    p.RP.susp = susp;
    assert.equal(p.chartTipText('susp', L.bars[0].x + 2, L.bars[0].y + 2).slice(0, 3), 'FL ', car);
    assert.equal(p.carTipAt(375, 232), 'Front 50% / Left 50%', car);
    p.RP.gg = { W: 150, H: 150, edge: 1.5 };
    assert.equal(p.chartTipText('gg', 75, 75), '0.00 / 0.00', car);
  }
  // the tooltip's section asks nothing of the car
  assert.ok(!/\bslug\b|newPanel|NEW_PANEL_CARS|suspOn/.test(TIP_SECTION()));
});

test('drive round 101: the four drawing areas lose their title; their help panels hold what the titles said; labels stay', () => {
  const l = shown(body('layout'));
  for (const id of ['replaygg', 'replayslide', 'replaysusp']) {
    const canvas = l.slice(l.indexOf(`h('canvas', { class: '${id}', id: '${id}'`), l.indexOf('}),', l.indexOf(`id: '${id}'`)));
    assert.ok(canvas.length > 0 && !canvas.includes('title:'), id);
    assert.ok(canvas.includes("'aria-label':"), `${id}: its label stays`);
  }
  for (const gone of ['Sideways g across, forward g up (braking is down).', 'Slides in left turns are on the left, in right turns on the right.',
    "Each wheel's travel, compressed is up."]) assert.ok(!srcShown.includes(gone), gone);
  // what each title said, in its chart's help: the axes, the sides of the turns, up compressed; and the double-click
  assert.ok(boxHelpLines('gg-help', "id: 'slidetab'").join(' ').includes('Left and right is sideways g, up is speeding up, down is braking.'));
  assert.ok(boxHelpLines('gg-help', "id: 'slidetab'").includes('Double-click the G chart to clear the part you have played.'));
  const slide = boxHelpLines('slide-help', "class: 'viewctl viewopts'").join(' ');
  assert.ok(slide.includes('to the left in a left turn, to the right in a right turn.') && slide.includes('Double-click the sideways chart to clear the part you have played.'));
  const susp = boxHelpLines('susp-help', "class: 'replayboxes'").join(' ');
  assert.ok(susp.includes('how much of its travel each wheel uses') && susp.includes('Up is compressed, down is extended.') && susp.includes('Double-click the chart to clear the part you have played.'));
  // the car's title stays (the box lets the pointer through, so it is the drawing's text, never a browser tooltip)
  assert.match(body('drawPanel'), /const carTitle = sv\('title', \{\}, look\.car\)/);
  assert.match(body('drawReadout'), /putText\(shape\.carTitle, carText\);/); // round 102: the panel's one entry
});

test('drive round 101 fix 1 (amendment): the arrow over the panel\'s car, set and cleared with its tooltip; the hand elsewhere and while dragging', async () => {
  const p = await tipPage(), view = p.view;
  assert.equal(p.arrow(), false, 'the hand at first');
  // over the car's body: the tooltip and the arrow together; moving on over it writes nothing again
  p.carTipMove(p.ev(view, 375, 232));
  assert.deepEqual([p.tip.hidden, p.arrow()], [false, true]);
  const toggles = view.toggles;
  p.carTipMove(p.ev(view, 380, 240));
  p.carTipMove(p.ev(view, 381, 240));
  assert.equal(view.toggles, toggles, 'no class written while nothing changed');
  // off the body: both go
  p.carTipMove(p.ev(view, 299, 230));
  assert.deepEqual([p.tip.hidden, p.arrow()], [true, false]);
  // a button held (a drag of the view started on the car): the hand again
  p.carTipMove(p.ev(view, 375, 232));
  p.carTipMove(p.ev(view, 376, 232, { buttons: 1 }));
  assert.deepEqual([p.tip.hidden, p.arrow()], [true, false]);
  // leaving the stage, folding the panel (hideChartTip('car')), closing the replay (hideChartTip())
  for (const hide of [() => p.hideChartTip('car'), () => p.hideChartTip()]) {
    p.carTipMove(p.ev(view, 375, 232));
    assert.equal(p.arrow(), true);
    hide();
    assert.deepEqual([p.tip.hidden, p.arrow()], [true, false]);
  }
  p.carTipMove(p.ev(view, 375, 232));
  p.readoutKept.layout = null; // folded: the next move finds no car
  p.carTipMove(p.ev(view, 375, 232));
  assert.equal(p.arrow(), false);
  p.readoutKept.layout = '';
  // a chart's tooltip never gives the view the arrow, and takes it away if the car had it
  p.carTipMove(p.ev(view, 375, 232));
  p.RP.gg = { W: 150, H: 150, edge: 1.5 };
  p.chartTipMove(p.ev(p.canvas('replaygg', 0, 0, 150, 150), 75, 75));
  assert.deepEqual([p.tip.hidden, p.arrow()], [false, false]);
  // the leave of the stage and the fold and the close call the hiding that clears it
  assert.match(body('layout'), /\$\('\.viewstage'\)\.addEventListener\('pointerleave', \(\) => hideChartTip\('car'\), \{ passive: true \}\);/);
  assert.match(body('setReadoutOpen'), /if \(!open\) hideChartTip\('car'\);/);
  assert.match(body('closeReplay'), /\n {2}hideChartTip\(\); \/\/ round 101\n/);
  // the rule: the arrow over the hand, and the grabbing hand of a press after it, of the same weight, so it wins
  const rule = css.indexOf('#view.overcar{cursor:default}'), active = css.indexOf('#view:active{cursor:grabbing}');
  assert.ok(css.indexOf('#view{display:block;') < rule && rule > 0 && rule < active, 'the hand, then the arrow, then grabbing');
  assert.equal([...css.matchAll(/overcar/g)].length, 1, 'one rule');
  assert.equal([...src.matchAll(/'overcar'/g)].length, 2, 'set and read in carCursor only');
});

// ------------------------------------------------------------------ round 103: each wheel's spin and lock on the Stratos panel

test('drive round 103: the tooltip on a wheel: its letters and its spin or lock, inside its block grown by 2 px, in place of the car\'s; none without a drive', async () => {
  const p = await tipPage(), P = p.PANEL;
  const view = p.view;
  // the drawing 1:1 on screen, the car's body at (300, 200): a place (x, y) of the drawing is (300 + x - carX, 200 + y - carY)
  const at = (x, y) => p.ev(view, 300 + x - P.carX, 200 + y - P.carY);
  const carText = (x, y) => p.carTipText((x - P.carX) / P.carW, 1 - (y - P.carY) / P.carH);
  // A7: each block wheelW x wheelH (32 x 10), its middle wheelX (30) px in from the nose or the rear end, on the body's
  // edge line; FL, FR at the nose, the left ones at the top
  const box = (front, top) => ({ x: (front ? P.carX + P.carW - P.wheelX : P.carX + P.wheelX) - P.wheelW / 2,
    y: (top ? P.carY : P.carY + P.carH) - P.wheelH / 2, w: P.wheelW, h: P.wheelH });
  assert.deepEqual([0, 1, 2, 3].map(k => p.wheelBox(k)), [box(true, true), box(true, false), box(false, true), box(false, false)]);
  assert.deepEqual(p.wheelBox(0), { x: 185, y: 17, w: 32, h: 10 });
  const mid = k => { const b = p.wheelBox(k); return [b.x + b.w / 2, b.y + b.h / 2]; };
  p.readoutKept.shape.slip = [0.35, -1, 0.004, Number.NaN];
  const texts = [0, 1, 2, 3].map(k => { p.carTipMove(at(...mid(k))); return p.tip.hidden ? null : p.tip.textContent; });
  assert.deepEqual(texts, ['FL spin 35%', 'FR lock 100%', 'RL 0%', 'RR in the air']);
  assert.equal(p.owner(), 'car', 'the car\'s tooltip, so the arrow and its hiding are the car\'s');
  assert.equal(p.arrow(), true, 'the arrow over a wheel too');
  // the 2 px round the block, also where it leaves the body (over its top edge)
  const b = p.wheelBox(0), [cx, cy] = mid(0);
  for (const [x, y] of [[b.x - 2, cy], [b.x + b.w + 2, cy], [cx, b.y - 2], [cx, b.y + b.h + 2]]) {
    p.carTipMove(at(x, y));
    assert.equal(p.tip.textContent, 'FL spin 35%', `${x}, ${y}: inside the margin`);
  }
  p.carTipMove(at(cx, b.y - 2.1));
  assert.equal(p.tip.hidden, true, 'beyond the margin, off the body: none');
  p.carTipMove(at(b.x - 2.1, cy));
  assert.equal(p.tip.textContent, carText(b.x - 2.1, cy), 'beyond the margin, on the body: the car\'s');
  assert.equal(p.tip.textContent, 'Front 68% / Left 100%');
  p.carTipMove(at(P.carX + P.carW / 2, P.carY + P.carH / 2));
  assert.equal(p.tip.textContent, 'Front 50% / Left 50%', 'the car\'s everywhere else');
  // the number never above 999; a value that rounds to 0
  p.readoutKept.shape.slip = [12, -0.004, -0.006, 9.994];
  assert.deepEqual([0, 1, 2, 3].map(k => p.carTipAt(300 + mid(k)[0] - P.carX, 200 + mid(k)[1] - P.carY)),
    ['FL spin 999%', 'FR 0%', 'RL lock 1%', 'RR spin 999%']);
  // a button held: none
  p.carTipMove(Object.assign(at(cx, cy), { buttons: 1 }));
  assert.equal(p.tip.hidden, true);
  // no drive: the car's own rule (inside the body only, its shares)
  p.S.replay = null;
  p.carTipMove(at(cx, cy + 2));
  assert.equal(p.tip.textContent, carText(cx, cy + 2), 'on the body: the car\'s');
  p.carTipMove(at(cx, b.y + 1));
  assert.equal(p.tip.hidden, true, 'off the body: none');
  // the letters outside tr, as the suspension chart's: one template of the letters, a space and the value's text
  assert.ok(TIP_SECTION().includes('if (carTipOnWheel) return `${WHEEL_LETTERS[WHEELS[k].join(\' \')]} ${slipText(parts.shape.slip[k])}`;'));
  assert.ok(src.includes('\nconst WHEEL_TIP_PX = 2;\n'));
});

test('drive round 103: a wheel\'s tooltip follows the moment drawn under a still mouse, written only when it changed', async () => {
  const p = await tipPage(), P = p.PANEL, b = p.wheelBox(0);
  const ev = p.ev(p.view, 300 + b.x + b.w / 2 - P.carX, 200 + b.y + b.h / 2 - P.carY);
  p.readoutKept.shape.slip = [0.35, 0, 0, 0];
  p.carTipMove(ev);
  assert.equal(p.tip.textContent, 'FL spin 35%');
  const writes = p.tip.writes;
  p.readoutKept.shape.slip = [-0.5, 0, 0, 0];
  p.carTipAgain();
  assert.equal(p.tip.textContent, 'FL lock 50%');
  // the same text: neither the text nor the place written again
  p.tip.style.transform = 'unchanged';
  p.carTipAgain();
  assert.equal(p.tip.writes, writes + 1, 'the same text: not written again');
  assert.equal(p.tip.style.transform, 'unchanged', 'nor moved');
  // hidden (the mouse left, the panel folded, the replay closed): nothing shown again
  p.hideChartTip();
  p.carTipAgain();
  assert.equal(p.tip.hidden, true);
  // a chart's tooltip is not the car's: left alone
  p.RP.gg = { W: 150, H: 150, edge: 1.5 };
  p.chartTipMove(p.ev(p.canvas('replaygg', 0, 0, 150, 150), 75, 75));
  p.carTipAgain();
  assert.equal(p.tip.textContent, '0.00 / 0.00');
  // drawMoment asks after drawing the panel; the panel keeps each wheel's value for it (updatePanel)
  assert.ok(body('drawMoment').includes('  drawReadout(snap, arb, frontShareAround(...weight), leftShareAround(...weight));\n  carTipAgain();'));
  assert.match(body('updatePanel'), /shape\.slip\[k\] = c\.slip;\n {4}slipFill\(shape\.fills\[k\], wheelBox\(k\), c\.slip\);/);
});

test('drive round 103: drawMoment gives each corner its spin or lock at the record drawn (round 102: on every car), from the setup\'s free radii', () => {
  const d = body('drawMoment');
  assert.ok(d.includes('  const slips = wheelSlip(R.cols, slipRadii());\n'
    + '  for (const c of snap) c.slip = slips[mo.index * 4 + WHEELS.findIndex(([w, side]) => w === c.w && side === c.side)];\n'));
  assert.ok(!/newPanel|NEW_PANEL_CARS/.test(src), 'no switch');
  assert.ok(src.includes("\nconst slipRadii = () => WHEELS.map(([w]) => S.measures[w].tyre.radius);\n"));
  assert.equal([...src.matchAll(/\bwheelSlip\(/g)].length, 1, 'worked out in drawMoment only (cached per drive and radii)');
  // no marks of the whole drive (A4)
  assert.ok(!/slipPeaks|SLIP_HOLD_S|rpeak/.test(src + tele));
});

// ------------------------------------------------------------------ drive round 104: the g of the moment on the G chart

test('drive round 104: the row and the tab\'s numbers in the gear box\'s look, on one line, the tab\'s gaps wider after the name', () => {
  const rule = sel => {
    const at = css.indexOf(`\n${sel}{`);
    assert.ok(at >= 0, sel);
    return css.slice(at + sel.length + 2, css.indexOf('}', at));
  };
  // the values: the gear box's numbers' font family and colour, at the tooltip's number size (round 105: 11.5 px, not 12 px)
  const numbers = rule('.replaydash .v').match(/font:[^;]*;/)[0].replace('font:12px', 'font:11.5px');
  assert.ok(rule('.glat,.glong').startsWith(numbers), 'the numbers font');
  // round 105 (9): bright in the open row only; the tab's numbers take the tab's own colour (no colour rule of theirs)
  assert.equal(rule('.ggnow .glat,.ggnow .glong'), 'color:var(--fg-strong)');
  const tabRules = cssRules().filter(([sel, b]) => /color/.test(b) && sel.split(',').some(x => !x.includes('.ggnow') && (/(^|\s)\.(glat|glong)$/.test(x.trim()) || /ggtab/.test(x))));
  assert.deepEqual(tabRules, [], 'no colour rule reaches the tab\'s numbers');
  assert.ok(!/fg-strong|font-weight/.test(rule('.glat,.glong') + rule('.charttab .glat') + rule('.charttab .glong')));
  assert.ok(rule('.glat,.glong').startsWith('font:11.5px "SF Mono",Menlo,Consolas,monospace;'));
  assert.match(css, /\.charttip\{[^}]*font:11\.5px "SF Mono",Menlo,Consolas,/, 'the same size as the tooltip');
  // the row: the gear box's labels' size and muted colour; one line, never wrapping; under the bar's kind of line
  const row = rule('.ggnow');
  for (const part of ['display:flex', 'font-size:11.5px', 'color:var(--muted-text)', 'white-space:nowrap', 'border-bottom:1px solid var(--line)']) {
    assert.ok(row.includes(part), part);
  }
  assert.ok(rule('.replaydash').includes('font-size:11.5px;color:var(--muted-text)'));
  assert.match(rule('.ggnow>span'), /display:flex/);
  // in the row lat left (its digits stand still when its side goes), long right (when its sign goes)
  assert.equal(rule('.ggnow .glat'), 'text-align:left');
  assert.equal(rule('.ggnow .glong'), 'text-align:right');
  // the tab: one line already (.charttab nowrap); lat right-aligned by the muted dot, long left-aligned
  assert.match(rule('.charttab'), /white-space:nowrap/);
  assert.equal(rule('.charttab .gdot'), 'display:inline-block;width:14px;text-align:center;color:var(--muted-text)');
  assert.equal(rule('.charttab .glat'), 'text-align:right');
  assert.equal(rule('.charttab .glong'), 'text-align:left');
  // the gap after the name (the tab's own gap and the numbers' margin) wider than the gaps around the dot
  const px = (text, name) => Number(text.match(new RegExp(String.raw`(?:^|;)${name}:(\d+)px`))[1]);
  const nums = rule('.charttab .ggnums');
  assert.ok(px(rule('.charttab'), 'gap') + px(nums, 'margin-left') > 0, 'name to numbers wider than number to number');
  assert.equal(/(?:^|;)gap:0(?:;|$)/.test(nums), true, 'round 105: no space between the numbers\' rooms and the dot\'s box');
  // the canvas keeps its sizes
  assert.match(css, /\.replaygg\{display:block;width:150px;aspect-ratio:1;/);
  assert.match(css, /\.replayggbox\.big \.replaygg\{width:min\(300px, max\(150px, calc\(100cqw - 180px\)\)\)\}/);
});

test('drive round 104: drawMoment writes the row and the tab whether the chart is open or not; the tooltip stays lat / long', () => {
  const d = body('drawMoment');
  const dash = d.slice(d.indexOf('const latNow'), d.indexOf('// the map of the line driven'));
  assert.match(dash, /\['gg-lat', latNow\], \['ggtab-lat', latNow\], \['gg-long', longNow\], \['ggtab-long', longNow\]/);
  assert.equal([...dash.matchAll(/\blatText\(/g)].length, 1);
  assert.equal([...dash.matchAll(/\blongText\(/g)].length, 1);
  assert.doesNotMatch(dash, /CHART_OPEN|hidden|replayggbox|ggtab'\)/, 'no condition on the chart being open');
  assert.match(dash, /if \(v && v\.textContent !== text\) v\.textContent = text;/);
  // the chart's own tooltip as it was
  assert.ok(src.includes("tr('{0} / {1}', latText(p.lat), longText(p.long))"));
});

// ------------------------------------------------------------------ drive round 105: small fixes after rounds 103 and 104

test('drive round 105 fix 1: a wheel has no tooltip without a slip to show: the car\'s own rule; in the air only for NaN', async () => {
  const p = await tipPage(), P = p.PANEL, b = p.wheelBox(0);
  const [mx, my] = [b.x + b.w / 2, b.y + b.h / 2];
  const ev = p.ev(p.view, 300 + mx - P.carX, 200 + my - P.carY);
  // a drive loaded, the panel with no slip yet (or the replay failed: the car at rest, slip undefined)
  p.readoutKept.shape.slip = [];
  p.carTipMove(ev);
  assert.equal(p.tip.textContent, p.carTipText((mx - P.carX) / P.carW, 1 - (my - P.carY) / P.carH), 'the car\'s tooltip');
  p.readoutKept.shape.slip = [undefined, 0, 0, 0];
  p.carTipMove(ev);
  assert.ok(!p.tip.textContent.includes('FL') && !p.tip.textContent.includes('air'));
  // a wheel in the air: NaN says it
  p.readoutKept.shape.slip = [Number.NaN, 0, 0, 0];
  p.carTipMove(ev);
  assert.equal(p.tip.textContent, 'FL in the air');
});

test('drive round 105 fix 2: the refresh at each frame does nothing unless the mouse was over a wheel, and reads no layout then', async () => {
  const p = await tipPage(), P = p.PANEL, b = p.wheelBox(0);
  const wheel = p.ev(p.view, 300 + b.x + b.w / 2 - P.carX, 200 + b.y + b.h / 2 - P.carY);
  const bodyEv = p.ev(p.view, 375, 232);
  let reads = 0;
  const rect = p.readoutKept.shape.body.getBoundingClientRect;
  p.readoutKept.shape.body.getBoundingClientRect = () => { reads++; return rect(); };
  p.readoutKept.shape.slip = [0.35, 0, 0, 0];
  // the mouse over the body, off the wheels: a frame reads no layout and writes no text
  p.carTipMove(bodyEv);
  const [r0, w0] = [reads, p.tip.writes];
  p.carTipAgain();
  p.carTipAgain();
  assert.deepEqual([reads, p.tip.writes], [r0, w0], 'no layout read, no text built');
  // over a wheel: it follows the drive
  p.carTipMove(wheel);
  p.readoutKept.shape.slip = [-0.5, 0, 0, 0];
  const r1 = reads;
  p.carTipAgain();
  assert.ok(reads > r1);
  assert.equal(p.tip.textContent, 'FL lock 50%');
  // hidden: the place is gone, so a frame reads nothing, even if the tooltip is shown by another place's move later
  p.hideChartTip('car');
  const r2 = reads;
  p.carTipAgain();
  assert.equal(reads, r2);
  p.carTipMove(wheel);
  p.hideChartTip();
  p.carTipMove(bodyEv); // the car's tooltip again, now off a wheel
  const r3 = reads;
  p.carTipAgain();
  assert.equal(reads, r3, 'the place of the wheel was cleared by the hide and not kept by the move over the body');
  // the close of the replay clears it as well
  assert.match(body('closeReplay'), /\n {2}hideChartTip\(\); \/\/ round 101\n {2}carTipPlace = null; \/\/ round 105\n/);
  assert.match(body('hideChartTip'), /tipOwner = null;\n {2}carTipPlace = null; \/\/ round 105\n/);
});

test('drive round 105 fix 3: a fill narrower than 0.5 px is not drawn', () => {
  const attrs = {}, el = { getAttribute: k => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; } };
  const { slipFill, SLIP_COLOURS } = pageFunction('put', 'fix1', 'SLIP_COLOURS', `${body('slipFill')}\nreturn { slipFill, SLIP_COLOURS };`)(
    (e, k, v) => { if (e.getAttribute(k) !== v) e.setAttribute(k, v); }, v => v.toFixed(1), { spin: '--throttle', lock: '--brake' });
  assert.ok(SLIP_COLOURS);
  const b = { x: 0, y: 0, w: 32, h: 10 }; // half of it: 16 px; 0.4 px is a share of 0.025, 0.6 px of 0.0375
  slipFill(el, b, 0.4 / 16);
  assert.equal(attrs.display, 'none', '0.4 px hidden');
  slipFill(el, b, 0.6 / 16);
  assert.equal(attrs.display, 'inline', '0.6 px shown');
  assert.equal(attrs.width, '0.6');
  slipFill(el, b, -0.4 / 16);
  assert.equal(attrs.display, 'none', 'a lock too');
  slipFill(el, b, 0);
  assert.equal(attrs.display, 'none');
});

test('drive round 105 fix 4: the Spin / lock cells are greyed with the other columns while the setup is not the drive\'s', () => {
  const rules = cssRules().filter(([sel]) => sel.includes('.offsetup'));
  const names = rules.filter(([, b]) => b.includes('opacity:.55') && b.includes('var(--muted-text)')).flatMap(([sel]) => sel.split(',').map(s => s.trim()));
  // the table's cells: its first cell is the name's th, the values from the second, Spin / lock the sixth
  for (const n of [2, 3, 4, 5, 6]) assert.ok(names.includes(`.readout.offsetup .simtable td:nth-child(${n})`), `cell ${n}`);
  assert.match(body('detailCells'), /h\('th', \{\}, look\.names\[r\.w\]\[r\.side > 0 \? 0 : 1\]\), r\.spring, r\.stiff, r\.tyre, r\.stop, r\.slip/);
});

test('drive round 105 fix 7: the tab\'s dot is a box of 14 px of its own with its glyph centred, no gap round it', () => {
  assert.equal(cssDecl('.charttab .gdot', 'display'), 'inline-block');
  assert.equal(cssDecl('.charttab .gdot', 'width'), '14px');
  assert.equal(cssDecl('.charttab .gdot', 'text-align'), 'center');
  assert.equal(cssDecl('.charttab .ggnums', 'gap'), '0');
  // the rooms hold no padding or margin of their own that would make the two sides differ
  for (const sel of ['.charttab .glat', '.charttab .glong']) assert.ok(!/padding|margin/.test(css.match(new RegExp(`\\n${sel.replace(/\./g, '\\.')}\\{[^}]*\\}`))[0]), sel);
});

test('drive round 105 fix 8: the values at 11.5 px, and the open row\'s contents at most 146 px (font-file measure) in English and in Japanese', () => {
  assert.equal(cssDecl('.glat', 'font').split(' ')[0], '11.5px');
  // Measured with fontTools from the Windows font files, no kerning: Consolas advance 1126/2048 em, 11.5 px
  const ch = 1126 / 2048 * 11.5;
  // Segoe UI / Yu Gothic UI at 11.5 px: Lat g + Long g, G lat + G long, 横G + 前後G
  const labels = { en: 25.08 + 35.35, es: 23.57 + 33.84, ja: 19.39 + 30.89 };
  const rooms = { en: 6 + 5, es: 6 + 5, ja: 7 + 5 }; // gRooms (round 104's test): in ch
  const ggnow = cssDecl('.ggnow', 'padding'), pad = Number.parseFloat(ggnow.split(' ')[1]);
  const gap = cssDecl('.ggnow', 'gap'), inner = cssDecl('.ggnow>span', 'gap');
  assert.deepEqual([ggnow, gap, inner], ['2px 3px', '3px', '3px'], 'the row\'s spacing: 3 px padding, 3 px gaps');
  const spacing = 2 * pad + Number.parseFloat(gap) + 2 * Number.parseFloat(inner);
  const es = JSON.parse(readFileSync(new URL('../lang/es.json', import.meta.url), 'utf8'));
  assert.deepEqual([es['Lat g'], es['Long g']], ['G lat', 'G long'], 'the Spanish words measured here');
  for (const lang of ['en', 'es', 'ja']) {
    const width = labels[lang] + rooms[lang] * ch + spacing;
    assert.ok(width <= 146, `${lang}: ${width.toFixed(2)} px`);
  }
});

test('drive round 107 (round 102): the 3D view\'s help has no pedals paragraph on any car, with a drive or without', () => {
  const p = viewHelpPage();
  p.S.replay = {};
  p.showHelp(true);
  assert.deepEqual(p.lines(), VIEW_HELP_DRIVE);
  assert.ok(!p.lines().some(l => /pedal/i.test(l)));
  p.S.replay = null;
  p.showHelp(true);
  assert.deepEqual(p.lines(), VIEW_HELP_REST);
  assert.ok(!/newPanel|panelCar/.test(body('showHelp')), 'nothing in it asks which car');
});

test('drive round 113: the 3D view\'s help says how the floor works, the same paragraph in both modes, just before the anti-roll bar\'s line', () => {
  const four = [
    "The shape of the floor under the car is approximated from the game's data.",
    'The physics simulation takes it into account.',
  ];
  const arb = 'The bold white U across each axle is its anti-roll bar.';
  const p = viewHelpPage();
  for (const replay of [null, {}]) {
    p.S.replay = replay;
    p.showHelp(true);
    const lines = p.lines(), mode = replay ? 'with a drive' : 'without one';
    assert.equal(lines.filter(l => l === four.join(' ')).length, 1, `${mode}: the paragraph, once, its sentences in order`);
    assert.equal(lines.at(-2), four.join(' '), `${mode}: just before the anti-roll bar's line`);
    assert.equal(lines.at(-1), arb, `${mode}: the anti-roll bar's line still last`);
  }
  // each sentence its own key, written out in the source
  for (const s of four) assert.ok(body('showHelp').includes(`tr('${s}')`) || body('showHelp').includes(`tr(${JSON.stringify(s)})`), s);
});

// ------------------------------------------------------------------ drive round 136: one click on the 3D view plays or pauses

test('drive round 136: the 3D view\'s help has the click sentence between the two, in a replay only', () => {
  const sentence = 'Click the view to play or pause.';
  const p = viewHelpPage();
  p.showHelp(true);
  assert.ok(!p.lines().some(l => l.includes(sentence)), 'not without a drive');
  assert.equal(p.lines()[0], 'Drag to turn the view, right-drag to move it, scroll to zoom, double-click to reset. Keys: W A S D turn the view, Q zooms out, E zooms in.');
  p.S.replay = {};
  p.showHelp(true);
  const [first] = p.lines();
  assert.equal(first.split(sentence).length, 2, 'once');
  assert.ok(first.indexOf('double-click to reset.') < first.indexOf(sentence) && first.indexOf(sentence) < first.indexOf('Keys: W A S D'));
  assert.ok(body('showHelp').includes("tr('Click the view to play or pause.')"));
});

test('drive round 136: the translations of the click sentence', () => {
  const key = 'Click the view to play or pause.', after = 'Drag to turn the view, right-drag to move it, scroll to zoom, double-click to reset.';
  const want = { es: 'Haz clic en la vista para reproducir o pausar.', ja: 'ビューをクリックすると再生または一時停止します。' };
  for (const [lang, text] of Object.entries(want)) {
    const raw = readFileSync(new URL(`../lang/${lang}.json`, import.meta.url), 'utf8');
    const table = JSON.parse(raw);
    assert.equal(table[key], text, lang);
    const keys = Object.keys(table);
    assert.equal(keys.indexOf(key), keys.indexOf(after) + 1, `${lang}: directly after the drag sentence`);
    assert.ok(!raw.includes('\r'), `${lang}: LF`);
  }
});


// ------------------------------------------------------------------ drive round 136 addendum 2: clicks, and double-clicks that must be quick

/** The page's click, press and double-click gate and togglePlay on stand-ins, with a clock the test sets. */
function clickPage(replay, { inBox = false } = {}) {
  const calls = { updated: 0 };
  const clock = { now: 100000 };
  const S = { replay }, RP = { dirty: false };
  const decl = src.match(/\nconst CLICKS = \[\], PRESSES = \[\];[^\n]*\n/);
  assert.ok(decl, 'CLICKS and PRESSES declared');
  const fns = ['togglePlay', 'viewClick', 'viewPress', 'viewDoubleGate'].map(body).join('\n');
  const page = pageFunction('S', 'RP', 'playKey', 'clickUndo', 'fastDoubleClick', 'performance', 'trackEvent', 'updateReplayControls', 'overViewBox',
    `${decl[0]}\n${fns}\nreturn { togglePlay, viewClick, viewPress, viewDoubleGate, CLICKS, PRESSES };`)(S, RP, playKey, clickUndo, fastDoubleClick,
    { now: () => clock.now }, () => {}, () => { calls.updated++; }, () => inBox);
  const ev = (extra = {}) => ({ button: 0, target: { id: 'view' }, timeStamp: 0, stopped: 0, prevented: 0,
    stopImmediatePropagation() { this.stopped++; }, preventDefault() { this.prevented++; }, ...extra });
  /** A press at the clock's time, the click it makes, and a clock that moves on by gap ms. */
  const clickAfter = gap => { const e = ev({ timeStamp: clock.now }); p.viewPress(e); p.viewClick(e); clock.now += gap; };
  const p = { ...page, S, RP, clock, calls, ev, clickAfter };
  return p;
}
const driveAt = (extra = {}) => ({ cols: { t: [0, 1, 2, 3], n: 4 }, time: 1.5, playing: false, dir: 1, ...extra });
/** A double-click as the browser sends it: two clicks 150 ms apart, then dblclick. Returns the dblclick event. */
function doubleClick(p, gap = 150) {
  p.clickAfter(gap); p.clickAfter(0);
  const e = p.ev();
  p.viewDoubleGate(e);
  return e;
}

test('drive round 136: a click over a box drawn on the view neither plays nor notes anything; outside one it does both', () => {
  const over = clickPage(driveAt(), { inBox: true });
  over.viewClick(over.ev());
  assert.equal(over.S.replay.playing, false);
  assert.equal(over.CLICKS.length, 0);
  const out = clickPage(driveAt());
  out.viewClick(out.ev());
  assert.equal(out.S.replay.playing, true);
  assert.equal(out.CLICKS.length, 1);
});

test('drive round 136: overViewBox is true inside (edges too) a shown box of the view, false outside, for a hidden box or none', () => {
  assert.match(src, /\n\/\/[^\n]*every box drawn over the view that lets the pointer through[^\n]*\nconst VIEW_BOXES = '\.readout, \.replaydash, #replaymapbox, \.warnbox';\n/);
  const boxes = {};
  const box = (l, t, r, b) => ({ getBoundingClientRect: () => ({ left: l, top: t, right: r, bottom: b, width: r - l, height: b - t }) });
  const stage = { querySelectorAll: sel => { assert.equal(sel, '.readout, .replaydash, #replaymapbox, .warnbox'); return Object.values(boxes); } };
  const over = pageFunction('$', `const VIEW_BOXES = '.readout, .replaydash, #replaymapbox, .warnbox';\n${body('overViewBox')}\nreturn overViewBox;`)(sel => (sel === '.viewstage' ? stage : null));
  const at = (x, y) => over({ clientX: x, clientY: y });
  assert.equal(at(50, 50), false, 'no box');
  for (const name of ['.readout', '.replaydash', '#replaymapbox', '.warnbox']) {
    for (const k of Object.keys(boxes)) delete boxes[k];
    boxes[name] = box(10, 20, 110, 120);
    assert.equal(at(50, 50), true, `${name}: inside`);
    assert.equal(at(10, 20), true, `${name}: its corner`);
    assert.equal(at(110, 120), true, `${name}: the far corner`);
    assert.equal(at(111, 50), false, `${name}: outside`);
    assert.equal(at(50, 121), false, `${name}: below`);
  }
  for (const k of Object.keys(boxes)) delete boxes[k];
  boxes['.warnbox'] = box(10, 20, 10, 20);
  assert.equal(at(10, 20), false, 'a hidden box (0 x 0)');
});

test('drive round 136: playing forward: click, click, fast double-click leaves it playing, forward, at the same time; the event goes on', () => {
  const p = clickPage(driveAt({ playing: true }));
  p.clickAfter(150);
  p.S.replay.time = 1.7; p.clickAfter(0); // the drive moved in between
  p.S.replay.time = 1.5;
  const e = p.ev();
  p.viewDoubleGate(e);
  assert.deepEqual([p.S.replay.playing, p.S.replay.dir, p.S.replay.time], [true, 1, 1.5]);
  assert.equal(e.stopped + e.prevented, 0, 'the event is not stopped');
  assert.equal(p.CLICKS.length, 0);
  assert.equal(p.RP.dirty, true);
  assert.ok(p.calls.updated >= 1);
});

test('drive round 136: paused backwards: click plays backwards, click pauses, fast double-click: paused, backwards, same time', () => {
  const p = clickPage(driveAt({ dir: -1 }));
  p.clickAfter(150);
  assert.equal(p.S.replay.playing, true);
  p.S.replay.time = 0.9;
  p.clickAfter(0);
  assert.equal(p.S.replay.playing, false);
  p.viewDoubleGate(p.ev());
  assert.deepEqual([p.S.replay.playing, p.S.replay.dir, p.S.replay.time], [false, -1, 1.5]);
});

test('drive round 136: paused at the end, forward: a fast double-click leaves it paused at the end', () => {
  const p = clickPage(driveAt({ time: 3 }));
  p.clickAfter(150);
  assert.equal(p.S.replay.time, 0, 'the first click started again from the start');
  p.clickAfter(0);
  p.viewDoubleGate(p.ev());
  assert.deepEqual([p.S.replay.playing, p.S.replay.dir, p.S.replay.time], [false, 1, 3]);
});

test('drive round 136: presses 400 ms apart: the double-click is stopped and does not count, the replay stays where the clicks left it', () => {
  const p = clickPage(driveAt());
  p.clickAfter(400);
  p.clickAfter(0);
  const after = { ...p.S.replay };
  const notes = [...p.CLICKS];
  const e = p.ev();
  p.viewDoubleGate(e);
  assert.equal(e.stopped, 1);
  assert.equal(e.prevented, 1);
  assert.deepEqual({ ...p.S.replay }, after);
  assert.deepEqual(p.CLICKS, notes, 'the notes are untouched');
});

test('drive round 136: a fast double-click with only old notes puts nothing back, and does not stop the event', () => {
  const p = clickPage(driveAt());
  p.clickAfter(150); p.clickAfter(0);
  p.clock.now += 5000;
  p.S.replay.time = 0.5; p.S.replay.playing = true;
  const e = p.ev();
  p.PRESSES.length = 0; p.PRESSES.push(1, 100); // fast presses, old notes
  p.viewDoubleGate(e);
  assert.deepEqual([p.S.replay.playing, p.S.replay.time], [true, 0.5]);
  assert.equal(e.stopped + e.prevented, 0);
});

test('drive round 136: a double-click over a box drawn on the view is left alone, slow or fast', () => {
  for (const gap of [400, 150]) {
    const p = clickPage(driveAt());
    p.clickAfter(gap); p.clickAfter(0);
    const after = { ...p.S.replay };
    const notes = [...p.CLICKS];
    const boxed = clickPage(driveAt(), { inBox: true });
    boxed.S.replay.time = 2;
    const e = boxed.ev();
    boxed.PRESSES.push(0, gap);
    boxed.viewDoubleGate(e);
    assert.equal(e.stopped + e.prevented, 0, `${gap} ms: the event is not touched`);
    assert.deepEqual([boxed.S.replay.playing, boxed.S.replay.time], [false, 2]);
    assert.ok(after && notes, 'unused');
  }
});

test('drive round 136: without a replay, or on another target than the canvas, the gate does nothing at all', () => {
  const none = clickPage(null);
  const e = none.ev();
  none.viewPress(e); none.viewClick(e); none.viewDoubleGate(e);
  assert.equal(e.stopped + e.prevented, 0);
  assert.equal(none.CLICKS.length, 0);
  const p = clickPage(driveAt());
  p.clickAfter(400); p.clickAfter(0);
  const after = { ...p.S.replay };
  const bar = p.ev({ target: { id: 'resizebar' } });
  p.viewDoubleGate(bar);
  assert.equal(bar.stopped + bar.prevented, 0);
  assert.deepEqual({ ...p.S.replay }, after);
  // a press on another target is not kept
  p.PRESSES.length = 0;
  p.viewPress(p.ev({ target: { id: 'other' }, timeStamp: 5 }));
  p.viewPress(p.ev({ button: 2, timeStamp: 6 }));
  assert.equal(p.PRESSES.length, 0);
});

test('drive round 136: the lists keep the latest two only', () => {
  const p = clickPage(driveAt());
  for (let i = 0; i < 5; i++) p.clickAfter(10);
  assert.equal(p.CLICKS.length, 2);
  assert.equal(p.PRESSES.length, 2);
});

test('drive round 136: the gate and the press listener are on the stage, and a drive loaded or closed empties the lists', () => {
  assert.match(src, /\n {2}\$\('\.viewstage'\)\.addEventListener\('dblclick', viewDoubleGate, \{ capture: true \}\);\n/);
  assert.match(src, /\n {2}\$\('\.viewstage'\)\.addEventListener\('pointerdown', viewPress, \{ capture: true \}\);\n/);
  assert.match(src, /\n {2}view\.onClick = viewClick;\n/);
  assert.ok(!src.includes('onDoubleClick'));
  const use = body('useReplay');
  assert.match(use, /CLICKS\.length = 0;[^\n]*\n\s*PRESSES\.length = 0;[\s\S]*S\.replay = \{/);
  assert.match(body('closeReplay'), /CLICKS\.length = 0;[^\n]*\n\s*PRESSES\.length = 0;/);
});

test('drive round 136: viewClick does what Space without Shift does: plays or pauses in the direction set', () => {
  const run = replay => {
    const calls = [];
    const decl = src.match(/\nconst CLICKS = \[\], PRESSES = \[\];[^\n]*\n/)[0];
    new Function('S', 'togglePlay', 'playKey', 'performance', 'overViewBox', `${decl}${body('viewClick')}\nreturn viewClick;`)({ replay }, d => calls.push(d), playKey, { now: () => 0 }, () => false)({});
    return calls;
  };
  assert.deepEqual(run(null), []);
  assert.deepEqual(run({ playing: true, dir: -1 }), [-1]);
  assert.deepEqual(run({ playing: true, dir: 1 }), [1]);
  assert.deepEqual(run({ playing: false, dir: -1 }), [-1]);
  assert.deepEqual(run({ playing: false, dir: 1 }), [1]);
});

// ------------------------------------------------------------------ round 137: the drive carries the companion app's version

test('drive round 137: the version travels with the drive: read from the app after its records, from the file, kept and restored, written by Save', async () => {
  const load = body('loadDrive');
  assert.ok(load.indexOf('companion.version()') > load.indexOf('telemetryRecords('), 'asked after the records were loaded');
  assert.match(body('openDriveFile'), /app: drive\.app/);
  assert.doesNotMatch(body('openDriveFile'), /companion\.version/, 'a file\'s drive never takes the connected app\'s version');
  assert.match(body('restoreReplay'), /app: appVersionText\(kept\.app\)/);
  assert.match(body('keepReplay'), /app: R\.drive\.app/);
  assert.match(body('saveDrive'), /setup, setupName: setup\?\.name, app: R\.drive\.app \}/);
  assert.match(src, /import \{[^}]*appVersionText[^}]*\} from '\.\/drivefile\.js';/);
  // Save, run on stand-ins with the real file module
  const { decodeDrive, driveFileName, encodeDrive, DRIVE_FILE_EXT } = await import('../js/setups/drivefile.js');
  const { columns } = await import('../js/setups/telemetry.js');
  const cols = columns(readFileSync(new URL('./fixtures/replay-drive.bin', import.meta.url)));
  const saved = async app => {
    let bytes;
    const S = { replay: { cols, check: null, drive: { track: 'Greece Loutraki - Aghii Theodori', started: new Date(2026, 11, 7, 23, 35), app } },
      game: { replay: { carModel: 'Lancia Stratos HF' } },
      current: { kind: 'save', key: 'k', name: 'Mine', surface: 'Gravel', values: { a: 1 }, base: { a: 1 } }, compound: 'GravelHard' };
    const window = { showSaveFilePicker: async () => ({ createWritable: async () => ({ write: async b => { bytes = b; }, close: async () => {} }) }) };
    const saveDrive = pageFunction('S', 'DF', 'showSaveError', 'driveFileName', 'encodeDrive', 'DRIVE_FILE_EXT', 'window', 'h', 'console',
      `${body('saveDrive')}\nreturn saveDrive;`)(S, { saveError: '' }, () => {}, driveFileName, encodeDrive, DRIVE_FILE_EXT, window, () => ({}), console);
    await saveDrive();
    return decodeDrive(bytes).app;
  };
  assert.equal(await saved('0.2.1'), '0.2.1', 'a drive from the app, or from a file that had it');
  assert.equal(await saved(null), null, 'a file without one is saved without');
  assert.equal(await saved(undefined), null, 'a drive kept before this round');
});

test('drive round 137: a kept drive carries the version through keepReplay and restoreReplay; one kept before has none', async () => {
  const { appVersionText } = await import('../js/setups/drivefile.js');
  let put;
  const S = { game: { replay: { carModel: 'c' } }, replay: { cols: { n: 1 }, setup: null, drive: { track: 't', started: new Date(5), app: '0.2.1' } } };
  pageFunction('S', 'store', 'REPLAY_KEPT_VERSION', 'console', `${body('keepReplay')}\nkeepReplay();`)(S, { put: async (k, v) => { put = v; } }, 1, console);
  assert.equal(put.app, '0.2.1');
  const restored = async kept => {
    let got;
    const run = pageFunction('S', 'store', 'REPLAY_KEPT_VERSION', 'readDriveSetup', 'appVersionText', 'useReplay', 'replayRun', 'console', 'renderAll',
      `${body('restoreReplay')}\nreturn restoreReplay;`);
    await run(S, { get: async () => kept, remove: async () => {} }, 1, () => null, appVersionText, a => { got = a.drive; }, 0, console, () => {})();
    return got;
  };
  assert.equal((await restored({ ...put, version: 1 })).app, '0.2.1');
  const old = { ...put, version: 1 };
  delete old.app;
  assert.equal((await restored(old)).app, null);
  assert.equal((await restored({ ...put, version: 1, app: 9 })).app, null);
});

test('drive round 137 fix 1: loadDrive asks the app\'s status at the load and stamps the drive with that answer, or none; an overtaken load shows nothing', async () => {
  const { CompanionError } = await import('../js/setups/companion.js');
  const run = async ({ status, overtake = false }) => {
    const seen = { used: [], kept: 0, events: [] };
    let version = '0.2.0'; // what the connect left behind
    const companion = {
      telemetryRecords: async () => new Uint8Array(808),
      status: async () => { await status(() => { version = '0.3.0'; }, () => api.bump()); if (overtake) api.bump(); return {}; },
      version: () => version,
    };
    const RL = { stretches: [], progress: null, state: 'loading' };
    const S = { comp: { state: 'connected' }, game: { replay: { carModel: 'c' } } };
    const d = { carModel: 'c', track: 't', started: new Date(1), live: false, parts: [{ stretch: 1, from: 0, to: 1 }] };
    const names = ['COMPANION', 'S', 'RL', 'companion', 'RECORD_BYTES', 'document', 'progressText', 'renderReplayBar', 'columns', 'join', 'useReplay',
      'keepReplay', 'trackEvent', 'openReplayList', 'loseCompanion', 'renderAll', 'console', 'listRun'];
    const args = [true, S, RL, companion, 808, { getElementById: () => null }, () => '', () => {}, b => ({ n: b.length }), ps => ps[0],
      x => seen.used.push(x), () => { seen.kept++; }, e => seen.events.push(e), () => { seen.list = true; }, async () => {}, () => {}, console, 0];
    const make = pageFunction(...names, `let replayRun = 0;\n${body('loadDrive')}\nreturn { loadDrive, bump: () => { replayRun++; } };`);
    const api = make(...args);
    await api.loadDrive(d);
    return { seen, RL };
  };
  // the app answered 0.2.0 at the connect and answers 0.3.0 to the status asked at the load
  const newer = await run({ status: async set => set() });
  assert.equal(newer.seen.used.length, 1);
  assert.equal(newer.seen.used[0].drive.app, '0.3.0');
  // the status fails: no version, the drive is still shown, no error state
  const failed = await run({ status: async () => { throw new CompanionError('unreachable'); } });
  assert.equal(failed.seen.used.length, 1);
  assert.equal(failed.seen.used[0].drive.app, null);
  assert.notEqual(failed.RL.state, 'failed');
  assert.equal(failed.seen.kept, 1);
  // a load overtaken during that status shows nothing
  const late = await run({ status: async () => {}, overtake: true });
  assert.equal(late.seen.used.length, 0);
  assert.equal(late.seen.kept, 0);
});

