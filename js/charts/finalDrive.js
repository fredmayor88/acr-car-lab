// Chart 2 — every selectable final drive, against the shortest one.
// Clicking a row is the main reason this beats the static PNG.
//
// Two things this module must not get wrong:
//
// 1. A combination's overall ratio is NOT `combo.below`. The primary in force is either
//    the combo's own (the Stratos, where picking one REPLACES the gear set's) or the gear
//    set's (every other car with a final-drive selector, whose `primaries` list is empty).
//    `overallRatio` resolves that; nothing here multiplies a primary on top of it.
//
// 2. Because the gear set supplies the primary on those cars, the sort key depends on the
//    selected gear set. So the sort lives inside `layout` and the sorted list is never
//    cached across calls.
//
// Row order is display order; `row.index` is the combo's index in `finalDriveCombos`,
// which is what `state.fd` and the URL hash mean. They are not the same number.

import { averagedBelow, ceilingOf, circumference, finalDriveCombos, hasRatioSettings, kmh,
  matchingRow, overallRatio, primaryIndex, ratioSteps, selectedRow } from '../gearing.js';
import { gameText, sentences, tr } from '../i18n.js';
import { C, charUnits, el, text, clear } from '../svg.js';

const NBSP = '\u00a0';

/**
 * Cars with an empty `primaries` list have no primary of their own to show.
 * Exported so the control bar's final-drive dropdown labels rows the same way.
 */
export const comboLabel = combo =>
  combo.primary ? `${combo.primary.name}  ·  ${combo.option.name}` : combo.option.name;

/**
 * A final-drive setting's name as the game writes it in the language in force (gameText; the data
 * has the English). An adjustment that moves two settings together is named 'A + B': each is the
 * game's.
 */
export const adjustmentName = name => String(name).split(' + ').map(n => gameText('setting', n)).join(' + ');

/** A dropdown option: the game's spelling, then the decimal it works out to. */
export const stepLabel = step => `${step.name} · ${step.value.toFixed(3)}`;

/**
 * The combined Final drive select. A primary x option pair (the Stratos) is two ratios, so its
 * decimal is what they make together: the ratio the chart sorts its rows on.
 */
export const selectLabel = combo => combo.primary
  ? `${comboLabel(combo)} · ${(combo.primary.value * combo.below).toFixed(3)}`
  : stepLabel(combo.option);

/** The ratio settings' short names: the control bar's labels, and the caption's words. Each is
 *  read in the language in force when it is read (a getter). */
export const RATIO_LABELS = Object.freeze({
  get cdr() { return tr('Centre diff'); },
  get ctf() { return tr('Centre to front'); },
  get ctr() { return tr('Centre to rear'); },
  get dfr() { return tr('Front diff'); },
  get drr() { return tr('Rear diff'); },
});

// The same names inside a sentence, where English writes them in lower case: keys of their own,
// so no translation is ever lower-cased.
const RATIO_WORDS = Object.freeze({
  get cdr() { return tr('centre diff'); },
  get ctf() { return tr('centre to front'); },
  get ctr() { return tr('centre to rear'); },
  get dfr() { return tr('front diff'); },
  get drr() { return tr('rear diff'); },
});

/** 'a', 'a and b', 'a, b and c': the joining words are keys, the list's items their values. */
const and = words => (words.length < 2 ? words.join('')
  : tr('{0} and {1}', words.slice(0, -1).reduce((all, w) => tr('{0}, {1}', all, w)), words[words.length - 1]));

/**
 * What a row is on a car with ratio settings: the `rows` settings moved together, every other
 * setting held where it is. Named with its value, because a held setting moves every row's
 * km/h without moving the highlight, and nothing else on the chart says why.
 *
 * Which settings a car moves and holds is data, so the sentence cannot be one key per car. Like
 * the engine's line (engineText in powerTorque.js), its values are other translations: the
 * settings' names, from the closed set RATIO_WORDS, and the lists they make (`and`). Each shape
 * of the sentence is a key of its own.
 */
