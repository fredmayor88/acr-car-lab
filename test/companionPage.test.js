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
const USE = /S\.comp\b|\b(?:connectCompanion|refreshCompanion|disconnectCompanion|companionLine|saveDirect)\(|\bcompanion\.(?:find|status|readSave|writeSave)\(|\bsaveThrough\(/;
const SWITCH = /\bCOMPANION\b/;

const GATED = ['boot', 'renderStatus', 'saveToGame', 'openSaveDialog', 'renderList'];

test('the companion line exists only behind ?companion', () => {
  assert.match(src, /const COMPANION = new URLSearchParams\(location\.search\)\.has\('companion'\) && !DEV;/);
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

test('a Block on the browser prompt during Connect reads as blocked, not as a missing app', () => {
  // the prompt shows on the click's first request, so the permission is known only after find()
  const b = body('connectCompanion');
  const caught = b.slice(b.indexOf('} catch (e) {'));
  assert.match(caught, /click && e\.code === 'unreachable' && await permissionState\(navigator\.permissions\) === 'denied'/);
  assert.match(caught, /\? 'blocked'/);
});

test('a lost connection keeps the game file as last read and closes the save dialog', () => {
  const b = body('loseCompanion');
  // the picked file can be weeks older than the game's: only a fallback when no game file was read
  assert.match(b, /if \(!S\.saveFile\?\.fromGame\) await restoreSave\(\);/);
  assert.equal([...b.matchAll(/restoreSave\(/g)].length, 1);
  // the open dialog was built for saving into the game; the next one is built for the download
  assert.match(b, /document\.querySelector\('dialog\.savedlg'\)\?\.close\(\)/);
  // Disconnect still goes back to the picked file
  assert.match(body('disconnectCompanion'), /await restoreSave\(\);/);
});

test('the page never contacts the app on load unless it connected before and the permission is granted', () => {
  assert.match(src, /const COMPANION_KEY = 'acr-car-lab-companion';/);
  const b = body('boot');
  const connect = b.indexOf('connectCompanion(');
  assert.ok(connect > 0, 'boot connects');
  assert.match(b, /connectCompanion\(\{ click: false \}\)/);
  const remembered = b.indexOf("localStorage.getItem(COMPANION_KEY) === '1'");
  assert.ok(remembered > 0 && remembered < connect, 'boot reads the remembered connection first');
  // 'prompt' is never asked on load: Chrome advises against prompting without a click
  const asked = b.search(/\['granted', 'unknown'\]\.includes\(await permissionState\(navigator\.permissions\)\)/);
  assert.ok(asked > 0 && asked < connect, 'boot checks the permission first');
  // the other way in is a click on Connect
  const clicks = [...src.matchAll(/connectCompanion\(\{ click: true \}\)/g)];
  assert.equal(clicks.length, 1);
  assert.match(src, /onclick: \(\) => connectCompanion\(\{ click: true \}\)/);
});
