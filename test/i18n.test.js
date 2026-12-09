import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { LANGS, LOAD_TIMEOUT, STORAGE_KEY, _useTable, boot, lang, parts, pickLang, setLang, tr, translatePage,
  withoutLang } from '../js/i18n.js';
import { buildLangSwitcher } from '../js/sitefooter.js';
import { KEEP, ROOT, checkEntries, duplicateKeys, formatEntries, jsFiles, langFiles, main, pageTexts,
  rawSites, scanSource, siteMismatches, sourceProblems, usedKeys } from '../tools/langKeys.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- the language list and the choice ------------------------------------------------------------

test('LANGS: English first, then Japanese, each with its own name and a flag; frozen', () => {
  assert.deepEqual(LANGS.map(l => [l.code, l.name]), [['en', 'English'], ['ja', '日本語']]);
  assert.ok(Object.isFrozen(LANGS) && LANGS.every(l => Object.isFrozen(l) && Object.isFrozen(l.flag)));
  for (const l of LANGS) assert.match(l.flag.viewBox, /^0 0 \d+ \d+$/, l.code);
  assert.equal(STORAGE_KEY, 'acr-car-lab-lang');
});

test('pickLang: the address wins over the stored choice, which wins over the browser', () => {
  assert.equal(pickLang({ query: 'ja', stored: 'en', browser: ['en-GB'] }), 'ja');
  assert.equal(pickLang({ query: 'en', stored: 'ja', browser: ['ja-JP'] }), 'en');
  assert.equal(pickLang({ query: null, stored: 'ja', browser: ['en-US'] }), 'ja');
  assert.equal(pickLang({ query: null, stored: 'en', browser: ['ja-JP'] }), 'en');
  assert.equal(pickLang({ query: null, stored: null, browser: ['ja-JP', 'en'] }), 'ja');
});

test('pickLang: ja-JP is ja, an unknown language anywhere is skipped, nothing is English', () => {
  assert.equal(pickLang({ browser: ['ja-JP'] }), 'ja');
  assert.equal(pickLang({ query: 'fr', stored: 'de', browser: ['fr-FR', 'ja-JP'] }), 'ja');
  assert.equal(pickLang({ browser: ['fr-FR', 'de'] }), 'en');
  assert.equal(pickLang({}), 'en');
  assert.equal(pickLang(), 'en');
});

test('withoutLang takes only lang out of the query, every other parameter as it was', () => {
  assert.equal(withoutLang('?lang=ja'), '');
  assert.equal(withoutLang('?dev&lang=ja'), '?dev');
  assert.equal(withoutLang('?a=1%202&lang=ja&b=x+y'), '?a=1%202&b=x+y');
  assert.equal(withoutLang('?language=ja'), '?language=ja');
  assert.equal(withoutLang(''), '');
});

test('in Node the language is English and tr gives back its argument', () => {
  assert.equal(lang, 'en');
  assert.equal(tr('Loading…'), 'Loading…');
  const km = 12;
  assert.equal(tr`Length ${km} km`, 'Length 12 km');
});

// --- tr, parts, translatePage, with a made-up table -----------------------------------------------

const TABLE = {
  'Loading…': 'LOADING',
  'Length {0} km': 'KM {0} LONG',
  '{0} of {1}': '{1} HAS {0}',
  '{0} and {0}': '{0} AND AGAIN {0}',
  'Empty': '',
  'Hello <a>world</a>.': 'HOLA <a>MUNDO</a>.',
  'Pages of this car': 'PAGES',
  'Close': 'CLOSE',
  'Type here': 'TYPE',
  '{0} setups — ACR': '{0} SETUPS',
  'Setups for the {0} in ACR.': 'ACR {0} SETUPS.',
  'Home of ACR': 'ACR HOME',
  '{0} — Car Lab': '{0} — CAR LAB',
};

const withTable = fn => () => {
  _useTable('xx', TABLE);
  try { fn(); } finally { _useTable(null); }
};

test('tr as a function: found, not found (the English back), values put in in order', withTable(() => {
  assert.equal(tr('Loading…'), 'LOADING');
  assert.equal(tr('Not in the table'), 'Not in the table');
  assert.equal(tr('Length {0} km', 12), 'KM 12 LONG');
  assert.equal(tr('{0} of {1}', 'a', 'b'), 'b HAS a');
  assert.equal(tr('{0} and {0}', 'x'), 'x AND AGAIN x');
  assert.equal(tr('Length {0} km'), 'KM {0} LONG', 'no value given: the {0} stays as written');
  assert.equal(tr('Not here {0}'), 'Not here {0}');
  assert.equal(tr('{0} of {1}', 'a'), '{1} HAS a', 'a value missing: its {1} stays as written');
  assert.equal(tr('Empty'), 'Empty', 'an empty translation counts as none');
}));

test('tr as a template tag: the key has {0}, {1}…, then the values are put in', withTable(() => {
  const km = 7.5;
  const a = 'one', b = 'two';
  assert.equal(tr`Length ${km} km`, 'KM 7.5 LONG');
  assert.equal(tr`${a} of ${b}`, 'two HAS one');
  assert.equal(tr`Not ${a} here`, 'Not one here');
  // the value is put in as it is, never read as a placeholder itself
  assert.equal(tr('{0} of {1}', '{1}', 'b'), 'b HAS {1}');
}));

test('parts: the text around the marked words, and one piece with no markers', withTable(() => {
  assert.deepEqual(parts('If this tool helps you, <a>subscribing to my YouTube channel</a> helps me a lot.'),
    ['If this tool helps you, ', 'subscribing to my YouTube channel', ' helps me a lot.']);
  assert.deepEqual(parts(tr('Hello <a>world</a>.')), ['HOLA ', 'MUNDO', '.']);
  assert.deepEqual(parts('No link here.'), ['No link here.']);
  assert.deepEqual(parts('<a>All</a>'), ['', 'All', '']);
}));

