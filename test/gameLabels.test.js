// Drive round 92: the labels that come from the game, in the game's own words. The reader of the
// game's localization (tools/game_strings.mjs) on made-up files, the build tool's pure parts
// (tools/build_game_labels.mjs), lang/es.game.json against the data and, where the game is
// installed, against the game; gameText (js/i18n.js); and the Gearing tab's labels with the real
// Spanish and Japanese tables in force. The Setups tab's are in setupsPageText.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGS, _useGameTable, _useTable, gameText } from '../js/i18n.js';
import { LOCRES_MAGIC, PAK_FOOTER, PAK_MAGIC, openPak, pakEntry, parseLocres } from '../tools/game_strings.mjs';
import { KINDS, LOCRES_PATH, PANEL_FORM, gameTable, readKeys, siteLabels, tableText, unlisted, unused }
  from '../tools/build_game_labels.mjs';
import { langFiles } from '../tools/langKeys.mjs';
import { RATIO_LABELS, isGearingParam } from '../js/gearSync.js';

const ROOT = new URL('..', import.meta.url);
const read = path => readFileSync(new URL(path, ROOT), 'utf8');
const json = path => JSON.parse(read(path));
const PAKS = 'C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks';

// --- made-up game files -----------------------------------------------------------------------------

const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
/** An Unreal FString: ASCII as itself, anything else as UTF-16 with a negative length. */
const fstr = s => (/^[\x20-\x7e]*$/.test(s)
  ? Buffer.concat([i32(s.length + 1), Buffer.from(s, 'latin1'), Buffer.alloc(1)])
  : Buffer.concat([i32(-(s.length + 1)), Buffer.from(s, 'utf16le'), Buffer.alloc(2)]));

/**
 * A pak of version 11 holding `files` ({ 'dir/name': bytes }) uncompressed, each after its 53-byte
 * header, with an index, a full directory index and the footer, as the game's pakchunk0 is laid out.
 */
function makePak(files, mount = '../../../') {
  const parts = [];
  let at = 0;
  const places = new Map();
  const encoded = [];
  for (const [path, bytes] of Object.entries(files)) {
    // the entry, bit-encoded: offset and size as 32 bits (bits 31 and 30), no compression, no blocks
    places.set(path, encoded.reduce((n, b) => n + b.length, 0));
    encoded.push(Buffer.concat([u32((1 << 31) | (1 << 30)), u32(at), u32(bytes.length)]));
    const header = Buffer.alloc(53);
    parts.push(header, bytes);
    at += header.length + bytes.length;
  }
  const dirs = new Map();
  for (const path of Object.keys(files)) {
    const cut = path.lastIndexOf('/') + 1;
    const dir = path.slice(0, cut);
    if (!dirs.has(dir)) dirs.set(dir, []);
    dirs.get(dir).push([path.slice(cut), places.get(path)]);
  }
  const dirIndex = Buffer.concat([u32(dirs.size), ...[...dirs].flatMap(([dir, list]) =>
    [fstr(dir), u32(list.length), ...list.flatMap(([name, place]) => [fstr(name), i32(place)])])]);
  const dirAt = at;
  parts.push(dirIndex);
  at += dirIndex.length;
  const enc = Buffer.concat(encoded);
  const index = Buffer.concat([fstr(mount), u32(Object.keys(files).length), u64(0), u32(0), u32(1),
    u64(dirAt), u64(dirIndex.length), Buffer.alloc(20), u32(enc.length), enc, u32(0)]);
  const indexAt = at;
  parts.push(index);
  const footer = Buffer.concat([Buffer.alloc(16), Buffer.from([0]), u32(PAK_MAGIC), u32(11), u64(indexAt), u64(index.length),
    Buffer.alloc(20), Buffer.alloc(32 * 5)]);
  assert.equal(footer.length, PAK_FOOTER);
  parts.push(footer);
  return Buffer.concat(parts);
}

