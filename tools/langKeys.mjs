// The keys of the site's translations: every text the site wraps in tr() and every text of the
// generated pages that js/i18n.js translatePage would have to translate, checked against each
// language file in lang/. test/i18n.test.js runs the check; by hand:
//
//   node tools/langKeys.mjs            per language file, the keys it lacks, the ones nothing uses
//                                      (with their translation) and any key written twice
//   node tools/langKeys.mjs --write    rewrites each file in source order: translations kept,
//                                      missing keys added with an empty value, unused ones dropped
//                                      (each dropped pair printed in full first)
//
// The scanner reads the source as text, so it relies on the rules in the README (Languages): the
// first argument of tr( is a literal, every ${…} inside tr`…` is a simple expression (no backtick,
// no { or } inside), and the name tr is only ever the imported function, called or used as a tag.
// It reports any place that breaks them. A plain count of tr( and tr` in each file's text checks
// that the scanner read every call (siteMismatches).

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

// a `(` after one of these words closes onto a statement, so a regex may follow its `)`
const STATEMENT_PARENS = new Set(['if', 'while', 'for', 'with']);

/**
 * The keys one source file uses, in order, the places that break the wrapping rules, `sites`: how
 * many calls tr( and tags tr` it read (each gave a key or a problem; siteMismatches compares that
 * number with a plain count of the text), and `literals`: every other string and template literal
 * of the code, a template as its pieces joined with {0}, {1}… as a key would be (the test for
 * forgotten texts reads them). -> { keys: [{ key, line }], problems: [string], sites,
 * literals: [{ text, line }] }
 */