// A small document: elements with childNodes, attributes and textContent, text nodes with nodeValue.
const text = value => ({ nodeType: 3, nodeValue: value });
function el(name, attrs = {}, ...kids) {
  const e = { nodeType: 1, nodeName: name.toUpperCase(), attrs: { ...attrs },
    childNodes: kids.map(k => (typeof k === 'string' ? text(k) : k)) };
  e.getAttribute = k => (Object.hasOwn(e.attrs, k) ? e.attrs[k] : null);
  e.setAttribute = (k, v) => { e.attrs[k] = String(v); };
  Object.defineProperty(e, 'textContent', {
    get: () => e.childNodes.map(c => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join(''),
    set: v => { e.childNodes = [text(v)]; },
  });
  return e;
}
function fakePage({ title, description, h1, body }) {
  const titleEl = el('title', {}, title);
  const meta = el('meta', { name: 'description', content: description });
  const h1El = el('h1', {}, h1);
  const bodyEl = el('body', {}, h1El, ...body);
  return {
    documentElement: { lang: 'en' },
    body: bodyEl,
    titleEl, meta, h1El,
    querySelector: sel => ({ title: titleEl, h1: h1El, 'meta[name="description"]': meta })[sel] ?? null,
  };
}

test('translatePage: text nodes with their white space kept, the attributes, <html lang>', withTable(() => {
  const loading = text('\n    Loading…\n  ');
  const nav = el('nav', { 'aria-label': 'Pages of this car' }, el('a', {}, 'Gearing'));
  const close = el('button', { title: 'Close', 'aria-label': 'Close' }, '✕');
  const input = el('input', { placeholder: 'Type here', alt: 'Close' });
  const script = el('script', {}, 'Loading…');
  const doc = fakePage({ title: 'Lancia Stratos HF 1976', description: '', h1: 'Lancia Stratos HF 1976',
    body: [el('p', { class: 'loading' }, loading), nav, close, input, script] });
  translatePage(doc);
  assert.equal(loading.nodeValue, '\n    LOADING\n  ');
  assert.equal(nav.attrs['aria-label'], 'PAGES');
  assert.equal(nav.textContent, 'Gearing', 'not a key: left as it is');
  assert.deepEqual([close.attrs.title, close.attrs['aria-label'], close.textContent], ['CLOSE', 'CLOSE', '✕']);
  assert.deepEqual([input.attrs.placeholder, input.attrs.alt], ['TYPE', 'CLOSE']);
  assert.equal(script.textContent, 'Loading…', 'a script is not page text');
  assert.equal(doc.h1El.textContent, 'Lancia Stratos HF 1976');
  assert.equal(doc.documentElement.lang, 'xx');
}));

test('translatePage: the title and the description are found with the <h1> text as {0}', withTable(() => {
  const doc = fakePage({ title: 'Lancia Stratos HF 1976 setups — ACR',
    description: 'Setups for the Lancia Stratos HF 1976 in ACR.', h1: 'Lancia Stratos HF 1976', body: [] });
  translatePage(doc);
  assert.equal(doc.titleEl.textContent, 'Lancia Stratos HF 1976 SETUPS');
  assert.equal(doc.meta.attrs.content, 'ACR Lancia Stratos HF 1976 SETUPS.');
  // an <h1> that is a key itself goes into {0} translated
  const home = fakePage({ title: 'Home of ACR — Car Lab', description: 'Nothing known', h1: 'Home of ACR', body: [] });
  translatePage(home);
  assert.equal(home.titleEl.textContent, 'ACR HOME — CAR LAB');
  assert.equal(home.h1El.textContent, 'ACR HOME');
  assert.equal(home.meta.attrs.content, 'Nothing known');
}));

test('translatePage leaves out an element marked translate="no": its own attributes, all inside it', withTable(() => {
  const inner = text('Loading…');
  const nested = el('button', { title: 'Close' }, 'Close');
  const kept = el('span', { translate: 'no', title: 'Close', 'aria-label': 'Close' }, inner, el('b', {}, nested));
  const after = text('Loading…');
  const other = el('i', { translate: 'yes', title: 'Close' }, 'Close');
  const doc = fakePage({ title: 'x', description: 'y', h1: 'z', body: [kept, el('p', {}, after), other] });
  translatePage(doc);
  assert.deepEqual([kept.attrs.title, kept.attrs['aria-label'], inner.nodeValue], ['Close', 'Close', 'Loading…']);
  assert.deepEqual([nested.attrs.title, nested.textContent], ['Close', 'Close'], 'unmarked, but inside a marked one');
  assert.equal(after.nodeValue, 'LOADING', 'the rest of the page is translated');
  assert.deepEqual([other.attrs.title, other.textContent], ['CLOSE', 'CLOSE']);
}));

test('translatePage does nothing while English is in force', () => {
  const loading = text('Loading…');
  const doc = fakePage({ title: 'x', description: 'y', h1: 'z', body: [el('p', {}, loading)] });
  translatePage(doc);
  assert.equal(loading.nodeValue, 'Loading…');
  assert.equal(doc.documentElement.lang, 'en');
});

// --- the key scanner -----------------------------------------------------------------------------

const keysOf = src => scanSource(src).keys.map(k => k.key);
const problemsOf = src => scanSource(src, 'x.js').problems;

test('scanner: tr(\'…\') and tr`…` with values, in source order', () => {
  assert.deepEqual(keysOf("const a = tr('Loading…');\nconst b = tr(\"Dark\");"), ['Loading…', 'Dark']);
  assert.deepEqual(keysOf('const s = tr`Length ${km} km at ${car.speed.toFixed(1)} km/h`;'),
    ['Length {0} km at {1} km/h']);
  assert.deepEqual(keysOf("tr('{0} of {1}', a, b); tr(`No values`)"), ['{0} of {1}', 'No values']);
  assert.deepEqual(keysOf("h('p', {}, `${tr('Inside')} and ${x}`)"), ['Inside']);
  assert.deepEqual(keysOf("parts(tr('Hello <a>world</a>.'))"), ['Hello <a>world</a>.']);
  assert.deepEqual(scanSource("\n\ntr('Third line')").keys, [{ key: 'Third line', line: 3 }]);
});

test('scanner: escapes are read as JavaScript reads them', () => {
  assert.deepEqual(keysOf("tr('The game\\'s physics')"), ["The game's physics"]);
  assert.deepEqual(keysOf("tr('Loading\\u2026'); tr('Loading…'); tr('a \\u{1F600}')"),
    ['Loading…', 'Loading…', 'a \u{1F600}']);
  assert.deepEqual(keysOf('tr`A \\`quote\\` and \\${not a value}`'), ['A `quote` and ${not a value}']);
  assert.deepEqual(keysOf("tr('Say \"hi\"\\n')"), ['Say "hi"\n']);
});

test('scanner: comments, other strings, regex literals, methods, imports and exports are not calls', () => {
  const src = [
    "// tr('in a comment')",
    "/* tr(x) */",
    "const s = 'what tr(x) does';",
    'const r = /tr\\(x\\)/g;',
    "obj.tr(x); a?.tr(y); this.#tr(z);",
    "import { parts, tr } from './i18n.js';",
    'export { translate as tr };',
    'const tr2 = 1;',
  ].join('\n');
  assert.deepEqual(keysOf(src), []);
  assert.deepEqual(problemsOf(src), []);
});

test('scanner: the name tr used any other way than a call or a tag is reported', () => {
  for (const src of ["tr?.('a')", 'const f = tr;', "tr.call(null, 'b')", 'list.map(tr)', 'const tr = 1;',
    'function tr(a) {}', 'f(tr => tr + 1)', "import { tr as say } from './i18n.js';",
    "import * as i18n from './i18n.js';"]) {
    assert.ok(problemsOf(src).length >= 1, src);
  }
  assert.match(problemsOf('list.map(tr)')[0], /^x\.js:1: tr is used other than as a call/);
  assert.match(problemsOf('function tr(a) {}')[0], /a function named tr hides the one from i18n\.js/);
  assert.equal(problemsOf('f(tr => tr + 1)').length, 2);
});

test('scanner: a misread regex or string never swallows the lines after it', () => {
  // the reviewer's two lines: a division after i++, and a regex after the ) of an if
  assert.deepEqual(keysOf("let n = i++ / 2; tr('A')\ntr('B')"), ['A', 'B']);
  assert.deepEqual(keysOf("if (a) /'/.test(b); tr('E')\ntr('F')"), ['E', 'F']);
  assert.deepEqual(problemsOf("let n = i++ / 2; tr('A')\ntr('B')"), []);
  // a / taken for a regex with no closing / on its line is a division after all
  assert.deepEqual(keysOf("x = a, / 2; tr('C')\ntr('D')"), ['C', 'D']);
  assert.deepEqual(keysOf("x = a, / 2; tr('C')\ny = tr('D') / 3"), ['C', 'D'], 'not ended by a / on a later line');
  // flags are only the regex flags, right after the closing /
  assert.deepEqual(keysOf("const r = /a/gu; tr('G')"), ['G']);
  assert.deepEqual(keysOf("const r = (/a/)\ntr('H')"), ['H']);
  assert.deepEqual(keysOf("x = /b/\ntr('L')"), ['L']);
  // a string ends at its line's end at the latest
  assert.deepEqual(keysOf("const s = 'unclosed\ntr('I')"), ['I']);
  assert.deepEqual(keysOf("n-- / 2; tr('J')"), ['J']);
  // and with a second / on the same line, which a regex would end at
  assert.deepEqual(keysOf("a = i++ / 2, b = tr('A2') / 3"), ['A2']);
  assert.deepEqual(keysOf("a = n-- / 2, b = tr('J2') / 3"), ['J2']);
  assert.deepEqual(keysOf("while (x) /a'/.exec(y); tr('K')"), ['K']);
});

test('scanner: its count of calls and tags is checked against a plain count of the text', () => {
  assert.equal(rawSites("tr('a'); x.tr('b'); #tr(1); str('c'); tr`d ${e}`; // tr(f)"), 3);
  assert.equal(scanSource("tr('a'); x.tr('b'); tr`d ${e}`; // tr(f)").sites, 2);
  assert.deepEqual(siteMismatches(), [], 'every file under js/');
  // a file where the two differ is named, with both numbers
  const dir = mkdtempSync(join(tmpdir(), 'langkeys-'));
  mkdirSync(join(dir, 'js'));
  writeFileSync(join(dir, 'js', 'a.js'), "tr('One');\n// a comment that says tr('Two')\n");
  assert.deepEqual(siteMismatches(dir), ['js/a.js: the scanner read 1 calls and tags, the text holds 2']);
});

test('scanner: a first argument that is not a literal is reported', () => {
  assert.equal(problemsOf('tr(name)').length, 1);
  assert.match(problemsOf('tr(name)')[0], /^x\.js:1: the first argument of tr\( is not a literal/);
  assert.equal(problemsOf("tr('a' + b)").length, 1);
  assert.equal(problemsOf('tr(`a ${b}`)').length, 1);
  assert.equal(problemsOf("\ntr(cond ? 'a' : 'b')")[0].startsWith('x.js:2:'), true);
  assert.deepEqual(problemsOf("tr('fine', value); tr( 'fine too' )"), []);
});

test('scanner: a value inside tr`…` that is not a simple expression is reported', () => {
  assert.deepEqual(problemsOf('tr`${a} and ${b.c(1)}`'), []);
  assert.equal(problemsOf('tr`${a ? `b` : c} km`').length, 1);
  assert.equal(problemsOf('tr`${f({ x: 1 })} km`').length, 1);
  assert.match(problemsOf('tr`one ${ok} two ${{ a }.a}`')[0], /value 1 of tr`…` is not a simple expression/);
});

test('pageTexts: title, description, texts and attributes, the <h1> as {0}, the kept ones out', () => {
  const html = `<!doctype html><html><head><title>Mini 1964 setups — ACR</title>
<meta name="description" content="Setups for the Mini 1964 in ACR &amp; more.">
<script>var no = 'Loading…';</script></head>
<body><div class="brandrow"><a class="brand">ACR <b>Car Lab</b></a><span class="sep">·</span>
<a class="crumb"><span class="chev">‹</span>All cars</a></div>
<h1>Mini 1964</h1><nav aria-label="Pages of this car"><a href="./">Gearing</a></nav>
<p class="loading">
   Loading…
</p><img alt="A picture" src="x.png"><script type="module" src="a.js"></script></body></html>`;
  assert.deepEqual(pageTexts(html, new Set([...KEEP, 'Mini 1964'])), ['{0} setups — ACR',
    'Setups for the {0} in ACR & more.', 'All cars', 'Pages of this car', 'Gearing', 'Loading…',
    'A picture']);
});

test('pageTexts leaves out an element marked translate="no": its attributes, its texts, all inside it', () => {
  const html = `<body><p>Gearing</p>
<span translate="no" title="Setups">Close <b>Open Setups</b> <img alt="News"> <i><span>Language</span></i> All cars</span>
<a translate="no" aria-label="Dark">Light</a><img translate="no" alt="Gearing"><p title="Loading…">Changelog</p></body>`;
  assert.deepEqual(pageTexts(html), ['Gearing', 'Loading…', 'Changelog']);
});

test('checkEntries names what is missing, unused, empty, and a {n} or link marker that differs', () => {
  const used = ['A', 'B {0}', 'C <a>link</a>', 'D', 'E {0} {1}'];
  const entries = { A: 'a', 'B {0}': 'b', 'C <a>link</a>': 'c link', D: ' ', 'E {0} {1}': 'e {1} {0}', Old: 'o' };
  assert.deepEqual(checkEntries(entries, used), {
    missing: [], unused: ['Old'], empty: ['D'], placeholders: ['B {0}'], markers: ['C <a>link</a>'],
  });
  assert.deepEqual(checkEntries({}, ['A']).missing, ['A']);
});

test('duplicateKeys finds a key written twice, with every value it has, which JSON.parse hides', () => {
  const text = '{\n  "A": "one",\n  "B \\"q\\"": "b",\n  "A": "two",\n  "C": "c",\n  "B \\"q\\"": "b2"\n}\n';
  assert.deepEqual(duplicateKeys(text), [{ key: 'A', values: ['one', 'two'] }, { key: 'B "q"', values: ['b', 'b2'] }]);
  assert.deepEqual(duplicateKeys('{\n  "A": "one",\n  "B": "two"\n}\n'), []);
});

test('--write prints every pair it drops and every value of a key written twice, before writing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'langkeys-'));
  for (const d of ['js', 'data', 'lang']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'data', 'index.json'), '{"cars": []}');
  writeFileSync(join(dir, 'js', 'a.js'), "import { tr } from './i18n.js';\ntr('Hello');\ntr('New');\n");
  writeFileSync(join(dir, 'lang', 'ja.json'),
    '{\n  "Hello": "こんにちは",\n  "Helo": "やあ",\n  "Hello": "こんにちは！"\n}\n');
  const lines = [];
  assert.equal(main([], dir, l => lines.push(l)), 1);
  assert.ok(lines.includes('  unused: "Helo": "やあ"'), lines.join('\n'));
  assert.ok(lines.includes('  twice:   "Hello": "こんにちは"') && lines.includes('  twice:   "Hello": "こんにちは！"'));
  lines.length = 0;
  assert.equal(main(['--write'], dir, l => lines.push(l)), 0);
  const dropped = lines.indexOf('  dropped: "Helo": "やあ"');
  assert.ok(dropped >= 0 && dropped < lines.indexOf('  written: lang/ja.json'), lines.join('\n'));
  assert.equal(readFileSync(join(dir, 'lang', 'ja.json'), 'utf8'), '{\n  "Hello": "こんにちは！",\n  "New": ""\n}\n');
  // a key written twice is reported on its own, nothing else wrong
  writeFileSync(join(dir, 'lang', 'ja.json'), '{\n  "Hello": "a",\n  "New": "b",\n  "Hello": "c"\n}\n');
  lines.length = 0;
  assert.equal(main([], dir, l => lines.push(l)), 1);
  assert.equal(lines[0], 'lang/ja.json: 2 keys, 0 missing, 0 unused, 0 empty, 1 written twice');
});

