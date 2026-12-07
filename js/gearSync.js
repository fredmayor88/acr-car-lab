// The gearing a car's Gearing tab and its Setups tab share: the gear set, the final drive (the
// Primary Gear and each differential ratio, by the Setups label, which is the name the gearing
// data gives the setting) and the tyre. Each page publishes what the player changed and applies
// what the other one published, so the two show the same car, on tab switches and live in two
// browser tabs. Nothing else (rolling factor, rev floor, ceiling and limit, units) is shared.
//
// A record is `{ set?, ratios?: { [label]: name }, tyre? }`: `set` the gear set's index (the
// Setups option at that position), each ratio the option id, which is the gear's own spelling
// ('65//19', '46//14*26//16'), and `tyre` the Gearing surface key. `tyre: null` is a compound with
// no Gearing surface (TarmacSnow): the Gearing tab keeps its own.
//
// Pure functions first (no DOM), then a thin layer over localStorage, per browser.

import { SURFACES, hasRatioSettings, primaryIndex } from './gearing.js';
import { setPrimary, setRatio } from './state.js';
import { options } from './setups/model.js';

export const GEARS_SET_ID = 'Gearbox.GearboxMain.GearsSet';
export const PRIMARY_LABEL = 'Primary Gear';

/** The Setups labels of the final-drive settings: final_drive.adjustment or settings[].adjustment. */
export const RATIO_LABELS = Object.freeze([PRIMARY_LABEL, 'Differential Ratio Front',
  'Differential Ratio Rear', 'Center Differential Ratio', 'Center Ratio to Front', 'Center Ratio to Rear']);

/** True for a Setups param the Gearing tab shows: the gear set, or a final-drive setting. */
export const isGearingParam = p =>
  !!p && (p.id === GEARS_SET_ID || (p.kind === 'option' && RATIO_LABELS.includes(p.label)));

const isRecord = x => !!x && typeof x === 'object' && !Array.isArray(x);
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// --- tyres ------------------------------------------------------------------------------------
//
// Each Setups compound is a set of wheels in the game (DT_WheelsSets), and those wheels are the
// Gearing tab's tyre of one surface. TarmacSnow fits the studded winter tyre, which the Gearing
// tab does not carry.

const COMPOUND_SURFACE = new Map([
  ['TarmacSoft', 'Tarmac_Dry'], ['TarmacMedium', 'Tarmac_Dry'], ['TarmacHard', 'Tarmac_Dry'],
  ['TarmacWet', 'Tarmac_Wet'], ['TarmacWinter', 'Montecarlo'],
  ['GravelSoft', 'Gravel'], ['GravelMedium', 'Gravel'], ['GravelHard', 'Gravel'],
  ['FullSnow', 'Sweden'],
]);

/** The Gearing surface a Setups compound rolls on, or null when it has none (TarmacSnow). */
export const surfaceOfCompound = compound => COMPOUND_SURFACE.get(compound) ?? null;

/**
 * The compound to fit for a Gearing surface: the current one when it already rolls on that
 * surface (a Medium stays Medium), else the setups data's default for it. A surface with no
 * compound on this car, or no surface at all, keeps the current one.
 */
export function compoundForSurface(data, current, surface) {
  if (typeof surface !== 'string') return current;
  if (surfaceOfCompound(current) === surface) return current;
  const def = data?.defaultCompound ?? {};
  const want = {
    Tarmac_Dry: def.Tarmac ?? 'TarmacSoft',
    Gravel: def.Gravel ?? 'GravelSoft',
    Sweden: def.Snow ?? 'FullSnow',
    Tarmac_Wet: 'TarmacWet',
    Montecarlo: 'TarmacWinter',
  };
  const id = has(want, surface) ? want[surface] : null;
  return id && (data?.compounds ?? []).some(c => c.id === id) ? id : current;
}

// --- the Gearing tab --------------------------------------------------------------------------

/** What the Gearing tab shows, as a record. `car` is the car as loaded (data/<slug>.json). */
export function recordFromGearing(car, state) {
  const rec = { set: state.set };
  const fd = car.final_drive;
  if (fd) {
    const ratios = {};
    const primaries = fd.primaries ?? [];
    if (hasRatioSettings(car)) {
      if (primaries.length) ratios[PRIMARY_LABEL] = primaries[primaryIndex(car, state)]?.name;
      for (const s of fd.settings) ratios[s.adjustment] = s.steps[state.ratios?.[s.key]]?.name;
    } else {
      const n = fd.options.length;
      if (primaries.length) ratios[PRIMARY_LABEL] = primaries[Math.floor(state.fd / n)]?.name;
      ratios[fd.adjustment] = fd.options[state.fd % n]?.name;
    }
    for (const k of Object.keys(ratios)) if (ratios[k] === undefined) delete ratios[k];
    rec.ratios = ratios;
  }
  rec.tyre = state.surface;
  return rec;
}

