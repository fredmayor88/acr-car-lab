// The game's own words for the labels the site shows from the game (the setup screen's settings,
// sections and options, tyre compounds, surfaces, default setups, stages and locations), in each of
// the site's languages that the game ships: lang/<code>.game.json, read by gameText in js/i18n.js.
//
// The keys are fixed in tools/game-label-keys.json (one entry per label: the site's English, the
// game's key, and for a setting the game shows under a panel head, that panel's key). This tool only
// looks the strings up in the installed game, so after a game update it shows what moved:
//
//   node tools/build_game_labels.mjs [--paks <Paks folder>]
//
// It fails, naming them, when a key is missing in the game, when a label the data shows has no entry
// in the key table, and when an entry's "same" mark disagrees with the game. It reports, without
// failing, where the game's English differs from the site's. Nothing in the game folder is written.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_PAKS = 'C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks';
/** Where a culture's table of the game's own texts is inside the pak. */
export const LOCRES_PATH = code => `acr/Content/Localization/Game/${code}/Game.locres`;

/** The kinds of label, in the order the files list them. */
export const KINDS = Object.freeze(['setting', 'section', 'option', 'compound', 'surface', 'preset', 'stage', 'location']);

/**
 * A setting the game shows as a row under a panel head, written on one line: the row, then the
 * panel head in brackets and in lower case ('Rigidez de los muelles (frontal)'). The game never
 * writes the two together; this is the site's form, the same for every language.
 */
export const PANEL_FORM = (row, panel, code) => `${row} (${panel.toLocaleLowerCase(code)})`;

/** A label as the game writes it in one culture (`strings`: bare key -> text), or null when a key is missing. */
function gameWords(entry, strings, code) {
  const row = strings[entry.key];
  if (typeof row !== 'string') return null;
  if (!entry.panel) return row;
  const panel = strings[entry.panel];
  return typeof panel === 'string' ? PANEL_FORM(row, panel, code) : null;
}

/**
 * The game table of one language from the key table and two of the game's string tables (bare key
 * -> text): `en` the game's English, `local` the language's. -> { table: { kind: { English: text } },
 * missing: ['KEY', …], same: [problems with the "same" marks], differs: [{ kind, site, game }] }.
 * An entry whose text is the site's English is left out of the table (it shows as it is anyway); an
 * entry marked `same` for this language must be one, and one that is not marked must not be.
 * `differs` lists the entries where the game's English is not the site's: the row with its panel's
 * English word after it, for a setting under a panel head.
 */
export function gameTable(keys, en, local, code) {
  const table = {};
  const missing = new Set();
  const same = [];
  const differs = [];
  for (const kind of KINDS) {
    for (const entry of keys[kind] ?? []) {
      for (const key of [entry.key, entry.panel].filter(Boolean)) {
        if (typeof en[key] !== 'string') missing.add(`${key} (en)`);
        if (typeof local[key] !== 'string') missing.add(`${key} (${code})`);
      }
      const words = gameWords(entry, local, code);
      if (words === null) continue;
      const markedSame = (entry.same ?? []).includes(code);
      if (markedSame && words !== entry.en) same.push(`${kind} "${entry.en}" is marked the same in ${code}, but the game writes "${words}"`);
      if (!markedSame && words === entry.en) same.push(`${kind} "${entry.en}": the game writes it in ${code} as in English; mark it "same"`);
      if (words !== entry.en) (table[kind] ??= {})[entry.en] = words;
      const english = entry.panel ? `${en[entry.key]} ${en[entry.panel]}` : en[entry.key];
      if (typeof en[entry.key] === 'string' && english !== entry.en) differs.push({ kind, site: entry.en, game: english });
    }
  }
  return { table, missing: [...missing], same, differs };
}

/** The game table as the file holds it: two spaces, real characters, a final newline. */
export const tableText = table => `${JSON.stringify(table, null, 2)}\n`;

/** A set per kind, filled by `add`. */
const labelSets = () => Object.fromEntries(KINDS.map(k => [k, new Set()]));

/**
 * Every label of the game the site shows, by kind, from the data under `root`: setups-data/<car>.json
 * (sections, settings, worded options, compounds, surfaces, presets), setups-data/<car>.game.json
 * (stages, their locations and surfaces), data/<car>.json (the Gearing tab's final-drive settings,
 * an adjustment of two settings, 'A + B', counted as both) and `codeSettings`, the setting names the
 * code writes itself. An option label with a digit in it is a part's name, not a word: left out.
 */
