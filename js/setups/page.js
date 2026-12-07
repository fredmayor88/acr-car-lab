// The Setups tab: a list of setups on the left (the game's defaults and the player's own, from
// the save file), the running gear in 3D with the measurements it works out to, and an editor
// for every setup value, checked against the car's legal values. Saving adds the setup to the
// game's save file, after a backup.
//
// Data: setups-data/<slug>.json (ranges, options, defaults: tools/build_setups_data.py), and
// setups-data/<slug>.game.json (geometry, tyres, discs: tools/build_setups_game.mjs, which runs the
// game-file reader in js/game/ on the local install). The page needs no game files of its own.

import '../theme.js';
import '../sitefooter.js';
import { onThemeChange } from '../theme.js';
import { Axle } from './derived.js';
import { View3D, layout as viewLayout } from './view3d.js';
import { AxleSim, BodySim } from './dynamics.js';
import { Corner } from './kinematics.js';
import { changed, check, decimals, format, isNumeric, options, parse, problems, settle, step } from './model.js';
import { addSetup, listSetups, parseSave, serializeSave, valuesFromSave } from './savefile.js';
import { connectFailure, createCompanion, permissionState, refusalText, saveChanged, saveThrough,
  watchPermission } from './companion.js';
import * as store from './store.js';
import { applyToSetups, compoundForSurface, isGearingParam, onChange as onSharedGearing,
  publish as publishGearing, read as readSharedGearing, readCurrent, recordFromSetups,
  writeCurrent } from '../gearSync.js';
// as trackEvent: `track` is also the stage of a setup in this file (saveToGame, pick)
import { track as trackEvent } from '../tracking.js';

const root = document.getElementById('setups');
const slug = root.dataset.car;
const SITE = new URL('../../', import.meta.url);

const S = {
  data: null,
  game: null,
  stages: [], // [{ id, name, location, surfaces }]: what a setup can be saved for
  axles: null, measures: null,
  saveStatus: 'idle', saveError: '', save: null, mine: [], saveFile: null,
  current: null, // { kind: 'default'|'save', key, name, base, values }
  compound: null,
  notes: {}, errors: {},
  saved: '',
  pinMeasures: true, // the measurements beside the setup values (on at first)
  saveName: null, // what is typed in the save dialog's name box; null: the default name for the setup shown
  // the companion app (only behind ?companion): state is 'idle' | 'connecting' | 'connected' |
  // 'asking' | 'missing' | 'blocked' | 'lost' | 'old'; gameRunning and hasSave as the app last
  // reported them; problem: while connected, why the game's file is not listed ('' when it is);
  // etag: the game's file last read (null: there was none; undefined: none read)
  comp: { state: 'idle', gameRunning: false, hasSave: true, problem: '', etag: undefined },
};

