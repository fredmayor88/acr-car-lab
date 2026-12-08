// A link that holds a complete setup (Share setup on the Setups page): everything after the `#`, written like a query
// string, so nothing of it reaches the server. Pure: no DOM, no page state.
//
//   #setup=1&n=Tarmac+fast&s=Tarmac&t=TarmacSoft&gs=…&far=0.05&fss=65000&…
//
// `setup` the format's version (1), `n` the setup's name, `s` its surface, `t` its tyres (a compound id), then every
// value of the setup, in the order of the car's settings, one key each (SHARE_KEYS; a setting with no key there is
// written under its full id). A number is the game's own value, as the page stores it, in the shortest decimal form
// that reads back to it; a choice is its option's id when that is at most 8 characters written, else a 4-character
// code of it (optionCode).
//
// Reading gives what a drive file's setup is (drivefile.js `readDriveSetup`, then drivesetup.js `driveSetupOwn`): the
// page sends it through the same checks, so a value the car would not accept on that surface takes the default's place.

import { allOptions, decimals, isNumeric } from './model.js';

/**
 * The short key of each setting in a link. ONLY GROWS: a key is never changed or used again for another setting, or
 * the links already shared would read wrong. A setting the game adds later gets a new key here; until it has one it is
 * written under its full id.
 */
export const SHARE_KEYS = Object.freeze({
  'Gearbox.GearboxMain.GearsSet': 'gs',
  'Gearbox.GearboxMain.GearPrimary': 'gp',
  'Suspensions.Front.AdjusterRing': 'far',
  'Suspensions.Rear.AdjusterRing': 'rar',
  'Suspensions.Front.SpringStiffness': 'fss',
  'Suspensions.Rear.SpringStiffness': 'rss',
  'Dampers.Front.SlowBump': 'fsb',
  'Dampers.Rear.SlowBump': 'rsb',
  'Dampers.Front.SlowRebound': 'fsr',
  'Dampers.Rear.SlowRebound': 'rsr',
  'Dampers.Front.FastBump': 'ffb',
  'Dampers.Rear.FastBump': 'rfb',
  'Dampers.Front.FastRebound': 'ffr',
  'Dampers.Rear.FastRebound': 'rfr',
  'Dampers.Front.BumpTransition': 'fbt',
  'Dampers.Rear.BumpTransition': 'rbt',
  'Dampers.Front.ReboundTransition': 'frt',
  'Dampers.Rear.ReboundTransition': 'rrt',
  'Axles.Front.ARBStiffness': 'farb',
  'Axles.Rear.ARBStiffness': 'rarb',
  'Differentials.Front.DifferentialRatio': 'fdr',
  'Differentials.Rear.DifferentialRatio': 'rdr',
  'Differentials.Front.LSDRamps': 'flr',
  'Differentials.Rear.LSDRamps': 'rlr',
  'Differentials.Front.LSDPreload': 'flp',
  'Differentials.Rear.LSDPreload': 'rlp',
  'Differentials.Front.LSDFrictionPlates': 'flf',
  'Differentials.Rear.LSDFrictionPlates': 'rlf',
  'Differentials.Centre.LSDRamps': 'clr',
  'Differentials.Centre.LSDPreload': 'clp',
  'Differentials.Centre.LSDFrictionPlates': 'clf',
  'Differentials.Centre.CentreDifferentialRatio': 'cdr',
  'Differentials.Centre.CentreRatioToRear': 'ctr',
  'Wheels.Front.TyrePressure': 'ftp',
  'Wheels.Rear.TyrePressure': 'rtp',
  'Wheels.Front.Camber': 'fc',
  'Wheels.Rear.Camber': 'rc',
  'Wheels.Front.Toe': 'ft',
  'Wheels.Rear.Toe': 'rt',
  'Brakes.Front.Disc': 'fbd',
  'Brakes.Rear.Disc': 'rbd',
  'Brakes.Front.Caliper': 'fbc',
  'Brakes.Rear.Caliper': 'rbc',
  'Brakes.Front.PadCompound': 'fbp',
  'Brakes.Rear.PadCompound': 'rbp',
  'Brakes.BrakesMain.ProportioningRatio': 'bpr',
  'Brakes.BrakesMain.FrontBias': 'bfb',
  'Brakes.BrakesMain.ProportioningPreload': 'bpp',
  'Brakes.BrakesMain.MasterCylinder': 'bmc',
  'Brakes.BrakesMain.MasterCylinderFront': 'bmf',
  'Brakes.BrakesMain.MasterCylinderRear': 'bmr',
  'Brakes.BrakesMain.HandbrakeForce': 'bhf',
});

/** The keys a link uses for itself: no setting has one of them. */
export const SHARE_RESERVED = Object.freeze(['setup', 'n', 's', 't']);

export const SHARE_VERSION = 1;
/** The longest hash (after the `#`) that is read at all. */
export const SHARE_HASH_MAX = 8000;
const NAME_MAX = 100; // as a drive file's setup (drivefile.js)
const OPTION_TEXT_MAX = 8; // the longest option id written as it is
const CODE_SPACE = 36 ** 4;

const KEY_OF = new Map(Object.entries(SHARE_KEYS));

/** The key a setting is written under: its short key, else its full id. */
export const shareKey = id => KEY_OF.get(id) ?? id;