export function scanSource(src, file = '<source>') {
  const keys = [];
  const problems = [];
  const literals = [];
  const joined = pieces => pieces.reduce((all, p, n) => (n ? `${all}{${n - 1}}${p}` : p), '');
  const lineAt = at => src.slice(0, at).split('\n').length;
  const problem = (at, what) => problems.push(`${file}:${lineAt(at)}: ${what}`);
  const parens = [];   // per open `(`: whether it follows if/while/for/with
  let sites = 0;
  let i = 0;

  // a quoted string starting at i -> its value; i moves past it. A string ends at its line's end
  // at the latest, so a misread quote cannot swallow the lines after it.
  const readString = () => {
    const q = src[i];
    let j = i + 1;
    while (j < src.length && src[j] !== q && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
    const value = unescapeJs(src.slice(i + 1, j));
    i = src[j] === q ? j + 1 : j;
    return value;
  };

  if (/\bimport\s*\*\s*as\s+[\w$]+\s+from\s*['"][^'"]*i18n\.js['"]/.test(src)) {
    problem(src.search(/\bimport\s*\*/), 'import tr by its name from i18n.js, not the whole module');
  }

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

  // a regex literal starting at i: true and i past it and its flags; false (i unchanged) when no
  // closing / comes before the line ends, which means the / was a division after all
  const skipRegex = () => {
    let j = i + 1;
    let cls = false;
    while (j < src.length && src[j] !== '\n' && (src[j] !== '/' || cls)) {
      if (src[j] === '\\' && src[j + 1] !== '\n') j++;
      else if (src[j] === '[') cls = true;
      else if (src[j] === ']') cls = false;
      j++;
    }
    if (src[j] !== '/') return false;
    i = j + 1;
    while (/[dgimsuyv]/.test(src[i] ?? '')) i++;
    return true;
  };

  const skipSpace = () => { while (i < src.length && /\s/.test(src[i])) i++; };

  // tr`…`: the key, with {0}, {1}… for the values; every ${…} has to be a simple expression
  const tagged = at => {
    sites++;
    const { pieces, exprs } = readTemplate();
    exprs.forEach((e, n) => {
      if (/[`{}]/.test(e)) {
        problem(at, `value ${n} of tr\`…\` is not a simple expression (no backtick, `
          + `{ or } inside \${…}; put it in a const first): \${${e}}`);
      }
    });
    keys.push({ key: joined(pieces), line: lineAt(at) });
  };

  // tr(…): the first argument has to be one literal, followed by , or )
  const call = at => {
    sites++;
    i++; // (
    parens.push(false);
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
      problem(at, 'the first argument of tr( is not a literal');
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
      if (c === "'" || c === '"') {
        const at = i;
        literals.push({ text: readString(), line: lineAt(at) });
        last = 'str'; word = ''; continue;
      }
      if (c === '`') {
        const at = i;
        literals.push({ text: joined(readTemplate().pieces), line: lineAt(at) });
        last = 'str'; word = ''; continue;
      }
      if (c === '/') {
        if ((REGEX_AFTER.has(last) || REGEX_WORDS.has(word)) && skipRegex()) last = 're';
        else { i++; last = '/'; }
        word = '';
        continue;
      }
      // i++ and i-- end an operand: a / after them divides
      if ((c === '+' || c === '-') && src[i + 1] === c) { i += 2; last = 'num'; word = ''; continue; }
      if (c === '.' && src.startsWith('...', i)) { i += 3; last = '...'; word = ''; continue; }
      if (/[A-Za-z_$]/.test(c)) {
        const at = i;
        while (i < src.length && /[\w$]/.test(src[i])) i++;
        const name = src.slice(at, i);
        if ((name === 'import' || name === 'export') && /^\s*\{/.test(src.slice(i, i + 200))) {
          // an import or export list names tr without using it; an alias would hide the calls
          const close = src.indexOf('}', i);
          const list = src.slice(i, close < 0 ? src.length : close);
          if (name === 'import' && /\btr\s+as\b/.test(list)) problem(at, 'tr is imported under another name');
          if (name === 'import' && /\bas\s+tr\b/.test(list)) {
            problem(at, 'something else is imported under the name tr, so its calls would be read as keys');
          }
          i = close < 0 ? src.length : close + 1;
          last = 'word';
          word = '';
          continue;
        }
        if (name === 'tr' && last !== '.' && last !== '#') {
          const declared = word === 'function';
          skipSpace();
          if (!declared && src[i] === '`') { tagged(at); last = 'str'; word = ''; continue; }
          if (!declared && src[i] === '(') { call(at); last = '('; word = ''; continue; }
          problem(at, declared ? 'a function named tr hides the one from i18n.js'
            : 'tr is used other than as a call tr(…) or a tag tr`…`');
          if (declared && src[i] === '(') sites++;
        }
        last = 'word';
        word = name;
        continue;
      }
      if (/[0-9]/.test(c)) { while (i < src.length && /[\w.]/.test(src[i])) i++; last = 'num'; word = ''; continue; }
      if (c === '(') { parens.push(STATEMENT_PARENS.has(word)); last = '('; word = ''; i++; continue; }
      if (c === ')') { last = parens.pop() ? '' : ')'; word = ''; i++; continue; }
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
  return { keys, problems, sites, literals };
}

/**
 * A plain count, by regular expression over the raw text (comments and strings included), of the
 * calls tr( and tags tr` that are not preceded by a letter, a digit, _, $, . or #, with any white
 * space between the name and its bracket, as the tokenizer allows. It does not depend on the
 * tokenizer, so it catches the tokenizer misreading a file.
 */
export const rawSites = src => (src.match(/(?<![\w$.#])tr\s*[(`]/g) ?? []).length;

/** Every file under js/ where the scanner's count of calls and tags differs from the plain count:
 *  "file: the scanner read N, the text holds M". A tr( in a comment or a string is reworded. */
export function siteMismatches(root = ROOT) {
  return jsFiles(root).flatMap(f => {
    const src = readFileSync(f, 'utf8');
    const read = scanSource(src).sites;
    const held = rawSites(src);
    const name = relative(root, f).split('\\').join('/');
    return read === held ? [] : [`${name}: the scanner read ${read} calls and tags, the text holds ${held}`];
  });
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
// elements with no end tag: they open no depth inside a translate="no" element
const VOID = /^<(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)\b/i;

/**
 * The texts of one page that translatePage would have to translate, in page order: <title>, the
 * description, then every text node and every title/aria-label/placeholder/alt under <body>,
 * trimmed, with the page's <h1> text replaced by {0} (the <h1> itself is a key unless it is in
 * `keep`), and without the texts in `keep` or inside an element marked translate="no" (that
 * element's own attributes included).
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
  let kept = 0;   // > 0 inside an element marked translate="no": its depth there
  for (const [token] of body.slice(body.indexOf('>') + 1).matchAll(/<[^>]*>|[^<]+/g)) {
    if (token[0] !== '<') { if (!kept) add(token); continue; }
    const closing = token[1] === '/';
    const empty = VOID.test(token) || /\/>$/.test(token);
    if (kept) {
      if (closing) kept--;
      else if (!empty) kept++;
      continue;
    }
    if (closing || token[1] === '!') continue;
    if (/\stranslate="no"/.test(token)) {
      if (!empty) kept = 1;
      continue;
    }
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

/** The language files: lang/*.json, by name; not lang/*.game.json, the game's own labels
 *  (tools/build_game_labels.mjs writes those). */
export function langFiles(root = ROOT) {
  const dir = join(root, 'lang');
  return existsSync(dir)
    ? readdirSync(dir).filter(f => f.endsWith('.json') && !f.endsWith('.game.json')).sort().map(f => join(dir, f))
    : [];
}

// each {n} as many times as it occurs, in any order (a language may put the values in another order); the link markers
// in their order, so each as many times too
const placeholders = s => (s.match(/\{\d+\}/g) ?? []).sort().join(' ');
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

/**
 * The keys a language file's text holds more than once, each with every value it has there, in
 * order: [{ key, values }]. JSON.parse keeps only the last one, so this reads the lines themselves.
 */
export function duplicateKeys(text) {
  const seen = new Map();
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")\s*,?\s*$/);
    if (!m) continue;
    const key = JSON.parse(m[1]);
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(JSON.parse(m[2]));
  }
  return [...seen].filter(([, values]) => values.length > 1).map(([key, values]) => ({ key, values }));
}

/** One pair as it stands in a language file, for messages: "key": "value". */
const pair = (key, value) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`;

/** A language file's text: `used` in order, the translations in `entries` kept, missing ones
 *  empty. UTF-8 as itself (no \u escapes), LF, 2-space indent, final newline. */
export function formatEntries(entries, used) {
  const out = Object.fromEntries(used.map(k => [k, typeof entries[k] === 'string' ? entries[k] : '']));
  return JSON.stringify(out, null, 2) + '\n';
}

/** What `node tools/langKeys.mjs [--write]` does, for the site at `root`, its lines through `log`.
 *  -> the exit code: 1 when something was reported and nothing was written */
export function main(argv, root = ROOT, log = console.log) {
  const write = argv.includes('--write');
  const used = usedKeys(root);
  let bad = 0;
  for (const p of [...sourceProblems(root), ...siteMismatches(root)]) { log(p); bad++; }
  for (const file of langFiles(root)) {
    const name = relative(root, file).split('\\').join('/');
    const text = readFileSync(file, 'utf8');
    const entries = JSON.parse(text);
    const r = checkEntries(entries, used);
    const twice = duplicateKeys(text);
    log(`${name}: ${Object.keys(entries).length} keys, ${r.missing.length} missing, `
      + `${r.unused.length} unused, ${r.empty.length} empty, ${twice.length} written twice`);
    for (const k of r.missing) log(`  missing: ${k}`);
    // the whole pair, so a translation whose English changed can be copied back by hand
    for (const k of r.unused) log(`  ${write ? 'dropped' : 'unused'}: ${pair(k, entries[k])}`);
    for (const k of r.empty) log(`  empty:   ${k}`);
    // JSON keeps only the last of a key written twice: every one is shown, the last one is kept
    for (const { key, values } of twice) {
      for (const v of values) log(`  twice:   ${pair(key, v)}`);
    }
    bad += r.missing.length + r.unused.length + r.empty.length + twice.length;
    if (write) {
      const next = formatEntries(entries, used);
      if (next !== text) {
        writeFileSync(file, next, 'utf8');
        log(`  written: ${name}`);
      }
    }
  }
  return bad && !write ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
