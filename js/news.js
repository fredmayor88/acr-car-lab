// The one-time bar that tells visitors about the Setups tab. It sits above the page's header
// on every page that is not a Setups page, and stays until the visitor closes it, follows its
// link or opens a Setups page. Runs itself when imported in a browser (like theme.js) and does
// nothing where there is no document.

import { tr } from './i18n.js';
import { track } from './tracking.js';

export const NEWS = {
  text: tr('New: every car now has a Setups tab. See the suspension in 3D, edit your setups and replay a drive.'),
  link: tr('Open Setups'),
  close: tr('Close'),
};

export const SEEN_KEY = 'acr-car-lab-news-setups';
export const SEEN = 'seen';
/** The Setups page's own keys: a browser holding one has used the Setups tab already. */
export const SETUPS_KEYS = ['acr-car-lab-companion', 'acr-car-lab-pushhelp', 'acr-car-lab-setlist'];

/** The site's root as a path, found from this module's own place (js/ -> ../). */
const ROOT = () => new URL('../', import.meta.url).pathname;

/**
 * What kind of page `pathname` is, from its place under the site's `root` (so a first folder
 * such as /acr-car-lab-preview/ does not shift anything): 'home', 'site' (the site's
 * changelog), 'car' (gears, changelog or drivetrain of one car), 'setups' or 'other'.
 */
export function pageKind(pathname, root = '/') {
  const rel = pathname.startsWith(root) ? pathname.slice(root.length) : pathname.replace(/^\/+/, '');
  const parts = rel.split('/').filter(Boolean);
  if (parts[parts.length - 1] === 'index.html') parts.pop();
  if (parts.length === 0) return 'home';
  if (parts.length === 1) return parts[0] === 'changelog' ? 'site' : 'other';
  if (parts.length === 2) {
    if (parts[1] === 'setups') return 'setups';
    if (['gears', 'changelog', 'drivetrain'].includes(parts[1])) return 'car';
  }
  return 'other';
}

/** The link's target: the car's Setups page on a car's page, otherwise none. */
export const setupsHref = (pathname, root = '/') => (pageKind(pathname, root) === 'car' ? '../setups/' : null);

/** False for a Setups page, whatever imported this module. */
export const isShownOn = (pathname, root = '/') => pageKind(pathname, root) !== 'setups';

/** True unless the bar was seen or the browser already used the Setups page. Never throws. */
export function shouldShow(storage) {
  try {
    if (storage.getItem(SEEN_KEY) === SEEN) return false;
    return !SETUPS_KEYS.some(k => storage.getItem(k) !== null);
  } catch {
    return true;
  }
}

/** The browser's localStorage, or null where reading it throws (blocked storage). */
export function browserStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** Remember that the visitor has been told. Blocked storage is not an error. */
export function markSeen(storage) {
  try {
    (storage ?? browserStorage()).setItem(SEEN_KEY, SEEN);
  } catch {
    // storage blocked: the bar is gone for this page view only
  }
}

/** The bar: text, then the link (when there is a target), then the close button. */
export function buildBar(doc, href, storage, count = track) {
  const bar = doc.createElement('aside');
  bar.className = 'news';
  bar.setAttribute('aria-label', tr('News'));
  const text = doc.createElement('span');
  text.className = 'newstext';
  text.textContent = NEWS.text;
  bar.append(text);
  const end = doc.createElement('span');
  end.className = 'newsend';
  if (href) {
    const a = doc.createElement('a');
    a.href = href;
    a.textContent = NEWS.link;
    a.addEventListener('click', () => { markSeen(storage); count('news-setups-open'); });
    end.append(a);
  }
  const x = doc.createElement('button');
  x.type = 'button';
  x.className = 'newsclose';
  x.setAttribute('aria-label', NEWS.close);
  x.textContent = '✕';
  x.addEventListener('click', () => {
    // focus inside the bar would drop to <body>: hand it to the page's first control
    const held = doc.activeElement && bar.contains?.(doc.activeElement);
    bar.remove();
    if (held) doc.querySelector('.wrap > header')?.querySelector('a[href], button')?.focus();
    markSeen(storage);
    count('news-setups-close');
  });
  end.append(x);
  bar.append(end);
  return bar;
}

/** Put the bar before the page's header, if this page and this browser should have it. */
export function showNews(doc = globalThis.document, loc = globalThis.location,
  storage = browserStorage(), root = ROOT(), count = track) {
  if (!isShownOn(loc.pathname, root)) return null;
  if (storage && !shouldShow(storage)) return null;
  const header = doc.querySelector('.wrap > header');
  if (!header) return null;
  const bar = buildBar(doc, setupsHref(loc.pathname, root), storage, count);
  header.before(bar);
  return bar;
}

if (globalThis.document && typeof globalThis.document.querySelector === 'function') showNews();
