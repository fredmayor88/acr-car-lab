// The setup a drive file holds (drivefile.js) on the Setups page: made into a setup of the page, as an own setup
// from the save file is, and which setup opening the file puts on screen. Pure: the page hands over the car's data
// and its list of setups; no DOM, no page state.
//
// `car`: { params, setups (the game's default setups), compounds, surfaces (every surface the car can have a setup
// for), paramsFor(surface) (the settings with that surface's ranges), compoundFor(surface) (the tyres a setup for that
// surface starts on) }.

import { changed, isNumeric, settle } from './model.js';

// a value of the type its setting takes: a number for a range, an option's id for a choice
const fits = (p, v) => (isNumeric(p) ? typeof v === 'number' && Number.isFinite(v)
  : p.kind === 'bool' ? typeof v === 'number' || typeof v === 'boolean' : typeof v === 'string');

/** A string that names the setup by all it holds: two setups with the same key are the same setup. */
export function driveSetupKey({ name, surface, values, compound }) {
  return JSON.stringify([name, surface, compound, Object.keys(values).sort().map(id => [id, values[id]])]);
}

/**
 * A drive file's setup as a setup of the page: { key, name, surface, values, compound }. Its values over the default
 * values of its surface (the first default setup when the car has none for it, as for an own setup), settled: the ids
 * the car does not know and the values of another type are dropped, the missing ones take the default's. The file's
 * tyres, or the surface's own when the car has no such tyres. Null when there is no setup, or its surface is not one
 * the car has.
 */
export function driveSetupOwn(file, car) {
  if (!file || !car.surfaces.includes(file.surface)) return null;
  const def = car.setups.find(d => d.surface === file.surface) ?? car.setups[0];
  const known = {};
  for (const p of car.params) if (Object.hasOwn(file.values, p.id) && fits(p, file.values[p.id])) known[p.id] = file.values[p.id];
  const values = settle(car.paramsFor(file.surface), { ...def.values, ...known });
  const compound = car.compounds.some(c => c.id === file.compound) ? file.compound : car.compoundFor(file.surface);
  const own = { name: file.name, surface: file.surface, values, compound };
  return { key: driveSetupKey(own), ...own };
}

/**
 * Which setup opening a drive file puts on screen. `list`: the page's list setups in their order, each
 * { src: { kind, key }, name, surface, values }.
 * -> null: none (no setup in the file, or a surface the car does not have)
 *  | { src, compound }: the list setup with the same name and surface and, settled, the same values; the file's tyres
 *  | { src: { kind: 'drive', key }, compound, entry }: the file's setup itself (entry: driveSetupOwn's)
 */
export function driveSetupChoice(file, car, list) {
  const own = driveSetupOwn(file, car);
  if (!own) return null;
  const params = car.paramsFor(own.surface);
  const hit = list.find(s => s.name === own.name && s.surface === own.surface && !changed(params, settle(params, s.values), own.values).size);
  return hit ? { src: hit.src, compound: own.compound } : { src: { kind: 'drive', key: own.key }, compound: own.compound, entry: own };
}
