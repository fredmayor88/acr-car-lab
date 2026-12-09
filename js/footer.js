// Footer copy. No DOM of its own: the page wiring in app.js puts it on the page, and the changelog
// line is built with the element maker app.js hands it. The notes are built when they are asked
// for, so a test can put a language in force first (see test/i18n.test.js).

import { parts, sentences, tr } from './i18n.js';

/** The source of the numbers, from data/index.json. Missing parts are left out. */
export function dataLine(index) {
  const version = index?.game_version;
  const date = index?.generated;
  return sentences(version ? tr('Read from the ACR {0} game files.', version) : tr('Read from the ACR game files.'),
    date ? tr('Generated {0}.', date) : '');
}

// Each is called when the note is built, so the language in force is the one used.
const REV_LIMIT_NOTES = Object.freeze({
  game: () => tr('Read from the game files.'),
  measured: () => tr('Measured in game with telemetry.'),
  estimated: () => tr('Estimated from the game files, not yet measured.'),
  'measured-stale': () => tr('Measured on an earlier game version.'),
});

/**
 * The note under the rev limit input, from the data's `engine.redline_source`. A source this
 * page does not know gets only the editing line rather than a claim it cannot back.
 */
export function revLimitNote(source) {
  const lead = Object.hasOwn(REV_LIMIT_NOTES, source) ? REV_LIMIT_NOTES[source]() : '';
  return sentences(lead, tr('If your limiter differs, edit it here.'));
}

// How many cars, as a word: a small closed set, so each word is a key of its own, put into the
// sentence as a value. There is never a count of none (no cars leaves the list out).
const NUMBER_WORDS = [null, () => tr('one'), () => tr('two'), () => tr('three'), () => tr('four'),
  () => tr('five'), () => tr('six'), () => tr('seven'), () => tr('eight'), () => tr('nine'),
  () => tr('ten')];

/**
 * The rolling radius factor's note. The cars it was fitted on come from data/index.json `fit`
 * (written by the exporter from calibration.json), so the count never goes stale; an index
 * without it leaves the list out rather than guess. One car and several are two keys.
 */
export function factorNote(index) {
  const cars = index?.fit?.cars;
  if (!Array.isArray(cars) || !cars.length) {
    return tr('A loaded tyre rolls on a smaller radius than the stored one. This factor was fitted against measured in-game top speeds, and is applied to every car and surface. Edit it and every chart redraws.');
  }
  const count = NUMBER_WORDS[cars.length]?.() ?? cars.length;
  const names = cars.join(', ');
  return cars.length === 1
    ? tr('A loaded tyre rolls on a smaller radius than the stored one. This factor was fitted against measured in-game top speeds on {0} car ({1}), and is applied to every car and surface. Edit it and every chart redraws.', count, names)
    : tr('A loaded tyre rolls on a smaller radius than the stored one. This factor was fitted against measured in-game top speeds on {0} cars ({1}), and is applied to every car and surface. Edit it and every chart redraws.', count, names);
}

/** Opens the footer line on every page, and the header's line. One sentence, one key: the words
 *  between <a> and </a> become the link (parts() splits it). The channel by its id, which
 *  survives a handle rename. */
export const PROMO = Object.freeze({
  text: tr('If this tool helps you, <a>subscribing to my YouTube channel</a> helps me a lot.'),
  href: 'https://www.youtube.com/channel/UCW7Z1cTgb_oHxie7mMS-EnQ',
});

/** The car's own changelog, on a line of its own above the footer: what changed in this car's
 *  data from one game release to the next. One key with the linked words marked (parts() splits
 *  it), the car's name put in. Relative to the gears page, <slug>/gears/. */
export const CHANGELOG = Object.freeze({
  text: name => tr('<a>{0} changelog</a>: what changed in this car’s data with each game release.', name),
  href: '../changelog/',
});

/**
 * The car's changelog line above the site's footer, made with the page's element maker `h`
 * (app.js's; a stand-in in the tests): one sentence, its marked words (parts splits it around
 * them) the link to the changelog, with `onclick` on the link.
 */
export function changelogLine(name, h, onclick) {
  const [before, link = '', after = ''] = parts(CHANGELOG.text(name));
  return h('p', { class: 'carlog' }, before, h('a', { href: CHANGELOG.href, onclick }, link), after);
}

/** Ends the promo line, which is about the whole site: the site's own changelog, at /changelog/
 *  (sitefooter.js finds it from its own URL). Each car's own changes are CHANGELOG above. */
export const SITE_CHANGELOG = Object.freeze({
  before: ' · ',
  link: tr('Changelog'),
});

/** Closes the promo line: where to report a wrong number or ask for something. */
export const ISSUES = Object.freeze({
  before: ' · ',
  link: tr('Issues and feedback'),
  href: 'https://github.com/fredmayor88/acr-car-lab/issues',
});
