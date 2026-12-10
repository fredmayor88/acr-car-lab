// Chart 3 — where each gear tops out, one lane per gear set, every set drawn.
// Ported from chart_gear_ladder in make_gearing_chart.py, which is already the right
// answer for a car like the 306 Maxi with ten sets of differing gear counts.
//
// fdValue() takes an explicit setIndex (defaulting to the selected set) because every
// lane must use its OWN gear set's overall ratio, not the selected set's. Every gear set
// carries its own primary, and on four cars (Mini, Fiat 124, Fiat 131, Fulvia) that
// primary differs between sets, so folding in the selected set's ratio for every lane
// published speeds up to 26% wrong on the other lanes. Only the Stratos's selectable primary
// (final_drive.primaries non-empty) replaces every lane's primary uniformly — see
// overallRatio / effectivePrimary in js/gearing.js.

import { ceilingOf, circumference, finalDriveCombos, gearAtSpeed, gearTops, overallRatio, rpmAt, setName }
  from '../gearing.js';
import { tr } from '../i18n.js';
import { C, charUnits, el, text, tip, tipWidth, tipPlacement, clear } from '../svg.js';

/**
 * The overall ratio below the individual gear, for one gear set (default: the selected
 * one). Reused as-is by charts 4 and 5 (Tasks 9/10), which call fdValue(car, state) and
 * get the selected set's ratio. On an averaged-axle car the combo only supplies the primary;
 * below the gearbox comes from every ratio setting (`state.ratios`).
 */
export function fdValue(car, state, setIndex = state.set) {
  const combos = finalDriveCombos(car.final_drive);
  return overallRatio(car, setIndex, combos[state.fd] ?? combos[0] ?? null, state.ratios);
}

const circOf = (car, state) =>
  circumference(car.tyres[state.surface].free_radius, state.k);

export function layout(car, state) {
  const circ = circOf(car, state);
  const lanes = car.gear_sets.map((set, i) => ({
    label: tr('{0}   ({1}-speed)', setName(car.gear_sets, i), set.gears.length),
    tops: gearTops(set.gears, fdValue(car, state, i), circ, ceilingOf(car, state)),
    selected: i === state.set,
  }));
  const all = lanes.flatMap(l => l.tops);
  return { lanes, base: Math.min(...all), vmax: Math.max(...all) * 1.05 };
}

/** The x axis title: the rev limit, or the ceiling the tops are read at when it is lower. */
export function axisTitle(car, state) {
  const ceil = ceilingOf(car, state);
  return ceil === car.engine.redline
    ? tr('speed at the {0} rpm rev limit — km/h', ceil)
    : tr('speed at the {0} rpm rev ceiling — km/h', ceil);
}

/** A hovered speed, held inside its lane: a standing start up to that lane's top gear. */
export function clampSpeed(l, laneIndex, speed) {
  const tops = l.lanes[laneIndex].tops;
  return Math.min(Math.max(speed, 0), tops[tops.length - 1]);
}

/** Speed, gear, revs. One line. Uses the hovered lane's own ratio, not the selected set's. */
export function hoverLine(car, state, laneIndex, speed) {
  const l = layout(car, state);
  speed = clampSpeed(l, laneIndex, speed);
  const tops = l.lanes[laneIndex].tops;
  const gear = gearAtSpeed(tops, speed);
  const total = car.gear_sets[laneIndex].gears[gear].value * fdValue(car, state, laneIndex);
  const rpm = rpmAt(speed, total, circOf(car, state));
  // three facts joined by ·: only the gear has words, a key of its own
  return `${speed.toFixed(0)} km/h  ·  ${tr('gear {0}', gear + 1)}  ·  ${rpm.toFixed(0)} rpm`;
}

// viewBox geometry: plot left (the least: see plotLeft) and right edges, top of the first lane, lane height
const L = 214, R = 1020, T = 56, step = 62;

/**
 * Where the plot starts: at L, or further right when the longest lane name needs it (a gear set's
 * name is longer in some languages: 'Conjunto de cambios 10   (5 marchas)'). A name ends 22 before
 * the plot and keeps 16 free at the left; its width is estimated at 6.4 a character (charUnits).
 */
export const plotLeft = lanes =>
  Math.max(L, Math.ceil(Math.max(0, ...lanes.map(l => charUnits(l.label))) * 6.4 + 22 + 16));

/**
 * The tap target for lane i's name: the whole label column over the full height of the
 * lane, stopping short of the plot (which starts at `left`). The name itself is 11 viewBox units
 * tall, which a 400px-wide screen scales to about 5px, far too small for a finger.
 */
export const laneNameHit = (i, left = L) => ({ x: 0, y: T + i * step, width: left - 8, height: step });

const inside = (p, b) =>
  p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;

/**
 * The lane a click at p (viewBox units) picks, or null. A coarse pointer (a finger) picks
 * anywhere in the lane's name column, laneNameHit(i). A fine one (mouse, trackpad) picks
 * only on the name itself: nameBox(i) is that name's box, as the browser measures it.
 * `padRight` (viewBox units, coarse only) widens the column to the right: a touch readout is
 * never drawn for a gesture that starts that close to a name, since the tap's click may land
 * inside the column itself. `left` is where the plot starts (plotLeft; L when not given).
 * Clicks are read off the chart's <svg>, which is never redrawn, so a redraw between a
 * finger going down and its click cannot lose the tap.
 */
