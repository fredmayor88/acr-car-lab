// The Setups page (js/setups/page.js) and the Gearing page (js/app.js) loaded whole, as a browser loads them: every
// module evaluated, top-level statements in their order, then the page's boot run to its end with the car's real data
// from disk, in English and with a made-up language table in force. A document that is anything stands in for the
// browser's (each property is itself, each call returns it), so no element is checked here: this test catches what
// throws, such as a top-level name used before its definition, or a value read before what makes it ran.
//
// Each load runs in a child process of its own (node --input-type=module), as the page's modules read the browser's
// globals once, when they are evaluated, and js/i18n.js picks the language then.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);

/** The child's script: the stand-ins, the load, and one line of JSON with what happened. */
const CHILD = String.raw`
const ROOT = new URL(process.env.LOAD_ROOT);
const out = { errors: [], warnings: [], events: [], lang: null, sample: null };
process.on('uncaughtException', e => out.errors.push('uncaught: ' + (e?.stack ?? e)));
process.on('unhandledRejection', e => out.errors.push('unhandled: ' + (e?.stack ?? e)));
console.error = (...a) => out.errors.push('console.error: ' + a.map(x => x?.stack ?? String(x)).join(' '));
console.warn = (...a) => out.warnings.push(a.map(x => String(x)).join(' ').slice(0, 300));
const any = new Proxy(function () {}, {
  get(t, k) {
    if (k === Symbol.toPrimitive) return () => '';
    if (k === 'firstChild' || k === 'lastChild') return null; // an element emptied by a loop is empty
    if (k === 'then') return undefined;
    if (k === Symbol.iterator) return function* () {};
    if (k === 'dataset') return { car: 'lancia-stratos' };
    if (k === 'length') return 0;
    return any;
  },
  apply: () => any, construct: () => any, set: () => true, has: () => true,
});
// the browser's store: one that cannot be opened, as in a private window (the pages go on without it)
const failing = () => { const r = {}; setTimeout(() => r.onerror?.()); return r; };
const listen = (type) => { out.events.push(type); };
globalThis.document = any;
globalThis.window = globalThis;
globalThis.addEventListener = listen;
globalThis.visualViewport = any;
const lang = process.env.LOAD_LANG === 'made-up' ? '?lang=ja' : '';
globalThis.location = { hostname: 'example.org', search: lang, hash: '', pathname: '/lancia-stratos/setups/', origin: 'https://example.org',
  href: 'https://example.org/lancia-stratos/setups/' + lang };
globalThis.history = { state: null, replaceState() {}, pushState() {} };
const store = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: store, configurable: true });
Object.defineProperty(globalThis, 'navigator', { value: { languages: ['en'], clipboard: undefined }, configurable: true });
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { readFile } = await import('node:fs/promises');
const { fileURLToPath } = await import('node:url');
// the files from disk; the language file a made-up table of every key, its {n} and links kept
globalThis.fetch = async (u) => {
  const url = new URL(String(u));
  if (url.protocol !== 'file:') return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
  const bytes = await readFile(fileURLToPath(url));
  if (url.pathname.endsWith('/lang/ja.json')) {
    const made = Object.fromEntries(Object.keys(JSON.parse(bytes)).map(k => [k, '〔' + k + '〕']));
    return { ok: true, status: 200, json: async () => made };
  }
  return { ok: true, status: 200, json: async () => JSON.parse(bytes), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
};
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.indexedDB = { open: () => failing(), deleteDatabase: () => failing() };
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.IntersectionObserver = globalThis.ResizeObserver;
globalThis.MutationObserver = globalThis.ResizeObserver;
globalThis.getComputedStyle = () => any;
globalThis.devicePixelRatio = 1;
globalThis.confirm = () => true;
globalThis.innerWidth = 1200;
globalThis.innerHeight = 800;
try {
  await import(new URL(process.env.LOAD_PAGE, ROOT));
} catch (e) {
  out.errors.push('import: ' + (e?.stack ?? e));
}
// the boot's last listener is its end; then a moment for what it started
const end = process.env.LOAD_END;
for (let i = 0; i < 100 && !out.events.includes(end) && !out.errors.length; i++) await new Promise(r => setTimeout(r, 50));
await new Promise(r => setTimeout(r, 300));
const i18n = await import(new URL('js/i18n.js', ROOT));
out.lang = i18n.lang;
out.sample = i18n.tr('Close');
console.log(JSON.stringify(out));
process.exit(0);
`;

/** Loads `page` (its path from the root) in a child process: -> what the child saw. */
function loadPage(page, end, language) {
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', CHILD], {
    cwd: fileURLToPath(ROOT), encoding: 'utf8', timeout: 60000,
    env: { ...process.env, LOAD_ROOT: ROOT.href, LOAD_PAGE: page, LOAD_END: end, LOAD_LANG: language },
  });
  return JSON.parse(stdout.trim().split('\n').at(-1));
}

for (const [page, end, what] of [['js/setups/page.js', 'pageshow', 'the Setups page'], ['js/app.js', 'hashchange', 'the Gearing page']]) {
  for (const language of ['en', 'made-up']) {
    test(`${what} loads and boots to its end, ${language === 'en' ? 'in English' : 'with a made-up table in force'}`, () => {
      const out = loadPage(page, end, language);
      assert.deepEqual(out.errors, [], 'nothing thrown, nothing logged as an error');
      assert.ok(out.events.includes(end), `the boot's last listener (${end}) was added: it ran to its end`);
      if (language === 'en') {
        assert.deepEqual([out.lang, out.sample], ['en', 'Close']);
      } else {
        assert.deepEqual([out.lang, out.sample], ['ja', '〔Close〕'], 'the made-up table in force');
      }
      assert.deepEqual(out.warnings.filter(w => /did not load|could not be set up/.test(w)), [], 'the language file loaded');
    });
  }
}