/** A .locres of format version 3: `table` is { namespace: { key: text } }; equal texts share one string. */
function makeLocres(table) {
  const strings = [];
  const index = s => (strings.includes(s) ? strings.indexOf(s) : strings.push(s) - 1);
  const body = [];
  let entries = 0;
  for (const [space, keys] of Object.entries(table)) {
    body.push(u32(0), fstr(space), u32(Object.keys(keys).length));
    for (const [key, text] of Object.entries(keys)) {
      body.push(u32(0), fstr(key), u32(0), i32(index(text)));
      entries++;
    }
  }
  const head = 16 + 1 + 8 + 4;
  const keysPart = Buffer.concat([u32(Object.keys(table).length), ...body]);
  const stringsPart = Buffer.concat([i32(strings.length), ...strings.flatMap(s => [fstr(s), i32(1)])]);
  return Buffer.concat([Buffer.from(LOCRES_MAGIC, 'hex'), Buffer.from([3]), u64(head + keysPart.length), u32(entries),
    keysPart, stringsPart]);
}

test('the locres reader: version 3, one namespace, a string in ASCII and one in UTF-16, a string two keys share', () => {
  const bytes = makeLocres({ '': { SETUP_FRONT: 'Frontal', CARSETUP_CAMBER: 'Ángulo de caída', CARSETUP_TOE: 'Convergencia',
    OTHER: 'Frontal' } });
  const { version, table } = parseLocres(bytes);
  assert.equal(version, 3);
  assert.deepEqual(table, { '/SETUP_FRONT': 'Frontal', '/CARSETUP_CAMBER': 'Ángulo de caída', '/CARSETUP_TOE': 'Convergencia',
    '/OTHER': 'Frontal' });
  // a key that points past the strings is an error, not a wrong text
  const bad = Buffer.from(bytes);
  bad.writeInt32LE(9, bytes.indexOf(Buffer.concat([fstr('CARSETUP_TOE'), u32(0)])) + fstr('CARSETUP_TOE').length + 4);
  assert.throws(() => parseLocres(bad), /points at string 9 of 3/);
});

test('the locres reader: version 0, with no magic, has the strings inline', () => {
  const bytes = Buffer.concat([u32(1), fstr('Game'), u32(2), fstr('A'), u32(0), fstr('Uno'), fstr('B'), u32(0), fstr('Dos ñ')]);
  assert.deepEqual(parseLocres(bytes), { version: 0, table: { 'Game/A': 'Uno', 'Game/B': 'Dos ñ' } });
});

test('the pak reader: a made-up pak of version 11, its paths without the mount\'s ../, each file\'s bytes after its header', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gamepak-'));
  const locres = makeLocres({ '': { SETUP_REAR: 'Trasero' } });
  const files = { [`acr/Content/Localization/Game/es/Game.locres`]: locres, 'acr/Config/DefaultGame.ini': Buffer.from('ProjectVersion=0.7.0.1\n') };
  writeFileSync(join(dir, 'p.pak'), makePak(files));
  const pak = openPak(join(dir, 'p.pak'));
  try {
    assert.equal(pak.version, 11);
    assert.equal(pak.mount, '../../../');
    assert.deepEqual([...pak.files.keys()].sort(), Object.keys(files).sort());
    assert.equal(pak.read('acr/Config/DefaultGame.ini').toString('utf8'), 'ProjectVersion=0.7.0.1\n');
    assert.deepEqual(parseLocres(pak.read(LOCRES_PATH('es'))).table, { '/SETUP_REAR': 'Trasero' });
    assert.throws(() => pak.read('acr/nothing'), /not in the pak/);
  } finally {
    pak.close();
  }
  // not a pak, or an older one: said, with the file's name
  writeFileSync(join(dir, 'x.pak'), Buffer.alloc(400));
  assert.throws(() => openPak(join(dir, 'x.pak')), /x\.pak: not a pak/);
  const old = makePak(files);
  old.writeUInt32LE(8, old.length - PAK_FOOTER + 16 + 1 + 4);
  writeFileSync(join(dir, 'old.pak'), old);
  assert.throws(() => openPak(join(dir, 'old.pak')), /pak version 8, expected 11/);
});