const h = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const k in attrs) {
    const v = attrs[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'html') n.innerHTML = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(typeof kid === 'object' ? kid : String(kid));
  return n;
};
const $ = sel => root.querySelector(sel);
const mm = m => `${Math.round(m * 1000)} mm`;
const signed = (x, d = 0) => {
  const r = Number(x.toFixed(d)); // round first, so -0.0001 shows as ±0, not −0
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(d)}`;
};

// ------------------------------------------------------------------ boot

const SAVES_PATH = '%LOCALAPPDATA%\\acr\\Saved\\SaveGames';
const SAVE_FILE = 'CarSetupsDataSaveSlot.sav';

async function boot() {
  // the page keeps the edited field in place itself (anchored); the browser's own scroll
  // anchoring would compensate a second time
  document.documentElement.style.overflowAnchor = 'none';
  const json = path => fetch(new URL(path, SITE)).then(r => {
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  });
  const [data, game] = await Promise.all([json(`setups-data/${slug}.json`), json(`setups-data/${slug}.game.json`)]);
  S.data = data;
  // read before the first pick, which would otherwise replace it
  const kept = readCurrent(slug);
  layout();
  pick({ kind: 'default', key: data.setups[0].name }, { boot: true });
  useGame(game.car);
  S.stages = game.stages ?? [];
  if (DEV) {
    useSave(new Uint8Array(await (await fetch('/__save')).arrayBuffer()), { name: 'dev', time: new Date() });
  } else {
    store.clearOld();
    await restoreSave();
    // back from the game (or anywhere): the file and the game's state as they are now
    if (COMPANION) window.addEventListener('focus', refreshOnFocus);
  }
  // the setup shown last time (its save setups exist only now), then the Gearing tab's gearing
  // on top of it, then what this page shows back to the Gearing tab: never before applying
  restoreCurrent(kept);
  applyGearing(readSharedGearing(slug));
  rememberCurrent();
  shareGearing();
  renderAll();
  onSharedGearing(slug, takeGearing);
  // Back or Forward from the bfcache does not boot again
  window.addEventListener('pageshow', e => { if (e.persisted) takeGearing(readSharedGearing(slug)); });
  // the app is looked for on load only after a Connect click worked on an earlier visit; in the
  // background, so the page shows at once with what the browser has
  if (COMPANION && localStorage.getItem(COMPANION_KEY) === '1') connectOnLoad(kept).catch(e => console.error(e));
}

// ------------------------------------------------------------------ shared with the Gearing tab

/** Keep the setup on screen per car, so a return to this tab opens on it (js/gearSync.js). */
function rememberCurrent() {
  if (!S.current) return;
  writeCurrent(slug, { kind: S.current.kind, key: S.current.key, values: S.current.values, compound: S.compound });
}

/** Publish the gearing on screen (gear set, final drive, tyres fitted) for the Gearing tab. */
function shareGearing() {
  if (S.current) publishGearing(slug, recordFromSetups(P(), S.current.values, S.compound));
}

/**
 * The setup kept from the last visit, if it still exists: its own values as the base, the kept
 * values on top, so the edits show as edits.
 */
function restoreCurrent(kept) {
  if (!kept || (kept.kind !== 'default' && kept.kind !== 'save') || typeof kept.key !== 'string') return;
  const src = { kind: kept.kind, key: kept.key };
  const exists = src.kind === 'default' ? S.data.setups.some(s => s.name === src.key)
    : S.mine.some(x => x.time.getTime() + x.name === src.key);
  if (!exists) return;
  const own = setupOf(src);
  const edits = kept.values && typeof kept.values === 'object' ? kept.values : {};
  const known = Object.fromEntries(S.data.params.filter(p => Object.prototype.hasOwnProperty.call(edits, p.id))
    .map(p => [p.id, edits[p.id]]));
  S.current = { ...src, ...own, base: { ...own.values }, values: settle(paramsFor(own.surface), { ...own.values, ...known }) };
  S.compound = S.data.compounds.some(c => c.id === kept.compound) ? kept.compound : compoundFor(own.surface);
  S.notes = {}; S.errors = {}; S.saved = ''; S.saveName = null;
}

/**
 * The Gearing tab's gearing applied to the values (not the base: they show as changes, and Save
 * setup writes them) and the tyres fitted. Shares nothing back and counts nothing. -> the ids
 * that changed, or null when nothing did.
 */
function applyGearing(rec) {
  if (!rec || !S.current) return null;
  const { values, changedIds } = applyToSetups(P(), S.current.values, rec);
  const compound = compoundForSurface(S.data, S.compound, rec.tyre);
  if (!changedIds.length && compound === S.compound) return null;
  S.current.values = settle(P(), values);
  S.compound = compound;
  if (changedIds.length) S.saved = '';
  rememberCurrent();
  return changedIds;
}

/** Gearing published by the Gearing tab while this page is open: applied and shown. */
function takeGearing(rec) {
  const ids = applyGearing(rec);
  if (!ids) return;
  const field = ids.find(id => document.getElementById(`in-${id}`));
  if (field) anchored(field, renderAll);
  else renderAll();
}

/** An ordinary file picker: no folder is off limits to it, unlike the File System Access API,
 *  which Chrome refuses for Program Files and AppData. */
function pickFiles(accept, multiple) {
  return new Promise(resolve => {
    const input = h('input', { type: 'file', accept, multiple, hidden: true });
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

// ------------------------------------------------------------------ the car

// Local development only (tools/devserver.mjs): ?dev on localhost reads the local save file over
// HTTP instead of through the file picker, which automation cannot operate, and never writes it.
const DEV = location.hostname === 'localhost' && new URLSearchParams(location.search).has('dev');

function useGame(game) {
  S.game = game;
  const body = S.data.body;
  const wb = game.wheelbase, z = { front: wb * (1 - game.frontWeight), rear: -wb * game.frontWeight };
  // The floor: the bottom of the game's collision boxes, as a plane in the body's frame (level,
  // or tilted on the cars whose body the game draws at a pitch). Two cars' boxes reach the ground
  // or below it at the design position (the game does not rest the car on them): those have no
  // floor here.
  const slope = body.floorSlope || 0;
  const floor0 = Math.min(...body.boxes.map(b => b.centre[1] - b.half[1] - slope * b.centre[2]));
  const floorAt = w => floor0 + slope * z[w];
  const tyre = Object.values(game.compounds)[0];
  const clear = w => floorAt(w) - (game.baseY[w] - tyre[w].tyre.radius);
  const hasFloor = Math.min(clear('front'), clear('rear')) > 0.04;
  game.floor = hasFloor ? { y0: floor0, slope } : null;
  // Where ride height is measured, from the wheel centre (the hubs sit at BaseY in the body's
  // frame): the game's own pickup points, on the cars whose Blueprint has them. The others have
  // nothing to measure from that can be trusted (their collision boxes sit anywhere from 20 mm
  // above the ground to below it), so their ride height is shown against the default setup.
  game.rideKind = body.pickup ? 'pickup' : 'none';
  game.rideRef = body.pickup ? Object.fromEntries(['front', 'rear'].map(w => [w, body.pickup[w][1] - game.baseY[w]])) : null;
  game.floorSlope = slope;
  game.boxes = body.boxes;
  game.crew = { driverEye: body.driverEye, coDriverEye: body.coDriverEye, fuelTank: body.fuelTank, floorY: hasFloor ? floor0 : null };
  S.axles = { front: new Axle(game, 'front'), rear: new Axle(game, 'rear') };
  const def = S.data.setups.find(s => s.surface === 'Tarmac') ?? S.data.setups[0];
  for (const w of ['front', 'rear']) S.axles[w].setDefault(axleValues(w, def.values));
}

const cap = w => w[0].toUpperCase() + w.slice(1);

function axleValues(which, v) {
  const A = cap(which);
  return {
    // a setting the car does not have stays undefined: the axle then uses the car's own value
    ring: v[`Suspensions.${A}.AdjusterRing`], k: v[`Suspensions.${A}.SpringStiffness`],
    camber: v[`Wheels.${A}.Camber`], toe: v[`Wheels.${A}.Toe`],
  };
}

/**
 * The car's settings with the legal range each has on `surface`: a few cars give a setting its
 * own range per surface (gravel springs softer than the tarmac range allows).
 */
const paramsBySurface = new Map();
function paramsFor(surface) {
  const key = surface ?? '';
  if (!paramsBySurface.has(key)) {
    paramsBySurface.set(key, S.data.params.map(p => (p.bySurface?.[key] ? { ...p, ...p.bySurface[key] } : p)));
  }
  return paramsBySurface.get(key);
}
/** The settings as the setup on screen has them. */
const P = () => paramsFor(S.current?.surface);

/** The tyre's vertical stiffness (N/m): its deflated carcass plus a gain per psi of pressure. */
function tyreStiffness(tyre, psi) {
  return tyre.stiffnessDeflated + (tyre.stiffnessPerPsi || 0) * (psi ?? tyre.pressureIdeal ?? 25);
}

function compute() {
  S.measures = null;
  if (!S.game || !S.current) return;
  const comp = S.game.compounds[S.compound] ?? Object.values(S.game.compounds)[0];
  const out = {};
  for (const w of ['front', 'rear']) {
    const tyre = comp[w].tyre;
    // the tyre squashes under the corner's weight: the wheel centre sits lower by that much
    const stiffness = tyreStiffness(tyre, S.current.values[`Wheels.${cap(w)}.TyrePressure`]);
    const squash = (S.axles[w].load + (S.axles[w].hub.Mass || 0) * 9.81) / stiffness;
    const loadedRadius = tyre.radius - squash;
    const m = S.axles[w].measure(axleValues(w, S.current.values), loadedRadius);
    const discId = S.current.values[`Brakes.${cap(w)}.Disc`];
    out[w] = { m, tyre, disc: S.game.discs[discId] ?? null, stiffness, squash, loadedRadius };
  }
  S.measures = out;
}

// ------------------------------------------------------------------ save file
//
// Opened with an ordinary file picker (Chrome will not let a page open %LOCALAPPDATA% itself);
// saving downloads the updated file for the player to copy into SaveGames with the game closed.
// The page keeps the file in the browser (store.js) until another is opened or it is closed, so
// it is still there after a visit to another page or a reload; after a save, it keeps the
// downloaded version, the one that goes into the game.

function useSave(bytes, file) {
  S.save = parseSave(bytes);
  S.mine = listSetups(S.save).filter(s => s.car === S.data.saveId).sort((a, b) => b.time - a.time);
  S.saveFile = file;
  S.saveStatus = 'ready';
}

/** Keep the save file in the browser. Never in development mode, which reads the local one. */
function keepSave(bytes, file) {
  if (DEV) return;
  store.put('save', { bytes, name: file.name, time: file.time.getTime(), downloaded: !!file.downloaded })
    .catch(e => console.warn('The save file could not be kept in the browser:', e));
}

/** The save file kept from an earlier visit, if any; one that no longer reads is dropped. */
async function restoreSave() {
  const kept = await store.get('save').catch(() => null);
  if (!kept?.bytes) return;
  try {
    useSave(kept.bytes, { name: kept.name, time: new Date(kept.time), downloaded: kept.downloaded });
  } catch {
    S.save = null; S.mine = []; S.saveFile = null; S.saveStatus = 'idle';
    store.remove('save').catch(() => {});
  }
}

async function openSaveFile() {
  const [f] = await pickFiles('.sav', false);
  if (!f) return;
  try {
    if (f.name !== SAVE_FILE) throw new Error(`That is ${f.name}. The setups are in ${SAVE_FILE}, in ${SAVES_PATH}.`);
    const bytes = new Uint8Array(await f.arrayBuffer());
    const file = { name: f.name, time: new Date(f.lastModified) };
    useSave(bytes, file);
    keepSave(bytes, file);
    S.saved = '';
    trackEvent('setups-open-save');
  } catch (e) {
    S.saveStatus = 'error'; S.saveError = e.message;
    trackEvent('setups-open-save-error');
  }
  renderAll();
}

/**
 * Stop using the save file, and stop keeping it in the browser. The game's copy (from the companion
 * app, kept after it stopped answering) is not the file kept in the browser: that one stays.
 */
function closeSaveFile() {
  if (S.current?.kind === 'save') {
    pick({ kind: 'default', key: S.data.setups[0].name });
    if (S.current.kind === 'save') return; // the player kept their unsaved changes
  }
  const fromGame = !!S.saveFile?.fromGame;
  S.save = null; S.mine = []; S.saveFile = null; S.saveStatus = 'idle'; S.saved = '';
  if (!fromGame) store.remove('save').catch(() => {});
  renderAll();
}

function download(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Add the setup being edited to the save file and download it. `msg` shows why not; -> saved? */
async function saveToGame({ name, track, surface }, msg) {
  if (DEV) return say(msg, 'Development mode reads the save file but never writes it.', true), false;
  // the values have to be legal on the surface the setup is saved for
  const params = paramsFor(surface || null);
  const bad = problems(params, S.current.values);
  if (!name) return say(msg, 'Give the setup a name.', true), false;
  if (bad.length) return say(msg, `Fix ${bad.length} value${bad.length > 1 ? 's' : ''} first.`, true), false;
  if (!track) return say(msg, 'Pick a stage.', true), false;
  if (COMPANION && S.comp.state === 'connected') return saveDirect({ name, track, surface, params }, msg);
  try {
    const base = S.save;
    const bytes = withSetup(base, templateIn(base), { name, track, surface, params });
    download(bytes, SAVE_FILE);
    trackEvent('setups-save');
    const file = { name: SAVE_FILE, time: new Date(), downloaded: true };
    useSave(bytes, file);
    keepSave(bytes, file);
    showSaved(name);
    S.saved = `Downloaded ${SAVE_FILE} with "${name}" added. With the game closed: move the old ${SAVE_FILE} out of ${SAVES_PATH} into a folder of your own (that is your backup), then copy the downloaded one in.`;
    renderAll();
    return true;
  } catch (e) {
    say(msg, `Not saved: ${e.message}`, true);
    return false;
  }
}

/**
 * The save file `base` with the setup being edited added as a new one, as bytes. `template`: the
 * save setup it was opened from, if any.
 */
function withSetup(base, template, { name, track, surface, params }) {
  const versions = listSetups(base).map(s => s.version).filter(v => /^\d+\.\d+/.test(v));
  const version = versions.sort(cmpVersion).pop() ?? `${S.data.gameVersion}.0.0`;
  // settings the game writes that the page does not edit (an engine map): from a setup of
  // this car in the file, else the game default's for that surface
  const unedited = (S.data.setups.find(d => d.surface === surface) ?? S.data.setups[0]).unedited;
  const next = addSetup(base, params, S.current.values,
    { name, track, surface: surface || null, carId: S.data.saveId, version, template, unedited });
  const bytes = serializeSave(next);
  parseSave(bytes); // never hand over something this reader could not read back
  return bytes;
}

/** A stage's name in the game (from the game's stage list), or its id when the list lacks it. */
const stageName = id => S.stages.find(st => st.id === id)?.name ?? id;

/** Every surface a setup can be saved for: the stages' own, in the order they first appear. */
const allSurfaces = () => [...new Set(S.stages.flatMap(st => st.surfaces))];

/**
 * The save dialog: the setup's name, the stage it is for and its surface. The stage starts at the
 * edited setup's own (for a game default, the most recent setup's), the surface at the setup's
 * own where the stage runs on it, else the stage's first. The stage's surfaces are listed first;
 * the others follow, as the game also lets a setup be saved for them.
 */
function openSaveDialog() {
  S.saved = '';
  renderStatus();
  const target = saveTarget();
  const stage = id => S.stages.find(st => st.id === id);
  const name = h('input', { type: 'text', id: 'save-name', maxlength: 40, autocomplete: 'off',
    value: S.saveName ?? defaultSaveName(), oninput: e => { S.saveName = e.target.value; } });
  const locations = [...new Set(S.stages.map(st => st.location))];
  const stageSel = h('select', { id: 'save-stage' }, ...locations.map(loc => h('optgroup', { label: loc ?? '' },
    ...S.stages.filter(st => st.location === loc).map(st => h('option', { value: st.id }, st.name)))));
  stageSel.value = stage(target.track) ? target.track : S.stages[0]?.id ?? '';
  const surfSel = h('select', { id: 'save-surface' });
  const fillSurfaces = want => {
    const own = stage(stageSel.value)?.surfaces ?? [];
    const opts = [...own, ...allSurfaces().filter(x => !own.includes(x))];
    surfSel.replaceChildren(...opts.map(x => h('option', { value: x }, x)));
    surfSel.value = own.includes(want) ? want : own[0] ?? opts[0] ?? '';
  };
  fillSurfaces(target.surface);
  stageSel.addEventListener('change', () => fillSurfaces(surfSel.value));
  const err = h('p', { class: 'savemsg', role: 'status' });
  // through the companion app nothing is downloaded or swapped by hand
  const direct = COMPANION && S.comp.state === 'connected';
  const submit = h('button', { type: 'submit', class: 'act' }, direct ? 'Save' : 'Save and download');
  const dlg = h('dialog', { class: 'savedlg', 'aria-labelledby': 'savedlg-title' },
    h('form', { onsubmit: async e => {
      e.preventDefault();
      if (submit.disabled) return; // a save is under way: a second click must not add the setup twice
      submit.disabled = true;
      try {
        if (await saveToGame({ name: name.value.trim(), track: stageSel.value, surface: surfSel.value }, err)) dlg.close();
      } finally {
        submit.disabled = false;
      }
    } },
      h('h2', { id: 'savedlg-title' }, 'Save setup'),
      h('label', {}, h('span', {}, 'Name'), name),
      h('label', {}, h('span', {}, 'Stage'), stageSel),
      h('label', {}, h('span', {}, 'Surface'), surfSel),
      !direct && h('p', { class: 'hint' }, 'Downloads your save file with this setup added as a new one; nothing already there changes. Then, with the game closed, you swap it in for the old one and keep the old one as your backup.'),
      !direct && h('p', { class: 'hint' }, 'Played since you opened the file? Open it again first, or those changes are not in the download.'),
      err,
      h('div', { class: 'dlgbtns' },
        h('button', { type: 'button', class: 'linkbtn', onclick: () => dlg.close() }, 'Cancel'),
        submit)));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  name.select();
}

/**
 * Where the save dialog starts: the stage and surface of the setup being edited; for a game
 * default, the stage of the most recent setup in the save file and the default's surface.
 */
function saveTarget() {
  const latest = S.save ? listSetups(S.save).sort((a, b) => b.time - a.time)[0] : null;
  const recent = [...S.mine].sort((a, b) => b.time - a.time)[0] ?? latest;
  return { track: S.current?.track ?? recent?.track ?? null, surface: S.current?.surface ?? null };
}

function defaultSaveName() {
  return S.current.kind === 'save' ? `${S.current.name} (edited)` : `Car Lab ${S.current.name}`;
}

function cmpVersion(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

function say(el, text, bad) { el.textContent = text; el.classList.toggle('bad', !!bad); }

// ------------------------------------------------------------------ companion app
//
// A small Windows program (js/setups/companion.js is its client) that reads and writes the game's
// save file for the page, over HTTP on 127.0.0.1: no file picking, no download to swap in. While
// connected the save comes from the app (on load, when the window regains focus, before a save)
// and saving writes it there; otherwise everything is as above. Only behind ?companion for now,
// and never in development mode, which never writes.

const COMPANION = new URLSearchParams(location.search).has('companion') && !DEV;
const COMPANION_KEY = 'acr-car-lab-companion'; // localStorage: '1' once a Connect click worked
const GET_APP = 'https://github.com/fredmayor88/acr-car-lab-companion/releases/latest';
const STOPPED = 'The companion app stopped answering. Start it again, or download the file instead.';

const companion = COMPANION ? createCompanion({ fetch: (url, init) => fetch(url, init) }) : null;

// Counts connects, refreshes, saves, losses and disconnects: one that finishes after a newer one
// has started applies nothing.
let compRun = 0;
// While the state is 'asking': stops listening for the visitor's answer to the browser's prompt.
let stopAsking = null;

function unwatch() {
  stopAsking?.();
  stopAsking = null;
}

/**
 * Look for the app and read the game's file through it. The browser's own refusal is known
 * without a request. On load (no click) an app that does not answer is simply not mentioned.
 */
async function connectCompanion({ click }) {
  const run = ++compRun;
  unwatch();
  const before = await permissionState(navigator.permissions);
  if (run !== compRun) return;
  if (before === 'denied') {
    S.comp.state = 'blocked';
    renderAll();
    return;
  }
  S.comp.state = 'connecting';
  renderStatus();
  let got;
  try {
    await companion.find();
    got = await readCompanion(undefined);
  } catch (e) {
    if (e.code === 'unreachable' || e.code === 'too-old') {
      // the browser asks on the click's first request and holds or fails it while it waits: the
      // permission, read again now, tells an open prompt, a Block and a missing app apart
      const after = click && e.code === 'unreachable' ? await permissionState(navigator.permissions) : null;
      if (run !== compRun) return;
      const next = connectFailure({ code: e.code, click, before, after });
      if (next === 'retry') return connectCompanion({ click });
      S.comp.state = next;
      if (next === 'asking') watchAsking(run);
      renderAll();
      return;
    }
    got = { failed: e }; // the app answered, and said what went wrong
  }
  if (run !== compRun) return;
  S.comp.state = 'connected';
  S.comp.etag = undefined;
  applyCompanion(got);
  S.saved = '';
  localStorage.setItem(COMPANION_KEY, '1');
  if (click) trackEvent('setups-companion-connect');
  // a dialog opened before was built for the download; the next one saves into the game
  document.querySelector('dialog.savedlg')?.close();
  renderAll();
}

/**
 * While the browser's prompt is open: the visitor's Allow connects without a second click, and
 * Block shows the blocked text.
 */
async function watchAsking(run) {
  const stop = await watchPermission(navigator.permissions, state => {
    if (run !== compRun || S.comp.state !== 'asking') return;
    if (state === 'granted') { unwatch(); connectCompanion({ click: true }); }
    else if (state === 'denied') { unwatch(); S.comp.state = 'blocked'; renderAll(); }
  });
  if (run === compRun && S.comp.state === 'asking') stopAsking = stop;
  else stop?.();
}

/**
 * On load, after a Connect worked on an earlier visit, and never where the browser would ask
 * first: that prompt belongs to a click. The page is already shown; the setup kept from last time
 * may be in the game's file only, and is shown then, unless the player changed what is on screen.
 */
async function connectOnLoad(kept) {
  const shown = { current: S.current, values: S.current?.values, compound: S.compound };
  if (!['granted', 'unknown'].includes(await permissionState(navigator.permissions))) return;
  await connectCompanion({ click: false });
  if (S.comp.state !== 'connected' || !kept || !S.current) return;
  const untouched = S.current === shown.current && S.current.values === shown.values && S.compound === shown.compound;
  if (!untouched || (S.current.kind === kept.kind && S.current.key === kept.key)) return;
  restoreCurrent(kept);
  if (S.current === shown.current) return; // not in the game's file either
  applyGearing(readSharedGearing(slug));
  rememberCurrent();
  shareGearing();
  renderAll();
}

/**
 * The game's state from the app, and its file when it is not the one last read (`etag`, as in
 * S.comp.etag). Changes nothing on the page. -> { status, file }: file undefined when unchanged,
 * null when there is none, else { bytes, etag }.
 */
async function readCompanion(etag) {
  const status = await companion.status();
  if (!saveChanged(status, etag)) return { status };
  let file = null;
  if (status.save?.found) {
    try {
      file = await companion.readSave();
    } catch (e) {
      if (e.code !== 'no-save') throw e; // gone since the status: none
    }
  }
  return { status, file };
}

/**
 * What readCompanion found, onto the page (or `{ failed }`: the app's own error). Not kept in the
 * browser: the file kept there from the file picker stays as it was. A file the app could not
 * read or this page cannot parse is not listed, and nothing can be saved into it; the companion
 * line says why. -> whether the file part changed (a full render is needed).
 */
function applyCompanion(got) {
  const noFile = () => { S.save = null; S.mine = []; S.saveFile = null; S.saveStatus = 'idle'; };
  if (got.failed) {
    S.comp.etag = undefined;
    S.comp.problem = `Companion app connected, but it reported a problem: ${got.failed.reason ?? got.failed.message}`;
    noFile();
    return true;
  }
  S.comp.gameRunning = !!got.status.game?.running;
  if (got.file === undefined) return false;
  S.comp.problem = '';
  S.comp.etag = got.file ? got.file.etag : null;
  S.comp.hasSave = !!got.file;
  if (!got.file) { noFile(); return true; }
  try {
    useSave(got.file.bytes, { name: SAVE_FILE, time: new Date(got.status.save.modified), fromGame: true });
  } catch (e) {
    S.comp.problem = `Companion app connected, but this page cannot read the game's setups file: ${e.message}`;
    noFile();
  }
  return true;
}

