// The keys of the site's translations: every text the site wraps in tr() and every text of the
// generated pages that js/i18n.js translatePage would have to translate, checked against each
// language file in lang/. test/i18n.test.js runs the check; by hand:
//
//   node tools/langKeys.mjs            per language file, the keys it lacks and the ones nothing uses
//   node tools/langKeys.mjs --write    rewrites each file in source order: translations kept,
//                                      missing keys added with an empty value, unused ones dropped
//
// The scanner reads the source as text, so it relies on two rules (README, Languages): the first
// argument of tr( is a literal, and every ${…} inside tr`…` is a simple expression (no backtick, no
// { or } inside). It reports any place that breaks them.

import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * The generated pages whose texts are keys this round: the home page and each car's gears/ and
 * setups/ pages. Not yet: the drivetrain/ pages, each car's changelog/ and the site's changelog/
 * (a later round). This is the one place that boundary is drawn.
 */
export const CAR_PAGES = Object.freeze(['gears', 'setups']);

/**
 * Texts of those pages that stay as they are in every language: names and signs, each exactly as
 * it stands on the page. Car names are not listed here: they come from data/index.json.
 */
export const KEEP = Object.freeze(['ACR', 'Car Lab', '·', '‹']);

const NOT_SCANNED = new Set(['node_modules']);

// --- the JavaScript side ---------------------------------------------------------------------

const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };

/** The value of a string or template literal's body, escapes resolved as JavaScript does. */
export function unescapeJs(body) {
  return body.replace(/\\(u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|\r\n|[\s\S])/g,
    (whole, what, cp, u4, x2) => {
      if (cp) return String.fromCodePoint(parseInt(cp, 16));
      if (u4 || x2) return String.fromCharCode(parseInt(u4 || x2, 16));
      if (what === '\n' || what === '\r\n' || what === '\r' || what === '\u2028' || what === '\u2029') return '';
      return ESCAPES[what] ?? what;
    });
}

const REGEX_AFTER = new Set([...'(,=:[!&|?{};+-*%<>~^', '', '...']);
const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete',
  'void', 'throw', 'yield', 'await']);

/**
 * The keys one source file uses, in order, and the places that break the wrapping rules.
 * -> { keys: [{ key, line }], problems: [string] }
 */
