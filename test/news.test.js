import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NEWS, SEEN_KEY, SETUPS_KEYS, buildBar, isShownOn, markSeen, pageKind, setupsHref, shouldShow } from '../js/news.js';
import { _queue, resetTracking } from '../js/tracking.js';

const store = (items = {}) => ({
  getItem: k => (k in items ? items[k] : null),
  setItem: (k, v) => { items[k] = v; },
  items,
});
const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };

test('the bar shows when nothing is stored, and never once seen', () => {
  assert.equal(shouldShow(store()), true);
  assert.equal(shouldShow(store({ [SEEN_KEY]: 'seen' })), false);
});

test('a browser holding any Setups page key never sees the bar', () => {
  assert.deepEqual(SETUPS_KEYS, ['acr-car-lab-companion', 'acr-car-lab-pushhelp', 'acr-car-lab-setlist']);
  for (const k of SETUPS_KEYS) assert.equal(shouldShow(store({ [k]: 'x' })), false, k);
});

test('blocked storage shows the bar and throws nothing', () => {
  assert.equal(shouldShow(blocked), true);
  assert.doesNotThrow(() => markSeen(blocked));
  assert.doesNotThrow(() => markSeen(null));
});

test('markSeen sets the one key', () => {
  const s = store();
  markSeen(s);
  assert.equal(SEEN_KEY, 'acr-car-lab-news-setups');
  assert.deepEqual(s.items, { 'acr-car-lab-news-setups': 'seen' });
});

const PATHS = {
  '/': ['home', null, true],
  '/index.html': ['home', null, true],
  '/changelog/': ['site', null, true],
  '/lancia-stratos/gears/': ['car', '../setups/', true],
  '/lancia-stratos/changelog/': ['car', '../setups/', true],
  '/lancia-stratos/drivetrain/': ['car', '../setups/', true],
  '/lancia-stratos/setups/': ['setups', null, false],
};

test('the link target and the page kind follow the address, at the root', () => {
  for (const [p, [kind, href, shown]] of Object.entries(PATHS)) {
    assert.equal(pageKind(p), kind, p);
    assert.equal(setupsHref(p), href, p);
    assert.equal(isShownOn(p), shown, p);
  }
});

test('the same under a first folder, counted from the site root', () => {
  const root = '/acr-car-lab-preview/';
  for (const [p, [kind, href, shown]] of Object.entries(PATHS)) {
    const q = root + p.slice(1);
    assert.equal(pageKind(q, root), kind, q);
    assert.equal(setupsHref(q, root), href, q);
    assert.equal(isShownOn(q, root), shown, q);
  }
  assert.equal(pageKind('/acr-car-lab-preview/', root), 'home');
});

// a small fake document: just what buildBar uses
function fakeDoc() {
  const make = tag => {
    const e = { tag, children: [], attrs: {}, handlers: {}, removed: false };
    e.setAttribute = (k, v) => { e.attrs[k] = v; };
    e.append = (...c) => { e.children.push(...c); };
    e.addEventListener = (t, fn) => { e.handlers[t] = fn; };
    e.remove = () => { e.removed = true; };
    return e;
  };
  return { createElement: make };
}
const flat = e => [e, ...(e.children ?? []).flatMap(c => (typeof c === 'string' ? [] : flat(c)))];

test('the bar on a car page: exact text, then the link, then the close button', () => {
  const bar = buildBar(fakeDoc(), '../setups/', store(), () => {});
  assert.equal(bar.tag, 'aside');
  assert.equal(bar.attrs['aria-label'], 'News');
  const els = flat(bar);
  const text = els.find(e => e.className === 'newstext');
  const a = els.find(e => e.tag === 'a');
  const x = els.find(e => e.tag === 'button');
  assert.equal(text.textContent,
    'New: every car now has a Setups tab. See the suspension in 3D, edit your setups and replay a drive.');
  assert.equal(a.textContent, 'Open Setups');
  assert.equal(a.href, '../setups/');
  assert.equal(x.type, 'button');
  assert.equal(x.attrs['aria-label'], 'Close');
  assert.equal(x.textContent, '✕');
  assert.ok(els.indexOf(text) < els.indexOf(a) && els.indexOf(a) < els.indexOf(x));
});

test('the bar on the home page has no link, only the text and the button', () => {
  const els = flat(buildBar(fakeDoc(), null, store(), () => {}));
  assert.equal(els.some(e => e.tag === 'a'), false);
  assert.equal(els.filter(e => e.tag === 'button').length, 1);
});

test('the close button removes the bar, marks it seen and counts news-setups-close', () => {
  const s = store(), counted = [];
  const bar = buildBar(fakeDoc(), '../setups/', s, n => counted.push(n));
  flat(bar).find(e => e.tag === 'button').handlers.click();
  assert.equal(bar.removed, true);
  assert.equal(s.items[SEEN_KEY], 'seen');
  assert.deepEqual(counted, ['news-setups-close']);
});

test('the link marks it seen, counts news-setups-open and does not prevent the click', () => {
  const s = store(), counted = [];
  const bar = buildBar(fakeDoc(), '../setups/', s, n => counted.push(n));
  let prevented = false;
  flat(bar).find(e => e.tag === 'a').handlers.click({ preventDefault: () => { prevented = true; } });
  assert.equal(s.items[SEEN_KEY], 'seen');
  assert.deepEqual(counted, ['news-setups-open']);
  assert.equal(prevented, false);
});

test('with blocked storage the close still removes the bar and nothing throws', () => {
  const bar = buildBar(fakeDoc(), null, blocked, () => {});
  assert.doesNotThrow(() => flat(bar).find(e => e.tag === 'button').handlers.click());
  assert.equal(bar.removed, true);
});

test('the default counter is the tracking module, once per page', () => {
  resetTracking();
  const bar = buildBar(fakeDoc(), '../setups/', store());
  flat(bar).find(e => e.tag === 'button').handlers.click();
  assert.deepEqual(_queue().map(e => e.path), ['news-setups-close']);
  resetTracking();
});

test('the copy is the approved wording', () => {
  assert.equal(NEWS.text,
    'New: every car now has a Setups tab. See the suspension in 3D, edit your setups and replay a drive.');
  assert.equal(NEWS.link, 'Open Setups');
  assert.equal(NEWS.close, 'Close');
});

test('wiring: the gears, changelog and drivetrain modules import it; the Setups page only marks it seen', () => {
  const read = f => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
  assert.match(read('app.js'), /import '\.\/news\.js';/);
  assert.match(read('drivetrain.js'), /import '\.\/news\.js';/);
  const page = read('setups/page.js');
  assert.match(page, /import \{ markSeen as markNewsSeen \} from '\.\.\/news\.js';/);
  assert.equal(page.match(/markNewsSeen\(\)/g).length, 1);
  const home = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(home, /<script type="module" src="js\/news\.js"><\/script>/);
});