/** Back from the game: its state and file as they are now; the file is read only when it changed. */
async function refreshOnFocus() {
  if (S.comp.state !== 'connected') return;
  const run = ++compRun;
  const running = S.comp.gameRunning;
  let got;
  try {
    got = await readCompanion(S.comp.etag);
  } catch (e) {
    if (run !== compRun) return;
    if (e.code === 'unreachable') { await loseCompanion(); renderAll(); return; }
    got = { failed: e };
  }
  if (run !== compRun || S.comp.state !== 'connected') return;
  if (applyCompanion(got)) renderAll();
  else if (S.comp.gameRunning !== running) renderStatus(); // the status line only: an open select stays open
}

/**
 * The app stopped answering. The game's file as last read stays the page's save: it is the newest
 * copy there is (a file picked earlier may be weeks older, and a download made from that would
 * drop every setup saved in the game since). Only when no game file was read, the picked file
 * kept in the browser. An open save dialog was built for saving into the game, so it closes; the
 * next one is built for the download. The status line says the app stopped answering.
 */
async function loseCompanion() {
  compRun++;
  S.comp.state = 'lost';
  S.comp.problem = '';
  S.comp.etag = undefined;
  S.saved = '';
  document.querySelector('dialog.savedlg')?.close();
  if (!S.saveFile?.fromGame) await restoreSave();
}

/**
 * Stop using the app, and stop looking for it on load: the picked file from before, or none. A
 * setup of the game's file on screen goes first, as with Close.
 */
async function disconnectCompanion() {
  if (S.current?.kind === 'save') {
    pick({ kind: 'default', key: S.data.setups[0].name });
    if (S.current.kind === 'save') return; // the player kept their unsaved changes
  }
  compRun++;
  unwatch();
  localStorage.removeItem(COMPANION_KEY);
  S.comp.state = 'idle';
  S.comp.problem = '';
  S.comp.etag = undefined;
  S.save = null; S.mine = []; S.saveFile = null; S.saveStatus = 'idle'; S.saved = '';
  await restoreSave();
  renderAll();
}

/**
 * Save the setup into the game through the app: added to the file as it is now (the game may
 * have saved since the page read it), never while the game runs. `msg` shows why not; -> saved?
 */
async function saveDirect({ name, track, surface, params }, msg) {
  try {
    const { bytes, etag } = await saveThrough(companion, fresh => {
      const base = parseSave(fresh);
      return withSetup(base, templateIn(base), { name, track, surface, params });
    });
    compRun++; // a refresh still under way read the file from before
    S.comp.gameRunning = false;
    S.comp.hasSave = true;
    S.comp.etag = etag;
    useSave(bytes, { name: SAVE_FILE, time: new Date(), fromGame: true });
    showSaved(name);
    trackEvent('setups-save-direct');
    S.saved = `Saved "${name}" into the game. Start the game to use it. The companion app kept the file from before as a backup.`;
    renderAll();
    return true;
  } catch (e) {
    if (e.code === 'unreachable') {
      await loseCompanion(); // closes the dialog: the status line says it
      renderAll();
      return false;
    }
    // refused, or the app failed (it says why): the connection stays
    if (e.code === 'game-running') {
      S.comp.gameRunning = true;
      renderStatus();
    }
    say(msg, refusalText(e), true);
    return false;
  }
}

/**
 * The save setup the edited one came from, in `save`, found by its time and name rather than its
 * place in the list: the game may have added or removed setups since the page read the file, and
 * the download may start from another file than the one the setup was picked in. None when it is
 * gone (addSetup then copies the newest).
 */
function templateIn(save) {
  if (S.current.kind !== 'save') return undefined;
  const car = save.cars.find(c => (c.id.s ?? c.id) === S.data.saveId);
  const hit = car && listSetups({ cars: [car] }).find(s => s.time.getTime() + s.name === S.current.key);
  return hit ? car.setups[hit.index] : undefined;
}