function rowsSentence(car, state) {
  const fd = car.final_drive;
  // a setting with no short name is named by the game's own name, in lower case
  const word = s => RATIO_WORDS[s.key] ?? s.adjustment.toLowerCase();
  const moved = fd.settings.filter(s => fd.rows.includes(s.key));
  const steps = ratioSteps(fd, state.ratios);
  const held = and(fd.settings.filter(s => !fd.rows.includes(s.key))
    .map(s => `${word(s)} ${steps[s.key].name}`));
  if (moved.length > 1) {
    const what = and(moved.map(word));
    return held ? tr('Rows are {0} on the same ratio, with {1} as selected.', what, held)
      : tr('Rows are {0} on the same ratio.', what);
  }
  const what = word(moved[0]);
  return held ? tr('Rows are {0} ratios, with {1} as selected.', what, held)
    : tr('Rows are {0} ratios.', what);
}

/**
 * A gear set's name inside a sentence. 'Gear set' is the game's label and stays English in every
 * language; English writes it in lower case inside a sentence, so the name the exporter makes
 * from the set's place is a key of its own ('gear set {0}'). A label the data spells any other
 * way is shown as the data has it.
 */
export const setInSentence = (sets, i) =>
  sets[i].label === `Gear set ${i + 1}` ? tr('gear set {0}', i + 1) : sets[i].label;

/** The section caption: which gear set and rpm the km/h column is read at. */
export function caption(car, state) {
  const ceil = ceilingOf(car, state);
  const set = setInSentence(car.gear_sets, state.set);
  return sentences(
    hasRatioSettings(car) && state.ratios ? rowsSentence(car, state) : tr('Every selectable combination.'),
    tr('100% is the shortest.'),
    ceil === car.engine.redline ? tr('Speed is top gear of {0} at the rev limit.', set)
      : tr('Speed is top gear of {0} at the {1} rpm rev ceiling.', set, ceil),
    tr('Click a row to use that final drive.'),
    // front and rear apart: say what the extra row is (see `layout`)
    hasRatioSettings(car) && state.ratios && selectedRow(car, state) < 0
      ? tr('The highlighted row is your current front and rear ratios.') : '');
}

/**
 * The final drive of a car with ratio settings, expanded into the game's setting names: the
 * right-hand side of the note below. The drivetrain pages show the same expression
 * (formula_expression in tools/car-lab/drivetrain_page.py); '' for every other car.
 */
export function formulaExpression(car) {
  if (!hasRatioSettings(car)) return '';
  const fd = car.final_drive;
  const f = fd.formula;
  const name = key => adjustmentName(fd.settings.find(s => s.key === key).adjustment);
  // a chain's settings by game name, then its fixed ratio where it is not 1; '1' when empty
  const product = (keys, fixed) => [...keys.map(name),
    ...(Math.abs(fixed - 1) < 1e-9 ? [] : [fixed.toFixed(3)])].join(' × ') || '1';
  const pre = product(f.pre, f.fixed_pre);
  // no-break spaces either side of the ÷, so a wrapped note never starts a line with ÷ 2
  const axles = `(${product(f.front, f.fixed_front)} + ${product(f.rear, f.fixed_rear)})${NBSP}÷${NBSP}2`;
  return `${pre === '1' ? '' : `${pre} × `}${axles}`;
}

/**
 * The line under the caption on a car with ratio settings: how they make the final drive.
 * Built from the data's formula, so it names exactly the settings the car publishes.
 */
export function formulaNote(car) {
  if (!hasRatioSettings(car)) return '';
  const f = car.final_drive.formula;
  // fixed_front/fixed_rear are otherwise unexplained numbers dropped into the expression
  // (2.778, 2.786 on the Xsara): say what they are and why they're not on the setup screen.
  return !f.front.length && !f.rear.length
    ? tr('Final drive = {0} ({1} front, {2} rear: fixed in the game files, not on the setup screen)',
      formulaExpression(car), f.fixed_front.toFixed(3), f.fixed_rear.toFixed(3))
    : tr('Final drive = {0}', formulaExpression(car));
}