test('formatEntries: source order, translations kept, missing ones empty, unused dropped; stable', () => {
  const once = formatEntries({ B: 'b', Old: 'o', A: '日本語' }, ['A', 'B', 'C "q"']);
  assert.equal(once, '{\n  "A": "日本語",\n  "B": "b",\n  "C \\"q\\"": ""\n}\n');
  assert.equal(formatEntries(JSON.parse(once), ['A', 'B', 'C "q"']), once);
});

// --- the whole site --------------------------------------------------------------------------------

test('every tr( and tr`…` in js/ keeps the wrapping rules', () => {
  assert.deepEqual(sourceProblems(), []);
});

test('the language files hold every used key and nothing else, all translated, {n} and links kept', () => {
  const used = usedKeys();
  assert.ok(used.includes('Loading…') && used.includes('{0} setups — Assetto Corsa Rally'), 'the scan reaches the pages');
  const files = langFiles();
  assert.deepEqual(files.map(f => f.split(/[\\/]/).pop()), LANGS.slice(1).map(l => `${l.code}.json`));
  for (const file of files) {
    const textOf = readFileSync(file, 'utf8');
    const r = checkEntries(JSON.parse(textOf), used);
    for (const [what, keys] of Object.entries(r)) assert.deepEqual(keys, [], `${file}: ${what}`);
    // --write would change nothing: source order, UTF-8 as itself, LF, final newline
    assert.equal(formatEntries(JSON.parse(textOf), used), textOf, `${file} is not in source order`);
    assert.deepEqual(duplicateKeys(textOf), [], `${file}: a key written twice`);
    assert.doesNotMatch(textOf, /\\u[0-9a-f]{4}|\r/i, file);
  }
});

