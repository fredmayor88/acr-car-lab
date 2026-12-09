// Chart 1 — power and torque. The curves never change with the controls; the only thing
// that does is a dashed rev ceiling marker, drawn when the ceiling is below the rev limit.
// The peaks are annotated with their values rather than the words "peak torque" and
// "peak power": where they sit on the curve already says which is which.

import { tr } from '../i18n.js';
import { C, el, text, tip, tipWidth, tipPlacement, clear } from '../svg.js';

// Power in hp, as the car catalogue in acr-setup-engineer writes it (extract_torque_curves.py):
// metric hp, kW = Nm × rpm / 9549, then hp = kW × 1.35962.
export const HP_PER_KW = 1.35962;
export const POWER_UNITS = Object.freeze(['kW', 'hp']);

/** Power in the unit shown: kW as stored, or hp. */
export const powerIn = (kw, unit) => (unit === 'hp' ? kw * HP_PER_KW : kw);

/**
 * The power axis ticks, `[{ value, kw }]`: the label, and the kW it sits at. The curve is drawn
 * in kW whatever the unit, so the plot never moves; only the labels change. kW keeps its 70 kW
 * grid; hp ticks are round 50s (100s once that would pass ten labels), up to the axis top.
 */
export function powerTicks(kwMax, unit) {
  if (unit !== 'hp') {
    const out = [];
    for (let v = 0; v <= kwMax; v += 70) out.push({ value: v, kw: v });
    return out;
  }
  const top = kwMax * HP_PER_KW;
  const step = top / 50 > 10 ? 100 : 50;
  const out = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push({ value: v, kw: v / HP_PER_KW });
  return out;
}

/** The peak power label: `195 kW  ·  7750 rpm` or `265 hp  ·  7750 rpm`. */
export const peakPowerLabel = (peak, unit = 'kW') =>
  `${powerIn(peak.kw, unit).toFixed(0)} ${unit}  ·  ${peak.rpm} rpm`;

/** The rev ceiling marker, or null when the ceiling is the rev limit (or not given). */
export const ceilingMarker = (redline, ceil) =>
  ceil != null && ceil < redline ? { rpm: ceil, label: tr('rev ceiling') } : null;

/**
 * The dashed ceiling line, and its label low down on the plot: every curve that reaches the
 * ceiling is high up there, and the rev limit's own label takes the top.
 */
/**
 * Where the "rev limit" label goes. Alone it sits over the top left of its line, as it always
 * has. Beside a lowered ceiling the two lines can be a few rpm apart, and the ceiling line
 * would cut the label, so it drops to the bottom right of its own line: the ceiling's label is
 * bottom left of the ceiling line, and the curves are high up past the rev limit. `crowded`
 * does the same when a peak's value label sits where the label would: with the limit inside
 * the curve, peak power can be a few hundred rpm either side of it.
 */
export const revLimitLabel = (x, T, B, lowered, crowded = false) => (lowered || crowded
  ? { x: x + 7, y: B - 8, anchor: 'start' }
  : { x: x - 7, y: T + 12, anchor: 'end' });

/** Whether two boxes ({ x, y, width, height }) overlap, with `pad` of clearance. */
export const boxesOverlap = (a, b, pad = 0) =>
  a.x < b.x + b.width + pad && b.x < a.x + a.width + pad
  && a.y < b.y + b.height + pad && b.y < a.y + a.height + pad;

export function drawCeilingMarker(svg, x, T, B) {
  el(svg, 'line', { x1: x, x2: x, y1: T, y2: B, stroke: C.muted, 'stroke-opacity': 0.9,
                    'stroke-width': 1.2, 'stroke-dasharray': '2 3' });
  text(svg, x - 7, B - 8, tr('rev ceiling'), 'lbl', { 'text-anchor': 'end' });
}

/**
 * The caption line for a car whose curve belongs to another car in the game files (the 206 WRC
 * runs on the Xsara WRC's), or '' for a car's own curve. The model year is left off the name.
 */
export const borrowedCurveNote = car => {
  const from = car.engine.curve_from;
  if (!from || from.slug === car.slug) return '';
  const name = from.name.replace(/\s+\d{4}$/, '');
  return tr`This car uses the ${name} engine curve in the game files.`;
};

