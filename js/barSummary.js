// The one-line summary the control bar shows when it is collapsed on a narrow screen.
// Pure: no DOM. Each part is the label the matching select shows, so the line always reads
// the same as the controls it stands for.

import { tr } from './i18n.js';
import { SURFACES, ceilingOf, finalDriveCombos, hasRatioSettings, setName } from './gearing.js';
import { comboLabel, finalDriveReadout } from './charts/finalDrive.js';

/** Gear set `i` of `sets` with its number of gears: the Gear set menu's option and the bar's part. */
export const setLabel = (sets, i) => tr('{0}  ({1}-speed)', setName(sets, i), sets[i].gears.length);

/**
 * Surface, final drive, gear set, each tagged with which control it stands for. No final
 * drive part on a car without one.
 */
export function barSummaryParts(car, state) {
  const parts = [{ key: 'surface',
    text: SURFACES.find(s => s.key === state.surface)?.label ?? state.surface }];
  if (hasRatioSettings(car) && state.ratios) {
    // an averaged-axle car: the Primary Gear where it has one, then the final drive readout
    const combo = finalDriveCombos(car.final_drive)[state.fd];
    const readout = finalDriveReadout(car, state);
    parts.push({ key: 'fd', text: combo?.primary ? `${combo.primary.name}  ·  ${readout}` : readout });
  } else if (car.final_drive) {
    const combo = finalDriveCombos(car.final_drive)[state.fd];
    if (combo) parts.push({ key: 'fd', text: comboLabel(combo) });
  }
  parts.push({ key: 'set', text: setLabel(car.gear_sets, state.set) });
  const ceil = ceilingOf(car, state);
  if (ceil < car.engine.redline) parts.push({ key: 'ceil', text: tr('ceiling {0} rpm', ceil) });
  return parts;
}

/** Surface · final drive · gear set (· a lowered rev ceiling), as one line of text. */
export const barSummary = (car, state) =>
  barSummaryParts(car, state).map(p => p.text).join('  ·  ');
