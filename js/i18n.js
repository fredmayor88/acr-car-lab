// Languages. Every text a visitor reads is written in English where it is used and wrapped in
// tr; that English is the key into lang/<code>.json, one flat file per language (English text ->
// translation), so there is no English file and no invented key names. tools/langKeys.mjs lists
// every key the site uses and checks each file against it (test/i18n.test.js runs it). It also
// counts the calls by plain text, so in js/ the name tr followed by a bracket or a backtick is
// only ever written as a real call or tag, never in a comment or a string.
//
// The language is decided once per page load and never changes while the page is open: the
// switcher in the footer stores the choice and reloads. Before first paint, the inline script in
// each page's head (tools/car-lab/layout.py, LANG_HEAD) works out the language the same way
// pickLang does and, when it is not English, marks <html data-lang> and app.css hides the body.
// This module, which every entry module imports first, loads the language's file with a
// top-level await (so every module that imports it can call tr at its own top level: such a module
// runs only once this one has finished), translates the texts that are already in the page's HTML
// (translatePage), then marks <html data-lang-ready> to show it (boot).
// A page has exactly one entry module (one <script type="module">; the home page's is js/home.js): in WebKit (Safari,
// and every browser on an iPhone), when several module scripts of one page import the same module with a top-level
// await, as this one, only the first runs to its end and the others stop at that import without an error.
// test/oneEntryModule.test.js checks every page.
// In Node (the tests) there is no document: the language is English and tr gives back its key.

const SVG_GB = '<clipPath id="flag-gb-red"><path d="M30,15h30v15zv15h-30zh-30v-15zv-15h30z"/></clipPath>'
  + '<rect width="60" height="30" fill="#012169"/>'
  + '<path d="M0,0L60,30M60,0L0,30" stroke="#fff" stroke-width="6"/>'
  + '<path d="M0,0L60,30M60,0L0,30" stroke="#C8102E" stroke-width="4" clip-path="url(#flag-gb-red)"/>'
  + '<path d="M30,0v30M0,15h60" stroke="#fff" stroke-width="10"/>'
  + '<path d="M30,0v30M0,15h60" stroke="#C8102E" stroke-width="6"/>';
// red, yellow, red, the yellow twice as tall as each red: 3.5, 7, 3.5 of 14. At this size the flag
// has no coat of arms (the civil flag)
const SVG_ES = '<rect width="20" height="14" fill="#AA151B"/><rect y="3.5" width="20" height="7" fill="#F1BF00"/>';
// the disc's diameter is three fifths of the flag's height: 8.4 of 14
const SVG_JP = '<rect width="20" height="14" fill="#fff"/><circle cx="10" cy="7" r="4.2" fill="#BC002D"/>';

/**
 * The site's languages, English first, in the switcher's order. `name` is the language's own name,
 * never translated. `flag` is drawn by the switcher in a 20 x 14 px box: `viewBox` and the SVG
 * `shapes` inside it (the Union Jack is drawn 60 x 30 and stretched to the box). `game: true`: the
 * game ships this language, so its labels have a table of their own, lang/<code>.game.json (gameText).
 */
export const LANGS = Object.freeze([
  Object.freeze({ code: 'en', name: 'English', flag: Object.freeze({ viewBox: '0 0 60 30', shapes: SVG_GB }) }),
  Object.freeze({ code: 'es', name: 'Español', game: true, flag: Object.freeze({ viewBox: '0 0 20 14', shapes: SVG_ES }) }),
  Object.freeze({ code: 'ja', name: '日本語', flag: Object.freeze({ viewBox: '0 0 20 14', shapes: SVG_JP }) }),
]);

/** The stored choice. The head script in every page reads the same key. */
export const STORAGE_KEY = 'acr-car-lab-lang';

const known = code => LANGS.some(l => l.code === code);
/** 'ja-JP' -> 'ja'; anything that is not a string -> ''. */
const base = value => (typeof value === 'string' ? value.split('-')[0].trim().toLowerCase() : '');

/**
 * The language to show: the first of the address's `?lang=` (`query`), the `stored` choice and
 * each of the browser's languages (`browser`, navigator.languages, by the part before the `-`)
 * that names a language in LANGS; otherwise 'en'. Pure.
 */
export function pickLang({ query, stored, browser } = {}) {
  for (const candidate of [query, stored, ...Array.from(browser ?? [])]) {
    const code = base(candidate);
    if (known(code)) return code;
  }
  return 'en';
}

/** The address's query with every `lang` parameter taken out and everything else as it was. */
export function withoutLang(search) {
  const kept = String(search ?? '').replace(/^\?/, '').split('&').filter(p => p.split('=')[0] !== 'lang');
  const rest = kept.join('&');
  return rest ? `?${rest}` : '';
}

