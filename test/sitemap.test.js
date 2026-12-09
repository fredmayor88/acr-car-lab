// The sitemap is the one file that can quietly fall behind the cars: a car added without its
// lines here is a page Google is never told about. These tests are that guard. They also hold
// the two exclusions in place, because each has a reason on the page itself: a <slug>/ redirect
// canonicals to gears/, and a drivetrain page is noindex.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { LANGS } from '../js/i18n.js';

const ROOT = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, ROOT), 'utf8');
const SITE = 'https://acr-car-lab.fredmayor.me/';
const slugs = readdirSync(ROOT).filter(d => existsSync(new URL(`data/${d}.json`, ROOT)));
const xml = read('sitemap.xml');
const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);

// Every page is listed once per language of LANGS, so a language added there without a rewritten
// sitemap fails here: English at the plain address, any other at the plain address plus ?lang=.
const CODES = LANGS.map(l => l.code);
const address = (page, code) => (code === 'en' ? page : `${page}?lang=${code}`);
const plain = loc => loc.replace(/\?lang=[a-z]+$/, '');
const pages = [...new Set(locs.map(plain))];
const blocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(m => m[1]);
const locOf = block => block.match(/<loc>([^<]+)<\/loc>/)[1];
const alternates = block => [...block.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"\/>/g)]
  .map(m => [m[1], m[2]]);

test('the sitemap lists the home page, then every car\'s gearing and Setups page, and nothing else', () => {
  assert.equal(slugs.length, 20);
  assert.deepEqual(pages,
    [SITE, ...slugs.flatMap(s => [`${SITE}${s}/gears/`, `${SITE}${s}/setups/`])]);
});

test('each page is listed once per language of LANGS, English first at the plain address', () => {
  assert.equal(CODES[0], 'en');
  assert.ok(CODES.length > 1, 'a language besides English');
  assert.deepEqual(locs, pages.flatMap(page => CODES.map(code => address(page, code))));
});

test('every entry holds one alternate per language in order, then x-default at the plain address', () => {
  assert.equal(blocks.length, locs.length);
  for (const block of blocks) {
    const loc = locOf(block);
    assert.equal(block.split('<loc>').length, 2, loc);
    assert.deepEqual(alternates(block),
      [...CODES.map(code => [code, address(plain(loc), code)]), ['x-default', plain(loc)]], loc);
    assert.equal(block.split('<xhtml:link').length - 1, CODES.length + 1, loc);
  }
});

test('the entries of one page hold the same alternates, and x-default is the plain address', () => {
  for (const page of pages) {
    const own = blocks.filter(b => plain(locOf(b)) === page).map(alternates);
    assert.equal(own.length, CODES.length, page);
    for (const links of own) assert.deepEqual(links, own[0], page);
    assert.deepEqual(own[0].filter(([code]) => code === 'x-default'), [['x-default', page]], page);
  }
});

test('the sitemap is well formed: one urlset with the xhtml namespace, every url closed, no bare &', () => {
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'));
  assert.ok(xml.endsWith('\n</urlset>\n'));
  assert.equal(xml.split('<urlset').length, 2);
  assert.equal(xml.split('<url>').length, xml.split('</url>').length);
  assert.equal(xml.split('<loc>').length, xml.split('</loc>').length);
  assert.doesNotMatch(xml, /&(?!amp;|lt;|gt;|quot;|apos;)/);
});

test('every URL in the sitemap is a directory that exists', () => {
  for (const loc of locs.map(plain)) {
    assert.ok(loc.endsWith('/'), loc);
    const p = `${loc.slice(SITE.length)}index.html`;
    assert.ok(existsSync(new URL(p, ROOT)), p);
  }
});

test('the redirect and drivetrain pages stay out, and stay unindexable', () => {
  for (const slug of slugs) {
    assert.ok(!pages.includes(`${SITE}${slug}/`), slug);
    assert.ok(!pages.includes(`${SITE}${slug}/drivetrain/`), slug);
    assert.match(read(`${slug}/index.html`), /<link rel="canonical" href="gears\/">/, slug);
    assert.match(read(`${slug}/drivetrain/index.html`),
      /<meta name="robots" content="noindex">/, slug);
  }
});

test('every page in the sitemap canonicals to itself', () => {
  // a gearing page takes ?pw=kW and a state hash, and a Setups page ?dev, so the same page has
  // many URLs; the canonical folds them into one, and points at the directory, not at index.html.
  // The served HTML says ./ in every language: js/i18n.js adds the ?lang= on a page opened with one.
  for (const loc of locs.map(plain)) {
    const p = `${loc.slice(SITE.length)}index.html`;
    assert.ok(read(p).includes('<link rel="canonical" href="./">'), p);
  }
});

test('robots.txt allows everything and names the sitemap at the same site', () => {
  const robots = read('robots.txt');
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.ok(robots.includes(`Sitemap: ${SITE}sitemap.xml`));
});

// Deleting this file un-verifies the Search Console property, and nothing about it looks
// load-bearing: it is 53 bytes of token at the site root with no link to it anywhere.
test('the Search Console verification file is still here, and still says its own name', () => {
  const name = 'google8024ca1d43961260.html';
  assert.ok(existsSync(new URL(name, ROOT)), name);
  assert.equal(read(name), `google-site-verification: ${name}`);
});

test('the README sends people to the same site the sitemap does', () => {
  assert.ok(read('README.md').includes(SITE));
});