/** A text without lone surrogates (a name cut in the middle of an emoji), which encodeURIComponent refuses. */
const wellFormed = s => s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');

/** A text as a query string writes it (a space as `+`), except that `/` stays as it is: an option id such as `39//8`. */
function enc(s) {
  return encodeURIComponent(wellFormed(s))
    .replace(/[!'()~]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+')
    .replace(/%2F/g, '/');
}

/** An option id's 4-character code: FNV-1a (32 bit) over its UTF-8 bytes, modulo 36^4, in base 36, padded with 0. */
export function optionCode(id) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(id)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return (h % CODE_SPACE).toString(36).padStart(4, '0');
}

/**
 * The options of a choice setting that a code names: code -> id, only for a code that one option has and that is no
 * option's id (an exact id is read first). An option whose code is shared is written with its full id.
 */
function codesOf(p) {
  const all = allOptions(p);
  const ids = new Set(all.map(o => o.id));
  const count = new Map();
  for (const o of all) { const c = optionCode(o.id); count.set(c, (count.get(c) ?? 0) + 1); }
  const out = new Map();
  for (const o of all) { const c = optionCode(o.id); if (count.get(c) === 1 && !ids.has(c)) out.set(c, o.id); }
  return out;
}

/** The decimals a setting's values are written with: enough for its step on every surface. */
const placesOf = p => Math.max(decimals(p.step), ...Object.values(p.bySurface ?? {}).map(o => decimals(o.step ?? p.step)));

/** A number in the shortest decimal form at the setting's precision: no exponent, no float noise, no trailing zeros. */
function numberText(p, v) {
  let s = v.toFixed(placesOf(p));
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

/** A value as written in the link, or null when it cannot be (not a value of that kind). */
function writeValue(p, v) {
  if (isNumeric(p)) return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e21 ? numberText(p, v) : null;
  if (p.kind === 'bool') return typeof v === 'boolean' || typeof v === 'number' ? (v ? '1' : '0') : null;
  if (typeof v !== 'string') return null;
  const text = enc(v);
  if (text.length <= OPTION_TEXT_MAX) return text;
  const code = optionCode(v);
  return codesOf(p).get(code) === v ? code : text; // a code only when it names this option alone
}

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i; // as model.js parse reads a typed number

/** A value read from the link (already decoded), or undefined when it is not one of the setting's kind (a number too
 *  large to be finite, 1e400, is none either). Whether the car accepts it on the surface is the page's to decide
 *  (drivesetup.js). */
function readValue(p, text) {
  if (isNumeric(p)) {
    const v = NUMBER.test(text) ? Number(text) : NaN;
    return Number.isFinite(v) ? v : undefined;
  }
  if (p.kind === 'bool') return text === '1' || text === 'true' ? true : text === '0' || text === 'false' ? false : undefined;
  if (allOptions(p).some(o => o.id === text)) return text;
  return codesOf(p).get(text);
}

/**
 * The hash of a link that holds `setup` ({ name, surface, values, compound }), `#setup=1&…`. `params`: the car's
 * settings (setups-data `params`), in the page's order; a value of a setting not in it is not written.
 */
export function encodeShare({ name, surface, values, compound }, params) {
  const parts = [['setup', String(SHARE_VERSION)], ['n', enc(String(name ?? '').slice(0, NAME_MAX))],
    ['s', enc(String(surface ?? ''))], ['t', enc(String(compound ?? ''))]];
  for (const p of params) {
    if (!Object.hasOwn(values, p.id)) continue;
    const text = writeValue(p, values[p.id]);
    if (text !== null) parts.push([enc(shareKey(p.id)), text]);
  }
  return '#' + parts.map(([k, v]) => `${k}=${v}`).join('&');
}

/**
 * What a hash holds (with or without its `#`):
 * - null: it is not a setup link (no `setup` key): the page does as without it;
 * - { error: true }: a setup link the page cannot use (another version, no name, no surface, longer than 8,000
 *   characters);
 * - { name (cut to 100 characters), surface, values: { <setting id>: value }, compound }: ready for drivefile.js
 *   `readDriveSetup` and drivesetup.js `driveSetupOwn`. Unknown keys are ignored; a value that is not of its setting's
 *   kind, or an option the setting does not have, is left out (the default takes its place); tyres longer than a
 *   setup's texts may be are left out (the surface's own then).
 */
export function decodeShare(hash, params) {
  if (typeof hash !== 'string') return null;
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  // not parsed at all: only whether it is meant as a setup link
  if (text.length > SHARE_HASH_MAX) return /(?:^|&)setup(?:[=&]|$)/.test(text) ? { error: true } : null;
  const q = new URLSearchParams(text);
  if (!q.has('setup')) return null;
  if (q.get('setup') !== String(SHARE_VERSION)) return { error: true };
  const name = q.get('n'), surface = q.get('s'), compound = q.get('t') ?? '';
  if (!name || !surface) return { error: true };
  const values = {};
  for (const p of params) {
    const key = shareKey(p.id);
    if (SHARE_RESERVED.includes(key) || !q.has(key)) continue;
    const v = readValue(p, q.get(key));
    if (v !== undefined) values[p.id] = v;
  }
  return { name: name.slice(0, NAME_MAX), surface, values, compound: compound.length <= NAME_MAX ? compound : '' };
}
