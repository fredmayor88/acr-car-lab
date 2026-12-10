// Every page of the site loads exactly one entry module: at most one <script type="module">.
//
// Why: js/i18n.js loads the language with a top-level await, and every module of the site imports it. In WebKit
// (Safari, and every browser on an iPhone), when several module scripts of one page import the same module with a
// top-level await, only the first runs to its end; the others stop at that import without an error, so whatever they
// set up never comes (on the home page, which had three, the footer's language switcher). A page that needs several
// modules gets one entry module that imports them (the home page's js/home.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const NOT_SITE = new Set(['node_modules', 'test', 'tools', 'research', 'docs']);

/** Every index.html of the site, as paths from the root with forward slashes, in path order. */
function pages() {
  const out = [];
  const walk = dir => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || NOT_SITE.has(e.name)) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === 'index.html') out.push(relative(ROOT, p).split(sep).join('/'));
    }
  };
  walk(ROOT);
  return out.sort();
}

const modules = html => [...html.matchAll(/<script\b[^>]*\btype=["']?module\b[^>]*>/gi)].map(m => m[0]);

test('every page of the site has at most one <script type="module">: one entry module per page (WebKit runs only the first of several that share a module with a top-level await)', () => {
  const all = pages();
  // the walk finds the site: the home page, the site's changelog and each car's pages
  const cars = JSON.parse(readFileSync(join(ROOT, 'data', 'index.json'), 'utf8')).cars.map(c => c.slug);
  assert.equal(cars.length, 20);
  for (const p of ['index.html', 'changelog/index.html', ...cars.flatMap(s => [`${s}/gears/index.html`, `${s}/setups/index.html`, `${s}/changelog/index.html`])]) {
    assert.ok(all.includes(p), `${p} found`);
  }
  const many = all.map(p => [p, modules(readFileSync(join(ROOT, p), 'utf8'))]).filter(([, m]) => m.length > 1);
  assert.deepEqual(many.map(([p, m]) => `${p}: ${m.length} module scripts`), []);
});

test('the home page\'s one module is js/home.js, which imports theme.js, sitefooter.js and news.js and nothing else', () => {
  assert.deepEqual(modules(readFileSync(join(ROOT, 'index.html'), 'utf8')), ['<script type="module" src="js/home.js">']);
  const src = readFileSync(join(ROOT, 'js', 'home.js'), 'utf8');
  assert.deepEqual([...src.matchAll(/^import\s+(?:[^'";]*?\s+from\s+)?'([^']+)';?$/gm)].map(m => m[1]),
    ['./theme.js', './sitefooter.js', './news.js']);
  assert.doesNotMatch(src.replace(/^\/\/.*$/gm, '').replace(/^import [^\n]*$/gm, ''), /\S/, 'nothing but the three imports');
});

test('the module counter reads the forms a page could use', () => {
  assert.equal(modules('<script type="module" src="a.js"></script><script src="b.js"></script>').length, 1);
  assert.equal(modules("<script src='a.js' type='module'></script>\n<SCRIPT TYPE=module>import './b.js'</SCRIPT>").length, 2);
});