test('the language file README tells a translator the rules', () => {
  const readme = read('lang/README.md');
  for (const s of ['{0}', '<a>', '</a>', 'left', 'English']) assert.ok(readme.includes(s), s);
});

// --- switching -----------------------------------------------------------------------------------

/** Runs fn with globalThis[name] replaced by value, then puts the old one back. */
function withGlobal(name, value, fn) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  try { fn(); } finally {
    if (old) Object.defineProperty(globalThis, name, old);
    else delete globalThis[name];
  }
}

test('setLang stores the choice and reloads; with storage blocked it puts ?lang= in the address', () => {
  const done = [];
  const at = (search, hash) => ({ pathname: '/a/setups/', search, hash,
    reload: () => done.push('reload'), assign: url => done.push(url) });
  const stored = {};
  const blocked = { setItem: () => { throw new Error('blocked'); } };
  withGlobal('location', at('?dev&a=%7E&b=1%202', '#setup=1&n=a%20b'), () => {
    withGlobal('localStorage', { setItem: (k, v) => { stored[k] = v; } }, () => setLang('ja'));
    assert.deepEqual(stored, { [STORAGE_KEY]: 'ja' });
    assert.deepEqual(done, ['reload']);
    // the other parameters and the hash come through byte for byte
    withGlobal('localStorage', blocked, () => setLang('ja'));
    assert.equal(done[1], '/a/setups/?dev&a=%7E&b=1%202&lang=ja#setup=1&n=a%20b');
  });
  withGlobal('location', at('', ''), () => withGlobal('localStorage', blocked, () => setLang('ja')));
  withGlobal('location', at('?lang=en&x=1', '#h'), () => withGlobal('localStorage', blocked, () => setLang('ja')));
  assert.deepEqual(done.slice(2), ['/a/setups/?lang=ja', '/a/setups/?x=1&lang=ja#h']);
});

