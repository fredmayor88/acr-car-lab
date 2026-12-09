// Page state, and its round trip through the URL hash. A link has to reproduce exactly
// what someone was looking at, so every control's value lives here and nowhere else.
// Values arriving from a URL get the same validation as typed input.

import { tr } from './i18n.js';
import { DEFAULT_FACTOR, REV_FLOOR, SURFACES, finalDriveCombos, hasRatioSettings, matchingRow,
  primaryIndex, rowRatios, stockRatios, withRevLimit } from './gearing.js';

const K_MIN = 0.80;
const K_MAX = 1.10;
const FLOOR_STEP = 100;

// The editable rev limit at the page foot. Wide enough for any real engine, narrow enough that
// a typo cannot draw a chart with nothing on it.
export const REV_LIMIT_MIN = 2000;
export const REV_LIMIT_MAX = 15000;

/**
 * The Power and torque chart's power unit: 'kW' when the unit switch is on kW, else 'hp'.
 * Only 'kW' is stored (`state.pw`, hash `pw=kW`); hp is the default and leaves no trace.
 */
export const powerUnitOf = state => (state?.pw === 'kW' ? 'kW' : 'hp');

/** The state with the power unit set: no `pw` at all for hp, `pw: 'kW'` for kW. */
export function setPowerUnit(state, hp) {
  const { pw: _old, ...rest } = state;
  return hp ? rest : { ...rest, pw: 'kW' };
}

/**
 * How Shift points writes each gear's ratio: 'fraction' (tooth counts, 42/15) when the switch is
 * on fraction, else 'decimal'. Only fraction is stored (`state.gr`, hash `gr=frac`).
 */
export const ratioFormatOf = state => (state?.gr === 'frac' ? 'fraction' : 'decimal');

/** The state with the ratio format set: no `gr` at all for decimal, `gr: 'frac'` for fraction. */
export function setRatioFormat(state, fraction) {
  const { gr: _old, ...rest } = state;
  return fraction ? { ...rest, gr: 'frac' } : rest;
}

/**
 * A typed or linked rev limit as a whole rpm, or null when it is not a valid one. Whole rpm, not
 * the nearest 10: the limits come from the game files, which store some off the grid (7999 on
 * both Fiats).
 */
export function parseRevLimit(raw) {
  const n = wholeRpm(raw);
  return n !== null && n >= REV_LIMIT_MIN && n <= REV_LIMIT_MAX ? n : null;
}

/** The rev limit in force: the edited one, or the car's own from the data. */
export const revLimitOf = (car, state) => state?.rl ?? car.engine.redline;

/**
 * A new rev limit and what it does to the rev ceiling and floor. A ceiling that was at the old
 * limit (not lowered) follows the limit wherever it goes; a lowered one stays put unless the
 * new limit is below it, where it clamps to the limit. The floor keeps its usual interlock:
 * at most 100 under the ceiling.
 */
export function applyRevLimit(state, rl, car) {
  const old = revLimitOf(car, state);
  const ceil = state.ceil >= old || state.ceil > rl ? rl : state.ceil;
  const floor = Math.min(state.floor, ceil - FLOOR_STEP);
  return { ...state, rl, ceil, floor: Math.max(0, floor) };
}

/**
 * The rev floor on Shift points: any whole rpm from 0 to one step under the ceiling, which
 * is the rev limit unless it has been lowered.
 */
export const floorBounds = (car, ceil = car.engine.redline) =>
  ({ min: 0, max: ceil - FLOOR_STEP });

/** A typed or linked rev floor as an integer, or null when it is not a valid one. */
export function parseFloor(raw, car, ceil = car.engine.redline) {
  const n = wholeRpm(raw);
  const { min, max } = floorBounds(car, ceil);
  return n !== null && n >= min && n <= max ? n : null;
}

/** One click of the -/+ buttons: 100 rpm from the current value, clamped to the bounds. */
export function stepFloor(floor, direction, car, ceil = car.engine.redline) {
  const { min, max } = floorBounds(car, ceil);
  return Math.min(max, Math.max(min, floor + direction * FLOOR_STEP));
}

/**
 * The rev ceiling on Shift points: one step over the floor (and never under one step) up
 * to the rev limit. The limit need not sit on the 100 rpm grid (the Stratos is 8520), so
 * it is the exact default and a clamped step up reaches it.
 */
export const ceilBounds = (car, floor = 0) =>
  ({ min: Math.max(FLOOR_STEP, floor + FLOOR_STEP), max: car.engine.redline });

/** A typed or linked rev ceiling as an integer, or null when it is not a valid one. */
export function parseCeil(raw, car, floor = 0) {
  const n = wholeRpm(raw);
  const { min, max } = ceilBounds(car, floor);
  return n !== null && n >= min && n <= max ? n : null;
}

/** One click of the ceiling's -/+ buttons, clamped to its bounds. */
export function stepCeil(ceil, direction, car, floor = 0) {
  const { min, max } = ceilBounds(car, floor);
  return Math.min(max, Math.max(min, ceil + direction * FLOOR_STEP));
}