/**
 * The Gearing state with a record applied. Every name is checked against the car, as a link's
 * values are (parseHash): a missing or unknown one keeps the current value. The averaged-axle
 * cars go through setRatio and setPrimary, so `fd` stays consistent with the ratios.
 */
export function applyToGearing(car, state, rec) {
  if (!isRecord(rec)) return state;
  let out = { ...state };
  if (Number.isInteger(rec.set) && rec.set >= 0 && rec.set < car.gear_sets.length) out.set = rec.set;
  if (typeof rec.tyre === 'string' && SURFACES.some(s => s.key === rec.tyre)
      && has(car.tyres ?? {}, rec.tyre)) out.surface = rec.tyre;
  const fd = car.final_drive;
  if (!fd) return out;
  const ratios = isRecord(rec.ratios) ? rec.ratios : {};
  const at = (list, label) =>
    (typeof ratios[label] === 'string' ? (list ?? []).findIndex(x => x.name === ratios[label]) : -1);
  const pi = fd.primaries?.length ? at(fd.primaries, PRIMARY_LABEL) : -1;
  if (hasRatioSettings(car)) {
    for (const s of fd.settings) {
      const i = at(s.steps, s.adjustment);
      if (i >= 0 && i !== out.ratios[s.key]) out = setRatio(car, out, s.key, i);
    }
    if (pi >= 0 && pi !== primaryIndex(car, out)) out = setPrimary(car, out, pi);
  } else {
    // fd = primary x options + option; a part the record leaves out stays as it is
    const n = fd.options.length;
    const oi = at(fd.options, fd.adjustment);
    out.fd = (pi >= 0 ? pi : Math.floor(out.fd / n)) * n + (oi >= 0 ? oi : out.fd % n);
  }
  return out;
}

/**
 * What changed between two records, as a record, or null when nothing did. The Gearing tab
 * publishes only what the player changed, so a value it could not show (a tyre this car has no
 * Gearing data for) is not overwritten by one it never touched.
 */
export function recordChanges(prev, next) {
  if (!isRecord(prev)) return next;
  const out = {};
  if (next.set !== prev.set) out.set = next.set;
  const ratios = {};
  for (const [k, v] of Object.entries(next.ratios ?? {})) if (prev.ratios?.[k] !== v) ratios[k] = v;
  if (Object.keys(ratios).length) out.ratios = ratios;
  if (has(next, 'tyre') && next.tyre !== prev.tyre) out.tyre = next.tyre;
  return Object.keys(out).length ? out : null;
}

// --- the Setups tab ---------------------------------------------------------------------------

/** What the Setups tab shows, as a record: its values, and the tyres fitted (page state). */
export function recordFromSetups(params, values, compound) {
  const rec = {};
  const gs = params.find(p => p.id === GEARS_SET_ID);
  if (gs) {
    const i = options(gs, values).findIndex(o => o.id === values[gs.id]);
    if (i >= 0) rec.set = i;
  }
  const ratios = {};
  for (const p of params) {
    if (p.id !== GEARS_SET_ID && isGearingParam(p) && typeof values[p.id] === 'string') {
      ratios[p.label] = values[p.id];
    }
  }
  if (Object.keys(ratios).length) rec.ratios = ratios;
  if (compound !== undefined && compound !== null) rec.tyre = surfaceOfCompound(compound);
  return rec;
}

/**
 * The Setups values with a record applied: only params this car has, only options legal for
 * them, and only values that differ. `changedIds` lists what moved. The tyre is not a value
 * (see compoundForSurface).
 */