// --- boot: the page load -----------------------------------------------------------------------------

/** One page load's worth of fakes: a page with one 'Loading…' text, the address, the history, the
 *  storage, the browser's languages and a fetch; what boot did to them is read back from `seen`. */
function fakeLoad({ search = '', hash = '', marked = null, stored = null, browser = ['en-GB'],
  answer = { ok: true, status: 200, json: async () => ({ 'Loading…': 'LOADING' }) },
  replaceState = null } = {}) {
  const seen = { fetched: [], replaced: [], stored: {}, warned: [] };
  const loading = text('Loading…');
  const doc = fakePage({ title: 'x', description: 'y', h1: 'z', body: [el('p', {}, loading)] });
  const attrs = marked ? { 'data-lang': marked } : {};
  // as the head script leaves it: a page it marked already has <html lang> in that language
  doc.documentElement = { lang: marked ?? 'en', attrs,
    getAttribute: k => (Object.hasOwn(attrs, k) ? attrs[k] : null),
    setAttribute: (k, v) => { attrs[k] = String(v); } };
  const env = {
    document: doc,
    location: { pathname: '/a/setups/', search, hash },
    history: { state: { kept: 1 }, replaceState: replaceState ?? ((state, _, url) => seen.replaced.push([state, url])) },
    storage: { getItem: k => (k === STORAGE_KEY ? stored : null), setItem: (k, v) => { seen.stored[k] = v; } },
    navigator: { languages: browser },
    fetch: (url, opts) => { seen.fetched.push([String(url), opts]); return typeof answer === 'function' ? answer() : Promise.resolve(answer); },
  };
  seen.loading = loading;
  seen.root = doc.documentElement;
  return { env, seen };
}

/** Runs boot with console.warn caught; the table it puts in force is taken out again after. */
async function booted(env, extra = {}) {
  const warned = [];
  const old = console.warn;
  console.warn = (...a) => warned.push(a);
  try {
    const result = await boot({ ...env, ...extra });
    return { result, warned, tr: tr('Loading…') };
  } finally {
    console.warn = old;
    _useTable(null);
  }
}

test('boot: a share link with ?lang=ja keeps every other parameter and the hash byte for byte', async () => {
  const { env, seen } = fakeLoad({ search: '?dev&a=%7E&lang=ja&b=1%202', hash: '#setup=1&n=a%20b%C3%A9', marked: 'ja' });
  const { result, warned, tr: said } = await booted(env);
  assert.deepEqual(seen.replaced, [[{ kept: 1 }, '/a/setups/?dev&a=%7E&b=1%202#setup=1&n=a%20b%C3%A9']]);
  assert.deepEqual(seen.stored, { [STORAGE_KEY]: 'ja' });
  assert.equal(result, 'ja');
  assert.equal(said, 'LOADING');
  assert.equal(seen.loading.nodeValue, 'LOADING');
  assert.equal(seen.root.lang, 'ja');
  assert.equal(seen.root.getAttribute('data-lang-ready'), '');
  assert.equal(seen.fetched.length, 1);
  assert.match(seen.fetched[0][0], /\/lang\/ja\.json$/);
  assert.deepEqual(warned, []);
});

test('boot: a missing lang/ja.json leaves the page in English, ready, with one warning', async () => {
  const { env, seen } = fakeLoad({ marked: 'ja', answer: { ok: false, status: 404, json: async () => ({}) } });
  const { result, warned, tr: said } = await booted(env);
  assert.equal(result, 'en');
  assert.equal(said, 'Loading…');
  assert.equal(seen.loading.nodeValue, 'Loading…');
  assert.equal(seen.root.lang, 'en');
  assert.equal(seen.root.getAttribute('data-lang-ready'), '');
  assert.equal(warned.length, 1);
  assert.match(warned[0][0], /lang\/ja\.json did not load/);
  assert.match(String(warned[0][1]), /HTTP 404/);
});