/**
 * The line under the caption for a car with an adjustable final drive but no ratio settings:
 * which in-game parameter (and, on the Stratos, primary) the one Final drive select moves.
 * Mirrors `_final_drive_lines`/`_primary_fact` in tools/car-lab/drivetrain_page.py,
 * combined into the single select this page offers. '' for a car with ratio settings
 * (`formulaNote` covers it) or no Final drive select at all.
 */
export function adjustmentNote(car) {
  const fd = car.final_drive;
  if (!fd || hasRatioSettings(car)) return '';
  const rest = Math.abs(fd.rest - 1) < 1e-9 ? '' : ` × ${fd.rest.toFixed(3)}`;
  // the game's own setting names, as the player finds them in the game in the language in force
  const primary = fd.primaries.length ? `${gameText('setting', 'Primary Gear')} × ` : '';
  return tr('Final drive = {0}', `${primary}${adjustmentName(fd.adjustment)}${rest}`);
}

/** Only on a car with no centre differential, and only while its row settings disagree. */
export function axleWarning(car, state) {
  if (!hasRatioSettings(car) || car.final_drive.formula.centre_differential !== false) return '';
  return matchingRow(car.final_drive, state.ratios) < 0
    ? tr('No centre differential: different front and rear ratios make the axles fight and the car hard to control.')
    : '';
}

/** The bar's readout on an averaged-axle car: below the gearbox, primary not included. */
export const finalDriveReadout = (car, state) =>
  tr('final drive {0}', averagedBelow(car.final_drive, state.ratios).toFixed(2));

/**
 * The readout where a Primary Gear is selectable (the 206 WRC): the final drive, then the same
 * with the primary in. Rows that differ only by primary share a final drive, so the first
 * number alone does not move between them.
 */
export function fullReadout(car, state) {
  const fd = car.final_drive;
  const primary = fd.primaries[primaryIndex(car, state)];
  const base = finalDriveReadout(car, state);
  // two facts joined by ·, each a key of its own
  return primary
    ? `${base} · ${tr('with primary gear {0}', (primary.value * averagedBelow(fd, state.ratios)).toFixed(2))}`
    : base;
}

/** Each ratio setting's game name (in the language in force) and spelling, in the car's order. */
export const ratioLines = (car, state) => {
  const steps = ratioSteps(car.final_drive, state.ratios);
  return car.final_drive.settings.map(s => `${adjustmentName(s.adjustment)}: ${steps[s.key].name}`);
};

export function layout(car, state) {
  if (!car.final_drive) return { adjustable: false, rows: [] };

  const circ = circumference(car.tyres[state.surface].free_radius, state.k);
  // One stated gear set keeps the speed something a real configuration produces.
  const top = Math.min(...car.gear_sets[state.set].gears.map(g => g.value));
  // an averaged-axle car: each row holds every other setting as selected, and the highlighted
  // row is the one the settings sit on (none when they sit on none)
  const averaged = hasRatioSettings(car) && state.ratios;
  const selected = averaged ? selectedRow(car, state) : state.fd;

  const rows = finalDriveCombos(car.final_drive, averaged ? state.ratios : null)
    .map((combo, index) => ({
      index,
      primary: combo.primary,
      option: combo.option,
      label: comboLabel(combo),
      value: overallRatio(car, state.set, combo),
      selected: index === selected,
    }));
  // Front and rear ratios that differ sit on no row (every row sets them equal), so the
  // settings get a row of their own: index -1, because no combo index means it.
  if (averaged && selected < 0) {
    const primary = car.final_drive.primaries[primaryIndex(car, state)] ?? null;
    rows.push({
      index: -1,
      custom: true,
      primary,
      option: null,
      label: primary ? `${primary.name}  ·  ${tr('current settings')}` : tr('Current settings'),
      value: overallRatio(car, state.set, { primary }, state.ratios),
      selected: true,
    });
  }
  rows.sort((a, b) => b.value - a.value); // shortest gearing first — largest ratio

  // the selected row says so, with the final drive the bar reads out: a setting the rows hold
  // (the 206's centre diff) moves that number and nothing else the eye catches
  const note = averaged ? `${tr('selected')} · ${fullReadout(car, state)}` : '';
  const shortest = rows[0].value;
  for (const r of rows) {
    r.note = r.selected ? note : '';
    r.pct = shortest / r.value * 100;
    r.kmh = kmh(ceilingOf(car, state), top * r.value, circ);
  }
  return { adjustable: true, rows };
}