test('a pak entry: 64-bit offsets, and compressed blocks found after the entry\'s own header', () => {
  // uncompressed, offset and size in 64 bits
  const plain = Buffer.concat([u32(0), u64(2 ** 33), u64(100)]);
  assert.deepEqual(pakEntry(plain, 0), { offset: 2 ** 33, size: 100, compressedSize: 100, method: 0, blocks: [[2 ** 33 + 53, 100, 100]] });
  // Oodle (method 1), two blocks of 64 KiB (code 32), each block's stored size listed: the data starts after a header
  // of 53 bytes, the block count's 4 and 16 per block
  const flags = (1 << 31) | (1 << 30) | (1 << 29) | (1 << 23) | (2 << 6) | 32;
  const two = Buffer.concat([u32(flags), u32(1000), u32(100000), u32(30000), u32(20000), u32(10000)]);
  const e = pakEntry(two, 0);
  assert.equal(e.method, 1);
  const start = 1000 + 53 + 4 + 32;
  assert.deepEqual(e.blocks, [[start, 20000, 65536], [start + 20000, 10000, 100000 - 65536]]);
  // one block smaller than a block: its stored size is the compressed size, its whole size the file's
  const one = Buffer.concat([u32((1 << 31) | (1 << 30) | (1 << 29) | (1 << 23) | (1 << 6)), u32(7), u32(500), u32(200)]);
  assert.deepEqual(pakEntry(one, 0).blocks, [[7 + 53 + 4 + 16, 200, 500]]);
  // an encrypted entry is refused
  assert.throws(() => pakEntry(Buffer.concat([u32((1 << 31) | (1 << 30) | (1 << 22)), u32(0), u32(1)]), 0), /encrypted/);
});

// --- the build tool -----------------------------------------------------------------------------------

test('PANEL_FORM: the row, then the panel head in brackets and in lower case', () => {
  assert.equal(PANEL_FORM('Rigidez de los muelles', 'Frontal', 'es'), 'Rigidez de los muelles (frontal)');
  assert.equal(PANEL_FORM('Precarga del LSD', 'Centro', 'es'), 'Precarga del LSD (centro)');
});

test('gameTable: the game\'s words by kind, an English one left out, the "same" marks checked both ways, the English compared', () => {
  const keys = {
    setting: [{ en: 'Spring Stiffness Front', key: 'SPRING', panel: 'FRONT' }, { en: 'Front Bias', key: 'BIAS' },
      { en: 'Master Cylinder', key: 'MASTER' }],
    stage: [{ en: 'Loutraki', key: 'LOUTRAKI', same: ['es'] }],
    location: [{ en: 'Greece', key: 'GRECE' }],
  };
  const en = { SPRING: 'Spring stiffness', FRONT: 'Front', BIAS: 'Front Bias', MASTER: 'Master Cylinder', LOUTRAKI: 'Loutraki', GRECE: 'Greece' };
  const es = { SPRING: 'Rigidez de los muelles', FRONT: 'Frontal', BIAS: 'Balance frontal', MASTER: 'Cilindro maestro',
    LOUTRAKI: 'Loutraki', GRECE: 'Grecia' };
  const r = gameTable(keys, en, es, 'es');
  assert.deepEqual(r.table, {
    setting: { 'Spring Stiffness Front': 'Rigidez de los muelles (frontal)', 'Front Bias': 'Balance frontal', 'Master Cylinder': 'Cilindro maestro' },
    location: { Greece: 'Grecia' },
  });
  assert.deepEqual(Object.keys(r.table), ['setting', 'location'], 'the kinds in KINDS order');
  assert.deepEqual([r.missing, r.same], [[], []]);
  // the game's English: the row with its panel's word after it
  assert.deepEqual(r.differs, [{ kind: 'setting', site: 'Spring Stiffness Front', game: 'Spring stiffness Front' }]);
  // a key the game lacks: named, with the culture; the label is left out
  const gone = gameTable(keys, en, { ...es, FRONT: undefined }, 'es');
  assert.deepEqual(gone.missing, ['FRONT (es)']);
  assert.ok(!Object.hasOwn(gone.table.setting, 'Spring Stiffness Front'));
  assert.deepEqual(gameTable(keys, { ...en, BIAS: undefined }, es, 'es').missing, ['BIAS (en)']);
  // marked the same but written otherwise, and written the same but not marked
  assert.deepEqual(gameTable(keys, en, { ...es, LOUTRAKI: 'Lutraki' }, 'es').same,
    ['stage "Loutraki" is marked the same in es, but the game writes "Lutraki"']);
  assert.deepEqual(gameTable(keys, en, { ...es, GRECE: 'Greece' }, 'es').same,
    ['location "Greece": the game writes it in es as in English; mark it "same"']);
});