let table = null;      // Map: English text -> translation, for the language in force
let tableLang = 'en';
let gameTable = null;  // { kind: { English label: the game's words } }, for the language in force

/** A translation, or null when the table has none (an empty value counts as none). */
const lookup = key => table?.get(key) || null;

/** `text` with {0}, {1}… replaced by `values`; a number with no value stays as written. */
const fill = (text, values) =>
  text.replace(/\{(\d+)\}/g, (whole, n) => (Number(n) < values.length ? String(values[n]) : whole));

/**
 * tr: the text in the language in force, or the English when the table has none. Both a function
 * and a template tag:
 *   called with 'Loading…'               the translation of 'Loading…'
 *   as a tag on `Length ${km} km`        looked up under 'Length {0} km', then the value put in
 *   called with 'Length {0} km', km      the same thing
 * The first argument is always a literal and every `${…}` a simple expression (see the README's
 * Languages section): tools/langKeys.mjs reads the keys straight from the source. Exported as tr;
 * written here as `translate` so that this file holds no call the key count would have to explain.
 */
function translate(text, ...values) {
  const key = Array.isArray(text) && Array.isArray(text.raw)
    ? text.reduce((all, piece, i) => (i ? `${all}{${i - 1}}${piece}` : piece), '')
    : String(text);
  const out = lookup(key) ?? key;
  return values.length ? fill(out, values) : out;
}
export { translate as tr };

/**
 * A label that comes from the game (a setting, a section, an option, a tyre compound, a surface, a
 * default setup's preset, a stage, a location: `kind`), in the game's own words in the language in
 * force: lang/<code>.game.json, copied from the game by tools/build_game_labels.mjs. `english` is
 * the label as the data has it, which is also what is stored and compared; it comes back as it is
 * when the language has no such table (English, Japanese, a table that did not load) or the table
 * has no entry for it.
 */
export function gameText(kind, english) {
  const words = gameTable && Object.hasOwn(gameTable, kind) && Object.hasOwn(gameTable[kind] ?? {}, english)
    ? gameTable[kind][english] : null;
  return typeof words === 'string' && words ? words : english;
}

/**
 * A text with one marked part, split around it: 'If this tool helps you, <a>subscribing to my
 * YouTube channel</a> helps me a lot.' -> ['If this tool helps you, ', 'subscribing to my YouTube
 * channel', ' helps me a lot.']. The caller makes the middle piece the link (or the emphasis). A
 * text with no markers is one piece.
 */
export function parts(text) {
  const open = text.indexOf('<a>');
  const close = open < 0 ? -1 : text.indexOf('</a>', open + 3);
  if (close < 0) return [text];
  return [text.slice(0, open), text.slice(open + 3, close), text.slice(close + 4)];
}

/**
 * A translated text with elements inside it, as the pieces an element takes for its children:
 * `text` is the translation with its {0}, {1}… still in it (the key's translation, given no
 * values), and each value goes in where its number is, so a language can move an element within
 * the sentence. A string value joins the text around it; any other value (an element, a link's
 * parts) is put in as it is. Empty pieces are left out. 'Open {0} in {1}.' with a <b> and a
 * <code> -> ['Open ', <b>, ' in ', <code>, '.'].
 */
export function withNodes(text, ...values) {
  const out = [];
  for (const piece of String(text).split(/(\{\d+\})/)) {
    const n = /^\{(\d+)\}$/.exec(piece)?.[1];
    const value = n !== undefined && Number(n) < values.length ? values[n] : piece;
    if (typeof value !== 'string' && typeof value !== 'number') out.push(value);
    else if (String(value) !== '') {
      if (typeof out.at(-1) === 'string') out[out.length - 1] += String(value);
      else out.push(String(value));
    }
  }
  return out;
}

/** A character drawn about twice as wide as a Latin one: CJK and everything above it. */
export const isWide = ch => ch.codePointAt(0) > 0x2e7f;

/**
 * Sentences, each its own key, joined into one text: a space between two of them, as English
 * writes it, but none after a sentence that ends in a wide character (Japanese ends a sentence
 * with 。 and puts no space after it). Empty ones are left out.
 */
export function sentences(...texts) {
  return texts.filter(Boolean).reduce((all, s) =>
    (all && !isWide(all.slice(-1)) ? `${all} ${s}` : all + s), '');
}

/** The attributes translatePage looks at, on every element under <body>. */
export const PAGE_ATTRIBUTES = Object.freeze(['title', 'aria-label', 'placeholder', 'alt']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'script', 'style']);

