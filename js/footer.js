// Footer copy. Pure: the page wiring in app.js puts it on the page.

import { tr } from './i18n.js';

/** The source of the numbers, from data/index.json. Missing parts are left out. */
export function dataLine(index) {
  const version = index?.game_version;
  const date = index?.generated;
  return `Read from the ACR ${version ? version + ' ' : ''}game files.`
    + (date ? ` Generated ${date}.` : '');
}

const REV_LIMIT_NOTES = Object.freeze({
  game: 'Read from the game files.',
  measured: 'Measured in game with telemetry.',
  estimated: 'Estimated from the game files, not yet measured.',
  'measured-stale': 'Measured on an earlier game version.',
});

/**
 * The note under the rev limit input, from the data's `engine.redline_source`. A source this
 * page does not know gets only the editing line rather than a claim it cannot back.
 */
export function revLimitNote(source) {
  const lead = REV_LIMIT_NOTES[source];
  return (lead ? lead + ' ' : '') + 'If your limiter differs, edit it here.';
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten'];

/**
 * The rolling radius factor's note. The cars it was fitted on come from data/index.json `fit`
 * (written by the exporter from calibration.json), so the count never goes stale; an index
 * without it leaves the list out rather than guess.
 */
export function factorNote(index) {
  const cars = index?.fit?.cars;
  const on = Array.isArray(cars) && cars.length
    ? ` on ${NUMBER_WORDS[cars.length] ?? cars.length} car${cars.length === 1 ? '' : 's'} `
      + `(${cars.join(', ')})`
    : '';
  return 'A loaded tyre rolls on a smaller radius than the stored one. This factor was fitted '
    + `against measured in-game top speeds${on}, and is applied to every car and surface. `
    + 'Edit it and every chart redraws.';
}

/** Opens the footer line on every page, and the header's line. One sentence, one key: the words
 *  between <a> and </a> become the link (parts() splits it). The channel by its id, which
 *  survives a handle rename. */
export const PROMO = Object.freeze({
  text: tr('If this tool helps you, <a>subscribing to my YouTube channel</a> helps me a lot.'),
  href: 'https://www.youtube.com/channel/UCW7Z1cTgb_oHxie7mMS-EnQ',
});

/** The car's own changelog, on a line of its own above the footer: what changed in this car's
 *  data from one game release to the next. Relative to the gears page, <slug>/gears/. */
export const CHANGELOG = Object.freeze({
  link: name => `${name} changelog`,
  after: ': what changed in this car’s data with each game release.',
  href: '../changelog/',
});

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
