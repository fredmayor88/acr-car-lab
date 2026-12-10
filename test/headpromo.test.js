import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHeadPromo, showHeadPromo } from '../js/headpromo.js';
import { PROMO } from '../js/footer.js';
import { parts } from '../js/i18n.js';
import { _queue, resetTracking } from '../js/tracking.js';

// a small fake document: a brand row that holds children in order, as showHeadPromo uses it
function fakeDoc({ row = true, theme = true } = {}) {
  const doc = {};
  const make = tag => {
    const e = { tag, children: [], className: '', attrs: {}, handlers: {} };
    e.setAttribute = (k, v) => { e.attrs[k] = v; };
    e.append = (...c) => { e.children.push(...c); };
    e.addEventListener = (t, fn) => { e.handlers[t] = fn; };
    e.before = o => { const i = e.parent.children.indexOf(e); e.parent.children.splice(i, 0, o); o.parent = e.parent; };
    return e;
  };
  doc.createElement = make;
  const brand = make('a'); brand.className = 'brand';
  const button = make('button'); button.className = 'theme';
  const rowEl = make('div'); rowEl.className = 'brandrow';
  rowEl.children.push(brand);
  if (theme) rowEl.children.push(button);
  for (const c of rowEl.children) c.parent = rowEl;
  rowEl.querySelector = sel => rowEl.children.find(c => c.className === sel.slice(1)) ?? null;
  doc.querySelector = sel => (sel === '.brandrow' && row ? rowEl : null);
  doc.rowEl = rowEl; doc.button = button;
  return doc;
}
const text = e => e.children.map(c => (typeof c === 'string' ? c : text(c))).join('') + (e.textContent ?? '');

test('the head line is the promo sentence with one link to the channel', () => {
  const p = buildHeadPromo(fakeDoc(), () => {});
  assert.equal(p.tag, 'p');
  assert.equal(p.className, 'headpromo');
  assert.equal(text(p), 'If this tool helps you, subscribing to my YouTube channel helps me a lot.');
  const links = p.children.filter(c => typeof c !== 'string');
  assert.equal(links.length, 1);
  assert.equal(links[0].tag, 'a');
  assert.equal(links[0].href, PROMO.href);
  assert.equal(links[0].textContent, parts(PROMO.text)[1]);
});

test('a click on the link counts click-youtube-top once', () => {
  const counted = [];
  const p = buildHeadPromo(fakeDoc(), n => counted.push(n));
  p.children.find(c => typeof c !== 'string').handlers.click();
  assert.deepEqual(counted, ['click-youtube-top']);
});

test('the default counter is the tracking module, once per page', () => {
  resetTracking();
  const p = buildHeadPromo(fakeDoc());
  const a = p.children.find(c => typeof c !== 'string');
  a.handlers.click(); a.handlers.click();
  assert.deepEqual(_queue().map(e => e.path), ['click-youtube-top']);
});

test('showHeadPromo puts the line directly before the theme button, and a second call adds nothing', () => {
  const doc = fakeDoc();
  const p = showHeadPromo(doc, () => {});
  const kids = doc.rowEl.children;
  assert.equal(kids.indexOf(p), kids.indexOf(doc.button) - 1);
  assert.equal(kids[kids.length - 1], doc.button);
  showHeadPromo(doc, () => {});
  assert.equal(kids.filter(c => c.className === 'headpromo').length, 1);
  assert.equal(kids.length, 3);
});

test('a page with no brand row or no theme button gets nothing and no error', () => {
  assert.doesNotThrow(() => showHeadPromo(fakeDoc({ row: false })));
  const noButton = fakeDoc({ theme: false });
  assert.doesNotThrow(() => showHeadPromo(noButton));
  assert.equal(noButton.rowEl.children.length, 1);
  assert.equal(showHeadPromo(null), null);
});

// every kind of page reaches the module through its imports
const root = dirname(fileURLToPath(import.meta.url)) + '/..';
function reaches(entry, target, seen = new Set()) {
  const file = resolve(entry);
  if (file === resolve(target)) return true;
  if (seen.has(file)) return false;
  seen.add(file);
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(/(?:^|\n)\s*import\s+(?:[^'";]*?\s+from\s+)?'(\.[^']+)'/g)) {
    if (reaches(resolve(dirname(file), m[1]), target, seen)) return true;
  }
  return false;
}

test('each page kind reaches js/headpromo.js: home, gears, drivetrain and changelogs, Setups', () => {
  const target = `${root}/js/headpromo.js`;
  for (const entry of ['js/theme.js', 'js/app.js', 'js/drivetrain.js', 'js/setups/page.js']) {
    assert.ok(reaches(`${root}/${entry}`, target), entry);
  }
  // the home page reaches it through its one entry module, js/home.js (drive round 114)
  assert.ok(reaches(`${root}/js/home.js`, target), 'js/home.js');
  const home = readFileSync(`${root}/index.html`, 'utf8');
  assert.match(home, /<script type="module" src="js\/home\.js"><\/script>/);
});

test('reaches() follows an import clause that spans several lines', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reach-'));
  writeFileSync(`${dir}/a.js`, "import {\n  one,\n  two,\n} from './b.js';\n");
  writeFileSync(`${dir}/b.js`, 'export const one = 1, two = 2;\n');
  writeFileSync(`${dir}/c.js`, 'export const c = 3;\n');
  assert.ok(reaches(`${dir}/a.js`, `${dir}/b.js`));
  assert.ok(!reaches(`${dir}/a.js`, `${dir}/c.js`));
});

test('theme.js, which every page loads, shows the line at load', () => {
  const src = readFileSync(`${root}/js/theme.js`, 'utf8');
  assert.match(src, /import \{ showHeadPromo \} from '\.\/headpromo\.js';/);
  assert.match(src, /if \(typeof document !== 'undefined'\) \{[^]*showHeadPromo\(document\);/);
});

test('the css sets the line like the footer promo, in the brand row before the toggle', () => {
  const css = readFileSync(`${root}/app.css`, 'utf8');
  assert.match(css, /\.headpromo\{[^}]*font-size:12px;[^}]*color:var\(--muted-text\)/);
  assert.match(css, /\.headpromo a\{[^}]*color:var\(--link-text\);[^}]*text-decoration:underline/);
  assert.match(css, /\.headpromo\{[^}]*margin:0 0 0 auto/);
});