/** The companion line of the status bar. `saveAs`: Save setup… and its message, while connected. */
function companionLine(saveAs) {
  const { state, gameRunning, hasSave, problem } = S.comp;
  if (state === 'connected') {
    const text = problem ? h('span', { class: 'bad' }, problem)
      : !hasSave ? 'Companion app connected, but the game has no setups file yet. Save one setup in the game first.'
        : gameRunning ? 'Companion app connected. The game is running: close it before you save a setup.'
          : 'Companion app connected. Setups are read from the game and saved into it.';
    return h('div', { class: 'conn' }, h('span', { class: 'ok' }, '●'), text,
      h('button', { type: 'button', class: 'linkbtn', onclick: disconnectCompanion }, 'Disconnect'), saveAs);
  }
  const intro = 'Companion app: saves setups straight into the game, with no file copying.';
  const text = {
    idle: intro,
    connecting: intro,
    asking: 'Your browser is asking if this page may reach apps on this PC. Allow it, then press Connect again.',
    missing: 'The companion app did not answer. Start acr-car-lab-companion.exe, then press Connect again.',
    blocked: 'Your browser is blocking this page from reaching apps on this PC. Allow it in the site settings (the icon left of the address), then press Connect again.',
    lost: STOPPED,
    old: 'This companion app is too old for this page. Get the current one.',
  }[state];
  return h('div', { class: 'conn' },
    h('span', { class: state === 'idle' || state === 'connecting' || state === 'asking' ? null : 'bad' }, text),
    h('button', { type: 'button', class: 'act', disabled: state === 'connecting',
      onclick: () => connectCompanion({ click: true }) }, 'Connect'),
    h('span', { class: 'hint' }, '·'),
    h('a', { class: 'linkbtn', href: GET_APP, target: '_blank', rel: 'noopener' }, 'Get the app'));
}

// ------------------------------------------------------------------ choosing a setup

/** A list setup as it is in the game or the save file: `{ name, values, surface, track, version, index }`. */
function setupOf(src) {
  let name, values, surface, track = null, version = null, index = null;
  if (src.kind === 'default') {
    const d = S.data.setups.find(s => s.name === src.key);
    name = `${d.surface} · ${d.preset}`; values = { ...d.values }; surface = d.surface;
  } else {
    const s = S.mine.find(x => x.time.getTime() + x.name === src.key);
    const def = S.data.setups.find(d => d.surface === s.surface) ?? S.data.setups[0];
    name = s.name; values = settle(paramsFor(s.surface), { ...def.values, ...valuesFromSave(S.data.params, s.raw) });
    surface = s.surface; track = s.track; version = s.version; index = s.index;
  }
  return { name, values, surface, track, version, index };
}

/** The tyres a setup for `surface` starts on. */
const compoundFor = surface => S.data.defaultCompound[surface] ?? (surface === 'Snow' ? 'FullSnow' : S.data.compounds[0].id);

/**
 * Show a list setup. It brings its own gearing and tyres, so they are shared with the Gearing
 * tab, except at boot (which shares only after applying the Gearing tab's). -> switched?
 */
function pick(src, { boot = false } = {}) {
  if (S.current && changed(P(), S.current.values, S.current.base).size
      && !confirm('Your changes to this setup are not saved. Switch anyway?')) return false;
  const own = setupOf(src);
  S.current = { ...src, ...own, base: { ...own.values } };
  S.compound = compoundFor(own.surface);
  S.notes = {}; S.errors = {}; S.saved = ''; S.saveName = null;
  renderAll();
  if (!boot) {
    rememberCurrent();
    shareGearing();
  }
  return true;
}

/**
 * After a save: the setup on screen becomes the one just saved, as it is in the file, so its
 * values are no longer unsaved changes and the list marks it. Nothing to confirm: the edits are
 * in it. Found by its place, not its name or time: addSetup puts it last in its car's list, and
 * the game may hold another setup of that name with a later time. The save is done by now, so
 * a switch that fails must not read as a failed save: it only leaves the setup as it was.
 */
function showSaved(name) {
  try {
    const s = S.mine.reduce((a, b) => (!a || b.index > a.index ? b : a), null);
    if (!s || s.name !== name) return;
    const src = { kind: 'save', key: s.time.getTime() + s.name };
    const own = setupOf(src);
    if (own.surface !== S.current.surface) S.compound = compoundFor(own.surface);
    S.current = { ...src, ...own, base: { ...own.values } };
    S.notes = {}; S.errors = {}; S.saveName = null;
    rememberCurrent();
    shareGearing();
  } catch (e) {
    console.warn('The saved setup could not be shown:', e);
  }
}

function setValue(id, v) {
  trackEvent('setups-edit-value');
  S.current.values = settle(P(), { ...S.current.values, [id]: v });
  S.saved = '';
  rememberCurrent();
  if (isGearingParam(P().find(p => p.id === id))) shareGearing();
  anchored(id, renderAll);
}

/**
 * Run `fn` (which re-renders) and keep the field `id` where it was on screen. The measurements
 * above the editor change height as values change (a warning line, a row, a wrapped cell); left
 * alone, the field being edited would jump with them.
 */
function anchored(id, fn) {
  const top = () => document.getElementById(`in-${id}`)?.getBoundingClientRect().top;
  const before = top();
  fn();
  const after = top();
  if (before !== undefined && after !== undefined && Math.abs(after - before) > 0.5) window.scrollBy(0, after - before);
}

// ------------------------------------------------------------------ press and lift

// The body on its springs, dampers, bump stops and anti-roll bars, the wheels welded to the
// ground (dynamics.js). Built for the setup on screen; rebuilt when it changes.
const SIM = { on: false, sim: null, corners: null, frame: 0, last: 0, values: null, pending: null, weld: false, changedAt: 0, dirty: false };

function setupFor(w) {
  const A = cap(w), v = S.current.values;
  return {
    ring: v[`Suspensions.${A}.AdjusterRing`], k: v[`Suspensions.${A}.SpringStiffness`], toe: v[`Wheels.${A}.Toe`] ?? 0,
    slowBump: v[`Dampers.${A}.SlowBump`], slowRebound: v[`Dampers.${A}.SlowRebound`],
    fastBump: v[`Dampers.${A}.FastBump`], fastRebound: v[`Dampers.${A}.FastRebound`],
    arb: v[`Axles.${A}.ARBStiffness`] ?? S.game.arb?.[w] ?? 0,
  };
}

/**
 * The floor for the simulation: the bottom corners of the game's collision boxes, with their height
 * over the ground at the static solution (the body frame's origin sits -BaseY above the wheel
 * centres, which the layout puts at their loaded height).
 */
function floorPoints(L) {
  if (!S.game.floor) return [];
  const baseY = z => S.game.baseY.rear + (S.game.baseY.front - S.game.baseY.rear) * (z - L.zr) / (L.zf - L.zr);
  const out = [];
  for (const b of S.data.body.boxes) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = b.centre[0] + sx * b.half[0], z = b.centre[2] + sz * b.half[2];
      const y = b.centre[1] - b.half[1] + S.game.floor.slope * (z - b.centre[2]);
      out.push({ x, z, h0: L.bodyY(z) - baseY(z) + y });
    }
  }
  return out;
}

/** Along the car, the whole car's centre of mass in the simulation: the body's at the origin, each hub's at its axle. */
function centreOfMassZ(L) {
  const hubs = ['front', 'rear'].map(w => [2 * (S.axles[w].hub.Mass || 0), w === 'front' ? L.zf : L.zr]);
  const body = 2 * (S.axles.front.sprungMass + S.axles.rear.sprungMass);
  return hubs.reduce((a, [m, z]) => a + m * z, 0) / (body + hubs.reduce((a, [m]) => a + m, 0));
}

function buildSim() {
  if (!S.measures) return;
  const axles = {};
  for (const w of ['front', 'rear']) axles[w] = new AxleSim(S.axles[w], setupFor(w), S.measures[w].m.travel);
  const L = viewLayout({ car: S.game, axles: S.measures });
  const comp = S.game.compounds[S.compound] ?? Object.values(S.game.compounds)[0];
  const tyres = Object.fromEntries(['front', 'rear'].map(w =>
    [w, { stiffness: S.measures[w].stiffness, damping: comp[w].tyre.damping || 450 }]));
  SIM.sim = new BodySim(S.game, axles, { zf: L.zf, zr: L.zr }, { welded: $('#weld').checked, tyres, floor: floorPoints(L) });
  SIM.sim.dampers = !$('#nodamp').checked;
  view.cgZ = centreOfMassZ(L);
  SIM.corners = Object.fromEntries(['front', 'rear'].map(w => [w,
    { 1: new Corner(S.axles[w].susp), [-1]: new Corner(S.axles[w].susp), rod: axles[w].rod }]));
  SIM.values = S.current.values;
  SIM.built = simKey();
}

/**
 * The car on its suspension is always live: grab a dot or the
 * centre line to move it. The loop idles while the car is at rest and nobody holds it, and the
 * simulation is rebuilt for a changed setup only once the value stops changing (building it takes
 * a moment); until then the 3D view shows the static solution.
 */
/** What the simulation was built for: the setup's values, the welding, the tyres fitted. */
const simKey = () => ({ values: S.current.values, weld: $('#weld').checked, compound: S.compound });
const simCurrent = () => SIM.sim && SIM.built && ['values', 'weld', 'compound'].every(k => SIM.built[k] === simKey()[k]);

function startSim() {
  if (SIM.on || !S.measures) return;
  SIM.on = true;
  view.mode = 'push';
  showHelp(localStorage.getItem('acr-car-lab-pushhelp') === 'shown'); // hidden until asked for
  SIM.last = 0;
  SIM.frame = requestAnimationFrame(simFrame);
}

function simFrame(ts) {
  if (!SIM.on) return;
  SIM.frame = requestAnimationFrame(simFrame);
  if (!S.measures) return;
  const now = performance.now();
  if (!SIM.sim || !simCurrent()) {
    const key = simKey();
    if (!SIM.pending || ['values', 'weld', 'compound'].some(k => SIM.pending[k] !== key[k])) {
      SIM.pending = key; SIM.changedAt = now;
    }
    if (now - SIM.changedAt < 300) return; // still changing: the static view stands in
    const push = SIM.sim?.push;
    buildSim();
    if (push) SIM.sim.grab(push.x, push.z);
    SIM.dirty = true;
  }
  const dt = SIM.last ? Math.min(1 / 30, (ts - SIM.last) / 1000) : 1 / 60;
  SIM.last = ts;
  if (SIM.sim.atRest() && !SIM.dirty) return; // nothing moves: nothing to draw
  SIM.dirty = false;
  SIM.sim.advance(dt);
  const snap = SIM.sim.snapshot();
  const deg = r => r * 180 / Math.PI;
  const axles = {};
  for (const w of ['front', 'rear']) {
    const M = S.measures[w], ax = S.axles[w];
    const states = {}, heights = {}, angles = {};
    for (const c of snap.filter(x => x.w === w)) {
      // on a live axle the other wheel's travel moves this one too
      const other = snap.find(x => x.w === w && x.side !== c.side);
      const st = SIM.corners[w][c.side].solve(M.m.travel + c.fromRest, SIM.corners[w].rod, M.m.travel + other.fromRest);
      states[c.side] = st;
      // body over the ground at the wheel: the exact static height (as in the table), moved by
      // what the simulation did since its own rest (its 1 mm tables rest a fraction away from it)
      heights[c.side] = M.loadedRadius - M.m.travel + c.wheelFromRest - c.fromRest;
      angles[c.side] = {
        toeOut: -deg(st.toeIn - ax.design.toeIn),
        camber: (S.current.values[`Wheels.${cap(w)}.Camber`] ?? ax.hub.StaticCamber ?? 0) + deg(st.camber - ax.design.camber),
      };
    }
    axles[w] = { axle: ax, m: M.m, tyre: M.tyre, disc: M.disc, loadedRadius: M.loadedRadius, states, heights, angles };
  }
  const s = SIM.sim.s;
  view.handForce = SIM.sim.grabForce();
  view.set({ car: S.game, axles, body: { y: s.y, p: s.p, r: s.r } });
  renderReadout(snap, SIM.sim.arbForce);
}