test('siteLabels, unlisted, unused: a label of the data with no entry, an entry no label uses', () => {
  const keys = { setting: [{ en: 'Toe Front', key: 'T' }, { en: 'Gone', key: 'G' }] };
  const labels = { setting: new Set(['Toe Front', 'Camber Front']), stage: new Set(['Ice Track']) };
  assert.deepEqual(unlisted(keys, labels), ['setting: Camber Front', 'stage: Ice Track']);
  assert.deepEqual(unused(keys, labels), ['setting: Gone']);
  // on the site's own data: every label the site shows from the game has an entry, and every entry is used
  const site = siteLabels(fileURLToPath(ROOT), RATIO_LABELS);
  const table = readKeys();
  assert.deepEqual(unlisted(table, site), []);
  assert.deepEqual(unused(table, site), []);
  assert.ok(site.setting.has('Primary Gear') && site.stage.has('Ice Track') && site.location.has('Greece') && site.option.has('Soft'));
  assert.ok(![...site.option].some(o => /\d/.test(o)), 'a part\'s name is not a label');
  assert.deepEqual(Object.keys(table), [...KINDS]);
});

// --- lang/es.game.json ------------------------------------------------------------------------------------

test('lang/es.game.json: each entry of the key table in the game\'s Spanish or marked the same, nothing else; written as the tool writes it', () => {
  const text = read('lang/es.game.json');
  const table = JSON.parse(text);
  assert.equal(tableText(table), text, 'two spaces, a final newline');
  assert.doesNotMatch(text, /\r|\\u[0-9a-f]{4}/i);
  assert.notEqual(text.charCodeAt(0), 0xfeff, 'no BOM');
  assert.deepEqual(Object.keys(table), KINDS.filter(k => table[k]));
  const keys = readKeys();
  for (const kind of KINDS) {
    const entries = keys[kind];
    for (const e of entries) {
      const same = (e.same ?? []).includes('es');
      assert.equal(Object.hasOwn(table[kind] ?? {}, e.en), !same, `${kind} ${e.en}`);
      if (!same) assert.notEqual(table[kind][e.en], e.en);
    }
    assert.deepEqual(Object.keys(table[kind] ?? {}).filter(en => !entries.some(e => e.en === en)), [], kind);
  }
  // the controller's form for a setting under a panel head; the snow tyres' compound as the game names it
  assert.equal(table.setting['Spring Stiffness Front'], 'Rigidez de los muelles (frontal)');
  assert.equal(table.setting['Center Ratio to Rear'], 'Relación central a trasera');
  assert.equal(table.compound['Snow (Studs)'], 'Nieve');
  assert.equal(table.location.Greece, 'Grecia');
});

test('LANGS: the game ships Spanish, not Japanese; only a language it ships has a game table', () => {
  assert.deepEqual(LANGS.map(l => [l.code, !!l.game]), [['en', false], ['es', true], ['ja', false]]);
  const tables = readdirSync(new URL('lang/', ROOT)).filter(f => f.endsWith('.game.json')).sort();
  assert.deepEqual(tables, LANGS.filter(l => l.game).map(l => `${l.code}.game.json`));
});

test('langFiles leaves the game tables out: they hold the game\'s words, not the site\'s keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'langfiles-'));
  mkdirSync(join(dir, 'lang'));
  for (const f of ['es.json', 'es.game.json', 'ja.json']) writeFileSync(join(dir, 'lang', f), '{}\n');
  assert.deepEqual(langFiles(dir).map(f => f.split(/[\\/]/).pop()), ['es.json', 'ja.json']);
});

