// The Setups page's wiring of the companion app (js/setups/page.js), read as text like the
// event-name test does: the page needs a browser to run, these rules do not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../js/setups/page.js', import.meta.url), 'utf8');

/** A top-level function's source, from `function name(` to its closing brace at column 0. */
function body(name) {
  const m = new RegExp(`\\n(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `function ${name} exists`);
  return src.slice(m.index, src.indexOf('\n}\n', m.index) + 2);
}

/** The page's companion section: from its heading to the next section's. */
function section() {
  const start = src.indexOf('// ------------------------------------------------------------------ companion app');
  assert.ok(start > 0, 'the companion section exists');
  return src.slice(start, src.indexOf('// ------------------------------------------------------------------ ', start + 10));
}

/** Anything that touches the companion: its state, its functions, the client. */
const USE = /S\.comp\b|\b(?:connectCompanion|connectOnLoad|refreshOnFocus|disconnectCompanion|companionLine|saveDirect)\(|\bcompanion\.(?:find|status|readSave|writeSave|telemetryIndex|telemetryRecords)\(|\bsaveThrough\(/;
const SWITCH = /\bCOMPANION\b/;

// and the replay's: its row, the list of drives, loading one
const GATED = ['boot', 'renderStatus', 'needsApp', 'saveClicked', 'saveToGame', 'renderList',
  'renderReplayBar', 'openReplayList', 'loadDrive'];

test('the companion line is part of the page, except in development mode', () => {
  assert.match(src, /const COMPANION = !DEV;/);
  assert.ok(!src.includes("has('companion')"), 'no ?companion switch');
  // one client, made only with the switch on
  assert.equal([...src.matchAll(/createCompanion\(/g)].length, 1);
  assert.match(src, /= COMPANION \? createCompanion\(/);
  // each function outside the section that touches the companion checks the switch first
  for (const name of GATED) {
    const b = body(name);
    const first = b.search(USE);
    assert.ok(first > 0, `${name} uses the companion`);
    const sw = b.search(SWITCH);
    assert.ok(sw > 0 && sw < first, `${name} checks COMPANION before it touches the companion`);
  }
  // and nothing else outside the section touches it
  let rest = src.replace(section(), '');
  for (const name of GATED) rest = rest.replace(body(name), '');
  assert.doesNotMatch(rest, USE);
});

test('a Connect that meets the browser\'s prompt reads the permission again and waits for the answer', () => {
  // the prompt shows on the click's first request, so the permission is known only after find();
  // connectFailure (tested in companion.test.js) turns it into the state
  const b = body('connectCompanion');
  const caught = b.slice(b.indexOf('} catch (e) {'));
  assert.match(caught, /click && e\.code === 'unreachable' \? await permissionState\(navigator\.permissions\)/);
  assert.match(caught, /connectFailure\(\{ code: e\.code, click, before, after \}\)/);
  assert.match(caught, /if \(next === 'asking'\) watchAsking\(run\);/);
  // while asking, the permission's change event connects (granted) or blocks (denied)
  const w = body('watchAsking');
  assert.match(w, /watchPermission\(navigator\.permissions,/);
  assert.match(w, /state === 'granted'\) \{ unwatch\(\); connectCompanion\(\{ click: true \}\); \}/);
  assert.match(w, /state === 'denied'\) \{ unwatch\(\); S\.comp\.state = 'blocked';/);
  // and the listener goes when the state leaves 'asking': a new Connect, or Disconnect
  assert.match(b, /const run = \+\+compRun;\n  unwatch\(\);/);
  assert.match(body('disconnectCompanion'), /unwatch\(\);/);
});

test('only an app that does not answer is missing or lost', () => {
  // the app's own failures and a file the page cannot read are shown while connected
  const apply = body('applyCompanion');
  assert.match(apply, /this page cannot read the game's setups file/);
  assert.match(apply, /got\.failed/);
  for (const name of ['connectCompanion', 'refreshOnFocus']) {
    const caught = body(name).slice(body(name).indexOf('} catch (e) {'));
    assert.match(caught, /e\.code === 'unreachable'/, `${name} tells unreachable apart`);
    assert.match(caught, /\{ failed: e \}/, `${name} keeps the app's failure`);
  }
  assert.match(body('refreshOnFocus'), /if \(e\.code === 'unreachable'\) \{ await loseCompanion\(\);/);
  // on save, only unreachable drops the connection; every refusal gets its sentence
  const save = body('saveDirect').slice(body('saveDirect').indexOf('} catch (e) {'));
  assert.equal([...save.matchAll(/loseCompanion\(/g)].length, 1);
  assert.match(save, /if \(e\.code === 'unreachable'\) \{/);
  assert.match(save, /say\(msg, refusalText\(e\), true\);/);
});

test('a refresh that finishes after Disconnect, a save or a newer refresh applies nothing', () => {
  for (const name of ['connectCompanion', 'refreshOnFocus']) {
    assert.match(body(name), /const run = \+\+compRun;/);
    assert.match(body(name), /if \(run !== compRun/);
  }
  for (const name of ['disconnectCompanion', 'loseCompanion', 'saveDirect']) assert.match(body(name), /compRun\+\+;/);
  // a focus with the file unchanged reads nothing and re-renders nothing (an open select stays open)
  assert.match(body('readCompanion'), /if \(!saveChanged\(status, etag\)\) return \{ status \};/);
  assert.match(body('refreshOnFocus'), /readCompanion\(S\.comp\.etag\)/);
});

test('a save takes its template by identity, and Close keeps the picked file when closing the game\'s copy', () => {
  const b = body('saveDirect');
  assert.match(b, /withSetup\(base, templateIn\(base\),/);
  assert.doesNotMatch(src, /S\.current\.index/);
  assert.match(body('closeSaveFile'), /if \(!fromGame\) store\.remove\('save'\)/);
});

test('the save dialog sends one save at a time', () => {
  const b = body('openSaveDialog');
  assert.match(b, /if \(submit\.disabled\) return;/);
  assert.match(b, /submit\.disabled = true;/);
  assert.match(b, /finally \{\n?\s*submit\.disabled = false;/);
});

test('Disconnect leaves a setup of the game\'s file the way Close does', () => {
  const b = body('disconnectCompanion');
  const pickAt = b.indexOf("pick({ kind: 'default', key: S.data.setups[0].name });");
  assert.ok(pickAt > 0 && pickAt < b.indexOf('localStorage.removeItem(COMPANION_KEY)'));
  assert.match(b, /if \(S\.current\.kind === 'save'\) return;/);
});

test('a lost connection keeps the game file as last read and closes the save dialog', () => {
  const b = body('loseCompanion');
  // the picked file can be weeks older than the game's: only a fallback when no game file was read
  assert.match(b, /if \(!S\.saveFile\?\.fromGame\) await restoreSave\(\);/);
  assert.equal([...b.matchAll(/restoreSave\(/g)].length, 1);
  // the open dialog was for saving into the game, which the page cannot do without the app
  assert.match(b, /document\.querySelector\('dialog\.savedlg'\)\?\.close\(\)/);
  // Disconnect still goes back to the picked file
  assert.match(body('disconnectCompanion'), /await restoreSave\(\);/);
});

test('the page never contacts the app on load unless it connected before and the permission is granted', () => {
  assert.match(src, /const COMPANION_KEY = 'acr-car-lab-companion';/);
  const b = body('boot');
  const connect = b.indexOf('connectOnLoad(kept)');
  assert.ok(connect > 0, 'boot connects');
  const remembered = b.indexOf("localStorage.getItem(COMPANION_KEY) === '1'");
  assert.ok(remembered > 0 && remembered < connect, 'boot reads the remembered connection first');
  // in the background, after the first render: the page never waits for the app to show
  assert.ok(b.lastIndexOf('renderAll();') < connect, 'boot renders before it connects');
  assert.doesNotMatch(b, /await connectOnLoad/);
  const load = body('connectOnLoad');
  const at = load.indexOf('connectCompanion({ click: false })');
  assert.ok(at > 0);
  // 'prompt' is never asked on load, except where the browser never asks anyway (served from this PC): connectsOnLoad
  assert.ok(load.includes('if (!connectsOnLoad(await permissionState(navigator.permissions), location.hostname)) return;'));
  assert.ok(!load.includes("['granted', 'unknown'].includes("));
  const asked = load.indexOf('connectsOnLoad(await permissionState(navigator.permissions), location.hostname)');
  assert.ok(asked > 0 && asked < at, 'connectOnLoad checks the permission first');
  // the other ways in: a click on Connect, and the visitor's Allow on the prompt that click opened
  const clicks = [...src.matchAll(/connectCompanion\(\{ click: true \}\)/g)];
  assert.equal(clicks.length, 2);
  assert.match(src, /onclick: \(\) => connectCompanion\(\{ click: true \}\)/);
  assert.match(body('watchAsking'), /connectCompanion\(\{ click: true \}\)/);
});

test('a connection made on load does not replace a setup changed since the page showed', () => {
  const load = body('connectOnLoad');
  const shown = load.indexOf('const shown = { current: S.current, values: S.current?.values, compound: S.compound };');
  assert.ok(shown > 0 && shown < load.indexOf('await '), 'what was shown is noted before anything is awaited');
  assert.match(load, /S\.current === shown\.current && S\.current\.values === shown\.values && S\.compound === shown\.compound/);
  assert.match(load, /restoreCurrent\(kept\);/);
});

test('a save calls showSaved once the new file is in use; it is not pick()', () => {
  const b = body('saveDirect');
  const use = b.lastIndexOf('useSave(bytes,');
  const show = b.indexOf('showSaved(name);');
  assert.ok(use > 0 && show > use && b.indexOf('S.saved = sentences(') > show, 'saveDirect calls showSaved after useSave, before the message');
  // not pick(): the edits are in the saved setup, so there is nothing to confirm, and the message
  // about the save stays. (That the page then shows the setup is checked in a browser.)
  const s = body('showSaved');
  assert.doesNotMatch(s, /\bpick\(|confirm\(|S\.saved\b/);
  // by its place in the file, not by name or time
  assert.match(s, /b\.index > a\.index/);
  assert.match(s, /if \(!s \|\| s\.name !== name\) return;/);
  assert.match(s, /base: \{ \.\.\.own\.values \}/);
  // the save is done: a failed switch is not a failed save
  assert.match(s, /function showSaved\(name\) \{\n  try \{/);
  assert.match(s, /\} catch \(e\) \{\n    console\.warn\(/);
});

test('saving goes only through the companion app: the page never downloads the save file', () => {
  for (const gone of ['download(', 'Save and download', 'downloaded', "'setups-save'"]) {
    assert.ok(!src.includes(gone), `no ${gone}`);
  }
  // round 38: a saved drive (not the setup save file) goes out as a download where the browser has no Save as dialog
  assert.equal(src.split('URL.createObjectURL').length, 2, 'one place makes a download');
  assert.ok(body('saveDrive').includes('URL.createObjectURL'), 'and it is the drive file\'s');
  assert.match(body('saveToGame'), /return saveDirect\(/);
  assert.match(body('openSaveDialog'), /h\('button', \{ type: 'submit', class: 'act' \}, tr\('Save'\)\)/);
  assert.match(src, /const STOPPED = sentences\(tr\('The companion app stopped answering\.'\), tr\('Start it again, then press Connect\.'\)\);/);
});

test('Save setup… is there whenever a setup is, and without the app says why instead of opening the dialog', () => {
  const status = body('renderStatus');
  // the file picker is for reading: one hint for every mode
  assert.ok(status.includes("h('span', { class: 'hint' }, ...withNodes(tr('To list your setups: use the companion app, or open {0} in {1}.'),\n"
    + "        h('b', {}, SAVE_FILE), copyable(SAVES_PATH)))"));
  assert.match(status, /const saveAs = S\.current && h\('span', \{ class: 'saveas' \},/);
  assert.match(status, /onclick: saveClicked \}, tr\('Save setup…'\)\)/);
  assert.doesNotMatch(src, /onclick: openSaveDialog/);
  // the reason is not shown as a save (green)
  assert.ok(status.includes("class: 'savemsg' + (!S.saved ? '' : S.savedKind === 'need' ? ' need' : ' good')"));
  assert.ok(body('saveClicked').includes("S.saved = needsApp(); S.savedKind = 'need';"), 'the reason is stored as a notice');
  // three reasons: development mode, no app, and the browser in the way (the visitor has the app)
  assert.ok(src.includes("dev: tr('Development mode reads the save file but never writes it.'),"));
  assert.ok(src.includes("app: sentences(tr('Saving a setup needs the companion app.'), tr('Get the app, start it, then press Connect.')),"));
  assert.ok(src.includes("browser: tr('Saving a setup needs the companion app connected: see the line at the top.'),"));
  const why = body('needsApp');
  assert.match(why, /if \(!COMPANION\) return NO_SAVE\.dev;/);
  assert.match(why, /S\.comp\.state === 'asking' \|\| S\.comp\.state === 'blocked' \? NO_SAVE\.browser : NO_SAVE\.app;/);
  // not connected: the reason, and a return before the dialog is built
  const b = body('saveClicked');
  const check = b.indexOf("if (!(COMPANION && S.comp.state === 'connected')) {");
  const say = b.indexOf('S.saved = needsApp();');
  const ret = b.indexOf('return;');
  const open = b.indexOf('openSaveDialog();');
  assert.ok(check > 0 && say > check && ret > say && open > ret, 'saveClicked returns before openSaveDialog');
  assert.doesNotMatch(b.slice(0, open), /savedlg|showModal/);
});

test('not connected, the companion line offers Get the app first and Connect second', () => {
  const b = body('companionLine');
  assert.match(b, /const intro = sentences\(tr\('The companion app saves your setups straight into the game and records your drives, so you can replay and analyse them here\.'\),\n\s*tr\('It is free\.'\)\);/);
  const get = b.indexOf("h('a', { class: 'act', href: GET_APP, target: '_blank', rel: 'noopener'," +
    " onclick: () => trackEvent('setups-companion-get') }, tr('Get the app'))");
  const dot = b.indexOf("h('span', { class: 'hint' }, '·')", get);
  const connect = b.indexOf("h('button', { type: 'button', class: 'linkbtn', disabled: state === 'connecting',", dot);
  assert.ok(get > 0 && dot > get && connect > dot, 'Get the app, then ·, then Connect');
  assert.match(b.slice(connect), /^[^\n]*\n\s*onclick: \(\) => connectCompanion\(\{ click: true \}\) \}, tr\('Connect'\)\)/);
  const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');
  assert.match(css, /a\.act\{text-decoration:none\}/);
  // Connect is disabled while an attempt runs: it must look it, like the page's other disabled buttons
  assert.match(css, /\.linkbtn:disabled\{opacity:\.4;cursor:default\}/);
});