export function laneAtPoint(p, count, { coarse, nameBox, padRight = 0, left = L }) {
  const i = Math.floor((p.y - T) / step);
  if (!(i >= 0 && i < count)) return null;
  const hit = laneNameHit(i, left);
  const box = coarse ? { ...hit, width: hit.width + padRight } : nameBox?.(i);
  return box && inside(p, box) ? i : null;
}

export function render(svg, car, state, hover = null) {
  clear(svg);
  const l = layout(car, state);
  const left = plotLeft(l.lanes);
  const xs = v => left + (v / l.vmax) * (R - left);
  const bottom = T + l.lanes.length * step;
  svg.setAttribute('viewBox', `0 0 1100 ${bottom + 60}`);

  for (let p = 0; p <= Math.floor(l.vmax / l.base * 100); p += 50) {
    const v = p * l.base / 100;
    if (v > l.vmax) break;
    el(svg, 'line', { x1: xs(v), x2: xs(v), y1: T - 10, y2: bottom,
                      stroke: C.muted, 'stroke-opacity': 0.16 });
    text(svg, xs(v), T - 20, p + '%', 'axis', { 'text-anchor': 'middle' });
  }
  text(svg, (left + R) / 2, T - 38, tr('relative to the slowest gear'), 'lbl',
       { 'text-anchor': 'middle' });
  for (let v = 0; v <= l.vmax; v += 50) {
    text(svg, xs(v), bottom + 19, v, 'axis', { 'text-anchor': 'middle' });
  }

  l.lanes.forEach((lane, i) => {
    const y = T + i * step + step / 2;
    if (lane.selected) {
      el(svg, 'rect', { x: 16, y: y - 23, width: R - 6, height: 46, rx: 2,
                        fill: C.accent, 'fill-opacity': 0.06 });
    }
    // starts at a standing start, so first gear reads as a span like every other gear
    el(svg, 'line', { x1: xs(0), x2: xs(lane.tops[lane.tops.length - 1]), y1: y, y2: y,
                      stroke: C.muted, 'stroke-width': 1.3, 'stroke-opacity': 0.5 });
    lane.tops.forEach((v, gi) => {
      el(svg, 'circle', { cx: xs(v), cy: y, r: 9, fill: C.data, stroke: C.halo,
                          'stroke-width': 1.6 });
      text(svg, xs(v), y + 3.3, gi + 1, 'pip', { 'text-anchor': 'middle' });
      text(svg, xs(v), y - 15, v.toFixed(0), 'val', { 'text-anchor': 'middle' });
    });
    const name = text(svg, left - 22, y + 4, lane.label, 'rowlbl', {
      'text-anchor': 'end', fill: lane.selected ? C.accentText : C.fg,
      'font-weight': lane.selected ? '600' : '400',
    });
    name.setAttribute('class', 'rowlbl hit');
    if (lane.selected) {
      text(svg, left - 22, y + 19, tr('selected'), 'lbl',
           { 'text-anchor': 'end', fill: C.accentText });
    }
    // Invisible, and no listener of its own: the <svg> has it (see laneAtPoint). On a
    // coarse pointer app.css lets it take the pointer, so the name column reads as tappable.
    el(svg, 'rect', { ...laneNameHit(i, left), fill: 'transparent', class: 'lanehit' });
  });

  if (hover) {
    const { lane } = hover;
    const speed = clampSpeed(l, lane, hover.speed);
    const y = T + lane * step + step / 2;
    el(svg, 'line', { x1: xs(speed), x2: xs(speed), y1: T - 10, y2: bottom,
                      stroke: C.ink, 'stroke-width': 1.3, 'stroke-opacity': 0.7,
                      'stroke-dasharray': '3 3' });
    el(svg, 'circle', { cx: xs(speed), cy: y, r: 4.4, fill: C.ink, stroke: C.halo,
                        'stroke-width': 1.6 });
    const lines = [hoverLine(car, state, lane, speed)];
    const tops = l.lanes[lane].tops;
    // Follows the pointer when the caller says where it is (hover.y, hover.gap: see
    // tipPlacement), so a phone zoomed in on one lane still shows it. Without that it parks
    // after the lane's last dot, clamped, inside its own lane.
    const at = hover.gap != null
      ? tipPlacement(xs(speed), hover.y ?? y, tipWidth(lines), lines.length * 15 + 13, hover.gap)
      : { x: Math.min(xs(tops[tops.length - 1]) + 16, 1096 - tipWidth(lines)), y: y - 14 };
    tip(svg, at.x, at.y, lines);
  }

  text(svg, (left + R) / 2, bottom + 42, axisTitle(car, state), 'lbl',
       { 'text-anchor': 'middle' });
  return { laneAt: (p, how) => laneAtPoint(p, l.lanes.length, { ...how, left }),
           xToSpeed: x => Math.max(0, (x - left) / (R - left) * l.vmax),
           yToLane: y => Math.max(0, Math.min(l.lanes.length - 1,
                                              Math.floor((y - T) / step))) };
}