/** The x axis reaches past both the rev limit and the end of the curve, whichever is later. */
export const rpmAxisMax = car =>
  Math.ceil(Math.max(car.engine.redline, ...car.engine.curve.map(r => r[0])) / 1000) * 1000 + 250;

export function layout(car, ceil = car.engine.redline) {
  const curve = car.engine.curve;
  const at = rpm => curve.find(r => r[0] === rpm) || curve[curve.length - 1];
  const pt = at(car.engine.peak_torque_rpm);
  const pp = at(car.engine.peak_power_rpm);
  return {
    points: curve,
    redline: car.engine.redline,
    peakTorque: { rpm: pt[0], nm: pt[1] },
    peakPower: { rpm: pp[0], kw: pp[2] },
    maxNm: Math.max(...curve.map(r => r[1])),
    maxKw: Math.max(...curve.map(r => r[2])),
    ceilMarker: ceilingMarker(car.engine.redline, ceil),
  };
}

/**
 * The curve at any rpm: torque and power interpolated linearly between the two stored points
 * either side, which is exactly the line the chart draws between them. Held to the curve's
 * own extent, so a pointer past either end reads that end.
 */
export function curveAt(points, rpm) {
  const first = points[0];
  const last = points[points.length - 1];
  if (rpm <= first[0]) return { rpm: first[0], nm: first[1], kw: first[2] };
  if (rpm >= last[0]) return { rpm: last[0], nm: last[1], kw: last[2] };
  const i = points.findIndex(p => p[0] >= rpm);
  const [r1, nm1, kw1] = points[i];
  if (r1 === rpm) return { rpm, nm: nm1, kw: kw1 };
  const [r0, nm0, kw0] = points[i - 1];
  const t = (rpm - r0) / (r1 - r0);
  return { rpm, nm: nm0 + t * (nm1 - nm0), kw: kw0 + t * (kw1 - kw0) };
}

/**
 * The hover readout at the pointer rpm: both values, and how much of the peak you are giving
 * up. Continuous, like every other chart's hover; the text rounds the way theirs does.
 */
export function readout(car, rpm) {
  const l = layout(car);
  const at = curveAt(l.points, rpm);
  return {
    ...at,
    nmPct: Math.round(at.nm / l.peakTorque.nm * 100),
    kwPct: Math.round(at.kw / l.peakPower.kw * 100),
  };
}

/**
 * The three tooltip lines: whole rpm, Nm and power (kW, or hp), as the other charts' readouts
 * show them. The percentage of peak is the same in either unit.
 */
export const readoutLines = (r, unit = 'kW') => [
  `${r.rpm.toFixed(0)} rpm`,
  `${r.nm.toFixed(0)} Nm    ${tr('{0}% of peak', r.nmPct)}`,
  `${powerIn(r.kw, unit).toFixed(0)} ${unit}    ${tr('{0}% of peak', r.kwPct)}`,
];

/**
 * The two peaks for the line under the car's name, in the power unit in force: the same
 * peaks the chart labels.
 */
export function peakFacts(car, unit = 'kW') {
  const l = layout(car);
  const power = powerIn(l.peakPower.kw, unit).toFixed(0);
  return {
    // one key per unit, so the translator sees the whole fact (powerIn reads any unit but hp as kW)
    power: unit === 'hp' ? tr('{0} hp at {1} rpm', power, l.peakPower.rpm)
      : tr('{0} kW at {1} rpm', power, l.peakPower.rpm),
    torque: tr('{0} Nm at {1} rpm', l.peakTorque.nm.toFixed(0), l.peakTorque.rpm),
  };
}

// The engine's words for the line under the name, by the game's own spelling (DT_Cars): small
// closed sets, each word a key of its own, read when the line is built.
const ENGINE_TYPES = new Map([['Inline3', () => tr('inline-3')], ['Inline4', () => tr('inline-4')],
  ['Inline5', () => tr('inline-5')], ['V4', () => tr('V4')], ['V6', () => tr('V6')],
  ['Boxer4', () => tr('boxer-4')]]);