/**
 * The numbers in the top left of the 3D view: per corner, how far the suspension has moved from
 * rest, what it holds, and the tyre's load and squash; the anti-roll bars' forces. At rest, from
 * the static measurements; while pushing, live from the simulation.
 */
let lastReadout = []; // what the readout showed last, to show again in the other unit

function renderReadout(snap, arb) {
  const box = $('#readout');
  if (!box) return;
  lastReadout = [snap, arb];
  if (!S.measures) { box.hidden = true; return; }
  box.hidden = false;
  if (!snap) {
    snap = [];
    for (const w of ['front', 'rear']) for (const side of [1, -1]) {
      const M = S.measures[w], load = S.axles[w].load;
      snap.push({ w, side, fromRest: 0, force: load, tyre: load + (S.axles[w].hub.Mass || 0) * 9.81, squash: M.squash,
        // at the wheel, as the simulation reports them: the rubber's force × its motion ratio
        stops: { bump: M.m.bump?.compression > 0 ? M.m.bump.share * load : 0, droop: M.m.droop?.compression > 0 ? M.m.droop.share * load : 0 } });
    }
    arb = { front: 0, rear: 0 };
  }
  // forces in kN, or as the mass that weighs as much (kg); `kn` shows the size only
  const inKN = $('#units')?.checked;
  const force = f => (inKN ? `${(f / 1000).toFixed(2)} kN` : `${Math.round(f / 9.81)} kg`);
  const kn = f => force(Math.abs(f));
  const row = c => {
    const d = c.fromRest * 1000;
    // +x is the car's left (z forward, y up, seen through this projection): side +1 is the left
    const name = `${c.w === 'front' ? 'Front' : 'Rear'} ${c.side > 0 ? 'left' : 'right'}`;
    const travel = Math.abs(d) < 0.5 ? 'at rest' : `${Math.abs(d).toFixed(0)} mm ${d > 0 ? 'compressed' : 'extended'}`;
    // what the rubber stops carry (under 5 N: not touching, as far as anyone can tell)
    const stop = c.stops?.bump > 5 ? `bump ${kn(c.stops.bump)}` : c.stops?.droop > 5 ? `droop ${kn(c.stops.droop)}` : '';
    return h('tr', {}, h('th', {}, name), h('td', {}, travel), h('td', {}, force(c.force)),
      h('td', {}, c.airborne ? h('span', { class: 'air' }, 'in the air') : `${force(c.tyre)}, ${(c.squash * 1000).toFixed(1)} mm`),
      h('td', { class: stop ? 'onstop' : 'dim' }, stop || '—'));
  };
  const order = [['front', 1], ['front', -1], ['rear', 1], ['rear', -1]]; // left before right
  // where each wheel is in its travel: droop stop at the bottom, bump stop at the top, the rubber
  // zones beyond them shaded, a line at the wheel now (rows' order: left to right)
  const bar = c => {
    const st = S.axles[c.w].stopTravels();
    const t = S.measures[c.w].m.travel + c.fromRest;
    const bump = st.bump ?? t + 0.05, droop = st.droop ?? t - 0.05;
    const hi = st.bumpEnd ?? bump + 0.02, lo = st.droopEnd ?? droop - 0.02;
    const y = v => `${(100 * Math.max(0, Math.min(1, (v - lo) / (hi - lo)))).toFixed(1)}%`;
    return h('div', { class: 'tbar' },
      h('div', { class: 'tzone bumpzone', style: `bottom:${y(bump)};top:0` }),
      h('div', { class: 'tzone droopzone', style: `bottom:0;top:calc(100% - ${y(droop)})` }),
      h('div', { class: 'tnow', style: `bottom:${y(t)}` }));
  };
  box.replaceChildren(h('div', { class: 'readrow' },
    h('div', {}, h('table', { class: 'simtable' },
      // fixed widths, wide enough for the longest values ("100 mm compressed", "12.00 kN, 50.0 mm",
      // "droop 11.66 kN"), so the panel keeps its size as the numbers change
      h('colgroup', {}, ...['12ch', '18ch', '13ch', '19ch', '15ch'].map(w => h('col', { style: `width:${w}` }))),
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Suspension'), h('th', {}, 'Spring holds'), h('th', {}, 'Tyre: load, squash'), h('th', {}, 'Stops'))),
      h('tbody', {}, ...order.map(([w, side]) => row(snap.find(c => c.w === w && c.side === side))))),
      h('p', { class: 'arbline' }, `Anti-roll bars: front ${kn(arb.front)}, rear ${kn(arb.rear)}`)),
    // the travel bars beside the whole panel, as tall as it is
    h('div', { class: 'tbars' }, ...order.map(([w, side]) => bar(snap.find(c => c.w === w && c.side === side))))));
}

/** Pin the 3D view to the top of the window while the page scrolls under it. */
function setFloat(on) {
  $('.viewer').classList.toggle('floating', on);
  sizeView();
  requestAnimationFrame(() => view?.draw());
}

let viewHeight = null; // the height dragged with the bar under the view (px); null: the default
const defaultViewHeight = () => Math.min(innerWidth * 0.62, 540);

/**
 * The view's height: the default, or taller if dragged. Floating, it also has to fit what is on
 * screen: sticky positioning pins it to the top of the page's layout, but when the page is zoomed
 * in (pinch or touch) the visible part can sit lower and be smaller, so the view follows the
 * visible area's top, and gets shorter only if it would not fit.
 */
function sizeView() {
  const viewer = $('.viewer'), canvas = $('#view');
  if (!viewer || !canvas) return;
  const vv = window.visualViewport;
  const floating = viewer.classList.contains('floating');
  viewer.style.top = floating && vv ? `${Math.max(0, Math.round(vv.offsetTop))}px` : '';
  let height = Math.max(defaultViewHeight(), viewHeight ?? 0);
  if (floating) height = Math.min(height, (vv?.height ?? innerHeight) * 0.75);
  canvas.style.height = `${Math.round(height)}px`;
  // the pinned measurements stop just under the floating view, or near the top of the window
  const main = $('.setmain');
  if (main) main.style.setProperty('--pin-top', `${floating ? Math.round(viewer.getBoundingClientRect().height) + 10 : 12}px`);
}

/** Pin the measurements in a column beside the setup values, where they stay in view. */
function setPinMeasures(on) {
  S.pinMeasures = on;
  $('.setmain')?.classList.toggle('pinmeasures', on);
  sizeView();
}
window.visualViewport?.addEventListener('resize', sizeView);
window.visualViewport?.addEventListener('scroll', sizeView);
window.addEventListener('resize', sizeView);

/** The bar under the view: drag to make the view taller (never shorter than the default). */
function resizeBar() {
  const bar = h('div', { class: 'vresize', role: 'separator', 'aria-orientation': 'horizontal',
    title: 'Drag to resize the view. Double-click: back to the default size.' });
  bar.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    const y0 = e.clientY, h0 = $('#view').getBoundingClientRect().height;
    document.body.classList.add('vresizing');
    const move = ev => { viewHeight = Math.max(defaultViewHeight(), Math.min(innerHeight * 2, h0 + ev.clientY - y0)); sizeView(); };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      document.body.classList.remove('vresizing');
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up, { once: true });
    bar.addEventListener('pointercancel', up, { once: true });
  });
  bar.addEventListener('dblclick', () => { viewHeight = null; sizeView(); });
  return bar;
}

function showHelp(on) {
  const help = $('#simhelp');
  help.hidden = !on;
  $('#helpbtn').setAttribute('aria-expanded', String(on));
  help.replaceChildren(
    h('p', {}, 'Drag to turn the view, right-drag to move it, scroll to zoom, double-click to reset.'),
    h('p', {}, 'The car weighs what it does in the game, with 46 litres of fuel and the driver and co-driver aboard '
      + '(drawn where they sit), so it rests as low as it does there: heavier and lower than the car\'s own data says.'),
    h('p', {}, 'Grab a dot over a wheel, or anywhere on the dashed centre line, and drag to move the suspension.'),
    h('p', {}, 'The bold white U across each axle is its anti-roll bar.'));
}

function toggleHelp() {
  const on = $('#simhelp').hidden;
  localStorage.setItem('acr-car-lab-pushhelp', on ? 'shown' : 'hidden');
  showHelp(on);
}

// ------------------------------------------------------------------ rendering

