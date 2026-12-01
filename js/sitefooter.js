// <site-footer>: the line that closes every page (the channel, issues, the site changelog).
// Pages hold only the tag; the copy lives in footer.js, so it is changed in one place.
// Rendered without a shadow root, so app.css styles it like the rest of the page.

import { ISSUES, PROMO, SITE_CHANGELOG } from './footer.js';
import { track } from './tracking.js';

/** The site changelog, from this module's own place in the site, whatever the page's depth. */
const CHANGELOG_URL = new URL('../changelog/', import.meta.url);

function link(href, text, event) {
  const a = document.createElement('a');
  a.href = href;
  a.textContent = text;
  a.addEventListener('click', () => track(event));
  return a;
}

if (globalThis.customElements && !customElements.get('site-footer')) {
  customElements.define('site-footer', class extends HTMLElement {
    connectedCallback() {
      if (this.firstChild) return;
      const p = document.createElement('p');
      p.className = 'promo';
      p.append(PROMO.before, link(PROMO.href, PROMO.link, 'click-youtube'), PROMO.after,
        ISSUES.before, link(ISSUES.href, ISSUES.link, 'click-issues'));
      // no link to the changelog from the changelog itself
      if (location.pathname !== CHANGELOG_URL.pathname) {
        p.append(SITE_CHANGELOG.before,
          link(CHANGELOG_URL.href, SITE_CHANGELOG.link, 'click-site-changelog'));
      }
      this.append(p);
    }
  });
}