test('boot: the head script\'s data-lang wins over what pickLang would pick', async () => {
  // stored and browser both say English, the page was marked Japanese: Japanese it is
  const { env, seen } = fakeLoad({ marked: 'ja', stored: 'en', browser: ['en-US'] });
  const { result } = await booted(env);
  assert.equal(result, 'ja');
  assert.equal(seen.fetched.length, 1);
  // with no mark, the same inputs give English: nothing loaded, nothing marked
  const plain = fakeLoad({ stored: 'en', browser: ['ja-JP'] });
  assert.equal((await booted(plain.env)).result, 'en');
  assert.deepEqual([plain.seen.fetched, plain.seen.root.attrs, plain.seen.root.lang], [[], {}, 'en']);
});

test('boot: a replaceState that throws still leaves the page translated and ready', async () => {
  const { env, seen } = fakeLoad({ search: '?lang=ja', marked: 'ja', replaceState: () => { throw new Error('denied'); } });
  const { result, warned } = await booted(env);
  assert.equal(result, 'ja');
  assert.equal(seen.loading.nodeValue, 'LOADING');
  assert.equal(seen.root.getAttribute('data-lang-ready'), '');
  assert.deepEqual(warned, []);
});

test('boot: a fetch that never answers gives up after the time limit, English and ready', async () => {
  const { env, seen } = fakeLoad({ marked: 'ja', answer: () => new Promise(() => {}) });
  const started = Date.now();
  const { result, warned, tr: said } = await booted(env, { timeout: 20 });
  assert.ok(Date.now() - started < 2000);
  assert.equal(result, 'en');
  assert.equal(said, 'Loading…');
  assert.equal(seen.root.lang, 'en');
  assert.equal(seen.root.getAttribute('data-lang-ready'), '');
  assert.equal(warned.length, 1);
  assert.match(String(warned[0][1]), /no answer in 20 ms/);
  if (typeof AbortSignal.timeout === 'function') assert.ok(seen.fetched[0][1].signal instanceof AbortSignal);
  assert.equal(LOAD_TIMEOUT, 4000);
});

test('boot: by default the limit is LOAD_TIMEOUT, 4 s', async () => {
  const delays = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return real(fn, 0, ...rest); };
  try {
    const { env } = fakeLoad({ marked: 'ja', answer: () => new Promise(() => {}) });
    assert.equal((await booted(env)).result, 'en');
  } finally {
    globalThis.setTimeout = real;
  }
  assert.deepEqual(delays, [4000]);
  assert.equal(LOAD_TIMEOUT, 4000);
});

test('boot: a load that fails after the time limit has won is not reported again', async () => {
  const { env } = fakeLoad({ marked: 'ja', answer: () => new Promise((_, no) => setTimeout(() => no(new Error('late')), 40)) });
  const seenAfter = [];
  const onLate = e => seenAfter.push(e);
  process.on('unhandledRejection', onLate);
  try {
    const { result, warned } = await booted(env, { timeout: 10 });
    await new Promise(done => setTimeout(done, 80));
    assert.equal(result, 'en');
    assert.equal(warned.length, 1);
    assert.deepEqual(seenAfter, []);
  } finally {
    process.off('unhandledRejection', onLate);
  }
});

test('boot: when the address cannot be read, a page marked data-lang is still made ready', async () => {
  const { env, seen } = fakeLoad({ marked: 'ja' });
  env.location = { pathname: '/', get search() { throw new Error('odd address'); }, hash: '' };
  const { result, warned } = await booted(env);
  assert.equal(result, 'en');
  assert.equal(seen.root.lang, 'en');
  assert.equal(seen.root.getAttribute('data-lang-ready'), '');
  assert.equal(warned.length, 1);
});

test('boot: a page marked data-lang is made ready even when something unexpected throws', async () => {
  const { env, seen } = fakeLoad({ marked: 'ja' });
  env.document.querySelector = () => { throw new Error('odd page'); };
  const { result, warned, tr: said } = await booted(env);
  assert.equal(result, 'en');
  assert.equal(said, 'Loading…');
  assert.equal(seen.root.lang, 'en');
  assert.equal(seen.root.getAttribute('data-lang-ready'), '');
  assert.equal(warned.length, 1);
});

// --- the head script that runs before first paint --------------------------------------------------