/** What an rpm control shows: its value, and each button disabled at its own bound. */
export const rpmControlView = (value, { min, max }) =>
  ({ value: String(value), minusDisabled: value <= min, plusDisabled: value >= max });

/**
 * The rev floor's and ceiling's views, from one state. The ceiling has two controls (Shift
 * points and the control bar); both are painted from the one `ceil` view, so they cannot
 * disagree.
 */
export const revControlViews = (car, state) => ({
  floor: rpmControlView(state.floor, floorBounds(car, state.ceil)),
  ceil: rpmControlView(state.ceil, ceilBounds(car, state.floor)),
});

/**
 * The names of the rev floor's (`'floor'`) or the rev ceiling's (`'ceil'`) −/+ buttons, and of the
 * control itself. Each is a whole key: the button names are not built from the control's name.
 */
export const rpmControlNames = which => (which === 'floor'
  ? { label: tr('Rev floor'), lower: tr('Lower rev floor by 100 rpm'), raise: tr('Raise rev floor by 100 rpm') }
  : { label: tr('Rev ceiling'), lower: tr('Lower rev ceiling by 100 rpm'),
    raise: tr('Raise rev ceiling by 100 rpm') });

/**
 * What a key does in an rpm input. Enter commits the typed value; Escape cancels it, so the
 * input goes back to the current value before anything (a blur, a closing panel) can commit it.
 */
export const rpmInputKey = key =>
  key === 'Enter' ? 'commit' : key === 'Escape' ? 'cancel' : null;

function wholeRpm(raw) {
  return typeof raw === 'string' && /^\s*\d+\s*$/.test(raw) ? Number(raw) : null;
}

/**
 * Where focus goes after a −/+ step. A button that just disabled itself at a bound drops
 * keyboard focus to <body>, so a keyboard step hands it to the rpm input. A mouse or touch
 * step leaves focus alone: Chrome focuses a clicked button too, and focusing the numeric
 * input from a tap would open the on-screen keyboard. `stepped` is the button used;
 * `byKeyboard` is whether the click came from Enter/Space. Null means leave focus alone.
 */
export function floorFocusAfterStep(stepped, { minus, plus, input }, byKeyboard) {
  const atBound = stepped && (stepped === minus || stepped === plus) && stepped.disabled;
  return byKeyboard && atBound ? input : null;
}

const surfacesFor = car =>
  SURFACES.filter(s => Object.prototype.hasOwnProperty.call(car.tyres, s.key));

const combosFor = car => (car.final_drive ? finalDriveCombos(car.final_drive) : []);

/**
 * The combination the car ships with, so the page opens on something real.
 *
 * The option alone does not identify it on the Stratos: its stock option pairs with all
 * eight selectable primaries, and the first of those is the 1.375, not the 1.1 the car is
 * actually fitted with. The fitted primary is the one stored in the gear set asset, so a
 * combo that carries a primary has to match that too. Combos with `primary: null` (every
 * other car with a selector) have nothing to match and the option is enough.
 */
function stockIndex(car) {
  const combos = combosFor(car);
  if (!combos.length) return 0;
  const fitted = car.gear_sets[0].primary;
  const i = combos.findIndex(c =>
    c.option.name === car.final_drive.stock_option
    && (!c.primary || (fitted != null && c.primary.name === fitted.name)));
  return i < 0 ? 0 : i;
}

export function defaultState(car) {
  const available = surfacesFor(car);
  const state = {
    surface: available.length ? available[0].key : 'Tarmac_Dry',
    fd: stockIndex(car),
    set: 0,
    k: car.defaults?.loaded_radius_factor ?? DEFAULT_FACTOR,
    floor: REV_FLOOR,
    rl: car.engine.redline,
    ceil: car.engine.redline,
  };
  // only the averaged-axle cars carry ratios; every other car's state is exactly as it was
  if (hasRatioSettings(car)) state.ratios = stockRatios(car.final_drive);
  return state;
}

// --- the averaged-axle cars' ratio settings ----------------------------------------------
//
// `state.ratios` is the truth below the gearbox. `state.fd` still names a combo, but only its
// primary is read (the 206 WRC's Primary Gear); its option is the row the ratios sit on, or
// the stock row when they sit on none, so one state has one `fd` and a link round-trips.

const rowCount = car => car.final_drive.options.length;

/** `fd` for a primary index and the ratios: that primary on the matching row, else the stock row. */
function fdFor(car, primary, ratios) {
  const fd = car.final_drive;
  const row = matchingRow(fd, ratios);
  const stockRow = fd.options.findIndex(o => o.name === fd.stock_option);
  return primary * rowCount(car) + (row >= 0 ? row : Math.max(0, stockRow));
}

