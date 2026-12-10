import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ISSUES, SITE_CHANGELOG, PROMO, dataLine } from '../js/footer.js';
import { parts } from '../js/i18n.js';

test('the data line names the game version and the build date', () => {
  assert.equal(dataLine({ game_version: '0.6', generated: '2026-09-12' }),
               'Read from the ACR 0.6 game files. Generated 2026-09-12.');
});

test('a missing version or date drops that part and never prints undefined', () => {
  assert.equal(dataLine({ generated: '2026-09-12' }),
               'Read from the ACR game files. Generated 2026-09-12.');
  assert.equal(dataLine({ game_version: '0.6' }), 'Read from the ACR 0.6 game files.');
  assert.equal(dataLine({}), 'Read from the ACR game files.');
  assert.equal(dataLine(undefined), 'Read from the ACR game files.');
  assert.equal(dataLine({ game_version: null, generated: '' }), 'Read from the ACR game files.');
});

test('the promo line is the approved copy, linking the channel by its id', () => {
  // one sentence, one key: the linked words marked inside it
  assert.equal(PROMO.text,
    'If this tool helps you, <a>subscribing to my YouTube channel</a> helps me a lot.');
  assert.equal(parts(PROMO.text).join(''),
    'If this tool helps you, subscribing to my YouTube channel helps me a lot.');
  assert.equal(parts(PROMO.text)[1], 'subscribing to my YouTube channel');
  assert.equal(PROMO.href, 'https://www.youtube.com/channel/UCW7Z1cTgb_oHxie7mMS-EnQ');
});

test('every static page holds the footer element, the setups page and the changelogs included', async () => {
  const { readdirSync, existsSync } = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const slugs = readdirSync(root).filter(d => existsSync(new URL(`data/${d}.json`, root)));
  const pages = ['index.html', 'changelog/index.html', ...slugs.flatMap(s =>
    ['drivetrain', 'changelog', 'setups'].map(p => `${s}/${p}/index.html`))]
    .filter(p => existsSync(new URL(p, root)));
  for (const p of pages) {
    const html = readFileSync(new URL(p, root), 'utf8');
    assert.equal(html.match(/<site-footer><\/site-footer>/g)?.length, 1, p);
    // the copy lives in footer.js only, never in a page
    assert.doesNotMatch(html, /class="promo"|acr-setup-engineer/, p);
  }
});

test('the issues link follows the promo line on the same line, with a plain separator', () => {
  assert.equal(ISSUES.before, ' · ');
  assert.equal(ISSUES.link, 'Issues and feedback');
  assert.equal(ISSUES.href, 'https://github.com/fredmayor88/acr-car-lab/issues');
});

test('the site changelog closes the line after the same separator', () => {
  assert.equal(SITE_CHANGELOG.before, ' · ');
  assert.equal(SITE_CHANGELOG.link, 'Changelog');
});

test('the footer element tracks its three links, and opens none in a new tab', () => {
  // sitefooter.js builds the line in the DOM, so this checks the wiring in its source
  const src = readFileSync(new URL('../js/sitefooter.js', import.meta.url), 'utf8');
  for (const ev of ['click-youtube', 'click-issues', 'click-site-changelog']) {
    assert.match(src, new RegExp(`'${ev}'`), ev);
  }
  assert.doesNotMatch(src, /target/);
});

test('every entry module defines the footer element', () => {
  // drive round 114: the home page's entry module is js/home.js
  for (const m of ['app.js', 'drivetrain.js', 'setups/page.js', 'home.js']) {
    const src = readFileSync(new URL(`../js/${m}`, import.meta.url), 'utf8');
    assert.match(src, /import '\.\.?\/sitefooter\.js';/, m);
  }
  const picker = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(picker, /<script type="module" src="js\/home\.js"><\/script>/);
});