/**
 * One text of the page translated, the white space around it kept; null when there is nothing to
 * do. A text that is not a key but contains the page's <h1> text is tried again with that part
 * replaced by {0}, which then gets the <h1> text (translated, if it is a key itself): so
 * '<car> setups — Assetto Corsa Rally' is found under '{0} setups — Assetto Corsa Rally'.
 */
function translateText(text, h1) {
  const key = text.trim();
  if (!key) return null;
  let out = lookup(key);
  if (out === null && h1 && key !== h1 && key.includes(h1)) {
    const found = lookup(key.split(h1).join('{0}'));
    if (found !== null) out = fill(found, [lookup(h1) ?? h1]);
  }
  if (out === null) return null;
  const at = text.indexOf(key);
  return text.slice(0, at) + out + text.slice(at + key.length);
}

/**
 * Translates what the page's HTML already holds, for a language that is not English: every text
 * node under <body> whose trimmed text is a key, the attributes in PAGE_ATTRIBUTES, <title> and
 * <meta name="description">; sets <html lang>. An element marked translate="no" is left as it is,
 * with its attributes and everything inside it: a name written in the HTML carries that mark. Texts
 * built by JavaScript are not its job: they go through tr where they are written.
 */
export function translatePage(doc) {
  if (!table || !doc) return;
  const h1 = doc.querySelector('h1')?.textContent?.trim() ?? '';
  const title = doc.querySelector('title');
  if (title) {
    const got = translateText(title.textContent, h1);
    if (got !== null) title.textContent = got;
  }
  const meta = doc.querySelector('meta[name="description"]');
  const content = meta?.getAttribute('content');
  if (content) {
    const got = translateText(content, h1);
    if (got !== null) meta.setAttribute('content', got);
  }
  const walk = node => {
    for (const child of node.childNodes ?? []) {
      if (child.nodeType === 3) {
        const got = translateText(child.nodeValue, h1);
        if (got !== null) child.nodeValue = got;
      } else if (child.nodeType === 1 && !SKIP.has(child.nodeName)
        && child.getAttribute('translate') !== 'no') {
        for (const name of PAGE_ATTRIBUTES) {
          const value = child.getAttribute(name);
          const got = value ? translateText(value, h1) : null;
          if (got !== null) child.setAttribute(name, got);
        }
        walk(child);
      }
    }
  };
  if (doc.body) walk(doc.body);
  doc.documentElement.lang = tableLang;
}

/**
 * Stores the choice and reloads the page: switching is a reload on purpose, so nothing has to
 * redraw itself. Where storage is blocked the choice goes into the address instead (?lang=), which
 * this module reads on the next load; it then lasts for that page only.
 */
export function setLang(code) {
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // built by hand, not with URLSearchParams, so the other parameters keep their exact bytes
    const rest = withoutLang(location.search);
    location.assign(`${location.pathname}${rest}${rest ? '&' : '?'}lang=${code}${location.hash}`);
    return;
  }
  location.reload();
}

/** For tests: put `entries` (English -> translation) in force as language `code`; `_useTable(null)`
 *  takes it out again. The page's own `lang` does not change. */
export function _useTable(code, entries) {
  table = entries ? new Map(Object.entries(entries)) : null;
  tableLang = entries ? code : 'en';
}

/** For tests: put the game table `entries` ({ kind: { English: words } }) in force; `_useGameTable(null)` takes
 *  it out again. */
export function _useGameTable(entries) {
  gameTable = entries ?? null;
}

/**
 * The locale argument for a date or a time (toLocaleString and the like): undefined while the
 * texts are English, which leaves it to the browser as before; otherwise the language in force,
 * so the month names and the clock read in the page's language.
 */
export const dateLocale = () => (tableLang === 'en' ? undefined : tableLang);

/** How long the language file may take before the page gives up and stays in English. */
export const LOAD_TIMEOUT = 4000;

/**
 * The language of this page load. The head script's <html data-lang> when it set one (the two
 * agree: same inputs, same rule); otherwise pickLang. A `?lang=` in the address is stored when it
 * names a language, and taken out of the address bar, every other parameter and the hash kept.
 * -> { lang, fromAddress }: `fromAddress` is the language the address's `?lang=` named, as read
 * before it was taken out ('ja' for ?lang=JA-jp), or null when it named none.
 */
function pageLang({ document: doc, location: loc, history: hist, storage, navigator: nav }) {
  const query = new URLSearchParams(loc.search).get('lang');
  const fromAddress = query !== null && known(base(query)) ? base(query) : null;
  let stored = null;
  try {
    stored = storage.getItem(STORAGE_KEY);
  } catch {
    // storage blocked: the browser's languages decide
  }
  if (query !== null) {
    if (fromAddress) {
      try { storage.setItem(STORAGE_KEY, fromAddress); } catch { /* blocked: this page only */ }
    }
    try {
      hist.replaceState(hist.state, '', loc.pathname + withoutLang(loc.search) + loc.hash);
    } catch {
      // the address keeps its ?lang=; the page is shown all the same
    }
  }
  const marked = doc.documentElement.getAttribute('data-lang');
  return { lang: known(marked) ? marked : pickLang({ query, stored, browser: nav?.languages }), fromAddress };
}

