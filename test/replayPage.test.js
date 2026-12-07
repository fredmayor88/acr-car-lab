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
    'It fits this recording at standstill.',
    'This run has no standstill to check the setup against.',
    'This is the recorded motion drawn with your edited setup, not a prediction of how the car would drive.',
    'Replay a drive',
    'Close',
  ]) assert.ok(src.includes(`'${text}'`), text);
  // the ones with a value in them
  assert.match(src, /`\$\{[^`]+\}: replay is not available for this car yet\.`/);
  assert.match(src, /`Drawn with the setup and tyres selected here: "\$\{[^`]+\}", \$\{[^`]+\}\. Select what you drove in this run\.`/);
  assert.match(src, /`It does not fit this recording: the springs sit \$\{[^`]+\} mm off at standstill\. Select the setup you drove\.`/);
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
  assert.match(keep, /store\.put\('replay', \{ carModel: S\.game\.replay\.carModel, track: [^}]+, started: [^}]+, cols: [^}]+\}\)/);
});

test('the replay is rebuilt for a changed setup only once the value stops changing', () => {
  const f = body('replayFrame');
  assert.match(f, /now - RP\.changedAt < 300/);
  assert.match(f, /rebuildReplay\(\);/);
  const key = body('replayKey');
  for (const k of ['AdjusterRing', 'SpringStiffness', 'Toe', 'TyrePressure', 'S.compound']) assert.ok(key.includes(k), k);
});