export function scanSource(src, file = '<source>') {
  const keys = [];
  const problems = [];
  const lineAt = at => src.slice(0, at).split('\n').length;
  let i = 0;

  // a quoted string starting at i -> its value; i moves past it
  const readString = () => {
    const q = src[i];
    let j = i + 1;
    while (j < src.length && src[j] !== q) j += src[j] === '\\' ? 2 : 1;
    const value = unescapeJs(src.slice(i + 1, j));
    i = j + 1;
    return value;
  };

  // a template starting at i (the backtick) -> its cooked pieces and the source of each ${…};
  // the code inside each ${…} is scanned like the rest
  const readTemplate = () => {
    const pieces = [];
    const exprs = [];
    let j = i + 1;
    let start = j;
    while (j < src.length && src[j] !== '`') {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === '$' && src[j + 1] === '{') {
        pieces.push(unescapeJs(src.slice(start, j)));
        i = j + 2;
        const from = i;
        code(true);
        exprs.push(src.slice(from, i - 1));
        j = i;
        start = j;
        continue;
      }
      j++;
    }
    pieces.push(unescapeJs(src.slice(start, j)));
    i = j + 1;
    return { pieces, exprs };
  };

  const skipRegex = () => {
    let j = i + 1;
    let cls = false;
    while (j < src.length && (src[j] !== '/' || cls) && src[j] !== '\n') {
      if (src[j] === '\\') j++;
      else if (src[j] === '[') cls = true;
      else if (src[j] === ']') cls = false;
      j++;
    }
    i = j + 1;
    while (/[a-z]/.test(src[i] ?? '')) i++;
  };

  const skipSpace = () => { while (i < src.length && /\s/.test(src[i])) i++; };

  // tr`…`: the key, with {0}, {1}… for the values; every ${…} has to be a simple expression
  const tagged = at => {
    const { pieces, exprs } = readTemplate();
    exprs.forEach((e, n) => {
      if (/[`{}]/.test(e)) {
        problems.push(`${file}:${lineAt(at)}: value ${n} of tr\`…\` is not a simple expression (no backtick, `
          + `{ or } inside \${…}; put it in a const first): \${${e}}`);
      }
    });
    keys.push({ key: pieces.reduce((all, p, n) => (n ? `${all}{${n - 1}}${p}` : p), ''), line: lineAt(at) });
  };

  // tr(…): the first argument has to be one literal, followed by , or )
  const call = at => {
    i++; // (
    skipSpace();
    const q = src[i];
    let key = null;
    if (q === "'" || q === '"') key = readString();
    else if (q === '`') {
      const { pieces, exprs } = readTemplate();
      if (!exprs.length) key = pieces[0];
    }
    if (key !== null) {
      skipSpace();
      if (src[i] !== ',' && src[i] !== ')') key = null;
    }
    if (key === null) {
      problems.push(`${file}:${lineAt(at)}: the first argument of tr( is not a literal`);
      return;
    }
    keys.push({ key, line: lineAt(at) });
  };

  // scans code from i; with `inner`, up to and past the } that closes a ${…}
  function code(inner) {
    let depth = 0;
    let last = '';      // the last significant token, as far as telling a regex from a division needs
    let word = '';      // the last word, when the last token was one
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '/' && src[i + 1] === '/') { const n = src.indexOf('\n', i); i = n < 0 ? src.length : n; continue; }
      if (c === '/' && src[i + 1] === '*') { const n = src.indexOf('*/', i + 2); i = n < 0 ? src.length : n + 2; continue; }
      if (c === "'" || c === '"') { readString(); last = 'str'; word = ''; continue; }
      if (c === '`') { readTemplate(); last = 'str'; word = ''; continue; }
      if (c === '/') {
        if (REGEX_AFTER.has(last) || REGEX_WORDS.has(word)) { skipRegex(); last = 're'; }
        else { i++; last = '/'; }
        word = '';
        continue;
      }
      if (c === '.' && src.startsWith('...', i)) { i += 3; last = '...'; word = ''; continue; }
      if (/[A-Za-z_$]/.test(c)) {
        const at = i;
        while (i < src.length && /[\w$]/.test(src[i])) i++;
        const name = src.slice(at, i);
        if (name === 'tr' && last !== '.' && word !== 'function') {
          skipSpace();
          if (src[i] === '`') { tagged(at); last = 'str'; word = ''; continue; }
          if (src[i] === '(') { call(at); last = '('; word = ''; continue; }
        }
        last = 'word';
        word = name;
        continue;
      }
      if (/[0-9]/.test(c)) { while (i < src.length && /[\w.]/.test(src[i])) i++; last = 'num'; word = ''; continue; }
      if (c === '{') depth++;
      if (c === '}') {
        if (inner && depth === 0) { i++; return; }
        depth--;
      }
      last = c;
      word = '';
      i++;
    }
  }

  code(false);
  return { keys, problems };
}

/** Every .js file under js/, in path order. */
export function jsFiles(root = ROOT) {
  const out = [];
  const walk = dir => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (NOT_SCANNED.has(e.name)) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) out.push(p);
    }
  };
  walk(join(root, 'js'));
  const rel = p => relative(root, p).split('\\').join('/');
  return out.sort((a, b) => (rel(a) < rel(b) ? -1 : 1));
}

// --- the generated pages ---------------------------------------------------------------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = s => s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e] ?? whole;
});
const ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'alt'];

/**
 * The texts of one page that translatePage would have to translate, in page order: <title>, the
 * description, then every text node and every title/aria-label/placeholder/alt under <body>,
 * trimmed, with the page's <h1> text replaced by {0} (the <h1> itself is a key unless it is in
 * `keep`), and without the texts in `keep`.
 */
export function pageTexts(html, keep = new Set(KEEP)) {
  const out = [];
  const h1 = decode((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? '').replace(/<[^>]*>/g, '')).trim();
  const add = raw => {
    const text = decode(raw).trim();
    if (!text || keep.has(text)) return;
    if (h1 && text !== h1 && text.includes(h1)) {
      const key = text.split(h1).join('{0}');
      if (!keep.has(key)) out.push(key);
    } else out.push(text);
  };
  const title = html.match(/<title>([\s\S]*?)<\/title>/);
  if (title) add(title[1]);
  const description = html.match(/<meta name="description" content="([^"]*)"/);
  if (description) add(description[1]);
  const start = html.indexOf('<body');
  const end = html.lastIndexOf('</body>');
  const body = html.slice(start, end < 0 ? html.length : end)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  for (const [token] of body.slice(body.indexOf('>') + 1).matchAll(/<[^>]*>|[^<]+/g)) {
    if (token[0] !== '<') { add(token); continue; }
    for (const name of ATTRIBUTES) {
      const m = token.match(new RegExp(`\\s${name}="([^"]*)"`));
      if (m) add(m[1]);
    }
  }
  return out;
}

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