test('car pages track rev ceiling edits as edit-rev-ceiling, with named step buttons', async () => {
  const src = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(src, /'edit-rev-ceiling'/);
  // the step buttons are named by rpmControlNames, each name a whole key: "Lower rev ceiling by
  // 100 rpm" and "Raise …"
  assert.match(src, /id, \.\.\.rpmControlNames\('ceil'\), event: 'edit-rev-ceiling',/);
  assert.match(src, /const minus = button\(-1, lower, '−'\);/);
  assert.match(src, /const plus = button\(1, raise, '\+'\);/);
  const { rpmControlNames } = await import('../js/state.js');
  assert.deepEqual(rpmControlNames('ceil'), { label: 'Rev ceiling', lower: 'Lower rev ceiling by 100 rpm',
    raise: 'Raise rev ceiling by 100 rpm' });
  assert.deepEqual(rpmControlNames('floor'), { label: 'Rev floor', lower: 'Lower rev floor by 100 rpm',
    raise: 'Raise rev floor by 100 rpm' });
});

test('car pages send no car-<slug> event on load: GoatCounter already counts the page view', () => {
  const src = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /track\(\s*['"`]car-/);
});

test('the rev limit note says where the limit came from, then how to change it', async () => {
  const { revLimitNote } = await import('../js/footer.js');
  assert.equal(revLimitNote('measured'),
    'Measured in game with telemetry. If your limiter differs, edit it here.');
  assert.equal(revLimitNote('estimated'),
    'Estimated from the game files, not yet measured. If your limiter differs, edit it here.');
  assert.equal(revLimitNote('measured-stale'),
    'Measured on an earlier game version. If your limiter differs, edit it here.');
  assert.equal(revLimitNote(undefined), 'If your limiter differs, edit it here.');
});

test('the factor note names the cars it was fitted on, from the index', async () => {
  const { factorNote } = await import('../js/footer.js');
  const { readFileSync } = await import('node:fs');
  const index = JSON.parse(readFileSync(new URL('../data/index.json', import.meta.url), 'utf8'));
  assert.equal(factorNote(index),
    'A loaded tyre rolls on a smaller radius than the stored one. This factor was fitted against '
    + 'measured in-game top speeds on eight cars (Stratos, 306 Maxi, Xsara WRC, 037, 206 WRC, '
    + 'Delta Integrale, Impreza, GTA Junior), and is applied to every car and surface. Edit it and '
    + 'every chart redraws.');
  assert.equal(factorNote({ fit: { runs: 2, cars: ['A', 'B'] } }).includes('on two cars (A, B),'), true);
  assert.equal(factorNote({}), 'A loaded tyre rolls on a smaller radius than the stored one. This '
    + 'factor was fitted against measured in-game top speeds, and is applied to every car and '
    + 'surface. Edit it and every chart redraws.');
  assert.equal(factorNote(undefined), factorNote({}));
});

test('the index fit is the cars of the speed runs in calibration.json, in order', async (t) => {
  const { readFileSync, existsSync } = await import('node:fs');
  const cal = new URL('../../acr-setup-engineer/tools/gearing-charts/calibration.json', import.meta.url);
  if (!existsSync(cal)) { t.skip('no ../acr-setup-engineer checkout next to this repo'); return; }
  const runs = JSON.parse(readFileSync(cal, 'utf8')).speed_runs;
  const { fit } = JSON.parse(readFileSync(new URL('../data/index.json', import.meta.url), 'utf8'));
  assert.equal(fit.runs, runs.length);
  assert.equal(fit.cars.length, new Set(runs.map(r => r.car)).size);
});

test('the README states the fit the index carries', async () => {
  const { readFileSync } = await import('node:fs');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  const { fit } = JSON.parse(readFileSync(new URL('../data/index.json', import.meta.url), 'utf8'));
  const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  assert.ok(readme.includes(`on ${fit.runs} runs across ${words[fit.cars.length]} cars`));
  for (const stale of words.filter((_, i) => i !== fit.cars.length)) {
    assert.doesNotMatch(readme, new RegExp(`across ${stale} cars|on ${stale} cars`));
  }
});
