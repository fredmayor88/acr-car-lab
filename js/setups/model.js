// Setup values: formatting, parsing, validation against the car's legal values, and the
// options that depend on another choice (disc -> calipers -> pads). No DOM here.
//
// A value is the game's raw value: a number for a range, an option id (a DB row) otherwise.
// Params come from setups-data/<slug>.json (tools/build_setups_data.py).

import { gameText, sentences, tr } from '../i18n.js';

const EPS = 1e-9;

/** Decimal places that show every step of a parameter: 0.001 -> 3, 7500 -> 0. */
export function decimals(step) {
  if (!step) return 3;
  let d = 0;
  while (d < 6 && Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) > EPS) d++;
  return d;
}

export const isNumeric = p => p.kind === 'float' || p.kind === 'int';

export function format(p, v) {
  if (v === undefined || v === null) return '—';
  if (isNumeric(p)) return Number(v).toFixed(decimals(p.step));
  if (p.kind === 'bool') return v ? tr('On') : tr('Off');
  const o = options(p, null).find(x => x.id === v) ?? allOptions(p).find(x => x.id === v);
  // an option's label in the game's words (the brake pads' Soft, Medium, Hard); a part's name stays as it is
  return o ? gameText('option', o.label) : String(v);
}

/** The tooltip of the bar under a number: its range, and how to set it unless the value is locked (a drive loaded). */
export function rangeTip(p, locked = false) {
  return sentences(p.unit ? tr('{0} to {1} {2}.', p.min, p.max, p.unit) : tr('{0} to {1}.', p.min, p.max),
    locked ? '' : tr('Click or drag to set.'));
}

/** Every option a parameter can ever take, whatever it depends on. */
export function allOptions(p) {
  if (p.options) return p.options;
  if (p.optionsBy) {
    const seen = new Map();
    for (const list of Object.values(p.optionsBy)) for (const o of list) seen.set(o.id, o);
    return [...seen.values()];
  }
  return [];
}

/** The options legal right now, given the setup's other values. */
export function options(p, values) {
  if (p.options) return p.options;
  if (p.optionsBy) {
    if (!values) return allOptions(p);
    return p.optionsBy[values[p.dependsOn]] ?? [];
  }
  return [];
}

/**
 * Parse what was typed into a numeric parameter.
 * -> { ok: true, value, note? } or { ok: false, error }
 * Accepts a decimal comma. Out of range is an error; between two steps snaps to the nearest
 * step and says so, because the game only stores multiples of the step.
 */
export function parse(p, text) {
  const s = String(text).trim().replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) {
    return { ok: false, error: tr('Not a number') };
  }
  const v = Number(s);
  return check(p, v);
}

export function check(p, v) {
  const d = decimals(p.step);
  if (v < p.min - EPS || v > p.max + EPS) return { ok: false, error: tr('Allowed: {0} to {1}', p.min.toFixed(d), p.max.toFixed(d)) };
  if (p.kind === 'int' && Math.abs(v - Math.round(v)) > EPS) return { ok: false, error: tr('Whole numbers only') };
  if (!p.step) return { ok: true, value: v };
  const n = Math.round((v - p.min) / p.step);
  const snapped = Number(Math.min(p.max, p.min + n * p.step).toFixed(d));
  if (Math.abs(snapped - v) > EPS * Math.max(1, Math.abs(v))) {
    return { ok: true, value: snapped, note: tr('Rounded to {0}: the game moves in steps of {1}', snapped.toFixed(d), p.step) };
  }
  return { ok: true, value: snapped };
}

/** One step up (+1) or down (-1), times `mult`, kept in range and on the grid. */
export function step(p, v, dir, mult = 1) {
  const d = decimals(p.step);
  const s = p.step || 10 ** -d;
  const n = Math.round(((v ?? p.min) - p.min) / s) + dir * mult;
  return Number(Math.max(p.min, Math.min(p.max, p.min + n * s)).toFixed(d));
}

/**
 * After a change, fix up the values that depend on it: a caliper that does not fit the new
 * disc becomes the first that does; pads keep their grade (Soft/Medium/Hard) where possible.
 * Returns a new values object.
 */
export function settle(params, values) {
  const out = { ...values };
  for (const p of params) {
    if (!p.optionsBy) continue;
    const legal = options(p, out);
    if (!legal.length || legal.some(o => o.id === out[p.id])) continue;
    const was = allOptions(p).find(o => o.id === out[p.id]);
    out[p.id] = (was && legal.find(o => o.label === was.label) || legal[0]).id;
  }
  return out;
}

/** Every value checked against the car's legal values: [{ id, error }]. */
export function problems(params, values) {
  const out = [];
  for (const p of params) {
    const v = values[p.id];
    if (v === undefined) { out.push({ id: p.id, error: tr('Missing') }); continue; }
    if (isNumeric(p)) {
      const c = check(p, v);
      if (!c.ok) out.push({ id: p.id, error: c.error });
      else if (Math.abs(c.value - v) > EPS) out.push({ id: p.id, error: tr('Not on the step grid') });
    } else if (p.kind !== 'bool' && !options(p, values).some(o => o.id === v)) {
      out.push({ id: p.id, error: tr('Not an option for this car') });
    }
  }
  return out;
}

/** The ids whose value differs from `base`. */
export function changed(params, values, base) {
  return new Set(params.filter(p => base && values[p.id] !== base[p.id]).map(p => p.id));
}