function layout() {
  root.replaceChildren(
    h('div', { class: 'gamebar', id: 'status' }),
    h('div', { class: 'setgrid', id: 'grid' },
      h('aside', { class: 'setlist', id: 'list' }),
      h('div', { class: 'setmain' },
        h('section', { class: 'viewer' },
          h('div', { class: 'panel viewpanel' },
            h('canvas', { id: 'view', 'aria-label': 'The running gear in 3D. Drag to turn, right-drag to move the view, scroll or pinch to zoom, double-click to reset.' }),
            h('div', { class: 'viewctl' },
              h('div', { class: 'viewrow' },
                ...['three', 'front', 'side', 'top'].map(v => h('button', { type: 'button', onclick: () => view.setView(v) },
                  { three: '3D', front: 'Front', side: 'Side', top: 'Top' }[v])),
                h('label', { class: 'exag' }, h('input', { type: 'checkbox', id: 'exag', onchange: e => { view.exaggerate = e.target.checked ? 10 : 1; view.draw(); } }), 'Angles ×10'))),
            // the display and simulation options, bottom right
            h('div', { class: 'viewctl viewopts' },
              h('div', { class: 'viewrow' },
                h('label', { class: 'exag weld', id: 'weldbox', hidden: true },
                  h('input', { type: 'checkbox', id: 'weld' }), 'Wheels welded'),
                h('label', { class: 'exag' },
                  h('input', { type: 'checkbox', id: 'boxes', onchange: e => { view.showBoxes = e.target.checked; view.draw(); } }), 'Collision boxes'),
                h('label', { class: 'exag' },
                  h('input', { type: 'checkbox', id: 'units', onchange: () => renderReadout(...lastReadout) }), 'kN'),
                h('label', { class: 'exag' },
                  h('input', { type: 'checkbox', id: 'tyres', checked: true, onchange: e => { view.showTyres = e.target.checked; view.draw(); } }), 'Tyres'),
                h('label', { class: 'exag', id: 'dampbox', hidden: true },
                  h('input', { type: 'checkbox', id: 'nodamp', onchange: e => {
                    if (SIM.sim) { SIM.sim.dampers = !e.target.checked; SIM.dirty = true; }
                  } }), 'Dampers off'),
                h('label', { class: 'exag' },
                  h('input', { type: 'checkbox', id: 'float', checked: true,
                    onchange: e => setFloat(e.target.checked) }), 'Float on top'))),
            h('div', { class: 'viewempty', id: 'viewempty' }),
            h('div', { class: 'readout', id: 'readout', hidden: true }),
            h('div', { class: 'simhelp', id: 'simhelp', hidden: true }),
            h('div', { class: 'warnbox', id: 'warnbox', hidden: true, role: 'status' }),
            h('button', { type: 'button', class: 'helpbtn', id: 'helpbtn', hidden: true, 'aria-expanded': 'false',
              'aria-controls': 'simhelp', 'aria-label': 'How the 3D view works', onclick: toggleHelp }, '?'),
            resizeBar())),
        h('section', { class: 'measures', id: 'measures' }),
        h('section', { class: 'editor', id: 'editor' }))));
  // the 3D view floats and the measurements are pinned beside the values, at first
  setFloat(true);
  setPinMeasures(S.pinMeasures);
  const listOpen = localStorage.getItem('acr-car-lab-setlist') !== 'closed';
  $('#grid').classList.toggle('collapsed', !listOpen);
  view = new View3D($('#view'));
  // any click or touch on the 3D view: turning it, moving it, or lifting the car by a handle
  $('#view').addEventListener('pointerdown', () => trackEvent('setups-click-wireframe'));
  view.onGrab = (x, z) => SIM.sim?.grab(x, z);
  // the hand reaches 50 cm up and 30 cm down: enough to lift the car clear, and it stays in view
  view.onPull = lift => SIM.sim?.pull(Math.max(-0.3, Math.min(0.5, lift)));
  view.onRelease = () => SIM.sim?.release();
  view.onSlide = (x, z) => { SIM.sim?.moveGrab(x, z); SIM.dirty = true; };
  if (DEV) window.__setupsView = view; // local testing only: lets a script find the handles
  onThemeChange(() => view.draw());
}
let view;

function renderAll() {
  if (!S.data) return;
  compute();
  renderStatus(); renderList(); renderMeasures(); renderEditor(); renderWarnings(); renderView();
  if (!simCurrent()) renderReadout();
  if (S.measures) {
    $('#weldbox').hidden = false;
    $('#dampbox').hidden = false;
    $('#helpbtn').hidden = false;
    startSim();
  }
}

function renderStatus() {
  const el = $('#status');
  if (!el) return;
  const when = d => d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const copyable = text => h('code', { class: 'path', title: 'Copy, then paste into the file dialog\'s address bar' }, text);
  const openBtn = label => h('button', { type: 'button', class: 'act', onclick: openSaveFile }, label);
  const fileLine = S.saveFile?.downloaded
    ? ` Save file: ${S.mine.length} setups of this car, including the one downloaded ${when(S.saveFile.time)}`
    : ` Save file: ${S.mine.length} setup${S.mine.length === 1 ? '' : 's'} of this car${S.saveFile?.time && !DEV ? ` (file from ${when(S.saveFile.time)})` : ''}`;
  const s = {
    idle: [openBtn('Open save file'),
      h('span', { class: 'hint' }, 'To list your setups and save into the game: ', h('b', {}, SAVE_FILE), ' in ', copyable(SAVES_PATH), '.')],
    ready: [h('span', { class: 'ok' }, '●'), fileLine, !DEV && h('button', { type: 'button', class: 'linkbtn', onclick: openSaveFile }, 'Open again'),
      !DEV && h('button', { type: 'button', class: 'linkbtn', onclick: closeSaveFile, title: 'Stop using this file; the page forgets it' }, 'Close')],
    error: [openBtn('Open save file'), h('span', { class: 'bad' }, S.saveError)],
  }[S.saveStatus];
  const saveAs = S.saveStatus === 'ready' && S.current && h('span', { class: 'saveas' },
    h('button', { type: 'button', class: 'act', onclick: openSaveDialog }, 'Save setup…'),
    h('span', { class: 'savemsg' + (S.saved ? ' good' : ''), id: 'save-msg', role: 'status' }, S.saved));
  // while connected the companion line takes the file picker's place, and Save setup… with it
  const connected = COMPANION && S.comp.state === 'connected';
  el.replaceChildren(...[COMPANION && companionLine(connected && saveAs),
    !connected && h('div', { class: 'conn' }, ...s.filter(Boolean), saveAs)].filter(Boolean));
}

function renderList() {
  const el = $('#list');
  const toggle = h('button', { type: 'button', class: 'listtoggle', 'aria-expanded': String(!$('#grid').classList.contains('collapsed')),
    onclick: () => { const g = $('#grid'); g.classList.toggle('collapsed'); localStorage.setItem('acr-car-lab-setlist', g.classList.contains('collapsed') ? 'closed' : 'open'); renderList(); } },
  $('#grid').classList.contains('collapsed') ? 'Setups ›' : '‹ Hide');
  const item = (src, title, sub, warn) => {
    const on = S.current && S.current.kind === src.kind && S.current.key === src.key;
    return h('li', {}, h('button', { type: 'button', class: on ? 'on' : '', 'aria-current': on ? 'true' : null,
      onclick: () => { trackEvent(src.kind === 'default' ? 'setups-pick-default' : 'setups-pick-own'); pick(src); } },
      h('span', { class: 't' }, title), sub && h('span', { class: 's' }, sub), warn && h('span', { class: 'w' }, warn)));
  };
  const defaults = S.data.setups.map(s => item({ kind: 'default', key: s.name }, s.name, `Game default · ACR ${S.data.gameVersion}`));
  const mine = S.mine.map(s => {
    const v = settle(paramsFor(s.surface), { ...(S.data.setups.find(d => d.surface === s.surface) ?? S.data.setups[0]).values, ...valuesFromSave(S.data.params, s.raw) });
    const bad = problems(paramsFor(s.surface), v).length;
    const old = !s.version.startsWith(S.data.gameVersion + '.');
    return item({ kind: 'save', key: s.time.getTime() + s.name }, s.name,
      `${stageName(s.track)}${s.surface ? ' · ' + s.surface : ''} · ${s.time.toLocaleDateString()}`,
      old ? `Made in ACR ${s.version.split('.').slice(0, 2).join('.')}${bad ? `: ${bad} value${bad > 1 ? 's' : ''} no longer legal` : ''}` : bad ? `${bad} value${bad > 1 ? 's' : ''} not legal` : '');
  });
  el.replaceChildren(toggle,
    h('div', { class: 'listbody' },
      h('h3', {}, 'Game defaults'), h('ul', {}, ...defaults),
      h('h3', {}, 'Your setups'),
      S.saveStatus === 'ready' ? (mine.length ? h('ul', {}, ...mine) : h('p', { class: 'hint' }, 'None for this car yet.'))
        // connected with no setups file in the game: there is nothing to open
        : COMPANION && S.comp.state === 'connected' ? h('p', { class: 'hint' },
          S.comp.problem ? 'Not listed: see the line at the top.' : 'None for this car yet.')
          : h('p', { class: 'hint' }, COMPANION ? 'Connect the companion app, or open your save file above, to list them.'
            : 'Open your save file above to list them.')));
}

// ------------------------------------------------------------------ tooltips and warnings

const TIPS = {
  bump: [
    'A rubber block the suspension meets when it compresses far enough. It pushes back harder the more it is squashed, so the suspension never hits metal.',
    [h('b', {}, '… mm of wheel travel free:'), ' how far the wheel can still go up from ride height before it touches the rubber.'],
    [h('b', {}, 'Touching, carries …% of the weight:'), ' the car already sits on the rubber at rest. Over bumps that corner is much stiffer than its spring alone.'],
  ],
  droop: [
    'The limit on how far the suspension can extend, for example a wheel hanging in a dip or lifted off the ground.',
    [h('b', {}, '… mm of wheel travel free:'), ' how far the wheel can still drop from ride height before it reaches the droop stop.'],
    [h('b', {}, 'Topped out, pulls down … N:'), ' the spring pushes up harder than the car weighs, so the suspension sits fully extended and the stop holds the body down with that force. That wheel cannot drop any further into a dip.'],
  ],
  rideHeight: {
    pickup: ['The height above the ground of the point the game itself measures ride height at: one at each axle, set per car in the game files. It is not the lowest point of the car. The tyres\' squash under the car\'s weight is included.'],
    none: ['The game files give this car nothing to measure a ride height from. This is how far the body sits above (+) or below (−) where it sits on the Tarmac default setup, at each axle.'],
  },
  wheelRate: ['How stiff the suspension is at the wheel. Think about it as an effective spring rate after taking into account the levers.'],
  motionRatio: ['How far the spring moves for each millimetre of wheel movement. 0.58 means 5.8 mm of spring for 10 mm of wheel. Wheel rate = spring rate × motion ratio².'],
  rake: {
    pickup: ['How much the body is tilted nose-down or nose-up: the height of the car\'s floor at the rear axle minus its height at the front axle. It is not the difference between the two ride heights above. The game measures those at two points that sit at different heights on the body, so they differ even when the floor is level.'],
    none: ['How much the body is tilted nose-down or nose-up: the height of the car\'s floor at the rear axle minus its height at the front axle. It is not the difference between the two numbers above. Those say how far each end moved from the Tarmac default, and the car need not be level on that default.'],
  },
  camber: ['The camber the wheel really has where the car rests with this setup. The Camber setting is exact only at the height the car was designed to sit at. Higher or lower than that, the suspension arms tilt the wheel a little, so this number can differ from the setting.'],
  toe: ['The toe each wheel really has where the car rests with this setup. The degrees shown next to the Toe setting are for the height the car was designed to sit at. Higher or lower than that, the suspension turns the wheel in or out a little, so the two numbers can differ slightly.'],
  frequency: ['How many times per second the car would bounce on that axle\'s springs, without the dampers. Higher means a firmer, busier ride; lower means softer, with more body movement.'],
};
const APPROX = 'This is an approximation: if the car drives fine, don\'t worry about it.';