export function render(svg, car, state, onPick) {
  clear(svg);
  const l = layout(car, state);
  if (!l.adjustable) return;

  const rows = l.rows;
  // The selected row's note follows its km/h, so a car that has one keeps room for it: the
  // longest bar reaches 95% of the way to R, and the readout (22 characters of % and km/h,
  // then the note, at 6.4 a character) has to end inside the 1086 the row is wide.
  const L = 196, T = 16, step = 26.6;
  const noteLength = Math.max(...rows.map(r => charUnits(r.note)));
  const R = noteLength
    ? Math.min(930, L + (1086 - 12 - 6.4 * (22 + noteLength) - L) / 0.95) : 930;
  const maxPct = Math.max(...rows.map(r => r.pct));
  const xs = v => L + ((v - 97) / (maxPct * 1.06 - 97)) * (R - L);
  const bottom = T + rows.length * step;
  svg.setAttribute('viewBox', `0 0 1100 ${bottom + 30}`);

  for (let v = 100; v <= maxPct + 6; v += 10) {
    el(svg, 'line', { x1: xs(v), x2: xs(v), y1: T, y2: bottom,
                      stroke: C.muted, 'stroke-opacity': 0.16 });
    text(svg, xs(v), bottom + 17, v + '%', 'axis', { 'text-anchor': 'middle' });
  }
  el(svg, 'line', { x1: xs(100), x2: xs(100), y1: T, y2: bottom,
                    stroke: C.muted, 'stroke-opacity': 0.75, 'stroke-width': 1.3 });

  rows.forEach((r, i) => {
    const y = T + i * step + step / 2;
    // Paint order, and it matters: the selected row's tint goes down first so the marks
    // sit on it, then the marks, then the click target LAST so nothing paints over it.
    // SVG gives a click to the topmost painted element, and these are siblings with no
    // listener of their own — with the target underneath, clicking the row label or the
    // km/h readout (the two most natural targets) hit a text node and the event was lost.
    if (r.selected) {
      el(svg, 'rect', { x: 6, y: y - 12, width: 1080, height: 24, rx: 2,
                        fill: C.accent, 'fill-opacity': 0.07 });
    }
    el(svg, 'line', { x1: xs(100), x2: xs(r.pct), y1: y, y2: y, stroke: C.muted,
                      'stroke-opacity': 0.42, 'stroke-width': 1.3 });
    el(svg, 'circle', { cx: xs(r.pct), cy: y, r: r.selected ? 6.4 : 5,
                        fill: r.selected ? C.accent : C.data, stroke: C.halo,
                        'stroke-width': 1.6 });
    text(svg, L - 12, y + 3.6, r.label, 'val',
         { 'text-anchor': 'end', 'fill-opacity': r.selected ? 1 : 0.72 });
    text(svg, xs(r.pct) + 12, y + 3.6,
         `${r.pct.toFixed(0).padStart(3)}%     ${r.kmh.toFixed(0)} km/h`
           + (r.note ? `     ${r.note}` : ''), 'val',
         { 'fill-opacity': r.selected ? 1 : 0.72 });
    // the current-settings row is already what is selected: nothing to pick
    if (r.custom) return;
    // `fill: transparent` is still a painted fill, so `visiblePainted` hit-testing finds
    // it; `pointer-events: all` says so outright rather than relying on that reading.
    const hit = el(svg, 'rect', { x: 6, y: y - 12, width: 1080, height: 24, rx: 2,
                                  fill: 'transparent', 'pointer-events': 'all',
                                  class: 'hit' });
    hit.addEventListener('click', () => onPick(r.index));
  });
}