export function applyToSetups(params, values, rec) {
  const out = { ...values };
  const changedIds = [];
  if (!isRecord(rec)) return { values: out, changedIds };
  const put = (p, id) => {
    if (typeof id !== 'string' || out[p.id] === id) return;
    if (!options(p, out).some(o => o.id === id)) return;
    out[p.id] = id;
    changedIds.push(p.id);
  };
  const gs = params.find(p => p.id === GEARS_SET_ID);
  if (gs && Number.isInteger(rec.set) && rec.set >= 0) put(gs, options(gs, out)[rec.set]?.id);
  if (isRecord(rec.ratios)) {
    for (const p of params) {
      if (p.id !== GEARS_SET_ID && isGearingParam(p) && has(rec.ratios, p.label)) put(p, rec.ratios[p.label]);
    }
  }
  return { values: out, changedIds };
}

// --- storage ----------------------------------------------------------------------------------
//
// localStorage, per browser. Every access is guarded: storage can be blocked (private mode,
// disabled cookies), and then each page simply keeps its own values.

const GEARING_PREFIX = 'acr-car-lab-gearing:';
const CURRENT_PREFIX = 'acr-car-lab-current:';

export const gearingKey = slug => GEARING_PREFIX + slug;
export const currentKey = slug => CURRENT_PREFIX + slug;

function parse(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const v = JSON.parse(raw);
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

function getRaw(key) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function setRaw(key, value) {
  try {
    globalThis.localStorage?.setItem(key, value);
    return true;
  } catch {
    return false; // storage blocked or full: this page keeps its values to itself
  }
}

/** One stable spelling of a record, so an unchanged record writes nothing. */
function canonical(rec) {
  const out = {};
  if (rec.set !== undefined) out.set = rec.set;
  if (isRecord(rec.ratios) && Object.keys(rec.ratios).length) {
    out.ratios = Object.fromEntries(Object.keys(rec.ratios).sort().map(k => [k, rec.ratios[k]]));
  }
  if (rec.tyre !== undefined) out.tyre = rec.tyre;
  return out;
}

/** The stored record, merged with `rec` (ratios label by label). */
export function mergeRecords(old, rec) {
  const a = isRecord(old) ? old : {};
  const b = isRecord(rec) ? rec : {};
  const merged = { ...a, ...b };
  if (isRecord(a.ratios) || isRecord(b.ratios)) {
    merged.ratios = { ...(isRecord(a.ratios) ? a.ratios : {}), ...(isRecord(b.ratios) ? b.ratios : {}) };
  }
  for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k];
  return canonical(merged);
}

/** The car's stored record, or null. */
export const read = slug => parse(getRaw(gearingKey(slug)));

/** Merge `rec` over the stored record; writes only when that changes it. -> written? */
export function publish(slug, rec) {
  if (!isRecord(rec)) return false;
  const key = gearingKey(slug);
  const raw = getRaw(key);
  const json = JSON.stringify(mergeRecords(parse(raw), rec));
  return json === raw ? false : setRaw(key, json);
}

/**
 * Calls `fn(record)` when another document (the other tab) changes this car's record; the
 * storage event never fires in the document that wrote it. Returns a function that stops it.
 */
export function onChange(slug, fn) {
  const key = gearingKey(slug);
  const handler = e => { if (e.key === key) fn(parse(e.newValue)); };
  globalThis.addEventListener?.('storage', handler);
  return () => globalThis.removeEventListener?.('storage', handler);
}

/** The Setups tab's setup on screen, kept per car: `{ kind, key, values, compound }`, or null. */
export const readCurrent = slug => parse(getRaw(currentKey(slug)));

/** Whether the kept setup is a save setup (kind 'save', with a key) that is not the setup on screen
 *  (`current` missing, of another kind, or of another key): the page then shows a default setup in its
 *  place until the game's file is read. */
export function keptInSaveOnly(kept, current) {
  if (!isRecord(kept) || kept.kind !== 'save' || typeof kept.key !== 'string') return false;
  return !(isRecord(current) && current.kind === 'save' && current.key === kept.key);
}

/** Whether two gearing records hold the same set, tyre and ratios (key order does not matter).
 *  False when either is not a record. */
export function sameGearing(a, b) {
  if (!isRecord(a) || !isRecord(b)) return false;
  if (a.set !== b.set || a.tyre !== b.tyre) return false;
  const ra = isRecord(a.ratios) ? a.ratios : {}, rb = isRecord(b.ratios) ? b.ratios : {};
  const ka = Object.keys(ra);
  return ka.length === Object.keys(rb).length && ka.every(k => has(rb, k) && ra[k] === rb[k]);
}

export function writeCurrent(slug, current) {
  return setRaw(currentKey(slug), JSON.stringify(current));
}