/**
 * A page opened at `?lang=<code>` names that address as its canonical: the served <link
 * rel="canonical"> folds every query into the plain address, and the script takes `?lang=` out
 * of the address bar, so without this a search engine that runs the script would file the
 * language's address under the English page (sitemap.xml lists both, with their hreflang).
 * `?lang=<code>` is appended to the link's href when it holds no `?`; otherwise, or with no such
 * link, nothing changes.
 */
function nameCanonical(doc, code) {
  const link = doc.querySelector('link[rel="canonical"]');
  const href = link?.getAttribute('href');
  if (typeof href === 'string' && !href.includes('?')) link.setAttribute('href', `${href}?lang=${code}`);
}

/**
 * A file of lang/ (`file`: 'es.json', 'es.game.json'), or null (one console.warn, saying `what` stays
 * English) when it fails or takes longer than `timeout`.
 */
async function loadTable(file, get, timeout, what) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${timeout} ms`)), timeout);
  });
  const load = (async () => {
    const signal = typeof globalThis.AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeout) : undefined;
    const res = await get(new URL(`../lang/${file}`, import.meta.url), { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  })();
  try {
    // race handles both: a load that fails after the time limit won is not reported again
    return await Promise.race([load, late]);
  } catch (e) {
    console.warn(`lang/${file} did not load, so ${what} in English:`, e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A game table as loaded, or null when it is not one: { kind: { English: words } }, every words a string. */
const asGameTable = got => (got && typeof got === 'object' && !Array.isArray(got)
  && Object.values(got).every(k => k && typeof k === 'object' && !Array.isArray(k)
    && Object.values(k).every(v => typeof v === 'string')) ? got : null);

/**
 * What runs once when a page loads (the browser's own objects are passed in, so tests can give
 * small fakes): works out the language, cleans a `?lang=` out of the address, loads the language's
 * file (for English, nothing), puts its table in force, translates the page and sets <html lang>.
 * For a language the game ships, its game table (lang/<code>.game.json) is loaded at the same time
 * and put in force with it; when only that one fails, the game's labels stay English.
 * When the address's `?lang=` named a language other than English and that is the page's language,
 * loaded, the canonical names the `?lang=` address (nameCanonical).
 * Whatever happens, a page that the head script marked with data-lang gets data-lang-ready, so it
 * never stays hidden. Never throws. -> the language in force ('en' when the file failed)
 */
export async function boot({ document: doc, location: loc, history: hist, storage, navigator: nav,
  fetch: get, timeout = LOAD_TIMEOUT }) {
  const root = doc.documentElement;
  let wanted = 'en';
  let loaded = null;
  try {
    const page = pageLang({ document: doc, location: loc, history: hist, storage, navigator: nav });
    wanted = page.lang;
    // the game's labels: a file of their own, for a language the game ships, loaded beside the texts'
    const game = wanted !== 'en' && LANGS.find(l => l.code === wanted)?.game;
    let words = null;
    if (wanted !== 'en') {
      [loaded, words] = await Promise.all([loadTable(`${wanted}.json`, get, timeout, 'the page stays'),
        game ? loadTable(`${wanted}.game.json`, get, timeout, "the game's labels stay") : null]);
    }
    if (loaded) {
      _useTable(wanted, loaded);
      _useGameTable(asGameTable(words));
      translatePage(doc);
      if (wanted !== 'en' && wanted === page.fromAddress) {
        try { nameCanonical(doc, wanted); } catch { /* the canonical stays as served */ }
      }
    }
    if (wanted !== 'en') root.lang = loaded ? wanted : 'en';
  } catch (e) {
    console.warn('The page language could not be set up, so the page stays in English:', e);
    loaded = null;
    _useTable(null);
    _useGameTable(null);
    root.lang = 'en';
  } finally {
    if (wanted !== 'en' || root.getAttribute('data-lang') !== null) root.setAttribute('data-lang-ready', '');
  }
  return loaded ? wanted : 'en';
}

/** The browser's localStorage, or null where reading it throws (blocked storage). */
const pageStorage = () => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

const inPage = typeof document !== 'undefined' && typeof location !== 'undefined';

/** The language in force, fixed for the life of the page: 'en' in Node and when the file failed. */
export const lang = inPage
  ? await boot({ document, location, history, storage: pageStorage(), navigator,
    fetch: (...args) => fetch(...args) })
  : 'en';
