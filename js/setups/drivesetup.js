// The setup a drive file holds (drivefile.js) on the Setups page: made into a setup of the page, as an own setup
// from the save file is, and which setup opening the file puts on screen. Pure: the page hands over the car's data
// and its list of setups; no DOM, no page state.
//
// `car`: { params, setups (the game's default setups), compounds, surfaces (every surface the car can have a setup
// for), paramsFor(surface) (the settings with that surface's ranges), compoundFor(surface) (the tyres a setup for that
// surface starts on) }.

import { allOptions, changed, check, isNumeric, settle } from './model.js';

/**
 * A file's value for the setting `p` (with its surface's range) as the page would take it, or undefined when the page
 * would not: a number goes through model.js `check`, the check of a typed value (in the range, a whole number where it
 * must be one; between two steps it becomes the nearest step, as a typed value does); an option must be one of the
 * setting's options (a choice that depends on another is made legal by `settle` after).
 */
function accepted(p, v) {
  if (isNumeric(p)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
    const c = check(p, v);
    return c.ok ? c.value : undefined;
  }
  if (p.kind === 'bool') return typeof v === 'number' || typeof v === 'boolean' ? v : undefined;
  return typeof v === 'string' && allOptions(p).some(o => o.id === v) ? v : undefined;
}

/** Of `values`, those of the settings in `params` that the page would accept (`accepted`), as accepted: a new object. */
export function acceptedValues(params, values) {
  const out = {};
  for (const p of params) {
    const v = Object.hasOwn(values, p.id) ? accepted(p, values[p.id]) : undefined;
    if (v !== undefined) out[p.id] = v;
  }
  return out;
}

/** A string that names the setup by all it holds: two setups with the same key are the same setup. */
export function driveSetupKey({ name, surface, values, compound }) {
  return JSON.stringify([name, surface, compound, Object.keys(values).sort().map(id => [id, values[id]])]);
}

/**
 * The surface a drive file's setup is for. One the file names: that one (the car may not have it; driveSetupOwn
 * decides). A file saved before the page knew the surface of such a setup holds the empty text; then, in this order:
 * the surface of the first setup in `list` with the same name that has one; else the first surface the car has of the
 * one stage whose name is in `track` (the game's own text for the stage, letters compared without regard to case; two
 * stages named, or none, is no stage); else the surface of the car's first default setup.
 * `list`: the page's list setups as driveSetupChoice gets them. Null when there is no setup.
 */
export function driveSetupSurface(file, car, list, track) {
  if (!file) return null;
  if (file.surface !== '') return file.surface;
  const same = list.find(s => s.name === file.name && s.surface);
  if (same) return same.surface;
  const text = typeof track === 'string' ? track.toLowerCase() : '';
  const named = (car.stages ?? []).filter(st => typeof st.name === 'string' && st.name !== '' && text.includes(st.name.toLowerCase()));
  const own = named.length === 1 ? named[0].surfaces?.find(x => car.surfaces.includes(x)) : undefined;
  return own ?? car.setups[0]?.surface ?? null;
}

/**
 * A drive file's setup as a setup of the page: { key, name, surface, values, compound }. Its values over the default
 * values of its surface (the first default setup when the car has none for it, as for an own setup), settled: the ids
 * the car does not know and the values the page would not accept for that setting on that surface (`accepted`) are
 * dropped, the missing ones take the default's. A setup the page saved itself comes back unchanged. The file's tyres,
 * or the surface's own when the car has no such tyres. Null when there is no setup, or its surface is not one the car
 * has. `found`: the surface for a file whose surface is the empty text (driveSetupSurface's); then the tyres are that
 * surface's own, not the file's (the page picked those without a surface). Without it the empty text is none.
 */
export function driveSetupOwn(file, car, found = null) {
  const surface = file?.surface === '' && found ? found : file?.surface;
  if (!file || !car.surfaces.includes(surface)) return null;
  const def = car.setups.find(d => d.surface === surface) ?? car.setups[0];
  const params = car.paramsFor(surface);
  const values = settle(params, { ...def.values, ...acceptedValues(params, file.values) });
  const compound = file.surface !== '' && car.compounds.some(c => c.id === file.compound) ? file.compound : car.compoundFor(surface);
  const own = { name: file.name, surface, values, compound };
  return { key: driveSetupKey(own), ...own };
}

/**
 * Which setup opening a drive file puts on screen. `list`: the page's list setups in their order, each
 * { src: { kind, key }, name, surface, values }.
 * `track`: the drive's own text for its stage (driveSetupSurface's, for a file whose surface is the empty text).
 * -> null: none (no setup in the file, or a surface the car does not have)
 *  | { src, compound }: the list setup with the same name and surface and, settled, the same values; the file's tyres
 *  | { src: { kind: 'drive', key }, compound, entry }: the file's setup itself (entry: driveSetupOwn's)
 */
export function driveSetupChoice(file, car, list, track = '') {
  const own = driveSetupOwn(file, car, file?.surface === '' ? driveSetupSurface(file, car, list, track) : null);
  if (!own) return null;
  const params = car.paramsFor(own.surface);
  const hit = list.find(s => s.name === own.name && s.surface === own.surface && !changed(params, settle(params, s.values), own.values).size);
  return hit ? { src: hit.src, compound: own.compound } : { src: { kind: 'drive', key: own.key }, compound: own.compound, entry: own };
}
