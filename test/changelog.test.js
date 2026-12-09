import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { CHANGELOG, SITE_CHANGELOG, changelogLine } from '../js/footer.js';
import { _useTable, parts } from '../js/i18n.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const index = JSON.parse(read('data/index.json'));
const log = JSON.parse(read('car-changelogs.json'));
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

test('every car has a changelog entry list and a changelog page that says what it holds', () => {
  for (const { slug, name } of index.cars) {
    assert.ok(Array.isArray(log[slug]), slug);
    const path = `${slug}/changelog/index.html`;
    assert.ok(existsSync(new URL('../' + path, import.meta.url)), path);
    const page = read(path);
    assert.ok(page.includes(`<h1>${esc(name)} — changelog</h1>`), slug);
    assert.ok(page.includes('<meta name="robots" content="noindex">'), slug);
    assert.ok(page.includes('href="../gears/"'), slug);
    for (const entry of log[slug]) {
      assert.ok(page.includes(`ACR ${entry.version}`), `${slug} ${entry.version}`);
      for (const change of entry.changes) assert.ok(page.includes(`<li>${esc(change)}</li>`), change);
      if (!entry.changes.length) assert.ok(page.includes('<p>No changes.</p>'), slug);
    }
  }
});

test('the log is newest first, one entry per version', () => {
  for (const [slug, entries] of Object.entries(log)) {
    const versions = entries.map(e => e.version);
    assert.equal(new Set(versions).size, versions.length, slug);
    const sorted = [...versions].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    assert.deepEqual(versions, sorted, slug);
  }
});

test("the gears page links the car's own changelog above the footer, by the car's name", () => {
  assert.equal(CHANGELOG.href, '../changelog/');
  // one sentence, one key: the linked words marked inside it, the name put in
  const [before, link, after] = parts(CHANGELOG.text('Lancia Delta S4 1986'));
  assert.equal(before, '');
  assert.equal(link, 'Lancia Delta S4 1986 changelog');
  assert.match(after, /this car/);
  const src = read('js/app.js');
  assert.match(src, /root\.appendChild\(changelogLine\(car\.name, h, \(\) => track\('click-changelog'\)\)\);/);
  // not on the footer's promo line, which is about the whole site
  assert.ok(src.indexOf('changelogLine(car.name') < src.indexOf('buildFooter();'));
  assert.doesNotMatch(src.slice(src.indexOf('function buildFooter')), /[^_]CHANGELOG\./);
});

// A stand-in for app.js's element maker h: an element is a plain object, a text is { text }.
const standInH = (tag, attrs = {}, ...kids) =>
  ({ tag, attrs, kids: kids.map(k => (typeof k === 'string' ? { text: k } : k)) });

test("the car's changelog line: the sentence's marked words are the link, the rest around it, wherever a language puts it", () => {
  const onclick = () => {};
  const line = changelogLine('Lancia Delta S4 1986', standInH, onclick);
  assert.deepEqual([line.tag, line.attrs.class, line.kids.length], ['p', 'carlog', 3]);
  const [before, link, after] = line.kids;
  assert.equal(before.text, '');
  assert.deepEqual([link.tag, link.attrs.href, link.attrs.onclick, link.kids],
    ['a', '../changelog/', onclick, [{ text: 'Lancia Delta S4 1986 changelog' }]]);
  assert.equal(after.text, ': what changed in this car’s data with each game release.');
  // a language that puts the link in the middle of its sentence
  _useTable('xx', { '<a>{0} changelog</a>: what changed in this car’s data with each game release.':
    'Voir <a>le journal de {0}</a> pour les changements.' });
  try {
    const [b, a, c] = changelogLine('Audi', standInH, onclick).kids;
    assert.deepEqual([b.text, a.kids[0].text, c.text], ['Voir ', 'le journal de Audi', ' pour les changements.']);
  } finally {
    _useTable(null);
  }
});

test('the sitemap leaves the changelog pages out', () => {
  assert.ok(!read('sitemap.xml').includes('/changelog/'));
});

test('the site changelog: one hand-written page, linked from the footer of every page', () => {
  const page = read('changelog/index.html');
  assert.ok(page.includes('<h1>Changelog</h1>'));
  assert.ok(page.includes('<meta name="robots" content="noindex">'));
  // the cars it names as new exist, under their own names
  for (const [, slug, name] of page.matchAll(/<a href="\.\.\/([a-z0-9-]+)\/gears\/">([^<]+)<\/a>/g)) {
    const car = index.cars.find(c => c.slug === slug);
    assert.ok(car, slug);
    assert.equal(esc(car.name), name);
  }
  // every page's <site-footer> links it, found from sitefooter.js's own URL (js/ -> ../changelog/)
  assert.ok(read('index.html').includes('<site-footer></site-footer>'));
  assert.match(read('js/sitefooter.js'), /new URL\('\.\.\/changelog\/', import\.meta\.url\)/);
  assert.equal(SITE_CHANGELOG.link, 'Changelog');
});

test('the Delta S4 renamed from 1985 to 1986: the old pages forward to the new, hash kept', () => {
  for (const [page, target] of [['lancia-delta-s4-1985/index.html', '../lancia-delta-s4-1986/gears/'],
    ['lancia-delta-s4-1985/gears/index.html', '../../lancia-delta-s4-1986/gears/'],
    ['lancia-delta-s4-1985/changelog/index.html', '../../lancia-delta-s4-1986/changelog/']]) {
    const html = read(page);
    assert.ok(html.includes(`location.replace('${target}'+location.search+location.hash)`), page);
    assert.ok(html.includes(`<link rel="canonical" href="${target}">`), page);
  }
  assert.ok(!existsSync(new URL('../data/lancia-delta-s4-1985.json', import.meta.url)));
  assert.ok(index.cars.some(c => c.slug === 'lancia-delta-s4-1986' && c.name === 'Lancia Delta S4 1986'));
});