/** A Final drive chart row, or an old `fd=N` link: its primary, and its row's settings. */
export function pickRow(car, state, index) {
  if (!hasRatioSettings(car)) return { ...state, fd: index };
  const ratios = rowRatios(car.final_drive, state.ratios, index % rowCount(car));
  return { ...state, ratios, fd: fdFor(car, Math.floor(index / rowCount(car)), ratios) };
}

/** One ratio setting moved to step `index`; every other setting held. */
export function setRatio(car, state, key, index) {
  const ratios = { ...state.ratios, [key]: index };
  return { ...state, ratios, fd: fdFor(car, primaryIndex(car, state), ratios) };
}

/** A new Primary Gear (index into `final_drive.primaries`); the ratios held. */
export const setPrimary = (car, state, primary) =>
  ({ ...state, fd: fdFor(car, primary, state.ratios) });

const stepIndexOr = (raw, steps) => {
  const n = raw !== null && /^\s*\d+\s*$/.test(raw) ? Number(raw) : -1;
  return n >= 0 && n < steps.length ? n : null;
};

const intOr = (raw, fallback) => {
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) ? n : fallback;
};

export function parseHash(hash, car) {
  const base = defaultState(car);
  const q = new URLSearchParams((hash || '').replace(/^#/, ''));
  const out = { ...base };

  const surface = q.get('s');
  if (surface && surfacesFor(car).some(x => x.key === surface)) out.surface = surface;

  const combos = combosFor(car);
  const fd = intOr(q.get('fd'), -1);
  if (fd >= 0 && fd < combos.length) out.fd = fd;
  if (hasRatioSettings(car)) Object.assign(out, parseRatios(q, car, out));

  const set = intOr(q.get('set'), -1);
  if (set >= 0 && set < car.gear_sets.length) out.set = set;

  // `draw` (the gear sets Speed against revs used to draw) is no longer read: that chart draws
  // the selected gear set, so an old link's `draw` is ignored

  const k = Number.parseFloat(q.get('k'));
  if (Number.isFinite(k) && k >= K_MIN && k <= K_MAX) out.k = k;

  // the rev limit first, then the ceiling under it, then the floor under the ceiling
  const rl = parseRevLimit(q.get('rl'));
  if (rl !== null) out.rl = rl;
  const limited = withRevLimit(car, out.rl);
  out.ceil = out.rl;
  const ceil = parseCeil(q.get('ceil'), limited);
  if (ceil !== null) out.ceil = ceil;
  const floor = parseFloor(q.get('floor'), limited, out.ceil);
  out.floor = floor !== null ? floor : Math.min(REV_FLOOR, out.ceil - FLOOR_STEP);

  // anything but pw=kW is hp, the default (so older pw=hp links still read hp)
  if (q.get('pw') === 'kW') out.pw = 'kW';
  if (q.get('gr') === 'frac') out.gr = 'frac';

  return out;
}

/**
 * An averaged-axle car's ratios and primary from a link. An old `fd=N` picks Final drive chart
 * row N (its primary and row settings, every other setting at stock); then `pg` (the Primary
 * Gear index) and one key per setting (its step index) override it. Invalid values are ignored.
 */
function parseRatios(q, car, base) {
  const fd = car.final_drive;
  const picked = q.has('fd') ? pickRow(car, base, base.fd) : base;
  let primary = primaryIndex(car, picked);
  const pg = stepIndexOr(q.get('pg'), fd.primaries);
  if (pg !== null) primary = pg;
  const ratios = { ...picked.ratios };
  for (const s of fd.settings) {
    const i = stepIndexOr(q.get(s.key), s.steps);
    if (i !== null) ratios[s.key] = i;
  }
  return { ratios, fd: fdFor(car, primary, ratios) };
}

/** `car` is the car as loaded, so an edited rev limit is told apart from the car's own. */
export function toHash(state, car) {
  const q = new URLSearchParams();
  q.set('s', state.surface);
  if (hasRatioSettings(car)) {
    // one key per setting off its stock step, and the Primary Gear off the stock one
    const stock = defaultState(car);
    const pg = primaryIndex(car, state);
    if (car.final_drive.primaries.length && pg !== primaryIndex(car, stock)) {
      q.set('pg', String(pg));
    }
    for (const s of car.final_drive.settings) {
      if (state.ratios[s.key] !== stock.ratios[s.key]) q.set(s.key, String(state.ratios[s.key]));
    }
  } else if (combosFor(car).length) q.set('fd', String(state.fd));
  q.set('set', String(state.set));
  q.set('k', String(state.k));
  if (state.floor !== REV_FLOOR) q.set('floor', String(state.floor));
  const rl = revLimitOf(car, state);
  if (rl !== car.engine.redline) q.set('rl', String(rl));
  const ceil = state.ceil ?? rl;
  if (ceil !== rl) q.set('ceil', String(ceil));
  if (powerUnitOf(state) === 'kW') q.set('pw', 'kW');
  if (ratioFormatOf(state) === 'fraction') q.set('gr', 'frac');
  return '#' + q.toString();
}