/** A small "?" that shows `lines` (strings or arrays of nodes, one paragraph each) on hover or focus. */
function tip(...lines) {
  const btn = h('button', { type: 'button', class: 'qtip', 'aria-label': 'What is this?' }, '?');
  const paras = lines.filter(Boolean);
  const show = () => {
    let box = document.getElementById('tipbox');
    if (!box) { box = h('div', { id: 'tipbox', class: 'tipbox', role: 'tooltip' }); document.body.append(box); }
    box.replaceChildren(...paras.map(l => h('p', {}, ...[].concat(l).map(x => (typeof x === 'string' ? x : x.cloneNode(true))))));
    box.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = box.offsetWidth, hh = box.offsetHeight;
    const left = Math.max(8, Math.min(innerWidth - w - 8, r.left));
    const below = r.bottom + 6 + hh < innerHeight;
    box.style.left = `${left}px`;
    box.style.top = `${below ? r.bottom + 6 : Math.max(8, r.top - hh - 6)}px`;
  };
  const hide = () => { const box = document.getElementById('tipbox'); if (box) box.hidden = true; };
  btn.addEventListener('mouseenter', show);
  btn.addEventListener('focus', show);
  btn.addEventListener('mouseleave', () => { if (document.activeElement !== btn) hide(); });
  btn.addEventListener('blur', hide);
  btn.addEventListener('click', show); // touch: a tap shows it
  return btn;
}

/** The axles sitting on a stop at rest: [{ text }]. */
function stopWarnings() {
  const M = S.measures;
  if (!M) return [];
  const out = [];
  for (const w of ['front', 'rear']) {
    const m = M[w].m;
    if (m.bump?.compression > 0) out.push(`${cap(w)} sits on its bump stop: ${Math.round(m.bump.share * 100)}% of the weight`);
    if (m.droop?.compression > 0) out.push(`${cap(w)} topped out on its droop stop`);
  }
  return out;
}

/** Bottom right of the 3D view: every warning about this setup, or nothing. */
function renderWarnings() {
  const box = $('#warnbox');
  if (!box || !S.current) return;
  const label = new Map(S.data.params.map(p => [p.id, p.label]));
  const stops = stopWarnings();
  const values = problems(P(), S.current.values).map(x => `${label.get(x.id) ?? x.id}: not a legal value`);
  const lines = [...stops, ...values];
  box.hidden = !lines.length;
  box.replaceChildren(...lines.map(t => h('p', {}, t)), ...(stops.length ? [h('p', { class: 'approx' }, APPROX)] : []));
}

function measureRows() {
  const M = S.measures;
  const both = (label, fn, note, help) => h('tr', {},
    h('th', {}, label, help && tip(...help), note && h('span', { class: 'mnote' }, note)), h('td', {}, fn('front')), h('td', {}, fn('rear')));
  // rake at one reference on the body, the floor (the collision boxes' flat bottom), at each axle:
  // the game's ride-height points sit at different heights on the body, so their difference is not
  // the body's pitch
  const bodyAt = w => M[w].loadedRadius - M[w].m.travel - S.game.baseY[w];
  const rake = bodyAt('rear') - bodyAt('front') - S.game.floorSlope * S.game.wheelbase;
  const pitchDeg = Math.atan2(rake, S.game.wheelbase) * 180 / Math.PI;
  const toe = w => {
    const t = M[w].m.toeOut;
    if (Math.abs(t) < 0.005) return '0.00°';
    return `${Math.abs(t).toFixed(2)}° ${t > 0 ? 'out' : 'in'}`;
  };
  const kn = x => `${(x / 1000).toFixed(1)} kN/m`;
  const touching = w => M[w].m.bump && M[w].m.bump.compression > 0;
  // wheel travel free to a stop, with its share of the travel between the two stops
  const freeText = (w, free) => {
    const { bump, droop } = M[w].m;
    const total = bump && droop ? bump.freeAtWheel + droop.freeAtWheel : null;
    // resting on the other stop, the wheel is already past its contact point: all of it is free
    const pct = total > 0 ? ` (${Math.min(100, Math.round(100 * free / total))}%)` : '';
    return `${Math.round(free * 1000)} mm${pct} of wheel travel free`;
  };
  const stopCell = w => {
    const b = M[w].m.bump;
    if (!b) return '—';
    if (b.compression > 0) {
      return h('span', { class: 'bad' }, `touching: carries ${Math.round(b.share * 100)}% of the weight`,
        h('span', { class: 'dim' }, ` ${Math.round(b.force)} N, ${(b.compression * 1000).toFixed(1)} mm into the rubber`));
    }
    return freeText(w, b.freeAtWheel);
  };
  const stopNote = which => {
    const kinds = new Set(['front', 'rear'].map(w => M[w].m[which]).filter(Boolean)
      .map(b => (b.retainer ? 'a strap' : b.mount === 'damper' ? 'rubber on the damper' : b.mount === 'spring' ? 'rubber on the spring' : 'a rubber block')));
    return kinds.size === 1 ? [...kinds][0] : null;
  };
  const rideCell = w => (M[w].m.rideHeight === null ? `${signed(M[w].m.rideChange * 1000)} mm` : mm(M[w].m.rideHeight));
  const rows = [
    both('Weight on the axle', w => {
      const axle = 2 * S.axles[w].cornerMass, all = 2 * (S.axles.front.cornerMass + S.axles.rear.cornerMass);
      return `${Math.round(axle)} kg (${Math.round(100 * axle / all)} %)`;
    }, `${Math.round(2 * (S.axles.front.cornerMass + S.axles.rear.cornerMass))} kg in all with fuel and crew`),
    both('Ride height', rideCell, S.game.rideKind === 'none' ? 'against the Tarmac default' : null,
      TIPS.rideHeight[S.game.rideKind]),
    h('tr', {}, h('th', {}, 'Rake', tip(...TIPS.rake[S.game.rideKind]), h('span', { class: 'mnote' }, 'floor height, rear minus front')), h('td', { colspan: 2 },
      `${signed(rake * 1000)} mm`, h('span', { class: 'dim' },
        Math.round(rake * 1000) ? ` (${rake > 0 ? 'rear' : 'front'} higher, ${Math.abs(pitchDeg).toFixed(2)}°)` : ' (level)'))),
    both('Bump stop', stopCell, stopNote('bump'), TIPS.bump),
    both('Droop stop', w => {
      const d = M[w].m.droop;
      if (!d) return '—';
      if (d.compression > 0) return h('span', { class: 'bad' }, `topped out: pulls down ${Math.round(d.force)} N`);
      return freeText(w, d.freeAtWheel);
    }, stopNote('droop'), TIPS.droop),
    both('Wheel rate', w => touching(w)
      ? h('span', {}, `${kn(M[w].m.wheelRate)} with the bump stop`, h('span', { class: 'dim' }, ` spring alone ${kn(M[w].m.springRate)}`))
      : kn(M[w].m.springRate), 'spring × motion ratio²', TIPS.wheelRate),
    both('Motion ratio', w => M[w].m.motionRatio.toFixed(2), null, TIPS.motionRatio),
    both('Ride frequency', w => {
      const spring = Math.sqrt(M[w].m.springRate / S.axles[w].sprungMass) / (2 * Math.PI);
      return touching(w) ? h('span', {}, `${M[w].m.frequency.toFixed(2)} Hz with the bump stop`, h('span', { class: 'dim' }, ` spring alone ${spring.toFixed(2)} Hz`))
        : `${spring.toFixed(2)} Hz`;
    }, null, TIPS.frequency),
    both('Camber at ride height', w => `${M[w].m.camber.toFixed(2)}°`, null, TIPS.camber),
    both('Toe per wheel', toe, 'at ride height', TIPS.toe),
    both('Tyre', w => h('span', {}, M[w].tyre.code, h('span', { class: 'dim' }, ` ${Math.round(M[w].tyre.width * 1000)} wide, ${Math.round(M[w].tyre.radius * 2000)} tall`))),
    both('Tyre stiffness', w => h('span', {}, `${(M[w].stiffness / 1000).toFixed(0)} kN/m`,
      h('span', { class: 'dim' }, ` squashed ${(M[w].squash * 1000).toFixed(1)} mm at rest`)), "the game's carcass rate plus a gain per psi"),
    both('Brake disc', w => M[w].disc ? `${Math.round(M[w].disc.diameter * 1000)} × ${Math.round(M[w].disc.thickness * 1000)} mm` : '—'),
  ];
  return rows;
}