export function siteLabels(root, codeSettings = []) {
  const out = labelSets();
  const add = (kind, label) => { if (typeof label === 'string' && label) out[kind].add(label); };
  const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
  const setups = join(root, 'setups-data');
  for (const f of readdirSync(setups).filter(n => /^[a-z0-9-]+\.json$/.test(n) && n !== 'replay-cars.json').sort()) {
    const d = readJson(join(setups, f));
    for (const p of d.params) {
      add('section', p.section);
      add('setting', p.label);
      for (const o of [...(p.options ?? []), ...Object.values(p.optionsBy ?? {}).flat()]) {
        if (!/\d/.test(o.label)) add('option', o.label);
      }
    }
    for (const c of d.compounds ?? []) add('compound', c.label);
    for (const s of d.setups ?? []) { add('surface', s.surface); add('preset', s.preset); }
    for (const s of Object.keys(d.defaultCompound ?? {})) add('surface', s);
    const game = join(setups, f.replace(/\.json$/, '.game.json'));
    if (existsSync(game)) {
      for (const st of readJson(game).stages ?? []) {
        add('stage', st.name);
        add('location', st.location);
        for (const s of st.surfaces ?? []) add('surface', s);
      }
    }
  }
  const data = join(root, 'data');
  for (const f of readdirSync(data).filter(n => n.endsWith('.json') && n !== 'index.json').sort()) {
    const fd = readJson(join(data, f)).final_drive;
    if (!fd) continue;
    for (const name of [fd.adjustment, ...(fd.settings ?? []).map(s => s.adjustment)]) {
      for (const part of String(name ?? '').split(' + ')) add('setting', part);
    }
  }
  for (const name of codeSettings) add('setting', name);
  return out;
}

/** The labels of `labels` that the key table has no entry for, as 'kind: label'. */
export function unlisted(keys, labels) {
  const out = [];
  for (const kind of KINDS) {
    const listed = new Set((keys[kind] ?? []).map(e => e.en));
    for (const label of labels[kind] ?? []) if (!listed.has(label)) out.push(`${kind}: ${label}`);
  }
  return out;
}

/** The key table's entries that no label of `labels` uses, as 'kind: label'. */
export function unused(keys, labels) {
  const out = [];
  for (const kind of KINDS) {
    for (const e of keys[kind] ?? []) if (!labels[kind]?.has(e.en)) out.push(`${kind}: ${e.en}`);
  }
  return out;
}

/** The key table, from tools/game-label-keys.json. */
export const readKeys = (root = ROOT) => JSON.parse(readFileSync(join(root, 'tools', 'game-label-keys.json'), 'utf8'));

/** 'acr/…/Game.locres' tables as bare key -> text (the game's own texts are all in the empty namespace). */
const bare = table => Object.fromEntries(Object.entries(table).map(([k, v]) => [k.replace(/^[^/]*\//, ''), v]));

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--paks');
  const paks = at >= 0 ? args[at + 1] : DEFAULT_PAKS;
  if (!paks || !existsSync(paks)) throw new Error(`No game install at ${paks}: pass --paks <the Paks folder>`);
  const { openPak, parseLocres } = await import('./game_strings.mjs');
  const { LANGS } = await import('../js/i18n.js');
  const { RATIO_LABELS } = await import('../js/gearSync.js');

  // the pak that holds the game's localization
  let pak = null;
  for (const name of readdirSync(paks).filter(n => n.endsWith('.pak')).sort()) {
    const p = openPak(join(paks, name));
    if (p.files.has(LOCRES_PATH('en'))) { pak = p; break; }
    p.close();
  }
  if (!pak) throw new Error(`No .pak in ${paks} holds ${LOCRES_PATH('en')}`);
  try {
    const ini = pak.files.has('acr/Config/DefaultGame.ini') ? pak.read('acr/Config/DefaultGame.ini').toString('utf8') : '';
    const version = /^ProjectVersion=(.*)$/m.exec(ini)?.[1]?.trim() ?? 'unknown';
    const cultures = [...pak.files.keys()].map(f => /^acr\/Content\/Localization\/Game\/([^/]+)\/Game\.locres$/.exec(f)?.[1])
      .filter(Boolean).sort();
    console.log(`The game ${version}: its texts in ${cultures.join(', ')} (${pak.files.size} files in the pak)`);

    const keys = readKeys();
    const problems = [];
    const without = unlisted(keys, siteLabels(ROOT, RATIO_LABELS));
    if (without.length) problems.push(`Labels the site shows with no entry in tools/game-label-keys.json:\n  ${without.join('\n  ')}`);
    const read = code => bare(parseLocres(pak.read(LOCRES_PATH(code))).table);
    const en = read('en');
    let reported = false;
    for (const l of LANGS.filter(x => x.code !== 'en')) {
      const ships = cultures.includes(l.code);
      if (ships !== !!l.game) {
        problems.push(ships ? `The game ships ${l.code}, but its entry in LANGS (js/i18n.js) has no game: true`
          : `LANGS says the game ships ${l.code}, but the game has no ${LOCRES_PATH(l.code)}`);
      }
      if (!ships) {
        console.log(`${l.code}: the game does not ship it; its pages show the game's labels in English`);
        continue;
      }
      const { table, missing, same, differs } = gameTable(keys, en, read(l.code), l.code);
      if (missing.length) problems.push(`Keys missing in the game:\n  ${missing.join('\n  ')}`);
      if (same.length) problems.push(same.join('\n'));
      if (!reported) {
        // the same for every language: said once
        reported = true;
        console.log(`Where the game's English differs from the site's (${differs.length}; not an error):`);
        for (const d of differs) console.log(`  ${d.kind}: site "${d.site}", game "${d.game}"`);
      }
      if (missing.length || same.length) continue;
      const file = join(ROOT, 'lang', `${l.code}.game.json`);
      writeFileSync(file, tableText(table));
      const n = Object.values(table).reduce((all, k) => all + Object.keys(k).length, 0);
      console.log(`lang/${l.code}.game.json: ${n} labels in the game's words`);
    }
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exitCode = 1;
    }
  } finally {
    pak.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
