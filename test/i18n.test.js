import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { LANGS, LOAD_TIMEOUT, STORAGE_KEY, _useGameTable, _useTable, boot, dateLocale, gameText, isWide, lang, parts, pickLang,
  sentences, setLang, tr, translatePage, withNodes, withoutLang } from '../js/i18n.js';
import { buildLangSwitcher } from '../js/sitefooter.js';
import { KEEP, ROOT, checkEntries, duplicateKeys, formatEntries, jsFiles, langFiles, main, pageTexts,
  rawSites, scanSource, siteMismatches, sourceProblems, usedKeys } from '../tools/langKeys.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- the language list and the choice ------------------------------------------------------------

test('LANGS: English first, then Spanish, then Japanese, each with its own name and a flag; frozen', () => {
  assert.deepEqual(LANGS.map(l => [l.code, l.name]), [['en', 'English'], ['es', 'Español'], ['ja', '日本語']]);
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

test('pickLang: Spanish from the address, the stored choice or any Spanish of the browser (es, es-ES, es-419, es-MX)', () => {
  assert.equal(pickLang({ query: 'es', stored: 'ja', browser: ['ja-JP'] }), 'es');
  assert.equal(pickLang({ query: null, stored: 'es', browser: ['en-GB'] }), 'es');
  for (const b of ['es', 'es-ES', 'es-419', 'es-MX', 'ES-es']) assert.equal(pickLang({ browser: [b] }), 'es', b);
  assert.equal(pickLang({ browser: ['fr-FR', 'es-ES', 'ja-JP'] }), 'es', 'the first one the site has');
  assert.equal(pickLang({ browser: ['ja-JP', 'es-ES'] }), 'ja');
  assert.equal(pickLang({ query: 'en', stored: 'es', browser: ['es-ES'] }), 'en');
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

test('withNodes: each value where its number is, strings joined to the text, elements as they are', withTable(() => {
  const b = { tag: 'b' }, code = { tag: 'code' };
  assert.deepEqual(withNodes('Open {0} in {1}.', b, code), ['Open ', b, ' in ', code, '.']);
  // the translation moves the elements: the second one comes first
  assert.deepEqual(withNodes(tr('{0} of {1}'), b, code), [code, ' HAS ', b]);
  // a string or a number joins the text around it; empty pieces are left out
  assert.deepEqual(withNodes(tr('Length {0} km'), 12), ['KM 12 LONG']);
  assert.deepEqual(withNodes('{0}: open {1}', 'Car', b), ['Car: open ', b]);
  assert.deepEqual(withNodes('{0}{1}', b, ''), [b]);
  assert.deepEqual(withNodes('No values here.'), ['No values here.']);
  // a value missing: its number stays as written; a value is never read as a number itself
  assert.deepEqual(withNodes('{0} and {1}', b), [b, ' and {1}']);
  assert.deepEqual(withNodes('{0} {1}', '{1}', b), ['{1} ', b]);
}));

test('dateLocale: undefined in English (the browser\'s own), the language in force otherwise', () => {
  assert.equal(dateLocale(), undefined);
  _useTable('ja', {});
  try {
    assert.equal(dateLocale(), 'ja');
  } finally {
    _useTable(null);
  }
  assert.equal(dateLocale(), undefined);
});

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

test('checkEntries compares how many times each {n} and link marker occurs, not only which occur', () => {
  const used = ['A {0}', 'B {0} and {0}', 'C <a>x</a>', 'D {0} {1}'];
  const entries = { 'A {0}': 'a {0} {0}', 'B {0} and {0}': 'b {0}', 'C <a>x</a>': 'c <a>x</a> <a>y</a>', 'D {0} {1}': 'd {1} {0}' };
  const r = checkEntries(entries, used);
  assert.deepEqual(r.placeholders, ['A {0}', 'B {0} and {0}'], 'a {n} once more or once less');
  assert.deepEqual(r.markers, ['C <a>x</a>'], 'a link more');
  assert.deepEqual(checkEntries({ 'B {0} and {0}': '{0} b {0}' }, ['B {0} and {0}']).placeholders, [], 'the same count in another order');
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

test('the key check runs over every language file: a key missing from the second one fails it, and --write fills it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'langkeys-'));
  for (const d of ['js', 'data', 'lang']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'data', 'index.json'), '{"cars": []}');
  writeFileSync(join(dir, 'js', 'a.js'), "import { tr } from './i18n.js';\ntr('Hello');\ntr('New');\n");
  writeFileSync(join(dir, 'lang', 'es.json'), '{\n  "Hello": "Hola",\n  "New": "Nuevo"\n}\n');
  writeFileSync(join(dir, 'lang', 'ja.json'), '{\n  "Hello": "こんにちは"\n}\n');
  assert.deepEqual(langFiles(dir).map(f => f.split(/[\\/]/).pop()), ['es.json', 'ja.json']);
  const lines = [];
  assert.equal(main([], dir, l => lines.push(l)), 1);
  assert.deepEqual(lines, ['lang/es.json: 2 keys, 0 missing, 0 unused, 0 empty, 0 written twice',
    'lang/ja.json: 1 keys, 1 missing, 0 unused, 0 empty, 0 written twice', '  missing: New']);
  lines.length = 0;
  assert.equal(main(['--write'], dir, l => lines.push(l)), 0);
  assert.equal(readFileSync(join(dir, 'lang', 'ja.json'), 'utf8'), '{\n  "Hello": "こんにちは",\n  "New": ""\n}\n');
  assert.equal(readFileSync(join(dir, 'lang', 'es.json'), 'utf8'), '{\n  "Hello": "Hola",\n  "New": "Nuevo"\n}\n', 'the first file as it was');
});

test('the language file README tells a translator the rules', () => {
  const readme = read('lang/README.md');
  for (const s of ['{0}', '<a>', '</a>', 'left', 'English', '`es.json`', '`ja.json`']) assert.ok(readme.includes(s), s);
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
 *  storage, the browser's languages and a fetch; what boot did to them is read back from `seen`.
 *  With `canonical` (an href) the page has a <link rel="canonical">, read back as seen.canonical(). */
function fakeLoad({ search = '', hash = '', marked = null, stored = null, browser = ['en-GB'],
  answer = { ok: true, status: 200, json: async () => ({ 'Loading…': 'LOADING' }) },
  replaceState = null, canonical = null } = {}) {
  const seen = { fetched: [], replaced: [], stored: {}, warned: [] };
  const loading = text('Loading…');
  const doc = fakePage({ title: 'x', description: 'y', h1: 'z', body: [el('p', {}, loading)] });
  if (canonical !== null) {
    const link = el('link', { rel: 'canonical', href: canonical });
    const others = doc.querySelector;
    doc.querySelector = sel => (sel === 'link[rel="canonical"]' ? link : others(sel));
    seen.canonical = () => link.getAttribute('href');
  }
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

// drive round 92: a language the game ships (LANGS game: true) loads its game table, lang/<code>.game.json, beside its
// texts. answers: { file name: what fetch answers }, read off the address fetched.
function spanishLoad(answers) {
  let seen = null;
  const ok = body => ({ ok: true, status: 200, json: async () => body });
  const { env, seen: s } = fakeLoad({ marked: 'es', answer: () => {
    const file = seen.fetched.at(-1)[0].split('/').pop();
    const a = answers[file] ?? ok({});
    return typeof a === 'function' ? a() : Promise.resolve(a.ok === undefined ? ok(a) : a);
  } });
  seen = s;
  return { env, seen };
}
const TEXTS = { 'Loading…': 'CARGANDO' };
const LABELS = { setting: { 'Toe Front': 'Convergencia (frontal)' }, stage: { 'Ice Track': 'Pista de hielo' } };
/** boot, then what gameText gives for two labels; the game table is taken out again after. */
async function bootedGame(env) {
  try {
    const b = await booted(env);
    return { ...b, words: [gameText('setting', 'Toe Front'), gameText('stage', 'Ice Track')] };
  } finally {
    _useGameTable(null);
  }
}

test('boot: Spanish loads its game table beside its texts and puts both in force; Japanese, which the game lacks, loads none', async () => {
  const { env, seen } = spanishLoad({ 'es.json': TEXTS, 'es.game.json': LABELS });
  const { result, warned, tr: said, words } = await bootedGame(env);
  assert.equal(result, 'es');
  assert.equal(said, 'CARGANDO');
  assert.deepEqual(words, ['Convergencia (frontal)', 'Pista de hielo']);
  assert.deepEqual(seen.fetched.map(([url]) => url.split('/').slice(-2).join('/')), ['lang/es.json', 'lang/es.game.json']);
  assert.deepEqual(warned, []);
  // Japanese: one file, the game's labels as the data has them
  const ja = fakeLoad({ marked: 'ja' });
  const j = await bootedGame(ja.env);
  assert.equal(j.result, 'ja');
  assert.deepEqual(ja.seen.fetched.map(([url]) => url.split('/').pop()), ['ja.json']);
  assert.deepEqual(j.words, ['Toe Front', 'Ice Track']);
});

test('boot: a game table that fails leaves the page in Spanish and the game\'s labels in English, with one warning', async () => {
  const { env } = spanishLoad({ 'es.json': TEXTS, 'es.game.json': { ok: false, status: 404, json: async () => ({}) } });
  const { result, warned, tr: said, words } = await bootedGame(env);
  assert.equal(result, 'es');
  assert.equal(said, 'CARGANDO');
  assert.deepEqual(words, ['Toe Front', 'Ice Track']);
  assert.equal(warned.length, 1);
  assert.equal(warned[0][0], "lang/es.game.json did not load, so the game's labels stay in English:");
  assert.match(String(warned[0][1]), /HTTP 404/);
  // one that is not a table of texts is not used either, not even its good entries: it is not the tool's file
  for (const bad of [[], { setting: ['x'] }, { setting: { 'Toe Front': 3 } }, 'x',
    { setting: { 'Toe Front': 'Convergencia (frontal)', 'Toe Rear': 3 }, stage: { 'Ice Track': 'Pista de hielo' } },
    { ...LABELS, option: null }]) {
    const b = await bootedGame(spanishLoad({ 'es.json': TEXTS, 'es.game.json': { ok: true, status: 200, json: async () => bad } }).env);
    assert.deepEqual([b.result, b.words], ['es', ['Toe Front', 'Ice Track']], JSON.stringify(bad));
  }
});

test('boot: when the texts fail, the page is English and so are the game\'s labels, even with the game table loaded', async () => {
  const { env } = spanishLoad({ 'es.json': { ok: false, status: 500, json: async () => ({}) }, 'es.game.json': LABELS });
  const { result, warned, tr: said, words } = await bootedGame(env);
  assert.equal(result, 'en');
  assert.equal(said, 'Loading…');
  assert.deepEqual(words, ['Toe Front', 'Ice Track']);
  assert.equal(warned.length, 1);
  assert.equal(warned[0][0], 'lang/es.json did not load, so the page stays in English:');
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

// A page opened at ?lang=<code> names that address as its canonical (sitemap.xml lists it with its
// hreflang); in every other case the canonical stays as served. `marked` is what the head script
// would set for the same address, storage and browser.
const canonicalAfter = async opts => {
  const { env, seen } = fakeLoad({ canonical: './', ...opts });
  await booted(env);
  return seen.canonical?.() ?? null;
};
const FAILS = { ok: false, status: 404, json: async () => ({}) };

test('canonical: ?lang=ja and the file loads: ./?lang=ja', async () => {
  assert.equal(await canonicalAfter({ search: '?lang=ja', marked: 'ja' }), './?lang=ja');
});

test('canonical: ?lang=es and the file loads: ./?lang=es, the page Spanish, its file asked for', async () => {
  assert.equal(await canonicalAfter({ search: '?lang=es', marked: 'es' }), './?lang=es');
  const { env, seen } = fakeLoad({ search: '?lang=es-ES', marked: 'es' });
  assert.equal((await booted(env)).result, 'es');
  assert.deepEqual([seen.root.lang, seen.stored[STORAGE_KEY]], ['es', 'es']);
  assert.match(seen.fetched[0][0], /\/lang\/es\.json$/);
});

test('canonical: ?lang=JA-jp is read as ja: ./?lang=ja', async () => {
  assert.equal(await canonicalAfter({ search: '?x=1&lang=JA-jp', marked: 'ja' }), './?lang=ja');
});

test('canonical: the stored choice ja at a plain address leaves it alone', async () => {
  assert.equal(await canonicalAfter({ stored: 'ja', marked: 'ja' }), './');
});

test('canonical: the browser\'s language ja at a plain address leaves it alone', async () => {
  assert.equal(await canonicalAfter({ browser: ['ja-JP'], marked: 'ja' }), './');
});

test('canonical: ?lang=en leaves it alone, even with ja stored', async () => {
  assert.equal(await canonicalAfter({ search: '?lang=en', stored: 'ja' }), './');
});

test('canonical: ?lang=xx leaves it alone, even when the stored ja makes the page Japanese', async () => {
  assert.equal(await canonicalAfter({ search: '?lang=xx', stored: 'ja', marked: 'ja' }), './');
});

test('canonical: ?lang=ja with a file that fails leaves it alone, the page English', async () => {
  assert.equal(await canonicalAfter({ search: '?lang=ja', marked: 'ja', answer: FAILS }), './');
});

test('canonical: a page with no canonical link loads in the language all the same', async () => {
  const { env, seen } = fakeLoad({ search: '?lang=ja', marked: 'ja' });
  assert.deepEqual([(await booted(env)).result, seen.loading.nodeValue, seen.canonical], ['ja', 'LOADING', undefined]);
});

test('canonical: gears/ becomes gears/?lang=ja', async () => {
  assert.equal(await canonicalAfter({ search: '?lang=ja', marked: 'ja', canonical: 'gears/' }), 'gears/?lang=ja');
});

test('canonical: one that already holds a ? is left as it is', async () => {
  assert.equal(await canonicalAfter({ search: '?lang=ja', marked: 'ja', canonical: './?x=1' }), './?x=1');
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

test('the head script knows es: stored es, ?lang=es, browser es-ES, es-419 or es-MX mark the page Spanish', () => {
  const ES = { lang: 'es', data: 'es' };
  assert.deepEqual(runHead({ stored: 'es', browser: ['ja-JP'] }), ES);
  assert.deepEqual(runHead({ search: '?dev&lang=es', stored: 'ja' }), ES);
  for (const b of ['es-ES', 'es-419', 'es-MX', 'es']) assert.deepEqual(runHead({ browser: [b] }), ES, b);
  assert.deepEqual(runHead({ browser: ['fr-FR', 'es-ES', 'ja-JP'] }), ES);
  assert.deepEqual(runHead({ search: '?lang=en', stored: 'es', browser: ['es-ES'] }), UNTOUCHED);
});

test('the head script: storage that throws, or none at all, breaks nothing', () => {
  assert.doesNotThrow(() => runHead({ storage: 'throws' }));
  assert.deepEqual(runHead({ storage: 'throws' }), UNTOUCHED);
  assert.deepEqual(runHead({ storage: 'throws', browser: ['ja-JP'] }), JA);
  assert.deepEqual(runHead({ storage: 'missing', search: '?lang=ja' }), JA);
});

test('the head script picks what pickLang picks, for every mix of address, storage and browser', () => {
  for (const query of [null, 'ja', 'es', 'en', 'fr']) {
    for (const stored of [null, 'ja', 'es', 'en', 'de']) {
      for (const browser of [[], ['ja-JP'], ['fr-FR', 'ja'], ['en-US', 'ja-JP'], ['de'], ['es-419'], ['fr-FR', 'es-ES', 'ja']]) {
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
    [['button', 'button', 'English', 'English', 'true'], ['button', 'button', 'Español', 'Español', 'false'],
      ['button', 'button', '日本語', '日本語', 'false']]);
  const es = buildLangSwitcher(fakeDoc(), 'es', () => {});
  assert.deepEqual(es.children.map(b => b.attrs['aria-pressed']), ['false', 'true', 'false']);
  const ja = buildLangSwitcher(fakeDoc(), 'ja', () => {});
  assert.deepEqual(ja.children.map(b => b.attrs['aria-pressed']), ['false', 'false', 'true']);
});

test('the switcher: each button carries lang, so its name is read in its own language', () => {
  for (const inForce of ['en', 'es', 'ja']) {
    assert.deepEqual(buildLangSwitcher(fakeDoc(), inForce, () => {}).children.map(b => b.attrs.lang), ['en', 'es', 'ja']);
  }
});

test('the switcher: a click on another language calls the reload path, on the one in force nothing', () => {
  const chosen = [];
  const [en, es, ja] = buildLangSwitcher(fakeDoc(), 'en', code => chosen.push(code)).children;
  en.handlers.click();
  assert.deepEqual(chosen, []);
  es.handlers.click();
  ja.handlers.click();
  assert.deepEqual(chosen, ['es', 'ja']);
  const fromEs = [];
  buildLangSwitcher(fakeDoc(), 'es', code => fromEs.push(code)).children.forEach(b => b.handlers.click());
  assert.deepEqual(fromEs, ['en', 'ja']);
});

test('the switcher draws each flag at 20 x 14: the Union Jack, Spain\'s red and yellow and Japan\'s red disc', () => {
  const [en, es, ja] = buildLangSwitcher(fakeDoc(), 'en', () => {}).children;
  // red, yellow twice as tall, red: the yellow from 3.5 to 10.5 of 14
  assert.match(es.innerHTML, /viewBox="0 0 20 14"/);
  assert.match(es.innerHTML, /<rect width="20" height="14" fill="#AA151B"\/><rect y="3\.5" width="20" height="7" fill="#F1BF00"\/>/);
  assert.equal(3.5 + 7 + 3.5, 14);
  for (const b of [en, es, ja]) {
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
  // the pages' entry modules, and the three the home page's entry module imports
  for (const m of ['js/app.js', 'js/setups/page.js', 'js/drivetrain.js', 'js/theme.js', 'js/sitefooter.js',
    'js/news.js']) {
    const first = read(m).match(/^import\s+(?:[^'";]*?\s+from\s+)?'([^']+)'/m);
    assert.ok(first && /^\.\.?\/i18n\.js$/.test(first[1]), `${m}: ${first?.[1]}`);
  }
  // drive round 114: the home page loads one entry module, js/home.js (one per page: test/oneEntryModule.test.js), which
  // imports only those three, theme.js first: so js/i18n.js still runs before anything else there
  const home = read('index.html');
  assert.deepEqual([...home.matchAll(/<script type="module" src="([^"]+)">/g)].map(m => m[1]), ['js/home.js']);
  assert.deepEqual([...read('js/home.js').matchAll(/^import '([^']+)';$/gm)].map(m => m[1]),
    ['./theme.js', './sitefooter.js', './news.js']);
});

test('no module that imports tr has another variable named tr, which would hide it', () => {
  const importers = jsFiles().map(f => relative(ROOT, f).split(sep).join('/'))
    .filter(f => /^import \{[^}]*\btr\b[^}]*\} from '\.\.?\/i18n\.js'/m.test(read(f)));
  assert.deepEqual(importers, ['js/app.js', 'js/barSummary.js', 'js/charts/finalDrive.js', 'js/charts/ladder.js',
    'js/charts/powerTorque.js', 'js/charts/shiftPoints.js', 'js/charts/speedRevs.js', 'js/footer.js',
    'js/gearing.js', 'js/news.js', 'js/settingsText.js', 'js/setups/companion.js', 'js/setups/model.js',
    'js/setups/page.js', 'js/setups/savefile.js', 'js/setups/telemetry.js', 'js/setups/view3d.js', 'js/sitefooter.js', 'js/state.js',
    'js/subtitle.js', 'js/theme.js']);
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
    'Gearing and setups for Assetto Corsa Rally', 'Gearing calculator and setup studio, based on real game data.',
    'If this tool helps you, <a>subscribing to my YouTube channel</a> helps me a lot.', 'Changelog',
    'Issues and feedback', 'Language', 'Open Setups', 'Close', 'News']) {
    assert.ok(used.has(key), key);
  }
  assert.ok([...used].some(k => k.startsWith('New: every car now has a Setups tab.')));
});

// --- the scanner's plain count and imports (round 86) ------------------------------------------------

test('scanner: white space between tr and its bracket is a call, for the plain count as for the tokenizer', () => {
  const src = "tr ('Spaced');\ntr\n('Broken');\ntr `Tag ${x}`;\n";
  assert.deepEqual(keysOf(src), ['Spaced', 'Broken', 'Tag {0}']);
  assert.equal(scanSource(src).sites, 3);
  assert.equal(rawSites(src), 3);
  const dir = mkdtempSync(join(tmpdir(), 'langkeys-'));
  mkdirSync(join(dir, 'js'));
  writeFileSync(join(dir, 'js', 'a.js'), src);
  assert.deepEqual(siteMismatches(dir), []);
  // one spaced call and one the tokenizer does not read (in a comment) no longer balance out
  writeFileSync(join(dir, 'js', 'a.js'), "tr ('One');\n// tr('Two')\n");
  assert.deepEqual(siteMismatches(dir), ['js/a.js: the scanner read 1 calls and tags, the text holds 2']);
});

test('scanner: something else imported under the name tr is reported', () => {
  assert.match(problemsOf("import { say as tr } from './y.js';\ntr('a');")[0],
    /^x\.js:1: something else is imported under the name tr/);
  assert.equal(problemsOf("import { a, b as tr, c } from './y.js';").length, 1);
  assert.deepEqual(problemsOf("import { tr } from './i18n.js';\nimport { tray as t2, astr } from './y.js';"), []);
});

// --- joining sentences, and widths -------------------------------------------------------------------

test('sentences: a space between English sentences, none after a wide character, empty ones left out', () => {
  assert.equal(sentences('One.', 'Two.'), 'One. Two.');
  assert.equal(sentences('', 'One.', null, 'Two.', ''), 'One. Two.');
  assert.equal(sentences('一。', '二。'), '一。二。');
  assert.equal(sentences('一）', 'Two.'), '一）Two.');
  assert.equal(sentences('One.'), 'One.');
  assert.equal(sentences(), '');
  assert.ok(isWide('日') && isWide('。') && isWide('（') && !isWide('a') && !isWide('·') && !isWide('—'));
});

test('the width estimates count a Japanese character as two Latin ones', async () => {
  const { charUnits, tipWidth } = await import('../js/svg.js');
  const { floorValueX } = await import('../js/charts/shiftPoints.js');
  assert.equal(charUnits('abc'), 3);
  assert.equal(charUnits('日本語'), 6);
  assert.equal(charUnits('3速 · 6200 rpm'), 14);
  assert.equal(charUnits(42), 2);
  assert.equal(tipWidth(['日本語']), tipWidth(['abcdef']));
  assert.equal(tipWidth(['日本語', 'abc']), 6 * 6.4 + 22);
  // a label is kept off the plot edge by its estimated width: two wide characters need 4 widths
  assert.equal(floorValueX(132 + 12 + 4 * 6.4, '日本', 132), 132 + 4 * 6.4);
  assert.equal(floorValueX(132 + 12 + 3 * 6.4, '日本', 132), null);
});

// --- the Gearing tab's hard cases, with a made-up table ----------------------------------------------

const GEARING = {
  'Rev floor': 'FLOOR', 'Lower rev floor by 100 rpm': 'FLOOR DOWN 100 rpm', 'Raise rev floor by 100 rpm': 'FLOOR UP 100 rpm',
  'Rev ceiling': 'CEILING', 'Lower rev ceiling by 100 rpm': 'CEILING DOWN 100 rpm',
  'Raise rev ceiling by 100 rpm': 'CEILING UP 100 rpm',
  'A loaded tyre rolls on a smaller radius than the stored one. This factor was fitted against measured in-game top speeds, and is applied to every car and surface. Edit it and every chart redraws.': '係数。',
  'A loaded tyre rolls on a smaller radius than the stored one. This factor was fitted against measured in-game top speeds on {0} car ({1}), and is applied to every car and surface. Edit it and every chart redraws.': '{0}台（{1}）の係数。',
  'A loaded tyre rolls on a smaller radius than the stored one. This factor was fitted against measured in-game top speeds on {0} cars ({1}), and is applied to every car and surface. Edit it and every chart redraws.': '{0}台たち（{1}）の係数。',
  one: '1', two: '2', ten: '10',
  'Measured in game with telemetry.': '計測済み。', 'If your limiter differs, edit it here.': '編集できます。',
  'Read from the ACR {0} game files.': 'ACR {0}から。', 'Generated {0}.': '{0}生成。',
  '{0} speed': '{0}段', '{0} gear set': 'セット{0}つ', '{0} gear sets': 'セット{0}種',
  'rev limit {0} rpm': 'リミット {0} rpm', 'engine {0}': 'エンジン {0}', 'peak power {0}': '出力 {0}',
  'peak torque {0}': 'トルク {0}', '{0} hp at {1} rpm': '{0} hp／{1} rpm', '{0} Nm at {1} rpm': '{0} Nm／{1} rpm',
  'inline-4': '直4', 'inline-5': '直5', V6: 'V6型', turbo: 'ターボ', 'supercharger and turbo': 'SC＋ターボ', 'mid-mounted': 'ミッド',
  'front-mounted': 'フロント', '{0}, {1}': '{0}・{1}', '{0} {1}': '{0}{1}', '{0} {1}, {2}': '{0}{1}・{2}',
  '{0}, {1}, {2}': '{0}・{1}・{2}',
  'Gear set: {0} ({1}-speed)': 'セット：{0}（{1}段）', 'Gears: {0}': 'ギア：{0}', 'Dry tarmac': 'ドライ',
  'Top speed per gear ({0}, {1} rpm): {2} km/h': '最高速（{0}、{1} rpm）：{2} km/h',
  'Rolling radius factor: {0}': '係数：{0}', 'Final drive: fixed': 'ファイナル：固定',
  'front diff': 'Fデフ', 'rear diff': 'Rデフ', 'centre diff': 'Cデフ', 'Front diff': 'FRONT', '{0} and {1}': '{0}と{1}',
  'Rows are {0} on the same ratio, with {1} as selected.': '行は{0}が同じ比、{1}はそのまま。',
  '100% is the shortest.': '100%が最短。', 'Speed is top gear of {0} at the rev limit.': '{0}のトップ。',
  'Speed is top gear of {0} at the {1} rpm rev ceiling.': '{0}のトップ、{1} rpm。', 'gear set {0}': 'Gear set {0}',
  'Click a row to use that final drive.': 'クリックで選択。',
  '<a>{0} changelog</a>: what changed in this car’s data with each game release.': '<a>{0}の履歴</a>：変更点。',
};
const withGearing = fn => async () => {
  _useTable('xx', GEARING);
  try { await fn(); } finally { _useTable(null); }
};
const loadCar = slug => JSON.parse(read(`data/${slug}.json`));

test('the − and + names of the rev floor and ceiling are whole keys, never built from a noun', withGearing(async () => {
  const { rpmControlNames } = await import('../js/state.js');
  assert.deepEqual(rpmControlNames('floor'), { label: 'FLOOR', lower: 'FLOOR DOWN 100 rpm', raise: 'FLOOR UP 100 rpm' });
  assert.deepEqual(rpmControlNames('ceil'), { label: 'CEILING', lower: 'CEILING DOWN 100 rpm', raise: 'CEILING UP 100 rpm' });
}));

test('factorNote: one key without cars, one for one car, one for several, the count a word of its own', withGearing(async () => {
  const { factorNote } = await import('../js/footer.js');
  assert.equal(factorNote({}), '係数。');
  assert.equal(factorNote({ fit: { cars: ['A'] } }), '1台（A）の係数。');
  assert.equal(factorNote({ fit: { cars: ['A', 'B'] } }), '2台たち（A, B）の係数。');
  assert.equal(factorNote({ fit: { cars: [...'ABCDEFGHIJ'] } }), `10台たち（${[...'ABCDEFGHIJ'].join(', ')}）の係数。`);
  // past the words: the number itself
  assert.equal(factorNote({ fit: { cars: [...'ABCDEFGHIJK'] } }), `11台たち（${[...'ABCDEFGHIJK'].join(', ')}）の係数。`);
}));

test('revLimitNote and dataLine: each sentence a key, joined without a space after a Japanese one', withGearing(async () => {
  const { dataLine, revLimitNote } = await import('../js/footer.js');
  assert.equal(revLimitNote('measured'), '計測済み。編集できます。');
  assert.equal(revLimitNote('nobody-knows'), '編集できます。');
  assert.equal(revLimitNote('toString'), '編集できます。');
  assert.equal(dataLine({ game_version: '0.7', generated: '2026-11-27' }), 'ACR 0.7から。2026-11-27生成。');
}));

test('the line under the name: each fact a key, the figure where its {0} is; one gear set and several', withGearing(async () => {
  const { subtitleFacts, subtitleText } = await import('../js/subtitle.js');
  const audi = loadCar('audi-quattro-gr4-1981');
  const one = { ...audi, gear_sets: audi.gear_sets.slice(0, 1) };
  const [first, second] = subtitleFacts(one, 'hp');
  assert.equal(subtitleText(first), `${one.gear_sets[0].gears.length}段 · セット1つ · リミット ${audi.engine.redline} rpm`);
  const many = subtitleFacts(audi, 'hp')[0];
  assert.match(subtitleText(many), new RegExp(`^\\d+(–\\d+)?段 · セット${audi.gear_sets.length}種 · リミット `));
  assert.ok(audi.gear_sets.length > 1);
  assert.match(subtitleText(second), /^エンジン \d\.\d L 直5ターボ・フロント · 出力 \d+ hp／\d+ rpm · トルク \d+ Nm／\d+ rpm/);
}));

test('engineText: the words and the pattern that joins them are both translated, for every shape', withGearing(async () => {
  const { engineText } = await import('../js/charts/powerTorque.js');
  const shapes = [
    [{ type: 'V6', displacementCc: 2418, induction: 'Natural' }, '2.4 L V6型'],
    [{ type: 'V6', displacementCc: 2418, induction: 'Natural', position: 'mid' }, '2.4 L V6型・ミッド'],
    [{ type: 'Inline4', displacementCc: 1998, induction: 'Turbo' }, '2.0 L 直4ターボ'],
    [{ type: 'Inline4', displacementCc: 1998, induction: 'Turbo', position: 'front' }, '2.0 L 直4ターボ・フロント'],
    [{ type: 'Inline4', displacementCc: 1759, induction: 'Volumetric&Turbo' }, '1.8 L 直4・SC＋ターボ'],
    [{ type: 'Inline4', displacementCc: 1759, induction: 'Volumetric&Turbo', position: 'mid' }, '1.8 L 直4・SC＋ターボ・ミッド'],
    [{ induction: 'Turbo' }, 'ターボ'],
    [{ induction: 'Turbo', position: 'mid' }, 'ターボ・ミッド'],
    [{ induction: 'Volumetric&Turbo' }, 'SC＋ターボ'],
    [{ induction: 'Volumetric&Turbo', position: 'front' }, 'SC＋ターボ・フロント'],
    [{ position: 'mid' }, 'ミッド'],
    [{ displacementCc: 2418 }, '2.4 L'],
    [{}, ''],
    // what it has no words for, as the game spells it: a type in place, an induction after a comma
    [{ type: 'W12', displacementCc: 2418, induction: 'Electric', position: 'mid' }, '2.4 L W12・Electric・ミッド'],
    [{ type: 'V6', induction: 'Electric' }, 'V6型・Electric'],
    [{ induction: 'Electric' }, 'Electric'],
    [{ type: 'V6', position: 'Front' }, 'V6型'],
  ];
  for (const [layout, want] of shapes) assert.equal(engineText(layout), want, JSON.stringify(layout));
}));

test('Copy settings: every line of the clipboard text in the language in force', withGearing(async () => {
  const { settingsText } = await import('../js/settingsText.js');
  const { defaultState } = await import('../js/state.js');
  const car = loadCar('lancia-stratos');
  const state = { ...defaultState(car), k: 0.97 };
  const english = (() => { _useTable(null); try { return settingsText(car, state).split('\n'); } finally { _useTable('xx', GEARING); } })();
  const lines = settingsText(car, state).split('\n');
  assert.deepEqual(lines, [
    'Lancia Stratos HF 1976',
    'セット：Gear set 1（5段）',
    english[2], // Primary Gear: the game's own name
    english[3], // Differential Ratio Rear: the game's own name
    'ギア：42//15 · 39//19 · 34//21 · 33//25 · 30//26',
    english[5].replace(/^Top speed per gear \(Dry tarmac, (\d+) rpm\): (.*) km\/h$/, '最高速（ドライ、$1 rpm）：$2 km/h'),
    '係数：0.97',
  ]);
  assert.match(english[2], /^Primary Gear: /);
  assert.match(english[3], /^Differential Ratio Rear: /);
  assert.notEqual(lines[5], english[5]);
  // a car with a fixed final drive
  const fixed = loadCar('hyundai-i20-rally2-2021');
  assert.ok(settingsText(fixed, defaultState(fixed)).split('\n').includes('ファイナル：固定'));
}));

test('the Final drive caption: each sentence a key, the settings named in the language in force', withGearing(async () => {
  const { caption } = await import('../js/charts/finalDrive.js');
  const { defaultState } = await import('../js/state.js');
  const car = loadCar('peugeot-206-wrc-1999');
  const step = car.final_drive.settings.find(s => s.key === 'cdr').stock;
  assert.equal(caption(car, defaultState(car)),
    `行はFデフとRデフが同じ比、Cデフ ${step}はそのまま。100%が最短。Gear set 1のトップ。クリックで選択。`);
}));

test('a gear set named inside the Final drive caption: lower case in English, as the label in another language, an odd label as the data has it', async () => {
  const { caption } = await import('../js/charts/finalDrive.js');
  const { defaultState } = await import('../js/state.js');
  const car = loadCar('hyundai-i20-rally2-2021');
  const named = (labels, set, ceil) => {
    const c = { ...car, gear_sets: car.gear_sets.map((s, i) => ({ ...s, label: labels[i] ?? s.label })) };
    return caption(c, { ...defaultState(c), set, ...(ceil ? { ceil } : {}) });
  };
  const sets = car.gear_sets.map((s, i) => `Gear set ${i + 1}`);
  assert.ok(sets.length >= 2 && car.gear_sets.every((s, i) => s.label === sets[i]), 'the data names its sets by place');
  const ceil = car.engine.redline - 500;
  // English: the sentence as before, the name in lower case
  assert.ok(named(sets, 1).includes('Speed is top gear of gear set 2 at the rev limit.'));
  assert.ok(named(sets, 1, ceil).includes(`Speed is top gear of gear set 2 at the ${ceil} rpm rev ceiling.`));
  // a label other than "Gear set" and its place: as the data has it, in both languages
  assert.ok(named(['Rally', 'Gear set 7'], 0).includes('top gear of Rally at'));
  assert.ok(named(['Rally', 'Gear set 7'], 1).includes('top gear of Gear set 7 at'));
  _useTable('xx', GEARING);
  try {
    assert.ok(named(sets, 1).includes('Gear set 2のトップ。'));
    assert.ok(named(sets, 1, ceil).includes(`Gear set 2のトップ、${ceil} rpm。`));
    assert.ok(named(['Rally', 'Gear set 7'], 0).includes('Rallyのトップ。'));
    assert.ok(named(['Rally', 'Gear set 7'], 1).includes('Gear set 7のトップ。'));
  } finally {
    _useTable(null);
  }
});

test('lang/ja.json writes Gear set as the game does, in every value that names it', () => {
  const ja = JSON.parse(read('lang/ja.json'));
  const naming = Object.keys(ja).filter(k => /gear set/i.test(k));
  assert.ok(naming.length >= 8, naming.join(' | '));
  for (const key of naming) assert.match(ja[key], /Gear set/, key);
  assert.deepEqual(Object.keys(ja).filter(k => ja[k].includes('ギアセット')), []);
  assert.equal(ja['Gear set'], 'Gear set');
  assert.equal(ja['gear set {0}'], 'Gear set {0}');
});

test('lang/es.json names Gear set as the game\'s Spanish does, Conjunto de cambios, in every value that names it', () => {
  const es = JSON.parse(read('lang/es.json'));
  const naming = Object.keys(es).filter(k => /gear set/i.test(k));
  assert.ok(naming.length >= 8, naming.join(' | '));
  for (const key of naming) assert.match(es[key], /[Cc]onjuntos? de cambios/, key);
  assert.deepEqual(Object.keys(es).filter(k => /Gear set|juego de marchas/.test(es[k])), []);
  assert.equal(es['Gear set'], 'Conjunto de cambios');
  assert.equal(es['gear set {0}'], 'conjunto de cambios {0}');
});

test('the changelog line and the names of the surfaces are read in the language in force', withGearing(async () => {
  const { CHANGELOG } = await import('../js/footer.js');
  const { SURFACES } = await import('../js/gearing.js');
  assert.deepEqual(parts(CHANGELOG.text('Mini')), ['', 'Miniの履歴', '：変更点。']);
  assert.equal(SURFACES.find(s => s.key === 'Tarmac_Dry').label, 'ドライ');
  assert.equal(SURFACES.find(s => s.key === 'Gravel').label, 'Gravel', 'no translation: the English');
}));

// --- the net for texts forgotten on the Gearing tab ----------------------------------------------------

/**
 * Literals of the Gearing tab's modules that are not visitor text, each with why. A text a visitor
 * reads goes through tr instead of onto this list.
 */
const NOT_VISITOR_TEXT = new Map([
  ['cap borrowed', 'CSS class names'],
  ['cap formula', 'CSS class names'],
  ['cap axlewarn', 'CSS class names'],
  ['unitbox ratiobox', 'CSS class names'],
  ['ctl fdreadbox', 'CSS class names'],
  ['rowlbl hit', 'CSS class names'],
  ['Primary Gear', "game's setting name"],
  ['Differential Ratio Front', "game's setting name"],
  ['Differential Ratio Rear', "game's setting name"],
  ['Center Differential Ratio', "game's setting name"],
  ['Center Ratio to Front', "game's setting name"],
  ['Center Ratio to Rear', "game's setting name"],
  ['Gear set {0}', "data's name compared"],
  ['{0}: a final-drive combo is required for this car ', 'thrown programming error'],
  ['(fixed_final_drive is null, so there is no ratio below the gearbox without one)', 'thrown programming error'],
  ['no answer in {0} ms', 'console warning text'],
  ['lang/{0} did not load, so {1} in English:', 'console warning text'],
  ['the page stays', 'console warning text'],
  ["the game's labels stay", 'console warning text'],
  ['The page language could not be set up, so the page stays in English:', 'console warning text'],
]);

/** js/app.js and every module it imports, by following the import statements; js/setups/ is left out. */
function gearingModules() {
  const seen = new Set();
  const todo = ['js/app.js'];
  while (todo.length) {
    const file = todo.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const m of read(file).matchAll(/^\s*(?:import|export)\s+(?:[^'";]*?\s+from\s+)?'(\.[^']+)'/gm)) {
      const path = new URL(m[1], `file:///root/${file}`).pathname.slice('/root/'.length);
      if (!path.startsWith('js/setups/')) todo.push(path);
    }
  }
  return [...seen].sort();
}

// two English words: a capital letter or a lower-case word, a space, another word (a word joined to
// another by - or /, as in front-mounted or km/h, is not one on its own); markup (an HTML
// or SVG tag, also one cut off at the literal's end) is not text and is taken out first
const ENGLISH = /(?<![\w/-])[A-Za-z][a-z]* +[A-Za-z][a-z]*(?![\w/-])/;
const notMarkup = text => text.replace(/<[^>]*(?:>|$)/g, ' ');

test('the Gearing tab: no string or template with two English words in a row outside tr, but the listed ones', () => {
  const files = gearingModules();
  // the walk reaches the page's modules and stops at the Setups tab
  for (const f of ['js/app.js', 'js/footer.js', 'js/gearing.js', 'js/gearSync.js', 'js/settingsText.js',
    'js/barSummary.js', 'js/hover.js', 'js/svg.js', 'js/state.js', 'js/subtitle.js', 'js/charts/finalDrive.js',
    'js/charts/ladder.js', 'js/charts/powerTorque.js', 'js/charts/shiftPoints.js', 'js/charts/speedRevs.js']) {
    assert.ok(files.includes(f), f);
  }
  assert.ok(!files.some(f => f.startsWith('js/setups/')));
  const found = [];
  const listed = new Set();
  for (const f of files) {
    for (const { text, line } of scanSource(read(f), f).literals) {
      if (!ENGLISH.test(notMarkup(text))) continue;
      if (NOT_VISITOR_TEXT.has(text)) listed.add(text);
      else found.push(`${f}:${line}: ${JSON.stringify(text)}`);
    }
  }
  assert.deepEqual(found, [], 'wrap these in tr, or list them with the reason they are not visitor text');
  // every entry on the list is still in the code, and has a three-word reason
  assert.deepEqual([...NOT_VISITOR_TEXT.keys()].filter(k => !listed.has(k)), []);
  for (const reason of NOT_VISITOR_TEXT.values()) assert.equal(reason.split(' ').length, 3, reason);
});

// The keys with no words in them, and every place each is used: such a key reads the same
// wherever it goes, so its translation cannot be fitted to one place (lang/README.md shows each to
// the translator). `{0}, {1}` already has two meanings: the engine's line and the caption's list.
const WORDLESS_KEYS = {
  '{0}, {1}': { 'js/charts/finalDrive.js': 1, 'js/charts/powerTorque.js': 3 },
  '{0} {1}': { 'js/charts/powerTorque.js': 1 },
  '{0} {1}, {2}': { 'js/charts/powerTorque.js': 1 },
  '{0}, {1}, {2}': { 'js/charts/powerTorque.js': 1 },
  // round 101: the tooltips of the G chart and of the panel's car on the Setups page
  '{0} / {1}': { 'js/setups/page.js': 1 },
  '{0} {1}% / {2} {3}%': { 'js/setups/page.js': 1 },
};
const wordless = key => !/\p{L}/u.test(key.replace(/\{\d+\}/g, ''));

test('a key with no words in it is used only where listed', () => {
  const sites = {};
  for (const f of jsFiles(ROOT)) {
    const file = relative(ROOT, f).split(sep).join('/');
    for (const { key } of scanSource(readFileSync(f, 'utf8'), file).keys) {
      if (!wordless(key)) continue;
      sites[key] ??= {};
      sites[key][file] = (sites[key][file] ?? 0) + 1;
    }
  }
  assert.deepEqual(sites, WORDLESS_KEYS, 'a key with no words in it reads the same wherever it is used: '
    + 'make a key with words for the new place instead (README.md, Languages)');
  // and every language file has these and no other
  for (const file of langFiles(ROOT)) {
    const keys = Object.keys(JSON.parse(readFileSync(file, 'utf8'))).filter(wordless);
    assert.deepEqual(keys.sort(), Object.keys(WORDLESS_KEYS).sort(), file);
  }
  assert.ok(wordless('{0} · {1}') && !wordless('{0} and {1}') && !wordless('{0}段'));
});

test('lang/README.md shows the translator each key with no words or only a word or two', () => {
  const readme = read('lang/README.md');
  for (const key of [...Object.keys(WORDLESS_KEYS), '{0} and {1}', '`one`', '`front diff`',
    '{0}  ({1}-speed)', '{0}   ({1}-speed)', 'Gear set']) {
    assert.ok(readme.includes(key), key);
  }
});

test('the net: a forgotten text is found, a wrapped one and markup are not', () => {
  const lits = src => scanSource(src).literals.map(l => l.text).filter(t => ENGLISH.test(notMarkup(t)));
  assert.deepEqual(lits("h('p', {}, 'Rev limit'); h('p', {}, tr('Known limits'));"), ['Rev limit']);
  assert.deepEqual(lits("x = `${n} gear sets`; y = tr`${n} gear sets`; z = `${tr('a b')} c`;"), ['{0} gear sets']);
  assert.deepEqual(lits("tr('A {0}', cond ? 'two words' : 'x')"), ['two words']);
  assert.deepEqual(lits("s = '<svg class=\"flag\" viewBox=\"0\" '; t = '<rect width=\"6\"/>'; u = 'a-b c-d'; v = 'km/h rpm'"), []);
  assert.deepEqual(lits("c = 'Primary Gear'"), ['Primary Gear']);
});

test('Shift points sizes its readout and chips, and Final drive its rows, by the width estimate', withGearing(async () => {
  _useTable('xx', { ...GEARING, 'gear {0}': '{0}速', '↑ upshift': '↑ シフトアップ', '↓ downshift': '↓ シフトダウン',
    'over limit': 'リミット超過', selected: '選択中', 'final drive {0}': 'ファイナルギア {0}',
    'with primary gear {0}': 'プライマリーギア込み {0}' });
  const { charUnits } = await import('../js/svg.js');
  const shiftPoints = await import('../js/charts/shiftPoints.js');
  const finalDrive = await import('../js/charts/finalDrive.js');
  const { defaultState, setRatio } = await import('../js/state.js');
  const make = tag => ({
    tag, attrs: {}, style: {}, children: [], textContent: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    appendChild(n) { this.children.push(n); return n; },
    removeChild(n) { this.children.splice(this.children.indexOf(n), 1); return n; },
    addEventListener() {},
    get firstChild() { return this.children[0] ?? null; },
  });
  globalThis.document = { createElementNS: (_, tag) => make(tag) };
  try {
    const stratos = loadCar('lancia-stratos');
    const svg = make('svg');
    // third gear at a speed where the downshift is over the limit: a readout and two chips
    shiftPoints.render(svg, stratos, defaultState(stratos), { gear: 2, speed: 150 });
    const kids = svg.children;
    const boxed = kids.filter((n, i) => n.tag === 'text' && kids[i - 1]?.tag === 'rect');
    assert.equal(boxed.length, 3);
    for (const t of boxed) {
      const rect = kids[kids.indexOf(t) - 1];
      const pad = /km\/h/.test(t.textContent) ? 24 : 18;
      assert.equal(Number(rect.attrs.width), charUnits(t.textContent) * 6.4 + pad, t.textContent);
    }
    assert.ok(boxed.some(t => t.textContent.includes('3速')) && boxed.some(t => t.textContent.includes('リミット超過')),
      boxed.map(t => t.textContent).join(' | '));

    // the 206 on its longest row, so the selected row's note follows the longest bar
    const p206 = loadCar('peugeot-206-wrc-1999');
    let state = defaultState(p206);
    for (const key of p206.final_drive.rows) {
      const steps = p206.final_drive.settings.find(s => s.key === key).steps;
      state = setRatio(p206, state, key, steps.length - 1);
    }
    const fd = make('svg');
    finalDrive.render(fd, p206, state, () => {});
    const rows = fd.children.filter(n => n.tag === 'text' && /km\/h/.test(n.textContent));
    assert.ok(rows.some(t => t.textContent.includes('選択中 · ファイナルギア')));
    for (const t of rows) assert.ok(Number(t.attrs.x) + charUnits(t.textContent) * 6.4 <= 1086, t.textContent);
  } finally {
    delete globalThis.document;
  }
}));

// --- the Setups tab's hard cases, with a made-up table ------------------------------------------------

const SETUPS = {
  '{0}: replay is not available for this car yet.': '{0}：リプレイなし。',
  '{0}: open this drive on {1}': '{1}で{0}を開く',
  "that car's page": 'その車のページ',
  "{0}: open this drive on that car's page: {1} or {2}": '{1}か{2}で{0}を開く',
  "{0}: open this drive on that car's page: {1}, {2} or {3}": '{0}を開く：{1}・{2}か{3}',
  'Allowed: {0} to {1}': '範囲：{0}～{1}', 'Not a number': '数値でない',
  'Rounded to {0}: the game moves in steps of {1}': '{0}に丸め：{1}刻み',
  '{0} to {1} {2}.': '{0}～{1} {2}。', '{0} to {1}.': '{0}～{1}。', 'Click or drag to set.': 'クリックで設定。',
  'Not saved: {0}': '未保存：{0}', 'Not saved: the game is running.': '未保存：起動中。',
  'Close the game and press Save again.': '終了して保存。',
  'Save file size field does not match the file': 'サイズ不一致',
  'No drive recorded yet.': '走行なし。', 'The companion app keeps the last {0} minutes of driving while the game runs.': '直近{0}分。',
  'started {0} ({1})': '{0}開始（{1}）', '{0} min ago': '{0}分前', 'still driving': '走行中',
};
const withSetups = fn => async () => {
  _useTable('ja', SETUPS);
  try { await fn(); } finally { _useTable(null); }
};

test('otherCarLine: one key for one page, two and three or more, the links where the translation puts them', withSetups(async () => {
  const { otherCarLine } = await import('../js/setups/telemetry.js');
  const page = n => ({ slug: `s${n}`, name: `N${n}` });
  const index = n => ({ Car: Array.from({ length: n }, (_, i) => page(i + 1)) });
  assert.deepEqual(otherCarLine('Car', index(0), 'me'), [{ text: 'Car：リプレイなし。' }]);
  assert.deepEqual(otherCarLine('Car', index(1), 'me'), [{ text: 'その車のページ', slug: 's1' }, { text: 'でCarを開く' }]);
  assert.deepEqual(otherCarLine('Car', index(2), 'me'),
    [{ text: 'N1', slug: 's1' }, { text: 'か' }, { text: 'N2', slug: 's2' }, { text: 'でCarを開く' }]);
  assert.deepEqual(otherCarLine('Car', index(3), 'me'), [{ text: 'Carを開く：' }, { text: 'N1', slug: 's1' }, { text: '・' },
    { text: 'N2', slug: 's2' }, { text: 'か' }, { text: 'N3', slug: 's3' }]);
  // past three, the names before the last two are joined as the key joins {1} and {2}
  assert.deepEqual(otherCarLine('Car', index(4), 'me').map(p => p.text).join('|'), 'Carを開く：|N1|・|N2|・|N3|か|N4');
  _useTable(null);
  assert.equal(otherCarLine('Car', index(4), 'me').map(p => p.text).join(''),
    "Car: open this drive on that car's page: N1, N2, N3 or N4");
}));

test('model.js: its errors and notes, and the range sentence with and without its unit and its second sentence', withSetups(async () => {
  const { check, parse, rangeTip } = await import('../js/setups/model.js');
  const p = { kind: 'float', min: 0, max: 0.25, step: 0.005, unit: 'm' };
  assert.deepEqual(parse(p, 'abc'), { ok: false, error: '数値でない' });
  assert.deepEqual(check(p, 1), { ok: false, error: '範囲：0.000～0.250' });
  assert.deepEqual(check(p, 0.1212), { ok: true, value: 0.12, note: '0.120に丸め：0.005刻み' });
  assert.equal(rangeTip(p), '0～0.25 m。クリックで設定。');
  assert.equal(rangeTip(p, true), '0～0.25 m。');
  assert.equal(rangeTip({ ...p, unit: '' }, true), '0～0.25。');
}));

test('the companion app\'s refusals, the save file\'s errors and the replay list\'s lines, in the language in force', withSetups(async () => {
  const { CompanionError, refusalText } = await import('../js/setups/companion.js');
  const { parseSave } = await import('../js/setups/savefile.js');
  const { driveLine, noDriveText } = await import('../js/setups/telemetry.js');
  assert.equal(refusalText(new CompanionError('game-running')), '未保存：起動中。終了して保存。');
  assert.equal(refusalText(new CompanionError('failed', 'x', 'disk full')), '未保存：disk full', 'the app\'s reason as it is');
  assert.equal(refusalText(new Error('boom')), '未保存：boom');
  const mark = new TextEncoder().encode('CarSetupsSaveGameData');
  const bytes = new Uint8Array([22, 0, 0, 0, ...mark, 0, 9, 0, 0, 0, 1, 2, 3]);
  assert.throws(() => parseSave(bytes), /^Error: サイズ不一致$/);
  assert.equal(noDriveText(900), '走行なし。直近15分。');
  // the time of day in the language in force
  const started = new Date(2026, 11, 7, 14, 5, 9);
  const time = started.toLocaleTimeString('ja', { hour: '2-digit', minute: '2-digit' });
  assert.equal(driveLine({ started, seconds: 82, km: null, live: true }, new Date(2026, 11, 7, 14, 11, 30)),
    `${time}開始（6分前） · 走行中`);
}));

// --- the net for texts forgotten on the Setups tab -------------------------------------------------------

/**
 * Literals of the Setups tab's finished modules that are not visitor text, each with why. Errors
 * "told by code" are never shown: the page picks its own sentence by the error's code.
 */
const SETUPS_NOT_VISITOR_TEXT = new Map([
  ['Not connected to the companion app', 'told by code'],
  ['The companion app did not answer', 'told by code'],
  ['The companion app is too old for this page', 'told by code'],
  ['The companion app was not found', 'told by code'],
  ['Not the companion app', 'told by code'],
  ['There is no save file', 'told by code'],
  ['The companion app could not write the save', 'told by code'],
  ['The companion app keeps no recordings', 'told by code'],
  ['The companion app could not list its recordings', 'told by code'],
  ['Unexpected answer {0}', 'told by code'],
  ['That recording is no longer kept', 'told by code'],
  ['The companion app could not hand over the recording', 'told by code'],
  ['The game is running', 'told by code'],
  ['too short', 'told by code'],
  ['not a drive file', 'told by code'],
  ['the header reaches past the end', 'told by code'],
  ['the header is not JSON', 'told by code'],
  ['the header is not an object', 'told by code'],
  ['no version', 'told by code'],
  ['saved by a newer version', 'told by code'],
  ['a column', 'told by code'],
  ['a column twice', 'told by code'],
  ['the columns are longer than the file', 'told by code'],
  ['the columns are shorter than the file', 'told by code'],
  ['the column {0}', 'told by code'],
  ['the time', 'told by code'],
  ['the time is too long', 'told by code'],
  ['joint {0}: type {1} is not modelled', 'thrown programming error'],
  ['joint {0}: unknown body', 'thrown programming error'],
  ['{0}: no solution (residual {1})', 'thrown programming error'],
  ['bodyFloor: no centre-strip row between the axles', 'thrown programming error'],
  ['rideRefOfLanes: no lane reaches the {0} axle', 'thrown programming error'],
  ['{0} (other side)', 'internal joint name'],
  ['Length {0} is not a whole number of {1}-byte records', 'thrown programming error'],
  ['12px "SF Mono",Menlo,Consolas,"Hiragino Sans","Yu Gothic UI","Meiryo",monospace', 'canvas font names'],
  // page.js (round 88)
  ['10px -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif', 'canvas font names'],
  ['The kept setup from a drive file or a link could not be restored:', 'console warning text'],
  ['The save file could not be kept in the browser:', 'console warning text'],
  ['The link could not be read:', 'console warning text'],
  ['The saved setup could not be shown:', 'console warning text'],
  ['The drive could not be kept in the browser:', 'console warning text'],
  ['The kept drive could not be shown:', 'console warning text'],
  ['The drives could not be listed:', 'console warning text'],
  ['The drive could not be loaded:', 'console warning text'],
  ['The drive file could not be read:', 'console warning text'],
  ['The drive could not be saved:', 'console warning text'],
  ['The drive could not be drawn with this setup:', 'console warning text'],
  ['Car Lab ', "site's own name"],
  ['Snow', 'game surface id'],
  ['Front', 'game axle name'],
  ['Rear', 'game axle name'],
  ['Camber', 'game setting suffix'],
  ['Toe', 'game setting suffix'],
  ['Disc', 'game setting suffix'],
  ['Tab', 'keyboard key name'],
  ['Enter', 'keyboard key name'],
  ['Escape', 'keyboard key name'],
  ['readwarn bad', 'CSS class names'],
  ['replayline need', 'CSS class names'],
  ['replayline bad', 'CSS class names'],
  ['replayline hint', 'CSS class names'],
  ['swatch air', 'CSS class names'],
  ['swatch bump', 'CSS class names'],
  ['swatch slide', 'CSS class names'],
  ['panel viewpanel', 'CSS class names'],
  ['viewctl viewopts', 'CSS class names'],
  ['exag weld', 'CSS class names'],
  ['exag pinbox', 'CSS class names'],
  ['savemsg bad', 'CSS class names'],
  ['cap axlewarn', 'CSS class names'],
  ['cap lockline', 'CSS class names'],
  ['cap changedline', 'CSS class names'],
  ['ctl tyrectl', 'CSS class names'],
  ['readsvg readtop', 'CSS class names'],
]);

/** The Setups tab's modules this net covers: every module under js/setups/, the page itself included (round 88). */
const setupsModules = () => readdirSync(new URL('../js/setups/', import.meta.url))
  .filter(f => f.endsWith('.js')).map(f => `js/setups/${f}`).sort();

// a single word with a capital and at least three letters: one of this tab's many one-word labels
const LABEL = /^[A-Z][a-z]{2,}$/;

test('the Setups tab: no string or template with two English words in a row, or one capitalised word, outside tr, but the listed ones', () => {
  const files = setupsModules();
  for (const f of ['js/setups/companion.js', 'js/setups/model.js', 'js/setups/savefile.js', 'js/setups/telemetry.js',
    'js/setups/view3d.js', 'js/setups/drivefile.js', 'js/setups/kinematics.js', 'js/setups/page.js']) {
    assert.ok(files.includes(f), f);
  }
  const found = [];
  const listed = new Set();
  for (const f of files) {
    for (const { text, line } of scanSource(read(f), f).literals) {
      if (!ENGLISH.test(notMarkup(text)) && !LABEL.test(text.trim())) continue;
      if (SETUPS_NOT_VISITOR_TEXT.has(text)) listed.add(text);
      else found.push(`${f}:${line}: ${JSON.stringify(text)}`);
    }
  }
  assert.deepEqual(found, [], 'wrap these in tr, or list them with the reason they are not visitor text');
  assert.deepEqual([...SETUPS_NOT_VISITOR_TEXT.keys()].filter(k => !listed.has(k)), []);
  for (const reason of SETUPS_NOT_VISITOR_TEXT.values()) assert.equal(reason.split(' ').length, 3, reason);
});

test('the Setups net catches a one-word label and two words, not a wrapped one, a short word or a game id', () => {
  const caught = src => scanSource(src).literals.map(l => l.text)
    .filter(t => ENGLISH.test(notMarkup(t)) || LABEL.test(t.trim()));
  assert.deepEqual(caught("h('button', {}, 'Connect'); h('b', {}, tr('Cancel')); x = 'Not saved'"), ['Connect', 'Not saved']);
  assert.deepEqual(caught("a = 'On'; b = 'R'; c = 'GravelHard'; d = 'm'; e = 'front'"), []);
});