function renderMeasures() {
  const el = $('#measures');
  if (!S.measures) {
    el.replaceChildren(h('h2', {}, 'Measurements'), h('p', { class: 'cap' }, 'Loading…'));
    return;
  }
  const M = S.measures;
  const warn = ['front', 'rear'].filter(w => M[w].m.bump?.compression > 0).map(w => {
    const m = M[w].m;
    return h('p', { class: 'cap axlewarn' },
      `${cap(w)}: sits on its bump stop. The rubber carries ${Math.round(m.bump.share * 100)}% of the corner's weight, so over bumps the ${w} is much stiffer than its spring alone: ` +
      `${(m.wheelRate / 1000).toFixed(0)} kN/m at the wheel instead of ${(m.springRate / 1000).toFixed(0)} kN/m.`);
  });
  el.replaceChildren(
    h('div', { class: 'mhead' },
      h('h2', {}, 'Measurements'),
      h('label', { class: 'exag pinbox', title: 'Keep the measurements in view beside the setup values' },
        h('input', { type: 'checkbox', id: 'pinmeasures', checked: !!S.pinMeasures, onchange: e => setPinMeasures(e.target.checked) }), 'Pin')),
    h('p', { class: 'cap' }, 'Worked out from the car\'s geometry in the game files.'),
    ...warn,
    ...(stopWarnings().length ? [h('p', { class: 'cap' }, APPROX)] : []),
    h('div', { class: 'mwrap' },
      h('table', { class: 'mtable' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Front'), h('th', {}, 'Rear'))),
        h('tbody', {}, ...measureRows()))),
    h('div', { class: 'ctl tyrectl' },
      h('label', { for: 'compound' }, 'Tyres fitted'),
      h('select', { id: 'compound', onchange: e => { S.compound = e.target.value; rememberCurrent(); shareGearing(); renderAll(); } },
        ...S.data.compounds.map(c => h('option', { value: c.id, selected: c.id === S.compound }, c.label))),
      h('span', { class: 'hint' }, 'Picked per stage in the game, not part of the setup.')));
}

function hintFor(p) {
  const M = S.measures;
  if (!M) return '';
  const w = p.axle === 'Front' ? 'front' : p.axle === 'Rear' ? 'rear' : null;
  if (!w) return '';
  const m = M[w].m;
  switch (p.suffix) {
    case 'AdjusterRing': {
      const height = m.rideHeight === null ? `${signed(m.rideChange * 1000)} mm against the Tarmac default` : `${mm(m.rideHeight)} ride height`;
      return m.bump?.compression > 0 ? h('span', {}, `${height}, `, h('span', { class: 'onstop' }, 'on the bump stop')) : height;
    }
    case 'SpringStiffness': return `${(m.springRate / 1000).toFixed(1)} kN/m at the wheel · ${(Math.sqrt(m.springRate / S.axles[w].sprungMass) / (2 * Math.PI)).toFixed(2)} Hz`;
    case 'Camber': return Math.abs(m.camber - S.current.values[p.id]) > 0.005 ? `${m.camber.toFixed(2)}° at ride height` : '';
    case 'Toe': {
      const t = m.toeSetting;
      return Math.abs(t) < 0.005 ? 'no toe' : `${Math.abs(t).toFixed(2)}° ${t > 0 ? 'out' : 'in'} per wheel, ${Math.abs(2 * t).toFixed(2)}° total`;
    }
    case 'Disc': return M[w].disc ? `${Math.round(M[w].disc.diameter * 1000)} mm × ${Math.round(M[w].disc.thickness * 1000)} mm` : '';
    default: return '';
  }
}

function control(p) {
  const v = S.current.values[p.id];
  const base = S.current.base[p.id];
  if (!isNumeric(p)) {
    const opts = options(p, S.current.values);
    return h('select', { id: `in-${p.id}`, onchange: e => setValue(p.id, e.target.value), 'aria-label': p.label },
      ...opts.map(o => h('option', { value: o.id, selected: o.id === v }, o.label)));
  }
  const d = decimals(p.step);
  const input = h('input', {
    id: `in-${p.id}`, class: 'num' + (S.errors[p.id] ? ' bad' : ''), type: 'text', inputmode: 'decimal',
    value: v === undefined ? '' : Number(v).toFixed(d), 'aria-label': `${p.label}${p.unit ? ', ' + p.unit : ''}`,
    'aria-invalid': S.errors[p.id] ? 'true' : null,
    onkeydown: e => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        setValue(p.id, step(p, v, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey ? 10 : 1));
        requestAnimationFrame(() => document.getElementById(`in-${p.id}`)?.focus());
      } else if (e.key === 'Enter') e.target.blur();
      else if (e.key === 'Escape') { e.target.value = Number(v).toFixed(d); delete S.errors[p.id]; e.target.blur(); }
    },
    onchange: e => {
      const r = parse(p, e.target.value);
      if (!r.ok) { S.errors[p.id] = r.error; delete S.notes[p.id]; renderEditor(); return; }
      delete S.errors[p.id];
      if (r.note) S.notes[p.id] = r.note; else delete S.notes[p.id];
      setValue(p.id, r.value);
    },
  });
  const btn = (dir, label) => h('button', {
    type: 'button', class: 'stepbtn', 'aria-label': `${dir > 0 ? 'Increase' : 'Decrease'} ${p.label}`,
    disabled: dir > 0 ? v >= p.max : v <= p.min,
    onclick: e => { delete S.errors[p.id]; delete S.notes[p.id]; setValue(p.id, step(p, v, dir, e.shiftKey ? 10 : 1)); },
  }, label);
  // where the value sits in the allowed range; the tick is the setup's own value
  const pct = x => `${(Math.max(0, Math.min(1, (x - p.min) / (p.max - p.min || 1))) * 100).toFixed(2)}%`;
  const bar = h('span', { class: 'rangebar', title: `${p.min} to ${p.max}${p.unit ? ' ' + p.unit : ''}. Click or drag to set.` },
    h('span', { class: 'rangefill', style: `width:${pct(v)}` }),
    base !== undefined && h('span', { class: 'rangebase', style: `left:${pct(base)}` }),
    h('span', { class: 'rangepos', style: `left:${pct(v)}` }));
  scrubbable(p, input, bar);
  return h('span', { class: 'stepper' }, btn(-1, '−'), h('span', { class: 'numwrap' }, input, bar), btn(1, '+'));
}

/** A value kept in range and on the step grid. */
function onGrid(p, raw) {
  const c = check(p, Math.max(p.min, Math.min(p.max, raw)));
  return c.ok ? c.value : raw;
}

/**
 * Big changes fast. Drag left or right on the number to scrub through the whole range (300 px
 * for all of it; Shift for a tenth of that); a click without a drag still lets you type. Click or
 * drag on the bar under it to jump straight to that point of the range.
 */
function scrubbable(p, input, bar) {
  let drag = null;
  const start = (e, kind) => {
    if (e.button !== 0) return;
    drag = { kind, x0: e.clientX, v0: S.current.values[p.id], moving: kind === 'bar', id: e.pointerId };
    if (kind === 'bar') {
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      document.body.classList.add('scrubbing');
      move(e);
    }
  };
  const move = e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.kind === 'number' && !drag.moving) {
      if (Math.abs(e.clientX - drag.x0) < 4) return;
      drag.moving = true;
      input.setPointerCapture(e.pointerId);
      input.blur();
      window.getSelection()?.removeAllRanges();
      document.body.classList.add('scrubbing');
    }
    e.preventDefault();
    const span = p.max - p.min;
    let raw;
    if (drag.kind === 'bar') {
      const r = bar.getBoundingClientRect();
      raw = p.min + span * (e.clientX - r.left) / (r.width || 1);
    } else {
      raw = drag.v0 + (e.clientX - drag.x0) * span / 300 * (e.shiftKey ? 0.1 : 1);
    }
    setLive(p, onGrid(p, raw));
  };
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moving;
    drag = null;
    document.body.classList.remove('scrubbing');
    if (moved) { delete S.errors[p.id]; delete S.notes[p.id]; rememberCurrent(); anchored(p.id, renderAll); }
  };
  input.addEventListener('pointerdown', e => start(e, 'number'));
  // a click (not a drag) selects the number, so typing replaces it
  input.addEventListener('focus', () => setTimeout(() => { if (document.activeElement === input) input.select(); }));
  bar.addEventListener('pointerdown', e => start(e, 'bar'));
  for (const el of [input, bar]) {
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
}

let liveFrame = 0;
/** Set a value while it is being dragged: this row now, the measurements and 3D once per frame. */
function setLive(p, v) {
  if (v === S.current.values[p.id]) return;
  trackEvent('setups-edit-value');
  S.current.values = settle(P(), { ...S.current.values, [p.id]: v });
  S.saved = '';
  const input = document.getElementById(`in-${p.id}`);
  if (!input) return;
  input.value = Number(v).toFixed(decimals(p.step));
  const row = input.closest('.prow');
  const f = `${(Math.max(0, Math.min(1, (v - p.min) / (p.max - p.min || 1))) * 100).toFixed(2)}%`;
  row.querySelector('.rangefill').style.width = f;
  row.querySelector('.rangepos').style.left = f;
  row.classList.toggle('changed', v !== S.current.base[p.id]);
  if (liveFrame) return;
  liveFrame = requestAnimationFrame(() => anchored(p.id, () => {
    liveFrame = 0;
    compute();
    renderMeasures();
    renderView();
    renderReadout();
    const hint = row.querySelector('.phint');
    if (hint) hint.replaceChildren(hintFor(p));
  }));
}

function renderEditor() {
  const el = $('#editor');
  if (!S.current) return;
  const diff = changed(P(), S.current.values, S.current.base);
  const bad = new Map(problems(P(), S.current.values).map(x => [x.id, x.error]));
  const focused = document.activeElement?.id;
  const sections = [];
  let cur = null;
  for (const p of P()) {
    if (!cur || cur.name !== p.section) { cur = { name: p.section, rows: [] }; sections.push(cur); }
    const unit = p.unit && isNumeric(p) ? p.unit : '';
    const range = isNumeric(p) ? `${check(p, p.min).value.toFixed(decimals(p.step))} to ${p.max.toFixed(decimals(p.step))}${unit ? ' ' + unit : ''}${p.step ? `, steps of ${p.step}` : ''}` : '';
    cur.rows.push(h('div', { class: 'prow' + (diff.has(p.id) ? ' changed' : '') },
      h('label', { class: 'plabel', for: `in-${p.id}`, title: range }, p.label),
      h('span', { class: 'pctl' }, control(p), unit && h('span', { class: 'unit' }, unit)),
      h('span', { class: 'phint' },
        S.errors[p.id] ? h('span', { class: 'bad' }, S.errors[p.id])
          : bad.has(p.id) ? h('span', { class: 'bad' }, bad.get(p.id))
            : S.notes[p.id] ? h('span', { class: 'warnnote' }, S.notes[p.id]) : hintFor(p)),
      diff.has(p.id) ? h('button', { type: 'button', class: 'reset', title: `Back to ${format(p, S.current.base[p.id])}`,
        onclick: () => { delete S.errors[p.id]; delete S.notes[p.id]; setValue(p.id, S.current.base[p.id]); } }, 'reset') : h('span')));
  }
  el.replaceChildren(
    h('div', { class: 'edhead' },
      h('h2', {}, S.current.name),
      h('p', { class: 'cap' }, S.current.kind === 'default' ? `The game's default setup, ACR ${S.data.gameVersion}.`
        : `Your setup for ${S.current.track}, made in ACR ${S.current.version}.`,
        ' Type a value or use − and + (Shift for ten steps, arrow keys in a field).'),
      // its own line, always there (empty while nothing changed), so the header keeps its height
      h('p', { class: 'cap changedline' }, diff.size ? `${diff.size} value${diff.size > 1 ? 's' : ''} changed.` : '')),
    ...sections.map(s => h('div', { class: 'psection' }, h('h3', {}, s.name), ...s.rows)));
  if (focused) document.getElementById(focused)?.focus();
}

function renderView() {
  const empty = $('#viewempty');
  // the live simulation draws, unless the setup just changed and it is not rebuilt yet
  if (simCurrent() && S.measures) { empty.hidden = true; return; }
  if (!S.measures) {
    view.set(null);
    empty.hidden = false;
    empty.textContent = 'Loading…';
    return;
  }
  empty.hidden = true;
  view.set({ car: S.game, axles: Object.fromEntries(['front', 'rear'].map(w => [w,
    { axle: S.axles[w], m: S.measures[w].m, tyre: S.measures[w].tyre, disc: S.measures[w].disc, loadedRadius: S.measures[w].loadedRadius }])) });
}

boot().catch(e => {
  console.error(e);
  root.replaceChildren(h('p', { class: 'bad' }, `The Setups tab could not start: ${e.message}`));
});
