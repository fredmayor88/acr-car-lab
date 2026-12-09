// The channel line at the top right of every page, before the theme button. The words and the
// link are footer.js's PROMO, the same as the footer's line. Added at load (theme.js, which every
// page loads, calls showHeadPromo), so the generated pages hold no copy of it.

import { parts } from './i18n.js';
import { PROMO } from './footer.js';
import { track } from './tracking.js';

/** The line: PROMO's sentence with its link, which counts click-youtube-top (the footer's counts
 *  click-youtube). `count` is the event counter. -> <p class="headpromo"> */
export function buildHeadPromo(doc, count = track) {
  const p = doc.createElement('p');
  p.className = 'headpromo';
  const [before, linked = '', after = ''] = parts(PROMO.text);
  const a = doc.createElement('a');
  a.href = PROMO.href;
  a.textContent = linked;
  a.addEventListener('click', () => count('click-youtube-top'));
  p.append(before, a, after);
  return p;
}

/** Puts the line directly before the theme button of the first brand row, once. A page with no
 *  brand row or no theme button gets nothing. -> the line, or null */
export function showHeadPromo(doc, count = track) {
  const row = doc?.querySelector?.('.brandrow');
  const button = row?.querySelector('.theme');
  if (!button) return null;
  const held = row.querySelector('.headpromo');
  if (held) return held;
  const p = buildHeadPromo(doc, count);
  button.before(p);
  return p;
}