const haveGame = existsSync(PAKS);
test('lang/es.game.json is what the installed game gives, and the game ships every key', { skip: !haveGame && 'needs the game install' }, async () => {
  let pak = null;
  for (const name of readdirSync(PAKS).filter(n => n.endsWith('.pak')).sort()) {
    const p = openPak(join(PAKS, name));
    if (p.files.has(LOCRES_PATH('en'))) { pak = p; break; }
    p.close();
  }
  assert.ok(pak, 'a pak holds the game\'s texts');
  try {
    const bare = code => Object.fromEntries(Object.entries(parseLocres(pak.read(LOCRES_PATH(code))).table)
      .map(([k, v]) => [k.replace(/^[^/]*\//, ''), v]));
    const r = gameTable(readKeys(), bare('en'), bare('es'), 'es');
    assert.deepEqual([r.missing, r.same], [[], []]);
    assert.deepEqual(r.table, json('lang/es.game.json'));
    assert.ok(!pak.files.has(LOCRES_PATH('ja')), 'the game has no Japanese');
  } finally {
    pak.close();
  }
});

// --- gameText --------------------------------------------------------------------------------------------

test('gameText: the English in Node and with no table; the table\'s words; an unknown label or kind, an empty entry: the English', () => {
  assert.equal(gameText('setting', 'Toe Front'), 'Toe Front');
  _useGameTable({ setting: { 'Toe Front': 'Convergencia (frontal)', 'Camber Front': '' }, stage: { 'Ice Track': 'Pista de hielo' } });
  try {
    assert.equal(gameText('setting', 'Toe Front'), 'Convergencia (frontal)');
    assert.equal(gameText('stage', 'Ice Track'), 'Pista de hielo');
    assert.equal(gameText('setting', 'Toe Rear'), 'Toe Rear');
    assert.equal(gameText('location', 'Ice Track'), 'Ice Track', 'a label of another kind is not looked up');
    assert.equal(gameText('surface', 'Tarmac'), 'Tarmac', 'a kind the table lacks');
    assert.equal(gameText('setting', 'Camber Front'), 'Camber Front', 'an empty entry');
    assert.equal(gameText('setting', 'constructor'), 'constructor');
    assert.equal(gameText('toString', 'x'), 'x');
  } finally {
    _useGameTable(null);
  }
  assert.equal(gameText('setting', 'Toe Front'), 'Toe Front');
});

// --- the Gearing tab with the real tables ---------------------------------------------------------------

const car = slug => json(`data/${slug}.json`);
/** Runs fn with language `code`'s real tables in force (its game table where it has one), then English. */
function inLang(code, fn) {
  _useTable(code, json(`lang/${code}.json`));
  _useGameTable(existsSync(new URL(`lang/${code}.game.json`, ROOT)) ? json(`lang/${code}.game.json`) : null);
  try { return fn(); } finally { _useTable(null); _useGameTable(null); }
}
const DATA = readdirSync(new URL('data/', ROOT)).filter(f => f.endsWith('.json') && f !== 'index.json').map(f => f.slice(0, -5));

test('the Gearing tab in Spanish: Copy settings names the gear set, the Primary Gear and each ratio setting as the game does', async () => {
  const { settingsText } = await import('../js/settingsText.js');
  const { defaultState } = await import('../js/state.js');
  const lines = slug => inLang('es', () => settingsText(car(slug), defaultState(car(slug))).split('\n'));
  assert.deepEqual(lines('lancia-stratos').slice(1, 4),
    ['Conjunto de cambios: Conjunto de cambios 1 (5 marchas)', 'Engranaje primario: 33//31*31//30', 'Relación de diferencial (trasero): 65//19']);
  assert.deepEqual(lines('subaru-impreza-555-s3-1993').slice(2, 5),
    ['Relación de diferencial (frontal): 31//8', 'Relación central a trasera: 31//31', 'Relación de diferencial (trasero): 31//8']);
  // in Japanese, which the game lacks, the names are the data's, as before
  const ja = inLang('ja', () => settingsText(car('lancia-stratos'), defaultState(car('lancia-stratos'))).split('\n'));
  assert.deepEqual(ja.slice(1, 4), ['Gear set：Gear set 1（5段）', 'Primary Gear: 33//31*31//30', 'Differential Ratio Rear: 65//19']);
});

test('the Gearing tab in Spanish: the final drive\'s note and formula name the settings as the game does, an adjustment of two each', async () => {
  const fd = await import('../js/charts/finalDrive.js');
  // (the formula keeps a no-break space either side of its ÷)
  inLang('es', () => {
    assert.equal(fd.adjustmentNote(car('lancia-stratos')), 'Relación final = Engranaje primario × Relación de diferencial (trasero)');
    assert.equal(fd.formulaExpression(car('peugeot-206-wrc-1999')),
      'Relación de diferencial central × (Relación de diferencial (frontal) + Relación de diferencial (trasero)) ÷ 2');
    assert.equal(fd.adjustmentName('Differential Ratio Front + Differential Ratio Rear'),
      'Relación de diferencial (frontal) + Relación de diferencial (trasero)');
  });
  // English and Japanese: the data's names, character for character
  for (const code of ['en', 'ja']) {
    const run = fn => (code === 'en' ? fn() : inLang(code, fn));
    assert.equal(run(() => fd.adjustmentName('Differential Ratio Front + Differential Ratio Rear')),
      'Differential Ratio Front + Differential Ratio Rear');
    assert.equal(run(() => fd.formulaExpression(car('subaru-impreza-555-s3-1993'))),
      '(Differential Ratio Front + Center Ratio to Rear × Differential Ratio Rear) ÷ 2');
  }
});

test('the Gearing tab: the bar\'s ratio selects and the Primary Gear label take the game\'s name, the short labels stay the site\'s keys', () => {
  const app = read('js/app.js');
  assert.match(app, /h\('label', \{ for: 'bar-primary' \}, gameText\('setting', 'Primary Gear'\)\)/);
  assert.match(app, /const name = finalDrive\.adjustmentName\(s\.adjustment\);\n\s+const sel = h\('select', \{ id, class: 'ratio', title: name, 'aria-label': name,/);
  assert.match(app, /h\('label', \{ for: id, title: name \}, RATIO_LABELS\[s\.key\] \?\? name\)/);
  assert.match(app, /h\('option', \{ value: String\(i\) \}, setLabel\(car\.gear_sets, i\)\)/);
});

test('gear set names: the game\'s Spanish in the menu, the bar, the lanes and both charts; Japanese and English as the data has them', async () => {
  const { setName } = await import('../js/gearing.js');
  const { setLabel } = await import('../js/barSummary.js');
  const { layout } = await import('../js/charts/ladder.js');
  const { defaultState } = await import('../js/state.js');
  const maxi = car('peugeot-306-ii-maxi-1997');
  inLang('es', () => {
    assert.equal(setName(maxi.gear_sets, 9), 'Conjunto de cambios 10');
    assert.equal(setLabel(maxi.gear_sets, 9), 'Conjunto de cambios 10  (5 marchas)');
    assert.equal(layout(maxi, defaultState(maxi)).lanes[9].label, 'Conjunto de cambios 10  (5 marchas)');
    // a label the data spells another way is shown as it is
    assert.equal(setName([{ label: 'Gear set 1' }, { label: 'Close ratio' }], 1), 'Close ratio');
    assert.equal(setName([{ label: 'Gear set 2' }], 0), 'Gear set 2', 'only a set named by its own place');
  });
  for (const code of ['en', 'ja']) {
    const run = fn => (code === 'en' ? fn() : inLang(code, fn));
    for (const slug of DATA) {
      const c = car(slug);
      c.gear_sets.forEach((s, i) => assert.equal(run(() => setName(c.gear_sets, i)), s.label, `${code} ${slug} ${i}`));
    }
  }
  // the two charts that name a set take it from setName
  for (const f of ['js/charts/shiftPoints.js', 'js/charts/speedRevs.js']) {
    assert.match(read(f), /setName\(car\.gear_sets, /, f);
    assert.doesNotMatch(read(f), /gear_sets\[[^\]]+\]\.label/, f);
  }
});

test('the lanes chart: the plot starts where the longest lane name ends, so a Spanish name is never cut; English and Japanese as before', async () => {
  const { layout, plotLeft, laneAtPoint } = await import('../js/charts/ladder.js');
  const { defaultState } = await import('../js/state.js');
  const { charUnits } = await import('../js/svg.js');
  const left = (code, slug) => {
    const c = car(slug);
    const run = fn => (code === 'en' ? fn() : inLang(code, fn));
    return run(() => { const lanes = layout(c, defaultState(c)).lanes; return { left: plotLeft(lanes), lanes }; });
  };
  for (const slug of DATA) {
    for (const code of ['en', 'ja']) assert.equal(left(code, slug).left, 214, `${code} ${slug}`);
    const es = left('es', slug);
    // each name fits between the 16 kept free at the left and its end, 22 before the plot, at 6.4 a character
    for (const l of es.lanes) assert.ok(charUnits(l.label) * 6.4 <= es.left - 22 - 16, `${slug}: ${l.label}`);
  }
  assert.equal(left('es', 'peugeot-306-ii-maxi-1997').left, 262);
  // a tap on a name column follows the plot's start
  assert.equal(laneAtPoint({ x: 240, y: 56 + 31 }, 3, { coarse: true }), null, 'past the column at the English start');
  assert.equal(laneAtPoint({ x: 240, y: 56 + 31 }, 3, { coarse: true, left: 262 }), 0, 'inside it at the Spanish start');
});

test('what the Gearing tab matches by name stays the data\'s English with the game\'s words in force', () => inLang('es', () => {
  assert.ok(isGearingParam({ kind: 'option', label: 'Differential Ratio Rear' }));
  assert.ok(!isGearingParam({ kind: 'option', label: 'Relación de diferencial (trasero)' }));
}));