const SKIP_DIRS = new Set(['.git', 'node_modules', 'test', 'js', 'data', 'tools', 'lang', 'vendor', 'research']);
function htmlFiles(dir = ROOT) {
  return readdirSync(dir).flatMap(name => {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? htmlFiles(p) : name.endsWith('.html') ? [p] : [];
  });
}
const themed = htmlFiles().filter(p => readFileSync(p, 'utf8').includes("getItem('acr-car-lab-theme')"));
const headScript = html => html.match(/<script>(\(function\(\)\{try\{var k=[\s\S]*?)<\/script>/)?.[1];

test('every page with the theme script has the language script on the next line, the same everywhere', () => {
  assert.ok(themed.length > 80, `${themed.length} pages`);
  assert.ok(themed.includes(join(ROOT, 'changelog', 'index.html')), 'the site changelog');
  const scripts = new Set();
  for (const p of themed) {
    const html = readFileSync(p, 'utf8');
    const lines = html.split('\n');
    const at = lines.findIndex(l => l.includes("getItem('acr-car-lab-theme')"));
    assert.equal(lines[at + 1], `<script>${headScript(html)}</script>`, p);
    assert.ok(html.indexOf(lines[at + 1]) < html.indexOf('rel="stylesheet"'), p);
    scripts.add(headScript(html));
  }
  assert.equal(scripts.size, 1);
});

test('the head script knows LANGS, and layout.py lists LANGS but English as having a file', () => {
  const script = headScript(read('index.html'));
  assert.equal(script.match(/var k=(\[[^\]]*\])/)[1], JSON.stringify(LANGS.map(l => l.code)).replace(/"/g, "'"));
  assert.ok(script.includes(`localStorage.getItem('${STORAGE_KEY}')`));
  const layout = read('tools/car-lab/layout.py');
  const files = layout.match(/^LANG_FILES = \(([^)]*)\)/m)[1].split(',').map(s => s.trim().replace(/'/g, '')).filter(Boolean);
  assert.deepEqual(files, LANGS.filter(l => l.code !== 'en').map(l => l.code));
  assert.match(layout, new RegExp(`^LANG_KEY = '${STORAGE_KEY}'$`, 'm'));
});

/** Runs the head script in a small fake page; returns what it set on <html>. */
function runHead({ search = '', stored = null, browser = [], storage = 'ok' } = {}) {
  const html = { lang: 'en', attrs: {} };
  html.setAttribute = (k, v) => { html.attrs[k] = v; };
  const localStorage = storage === 'missing' ? undefined : {
    getItem: k => {
      if (storage === 'throws') throw new Error('SecurityError');
      return k === STORAGE_KEY ? stored : null;
    },
  };
  new Function('document', 'location', 'navigator', 'localStorage', headScript(read('index.html')))(
    { documentElement: html }, { search }, { languages: browser, language: browser[0] }, localStorage);
  return { lang: html.lang, data: html.attrs['data-lang'] ?? null };
}
const JA = { lang: 'ja', data: 'ja' };
const UNTOUCHED = { lang: 'en', data: null };

test('the head script: stored ja, ?lang=ja, browser ja-JP mark the page Japanese; fr-FR leaves it alone', () => {
  assert.deepEqual(runHead({ stored: 'ja', browser: ['en-GB'] }), JA);
  assert.deepEqual(runHead({ search: '?dev&lang=ja', stored: 'en' }), JA);
  assert.deepEqual(runHead({ browser: ['ja-JP'] }), JA);
  assert.deepEqual(runHead({ browser: ['fr-FR'] }), UNTOUCHED);
  assert.deepEqual(runHead({ search: '?lang=en', stored: 'ja', browser: ['ja'] }), UNTOUCHED);
});

test('the head script: storage that throws, or none at all, breaks nothing', () => {
  assert.doesNotThrow(() => runHead({ storage: 'throws' }));
  assert.deepEqual(runHead({ storage: 'throws' }), UNTOUCHED);
  assert.deepEqual(runHead({ storage: 'throws', browser: ['ja-JP'] }), JA);
  assert.deepEqual(runHead({ storage: 'missing', search: '?lang=ja' }), JA);
});

test('the head script picks what pickLang picks, for every mix of address, storage and browser', () => {
  for (const query of [null, 'ja', 'en', 'fr']) {
    for (const stored of [null, 'ja', 'en', 'de']) {
      for (const browser of [[], ['ja-JP'], ['fr-FR', 'ja'], ['en-US', 'ja-JP'], ['de']]) {
        const want = pickLang({ query, stored, browser });
        const got = runHead({ search: query === null ? '' : `?lang=${query}`, stored, browser });
        assert.deepEqual(got, want === 'en' ? UNTOUCHED : { lang: want, data: want },
          JSON.stringify({ query, stored, browser }));
      }
    }
  }
});

// --- the switcher in the footer ----------------------------------------------------------------------

function fakeDoc() {
  const make = tag => {
    const e = { tag, attrs: {}, children: [], handlers: {}, innerHTML: '' };
    e.setAttribute = (k, v) => { e.attrs[k] = v; };
    e.append = (...c) => { e.children.push(...c); };
    e.addEventListener = (type, fn) => { e.handlers[type] = fn; };
    return e;
  };
  return { createElement: make };
}

test('the switcher: one named button per language, the one in force pressed', () => {
  const group = buildLangSwitcher(fakeDoc(), 'en', () => {});
  assert.equal(group.tag, 'div');
  assert.equal(group.className, 'langs');
  assert.deepEqual([group.attrs.role, group.attrs['aria-label']], ['group', 'Language']);
  assert.deepEqual(group.children.map(b => [b.tag, b.type, b.attrs['aria-label'], b.attrs.title, b.attrs['aria-pressed']]),
    [['button', 'button', 'English', 'English', 'true'], ['button', 'button', '日本語', '日本語', 'false']]);
  const ja = buildLangSwitcher(fakeDoc(), 'ja', () => {});
  assert.deepEqual(ja.children.map(b => b.attrs['aria-pressed']), ['false', 'true']);
});

test('the switcher: each button carries lang, so its name is read in its own language', () => {
  for (const inForce of ['en', 'ja']) {
    assert.deepEqual(buildLangSwitcher(fakeDoc(), inForce, () => {}).children.map(b => b.attrs.lang), ['en', 'ja']);
  }
});

test('the switcher: a click on another language calls the reload path, on the one in force nothing', () => {
  const chosen = [];
  const [en, ja] = buildLangSwitcher(fakeDoc(), 'en', code => chosen.push(code)).children;
  en.handlers.click();
  assert.deepEqual(chosen, []);
  ja.handlers.click();
  assert.deepEqual(chosen, ['ja']);
});

test('the switcher draws each flag at 20 x 14: the Union Jack and Japan\'s red disc', () => {
  const [en, ja] = buildLangSwitcher(fakeDoc(), 'en', () => {}).children;
  for (const b of [en, ja]) {
    assert.match(b.innerHTML, /^<svg class="flag" viewBox="[^"]+" width="20" height="14" preserveAspectRatio="none" aria-hidden="true" focusable="false">.*<\/svg>$/);
  }
  // blue field, white and red diagonals (the red counterchanged), white and red cross
  assert.match(en.innerHTML, /<rect width="60" height="30" fill="#012169"\/>/);
  assert.match(en.innerHTML, /stroke="#fff" stroke-width="6"\/>.*stroke="#C8102E" stroke-width="4" clip-path=.*stroke="#fff" stroke-width="10"\/>.*stroke="#C8102E" stroke-width="6"\/>/);
  // white, a red disc centred, three fifths of the height across
  assert.match(ja.innerHTML, /viewBox="0 0 20 14"/);
  assert.match(ja.innerHTML, /<rect width="20" height="14" fill="#fff"\/><circle cx="10" cy="7" r="4.2" fill="#BC002D"\/>/);
  assert.equal(4.2 * 2, 14 * 3 / 5);
});

test('the footer element puts the switcher after its line, and the switcher counts nothing', () => {
  const src = read('js/sitefooter.js');
  assert.match(src, /this\.append\(p, buildLangSwitcher\(document\)\);/);
  const fn = src.slice(src.indexOf('export function buildLangSwitcher'), src.indexOf('if (globalThis.customElements'));
  assert.doesNotMatch(fn, /track/);
});

// --- css -----------------------------------------------------------------------------------------------

const css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');

test('css: the footer is a row, the switcher at its right end; flags bordered; the pressed one ringed', () => {
  assert.match(css, /site-footer\{display:flex;flex-wrap:wrap;align-items:center;[^}]*flex-basis:100%\}/);
  assert.match(css, /\.promo\{flex:0 1 auto;/);
  assert.match(css, /\.langs\{display:flex;[^}]*margin-left:auto\}/);
  assert.match(css, /\.langs \.flag\{[^}]*box-sizing:content-box;width:20px;height:14px;border:1px solid var\(--line\)\}/);
  assert.match(css, /\.langs button\{[^}]*opacity:\.6\}/);
  assert.match(css, /\.langs button:hover,\.langs button:focus-visible\{opacity:1\}/);
  assert.match(css, /\.langs button\[aria-pressed="true"\]\{opacity:1;box-shadow:0 0 0 2px var\(--accent\)/);
});

test('css: with forced colours the pressed language keeps a ring, drawn as an outline', () => {
  assert.match(css, /@media \(forced-colors:active\)\{\.langs button\[aria-pressed="true"\]\{outline:2px solid CanvasText;outline-offset:1px\}\}/);
});

test('css: a page marked data-lang stays hidden until data-lang-ready, at most 1.5 s', () => {
  assert.match(css, /html\[data-lang\]:not\(\[data-lang-ready\]\) body\{visibility:hidden;animation:lang-wait 0s 1\.5s forwards\}/);
  assert.match(css, /@keyframes lang-wait\{to\{visibility:visible\}\}/);
  // nothing else looks at the language: English pages are untouched
  assert.equal(css.match(/data-lang/g).length, 2);
});

test('css: every proportional font stack has the Japanese fonts before sans-serif; monospace ends in monospace', () => {
  const stacks = [...css.matchAll(/font(?:-family)?:([^;}]*)/g)].map(m => m[1]).filter(s => /,/.test(s));
  assert.ok(stacks.length > 30);
  for (const s of stacks) {
    if (/monospace/.test(s)) assert.match(s, /,monospace$/, s);
    else assert.match(s, /,"Hiragino Sans","Yu Gothic UI","Meiryo",sans-serif$/, s);
  }
});

// --- the frame of every page and the home page ---------------------------------------------------------

test('every entry module imports js/i18n.js before anything else', () => {
  for (const m of ['js/app.js', 'js/setups/page.js', 'js/drivetrain.js', 'js/theme.js', 'js/sitefooter.js',
    'js/news.js']) {
    const first = read(m).match(/^import\s+(?:[^'";]*?\s+from\s+)?'([^']+)'/m);
    assert.ok(first && /^\.\.?\/i18n\.js$/.test(first[1]), `${m}: ${first?.[1]}`);
  }
  // and the home page loads only such modules
  const home = read('index.html');
  assert.deepEqual([...home.matchAll(/<script type="module" src="([^"]+)">/g)].map(m => m[1]),
    ['js/theme.js', 'js/sitefooter.js', 'js/news.js']);
});

test('no module that imports tr has another variable named tr, which would hide it', () => {
  const importers = jsFiles().map(f => relative(ROOT, f).split(sep).join('/'))
    .filter(f => /^import \{[^}]*\btr\b[^}]*\} from '\.\.?\/i18n\.js'/m.test(read(f)));
  assert.deepEqual(importers, ['js/app.js', 'js/barSummary.js', 'js/charts/finalDrive.js', 'js/charts/ladder.js',
    'js/charts/powerTorque.js', 'js/charts/shiftPoints.js', 'js/charts/speedRevs.js', 'js/footer.js',
    'js/gearing.js', 'js/news.js', 'js/settingsText.js', 'js/sitefooter.js', 'js/state.js', 'js/subtitle.js',
    'js/theme.js']);
  for (const f of importers) {
    const src = read(f).replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    assert.doesNotMatch(src, /\b(?:const|let|var)\s+tr\b|function\s+tr\s*\(|[(,]\s*tr\s*[,)=]|\btr\s*=>/, f);
  }
});

test('the frame and the home page go through the language file', () => {
  const used = new Set(usedKeys());
  for (const key of ['All cars', 'Dark', 'Light', 'Switch to light theme', 'Switch to dark theme',
    'Gearing', 'Setups', 'Pages of this car', 'Gearing calculator for Assetto Corsa Rally',
    'Setups for Assetto Corsa Rally', "This is an approximation of the game's physics, not the game itself.",
    'Loading…', '{0} gearing — Assetto Corsa Rally', '{0} setups — Assetto Corsa Rally', '{0} — ACR Car Lab',
    'Gearing and setups for Assetto Corsa Rally', 'Gearing, power and setups, read from the game files.',
    'If this tool helps you, <a>subscribing to my YouTube channel</a> helps me a lot.', 'Changelog',
    'Issues and feedback', 'Language', 'Open Setups', 'Close', 'News']) {
    assert.ok(used.has(key), key);
  }
  assert.ok([...used].some(k => k.startsWith('New: every car now has a Setups tab.')));
});