/** The pages CAR_PAGES and the home page name, as paths under `root`, the cars in data/index.json order. */
export function pageFiles(root = ROOT) {
  const cars = readJson(join(root, 'data', 'index.json')).cars;
  return ['index.html', ...cars.flatMap(c => CAR_PAGES.map(p => `${c.slug}/${p}/index.html`))]
    .filter(p => existsSync(join(root, p)));
}

/** KEEP and every car's name: the page texts that are never keys. */
export function keptTexts(root = ROOT) {
  return new Set([...KEEP, ...readJson(join(root, 'data', 'index.json')).cars.map(c => c.name)]);
}

// --- the whole site --------------------------------------------------------------------------

/** Every key the site uses, each once, in source order: the pages first, then js/ by path. */
export function usedKeys(root = ROOT) {
  const keep = keptTexts(root);
  const all = [
    ...pageFiles(root).flatMap(p => pageTexts(readFileSync(join(root, p), 'utf8'), keep)),
    ...jsFiles(root).flatMap(f => scanSource(readFileSync(f, 'utf8'), f).keys.map(k => k.key)),
  ];
  return [...new Set(all)];
}

/** Every place in js/ that breaks the wrapping rules, as "file:line: what". */
export function sourceProblems(root = ROOT) {
  return jsFiles(root).flatMap(f =>
    scanSource(readFileSync(f, 'utf8'), relative(root, f).split('\\').join('/')).problems);
}

/** The language files: lang/*.json, by name. */
export function langFiles(root = ROOT) {
  const dir = join(root, 'lang');
  return existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => join(dir, f)) : [];
}

const placeholders = s => [...new Set(s.match(/\{\d+\}/g) ?? [])].sort().join(' ');
const markers = s => (s.match(/<\/?a>/g) ?? []).join('');

/**
 * What is wrong with one language file (`entries`: English -> translation) against `used`:
 * { missing, unused, empty, placeholders, markers }, each a list of keys.
 */
export function checkEntries(entries, used) {
  const keys = Object.keys(entries);
  const usedSet = new Set(used);
  const filled = keys.filter(k => typeof entries[k] === 'string' && entries[k].trim() !== '');
  return {
    missing: used.filter(k => !Object.hasOwn(entries, k)),
    unused: keys.filter(k => !usedSet.has(k)),
    empty: keys.filter(k => !filled.includes(k)),
    placeholders: filled.filter(k => placeholders(k) !== placeholders(entries[k])),
    markers: filled.filter(k => markers(k) !== markers(entries[k])),
  };
}

/** A language file's text: `used` in order, the translations in `entries` kept, missing ones
 *  empty. UTF-8 as itself (no \u escapes), LF, 2-space indent, final newline. */
export function formatEntries(entries, used) {
  const out = Object.fromEntries(used.map(k => [k, typeof entries[k] === 'string' ? entries[k] : '']));
  return JSON.stringify(out, null, 2) + '\n';
}

function main(argv) {
  const write = argv.includes('--write');
  const used = usedKeys();
  let bad = 0;
  for (const p of sourceProblems()) { console.log(p); bad++; }
  for (const file of langFiles()) {
    const name = relative(ROOT, file).split('\\').join('/');
    const text = readFileSync(file, 'utf8');
    const entries = JSON.parse(text);
    const r = checkEntries(entries, used);
    console.log(`${name}: ${Object.keys(entries).length} keys, ${r.missing.length} missing, `
      + `${r.unused.length} unused, ${r.empty.length} empty`);
    for (const k of r.missing) console.log(`  missing: ${k}`);
    for (const k of r.unused) console.log(`  unused:  ${k}`);
    for (const k of r.empty) console.log(`  empty:   ${k}`);
    bad += r.missing.length + r.unused.length + r.empty.length;
    if (write) {
      const next = formatEntries(entries, used);
      if (next !== text) {
        writeFileSync(file, next, 'utf8');
        console.log(`  written: ${name}`);
      }
    }
  }
  return bad && !write ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