// Natural has no word; the others say how English joins them on: 'space' (2.0 L inline-4 turbo)
// or 'comma' (1.8 L inline-4, supercharger and turbo)
const INDUCTIONS = new Map([['Natural', null], ['Turbo', { word: () => tr('turbo'), join: 'space' }],
  ['Volumetric&Turbo', { word: () => tr('supercharger and turbo'), join: 'comma' }]]);
const PLACES = new Map([['front', () => tr('front-mounted')], ['mid', () => tr('mid-mounted')],
  ['rear', () => tr('rear-mounted')]]);

/**
 * The engine for the line under the name, from the car's `engine.layout` ({ type, displacementCc,
 * induction, position }): "2.4 L V6, mid-mounted". A type or an induction it has no words for is
 * shown as the game spells it (an induction after a comma); a place it does not know, or no
 * displacement, is left out. Nothing known gives an empty string.
 */
export function engineText(layout) {
  const { type, displacementCc: cc, induction, position } = layout ?? {};
  const size = Number.isFinite(cc) && cc > 0 ? `${(cc / 1000).toFixed(1)} L` : '';
  const kind = type ? (ENGINE_TYPES.get(type)?.() ?? type) : '';
  const head = [size, kind].filter(Boolean).join(' ');
  let air = null;
  if (induction && INDUCTIONS.has(induction)) {
    const known = INDUCTIONS.get(induction);
    air = known && { word: known.word(), join: known.join };
  } else if (induction) air = { word: induction, join: 'comma' };
  const place = PLACES.get(position)?.() ?? '';
  // The patterns that join the words, one key per shape the line can take. Here, as in the Final
  // drive caption (rowsSentence in finalDrive.js), a key's values are other translations: the
  // words above, from closed sets, so each language orders and joins them its own way. The keys
  // have no words of their own, and test/i18n.test.js lists where each is used.
  if (head) {
    if (!air) return place ? tr('{0}, {1}', head, place) : head;
    if (air.join === 'space') {
      return place ? tr('{0} {1}, {2}', head, air.word, place) : tr('{0} {1}', head, air.word);
    }
    return place ? tr('{0}, {1}, {2}', head, air.word, place) : tr('{0}, {1}', head, air.word);
  }
  if (!air) return place;
  return place ? tr('{0}, {1}', air.word, place) : air.word;
}

export { tipPlacement };

// The unit switch sits in the panel's padding above the chart, so the plot keeps its own margins.
export const PLOT = Object.freeze({ L: 64, R: 1030, T: 46, B: 292, W: 1100, H: 340 });

/**
 * `pointer` is where the readout was asked for, `{ y, gap }` in viewBox units (gap: how far to keep
 * the box from it, see tipPlacement). Without one the box parks in the top-left corner.
 */
