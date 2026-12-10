"""The pieces every generated page shares: the theme script and toggle, and the analytics
guard. One copy here; the page templates (export_car_data, drivetrain_page, changelog) take
them from this module.
"""

# The site's theme key. js/theme.js in acr-car-lab writes the same one.
THEME_KEY = 'acr-car-lab-theme'

# The site's language key, and the languages that have a file in lang/ (English is the source and
# has none). js/i18n.js holds the same key and LANGS; test/i18n.test.js checks that they agree.
LANG_KEY = 'acr-car-lab-lang'
LANG_FILES = ('es', 'ja')

# Runs before the stylesheet, on the line after the theme script: works out the language the way
# js/i18n.js pickLang does (the address's ?lang=, the stored choice, each browser language by its
# part before the '-', the first one the site has; otherwise English) and, when it is not English,
# sets <html lang data-lang>. app.css then keeps the body hidden until js/i18n.js has translated
# the page and set data-lang-ready. English leaves the page untouched. Blocked storage is skipped.
LANG_HEAD = (
    "<script>(function(){try{var k=['" + "','".join(('en',) + LANG_FILES) + "'],"
    "d=document.documentElement,c=[new URLSearchParams(location.search).get('lang')],"
    "n=navigator.languages||[navigator.language],i,l;"
    "try{c.push(localStorage.getItem('" + LANG_KEY + "'))}catch(e){}"
    "for(i=0;i<n.length;i++)c.push(n[i]);"
    "for(i=0;i<c.length;i++){l=String(c[i]||'').split('-')[0].trim().toLowerCase();"
    "if(k.indexOf(l)>=0){if(l!=='en'){d.lang=l;d.setAttribute('data-lang',l)}return}}"
    "}catch(e){}})()</script>")

# Runs before the stylesheet so a stored light/dark choice is on <html> by first paint.
# With nothing stored the page follows the OS through CSS alone, so there is no else.
# The function wrapper keeps `t` off window. Every page that carries it carries LANG_HEAD on the
# next line.
THEME_HEAD = (
    '<meta name="color-scheme" content="light dark">\n'
    f"<script>(function(){{try{{var t=localStorage.getItem('{THEME_KEY}');"
    "if(t==='dark'||t==='light')document.documentElement.dataset.theme=t}catch(e){}})()"
    '</script>\n' + LANG_HEAD)

# The label names the theme a click switches to; app.css shows the right one. Each label
# carries its icon inside its own span, so the same CSS swaps both at first paint. The
# icons draw in currentColor and are hidden from assistive tech: the button's aria-label
# already says what a click does.
_ICON = ('<svg class="icon {name}" viewBox="0 0 12 12" width="12" height="12" '
         'aria-hidden="true" focusable="false" fill="none" stroke="currentColor" '
         'stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">{shape}</svg>')
MOON = _ICON.format(name='moon', shape='<path d="M10.2 7.6A4.6 4.6 0 0 1 4.4 1.8'
                                       'a4.6 4.6 0 1 0 5.8 5.8z"/>')
SUN = _ICON.format(name='sun', shape='<circle cx="6" cy="6" r="2.2"/>'
                                     '<path d="M6 .9v1.2M6 9.9v1.2M.9 6h1.2M9.9 6h1.2'
                                     'M2.4 2.4l.85.85M8.75 8.75l.85.85M2.4 9.6l.85-.85'
                                     'M8.75 3.25l.85-.85"/>')
THEME_BUTTON = (f'<button class="theme" type="button"><span class="to-dark">{MOON}Dark</span>'
                f'<span class="to-light">{SUN}Light</span></button>')


# GoatCounter on the live site only. The preview (fredmayor88/acr-car-lab-preview) serves the same
# pages at /acr-car-lab-preview/: there the page gets noindex instead, so its visits never reach
# the live site's counts and it is never indexed as a copy. test/preview.test.js runs this script.
ANALYTICS = ("<script>(function(){var d=document,e;if(location.pathname.indexOf('/acr-car-lab-preview/')===0){e=d.createElement('meta');e.name='robots';e.content='noindex'}else{e=d.createElement('script');e.async=true;e.src='//gc.zgo.at/count.js';e.dataset.goatcounter='https://acr-car-lab.goatcounter.com/count'}d.head.appendChild(e)})()</script>")
