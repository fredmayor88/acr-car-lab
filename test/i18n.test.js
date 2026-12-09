import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LANGS, STORAGE_KEY, _useTable, lang, parts, pickLang, t, translatePage, withoutLang }
  from '../js/i18n.js';
import { KEEP, checkEntries, formatEntries, langFiles, pageTexts, scanSource, sourceProblems,
  usedKeys } from '../tools/langKeys.mjs';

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

test('in Node the language is English and t gives back its argument', () => {
  assert.equal(lang, 'en');
  assert.equal(t('Loading…'), 'Loading…');
  const km = 12;
  assert.equal(t`Length ${km} km`, 'Length 12 km');
});

// --- t, parts, translatePage, with a made-up table -----------------------------------------------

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

test('t as a function: found, not found (the English back), values put in in order', withTable(() => {
  assert.equal(t('Loading…'), 'LOADING');
  assert.equal(t('Not in the table'), 'Not in the table');
  assert.equal(t('Length {0} km', 12), 'KM 12 LONG');
  assert.equal(t('{0} of {1}', 'a', 'b'), 'b HAS a');
  assert.equal(t('{0} and {0}', 'x'), 'x AND AGAIN x');
  assert.equal(t('Length {0} km'), 'KM {0} LONG', 'no value given: the {0} stays as written');
  assert.equal(t('Not here {0}'), 'Not here {0}');
  assert.equal(t('{0} of {1}', 'a'), '{1} HAS a', 'a value missing: its {1} stays as written');
  assert.equal(t('Empty'), 'Empty', 'an empty translation counts as none');
}));

test('t as a template tag: the key has {0}, {1}…, then the values are put in', withTable(() => {
  const km = 7.5;
  const a = 'one', b = 'two';
  assert.equal(t`Length ${km} km`, 'KM 7.5 LONG');
  assert.equal(t`${a} of ${b}`, 'two HAS one');
  assert.equal(t`Not ${a} here`, 'Not one here');
  // the value is put in as it is, never read as a placeholder itself
  assert.equal(t('{0} of {1}', '{1}', 'b'), 'b HAS {1}');
}));

test('parts: the text around the marked words, and one piece with no markers', withTable(() => {
  assert.deepEqual(parts('If this tool helps you, <a>subscribing to my YouTube channel</a> helps me a lot.'),
    ['If this tool helps you, ', 'subscribing to my YouTube channel', ' helps me a lot.']);
  assert.deepEqual(parts(t('Hello <a>world</a>.')), ['HOLA ', 'MUNDO', '.']);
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

test('scanner: t(\'…\') and t`…` with values, in source order', () => {
  assert.deepEqual(keysOf("const a = t('Loading…');\nconst b = t(\"Dark\");"), ['Loading…', 'Dark']);
  assert.deepEqual(keysOf('const s = t`Length ${km} km at ${car.speed.toFixed(1)} km/h`;'),
    ['Length {0} km at {1} km/h']);
  assert.deepEqual(keysOf("t('{0} of {1}', a, b); t(`No values`)"), ['{0} of {1}', 'No values']);
  assert.deepEqual(keysOf("h('p', {}, `${t('Inside')} and ${x}`)"), ['Inside']);
  assert.deepEqual(keysOf("parts(t('Hello <a>world</a>.'))"), ['Hello <a>world</a>.']);
  assert.deepEqual(scanSource("\n\nt('Third line')").keys, [{ key: 'Third line', line: 3 }]);
});

test('scanner: escapes are read as JavaScript reads them', () => {
  assert.deepEqual(keysOf("t('The game\\'s physics')"), ["The game's physics"]);
  assert.deepEqual(keysOf("t('Loading\\u2026'); t('Loading…'); t('a \\u{1F600}')"),
    ['Loading…', 'Loading…', 'a \u{1F600}']);
  assert.deepEqual(keysOf('t`A \\`quote\\` and \\${not a value}`'), ['A `quote` and ${not a value}']);
  assert.deepEqual(keysOf("t('Say \"hi\"\\n')"), ['Say "hi"\n']);
});

test('scanner: comments, other strings, regex literals, methods and definitions are not calls', () => {
  assert.deepEqual(keysOf([
    "// t('in a comment')",
    "/* t(x) */",
    "const s = 'what t(x) does';",
    'const r = /t\\(x\\)/g;',
    "obj.t(x); a?.t(y);",
    'export function t(text, ...values) {}',
    'const t2 = f(t => t + 1);',
  ].join('\n')), []);
  assert.deepEqual(problemsOf("obj.t(x); function t(a) {}"), []);
});

test('scanner: a first argument that is not a literal is reported', () => {
  assert.equal(problemsOf('t(name)').length, 1);
  assert.match(problemsOf('t(name)')[0], /^x\.js:1: the first argument of t\( is not a literal/);
  assert.equal(problemsOf("t('a' + b)").length, 1);
  assert.equal(problemsOf('t(`a ${b}`)').length, 1);
  assert.equal(problemsOf("\nt(cond ? 'a' : 'b')")[0].startsWith('x.js:2:'), true);
  assert.deepEqual(problemsOf("t('fine', value); t( 'fine too' )"), []);
});

test('scanner: a value inside t`…` that is not a simple expression is reported', () => {
  assert.deepEqual(problemsOf('t`${a} and ${b.c(1)}`'), []);
  assert.equal(problemsOf('t`${a ? `b` : c} km`').length, 1);
  assert.equal(problemsOf('t`${f({ x: 1 })} km`').length, 1);
  assert.match(problemsOf('t`one ${ok} two ${{ a }.a}`')[0], /value 1 of t`…` is not a simple expression/);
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

test('checkEntries names what is missing, unused, empty, and a {n} or link marker that differs', () => {
  const used = ['A', 'B {0}', 'C <a>link</a>', 'D', 'E {0} {1}'];
  const entries = { A: 'a', 'B {0}': 'b', 'C <a>link</a>': 'c link', D: ' ', 'E {0} {1}': 'e {1} {0}', Old: 'o' };
  assert.deepEqual(checkEntries(entries, used), {
    missing: [], unused: ['Old'], empty: ['D'], placeholders: ['B {0}'], markers: ['C <a>link</a>'],
  });
  assert.deepEqual(checkEntries({}, ['A']).missing, ['A']);
});

test('formatEntries: source order, translations kept, missing ones empty, unused dropped; stable', () => {
  const once = formatEntries({ B: 'b', Old: 'o', A: '日本語' }, ['A', 'B', 'C "q"']);
  assert.equal(once, '{\n  "A": "日本語",\n  "B": "b",\n  "C \\"q\\"": ""\n}\n');
  assert.equal(formatEntries(JSON.parse(once), ['A', 'B', 'C "q"']), once);
});

// --- the whole site --------------------------------------------------------------------------------

test('every t( and t`…` in js/ keeps the wrapping rules', () => {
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
    assert.doesNotMatch(textOf, /\\u[0-9a-f]{4}|\r/i, file);
  }
});

test('the language file README tells a translator the rules', () => {
  const readme = read('lang/README.md');
  for (const s of ['{0}', '<a>', '</a>', 'left', 'English']) assert.ok(readme.includes(s), s);
});
