// The two lines under the car's name on the Gearing page. No DOM of its own: subtitleLines takes
// the page's element maker (app.js's h), so the tests run it with a stand-in.
//
// Each line is facts joined by ' · ', and a line of facts is not a sentence: each fact is a key of
// its own ('{0} speed', 'rev limit {0} rpm'), with {0} where its figure goes, so a language can put
// the figure first or last. Where English needs two forms (1 gear set, 3 gear sets) there are two
// keys.

import { tr } from './i18n.js';
import { engineText, peakFacts } from './charts/powerTorque.js';

/**
 * The facts of the two lines, `[first, second]`, each a list of `{ key, text, value }`: `text` is
 * the fact in the language in force with {0} where `value`, the figure, goes; `key` names the fact
 * (app.js keeps the rev limit's and peak power's figures to repaint them). The first line: gears,
 * gear sets and rev limit. The second: the engine (when the data has its layout), the peaks in
 * `unit` and the steering lock (when the data has it).
 */
export function subtitleFacts(car, unit) {
  const counts = car.gear_sets.map(s => s.gears.length);
  const lo = Math.min(...counts);
  const hi = Math.max(...counts);
  const n = car.gear_sets.length;
  const peaks = peakFacts(car, unit);
  const engine = car.engine.layout ? engineText(car.engine.layout) : '';
  return [[
    { key: 'speed', text: tr('{0} speed'), value: lo === hi ? String(lo) : `${lo}–${hi}` },
    { key: 'sets', text: n === 1 ? tr('{0} gear set') : tr('{0} gear sets'), value: String(n) },
    { key: 'limit', text: tr('rev limit {0} rpm'), value: String(car.engine.redline) },
  ], [
    ...(engine ? [{ key: 'engine', text: tr('engine {0}'), value: engine }] : []),
    { key: 'power', text: tr('peak power {0}'), value: peaks.power },
    { key: 'torque', text: tr('peak torque {0}'), value: peaks.torque },
    ...(car.steering_lock
      ? [{ key: 'lock', text: tr('steering lock {0}'), value: `${car.steering_lock}°` }] : []),
  ]];
}

/** A fact's text split around its figure: [before, after]. */
export const aroundFigure = text => {
  const at = text.indexOf('{0}');
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 3)];
};

/** One line of facts as plain text, as the page shows it. */
export const subtitleText = facts =>
  facts.map(f => aroundFigure(f.text).join(f.value)).join(' · ');

/**
 * The two lines as elements, made with `h(tag, attrs, ...kids)`: each figure a span where its
 * fact's {0} is, the rev limit's with class sublimit. On the second line each fact is kept whole
 * (.nw), so a figure stays with its label when the line wraps on a phone; the first line is not.
 * -> { node, limit, power }: the rev limit's and peak power's spans, which app.js repaints when the
 * limit is edited or the unit switched.
 */
export function subtitleLines([first, second], h) {
  const spans = {};
  const fact = f => {
    const [before, after] = aroundFigure(f.text);
    spans[f.key] = h('span', f.key === 'limit' ? { class: 'sublimit' } : {}, f.value);
    return [before, spans[f.key], after].filter(kid => kid !== '');
  };
  const line = (facts, keepTogether) => facts.flatMap((f, i) => [...(i ? [' · '] : []),
    ...(keepTogether ? [h('span', { class: 'nw' }, ...fact(f))] : fact(f))]);
  // the lines first: fact() makes the spans as it goes, so they exist only once both are built
  const node = h('div', { class: 'subs' },
    h('p', { class: 'sub' }, ...line(first, false)),
    h('p', { class: 'sub' }, ...line(second, true)));
  return { node, limit: spans.limit, power: spans.power };
}