export function render(svg, car, hoverRpm = null, ceil = car.engine.redline, unit = 'kW',
  pointer = null) {
  clear(svg);
  svg.setAttribute('viewBox', `0 0 ${PLOT.W} ${PLOT.H}`);
  const l = layout(car, ceil);
  const { L, R, T, B } = PLOT;
  // the curve is drawn whole, so the axis runs to its end even past the rev limit
  const rpmMax = rpmAxisMax(car);
  const nmMax = Math.ceil(l.maxNm / 70) * 70;
  const kwMax = Math.ceil(l.maxKw / 70) * 70;
  const xs = r => L + (r / rpmMax) * (R - L);
  const yt = v => B - (v / nmMax) * (B - T);
  const yp = v => B - (v / kwMax) * (B - T);

  for (let v = 0; v <= nmMax; v += 70) {
    el(svg, 'line', { x1: L, x2: R, y1: yt(v), y2: yt(v),
                      stroke: C.muted, 'stroke-opacity': 0.18 });
    text(svg, L - 9, yt(v) + 3.5, v, 'axis', { 'text-anchor': 'end' });
  }
  for (const tick of powerTicks(kwMax, unit)) {
    text(svg, R + 9, yp(tick.kw) + 3.5, tick.value, 'axis', { fill: C.accentText });
  }
  for (let r = 0; r <= rpmMax; r += 1000) {
    text(svg, xs(r), B + 18, r / 1000 + 'k', 'axis', { 'text-anchor': 'middle' });
  }

  el(svg, 'line', { x1: xs(l.redline), x2: xs(l.redline), y1: T, y2: B,
                    stroke: C.fg, 'stroke-opacity': 0.5, 'stroke-width': 1.2,
                    'stroke-dasharray': '4 4' });
  const limitAt = revLimitLabel(xs(l.redline), T, B, Boolean(l.ceilMarker));
  const limitLabel = text(svg, limitAt.x, limitAt.y, tr('rev limit'), 'lbl',
                          { 'text-anchor': limitAt.anchor });
  if (l.ceilMarker) drawCeilingMarker(svg, xs(l.ceilMarker.rpm), T, B);

  let dt = '', dp = '';
  l.points.forEach(([r, nm, kw], i) => {
    dt += (i ? 'L' : 'M') + xs(r).toFixed(1) + ' ' + yt(nm).toFixed(1);
    dp += (i ? 'L' : 'M') + xs(r).toFixed(1) + ' ' + yp(kw).toFixed(1);
  });
  el(svg, 'path', { d: dp, fill: 'none', stroke: C.accent, 'stroke-width': 2.1 });
  el(svg, 'path', { d: dt, fill: 'none', stroke: C.data, 'stroke-width': 2.4 });

  const mark = (x, y, label, colour, textColour) => {
    el(svg, 'circle', { cx: x, cy: y, r: 4.6, fill: colour, stroke: C.halo,
                        'stroke-width': 1.7 });
    return text(svg, x, y - 12, label, 'val',
                { 'text-anchor': 'middle', fill: textColour, 'font-weight': '600' });
  };
  const peakLabels = [
    mark(xs(l.peakTorque.rpm), yt(l.peakTorque.nm),
         `${l.peakTorque.nm.toFixed(0)} Nm  ·  ${l.peakTorque.rpm} rpm`, C.data, C.data),
    mark(xs(l.peakPower.rpm), yp(l.peakPower.kw),
         peakPowerLabel(l.peakPower, unit), C.accent, C.accentText),
  ];
  // measured once drawn: a peak label over the rev limit label moves the latter down
  if (!l.ceilMarker && peakLabels.some(p => boxesOverlap(p.getBBox(), limitLabel.getBBox(), 4))) {
    const moved = revLimitLabel(xs(l.redline), T, B, false, true);
    limitLabel.setAttribute('x', moved.x);
    limitLabel.setAttribute('y', moved.y);
    limitLabel.setAttribute('text-anchor', moved.anchor);
  }

  text(svg, L - 9, T - 16, 'Nm', 'lbl', { 'text-anchor': 'end', fill: C.data });
  text(svg, R + 9, T - 16, unit, 'lbl', { fill: C.accentText });
  text(svg, (L + R) / 2, B + 42, tr('engine speed — rpm'), 'lbl',
       { 'text-anchor': 'middle' });

  if (hoverRpm !== null) {
    const r = readout(car, hoverRpm);
    el(svg, 'line', { x1: xs(r.rpm), x2: xs(r.rpm), y1: T, y2: B, stroke: C.ink,
                      'stroke-opacity': 0.6, 'stroke-width': 1.2,
                      'stroke-dasharray': '3 3' });
    el(svg, 'circle', { cx: xs(r.rpm), cy: yt(r.nm), r: 4.4, fill: C.data,
                        stroke: C.halo, 'stroke-width': 1.6 });
    el(svg, 'circle', { cx: xs(r.rpm), cy: yp(r.kw), r: 4.4, fill: C.accent,
                        stroke: C.halo, 'stroke-width': 1.6 });
    // Follows the pointer: a box parked in a corner is off screen on a phone zoomed in on
    // another part of the curve. Without a pointer it parks top-left, the one corner no
    // car's curve reaches (checked against every curve in data/ when it was the only place).
    const lines = readoutLines(r, unit);
    const at = pointer
      ? tipPlacement(xs(r.rpm), Math.max(T, Math.min(B, pointer.y)), tipWidth(lines),
        lines.length * 15 + 13, pointer.gap)
      : { x: L + 16, y: T + 6 };
    tip(svg, at.x, at.y, lines);
  }

  // rpm under the cursor, for the caller to feed back in as hoverRpm
  return { xToRpm: x => Math.max(0, Math.min(rpmMax, (x - L) / (R - L) * rpmMax)),
           plot: { L, R, T, B } };
}
