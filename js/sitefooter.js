// <site-footer>: the line that closes every page (the channel, issues, the site changelog), and the
// language switcher at its right end. Pages hold only the tag; the copy lives in footer.js, so it
// is changed in one place. Rendered without a shadow root, so app.css styles it like the rest of
// the page.

import { LANGS, lang, parts, setLang, tr } from './i18n.js';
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

/** A language's flag, 20 x 14 px, from its `flag` in LANGS. Decoration: the button is named. */
export const flagSvg = flag => `<svg class="flag" viewBox="${flag.viewBox}" width="20" height="14" `
  + `preserveAspectRatio="none" aria-hidden="true" focusable="false">${flag.shapes}</svg>`;

/**
 * The switcher: one button per language in LANGS, a flag named by the language's own name. The
 * language in force (`current`) is pressed; a click on another one calls `choose` with its code
 * (setLang: store and reload), a click on the one in force does nothing. -> <div class="langs">
 */
export function buildLangSwitcher(doc, current = lang, choose = setLang) {
  const group = doc.createElement('div');
  group.className = 'langs';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', tr('Language'));
  for (const { code, name, flag } of LANGS) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', name);
    b.setAttribute('lang', code); // the name is read in its own language
    b.setAttribute('title', name);
    b.setAttribute('aria-pressed', String(code === current));
    b.innerHTML = flagSvg(flag);
    b.addEventListener('click', () => {
      if (code !== current) choose(code);
    });
    group.append(b);
  }
  return group;
}

if (globalThis.customElements && !customElements.get('site-footer')) {
  customElements.define('site-footer', class extends HTMLElement {
    connectedCallback() {
      if (this.firstChild) return;
      const p = document.createElement('p');
      p.className = 'promo';
      const [before, linked = '', after = ''] = parts(PROMO.text);
      p.append(before, link(PROMO.href, linked, 'click-youtube'), after,
        ISSUES.before, link(ISSUES.href, ISSUES.link, 'click-issues'));
      // no link to the changelog from the changelog itself
      if (location.pathname !== CHANGELOG_URL.pathname) {
        p.append(SITE_CHANGELOG.before,
          link(CHANGELOG_URL.href, SITE_CHANGELOG.link, 'click-site-changelog'));
      }
      this.append(p, buildLangSwitcher(document));
    }
  });
}
