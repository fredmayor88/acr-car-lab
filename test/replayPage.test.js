// The Setups page's replay of a recorded drive (js/setups/page.js), read as text like
// companionPage.test.js does: the page needs a browser to run, these rules do not.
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

test('every text of the replay is the approved wording, exactly', () => {
  for (const text of [
    'Replay a drive: needs the companion app connected.',
    'This companion app is too old for replays. Get the current one.',
    'No drive recorded yet. The companion app keeps the last 15 minutes of driving while the game runs.',
    'Replay is not available for this car yet.',
    'This is most likely not the setup you drove.',
    'This is the recorded motion drawn with your edited setup, not a prediction of how the car would drive.',
    'The companion app could not hand over the drives. Try again, or restart the app.',
    'Close this drive',
    'Replay a drive',
    'Close',
  ]) assert.ok(src.includes(`'${text}'`), text);
  // the ones with a value in them
  assert.match(src, /`\$\{[^`]+\}: replay is not available for this car yet\.`/);
  assert.match(src, /`Drawn with the setup and tyres selected here: "\$\{[^`]+\}", \$\{[^`]+\}\. Select what you drove in this run\.`/);
  // the wording the owner replaced does not come back
  for (const gone of ['It fits this recording', 'the springs sit', 'no standstill to check', 'It does not fit this recording']) {
    assert.ok(!src.includes(gone), gone);
  }
  assert.doesNotMatch(src, /title: '[^']*press and lift/);
});

test('the README says the check line warns, not whether the setup fits', () => {
  // as one line of text: the paragraph is wrapped in the file
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('and a line under it warns when that is most likely not the setup that was driven (the check sees the adjuster ring and the spring rate only)'));
  assert.ok(!readme.includes('says whether that setup fits'));
});

test('a list or a load that fails shows one fixed line; the detail goes to the console', () => {
  assert.doesNotMatch(src, /RL\.error/);
  const list = body('replayList');
  assert.match(list, /RL\.state === 'failed'\) return h\('p', \{ class: 'replayline bad' \}, 'The companion app could not hand over the drives\. Try again, or restart the app\.'\)/);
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
  assert.match(r, /\.\.\.\(check \? \[' ', h\('span', \{ class: 'bad' \}, check\)\] : \[\]\)/);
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
  assert.match(src, /const REPLAY_SPEEDS = \[0\.05, 0\.1, 0\.25, 0\.5, 1\];/);
  assert.match(src, /const REPLAY_FIRST_SPEED = 0\.25;/);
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
  const b = body('renderReplayBar');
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

test('the setup check line: one plain sentence when it does not fit, nothing otherwise', () => {
  const checkText = new Function(`${body('checkText')}; return checkText;`)();
  const off = 'This is most likely not the setup you drove.';
  for (const mm of [null, 0.5, 3, 3.4, 20.2]) assert.equal(checkText({ state: 'off', mm }), off, `off, mm ${mm}`);
  assert.equal(checkText({ state: 'fits', mm: 0.5 }), '');
  assert.equal(checkText({ state: 'unchecked', mm: null }), '');
  assert.equal(checkText(null), '');
});

test('a drive with no records is not loaded: the list is made again', () => {
  assert.match(body('loadDrive'), /const cols = join\(parts\);\s*if \(!cols\.n\) \{[^}]*openReplayList\(\);[^}]*return;\s*\}\s*useReplay\(\{ cols,/);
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

test('Close lets go of the run, its trace included', () => {
  assert.match(body('closeReplay'), /RP\.trace = null;/);
});

test('the replay is rebuilt for a changed setup only once the value stops changing', () => {
  const f = body('replayFrame');
  assert.match(f, /now - RP\.changedAt < 300/);
  assert.match(f, /rebuildReplay\(\);/);
  const key = body('replayKey');
  for (const k of ['AdjusterRing', 'SpringStiffness', 'Toe', 'TyrePressure', 'S.compound']) assert.ok(key.includes(k), k);
});
