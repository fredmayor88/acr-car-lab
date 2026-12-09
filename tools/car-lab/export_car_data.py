"""Build the ACR Car Lab site: one JSON document per car, and every generated page.

Where acr-setup-engineer's make_gearing_chart.py draws PNGs, this writes the same facts as data
and lets the browser do the arithmetic. The split matters for one reason: the site exposes an
editable rolling-radius factor, so the stored tyre figure has to be the free radius with no
factor baked into it.

The game-file readers stay in acr-setup-engineer (see skill_path.py); everything the site
publishes is written from here.

    python tools/car-lab/export_car_data.py --all      # read the game, write data and pages
    python tools/car-lab/export_car_data.py --pages    # pages only, from the data already here
    python tools/car-lab/export_car_data.py --engine-layout   # only engine.layout, in data/<slug>.json
"""

import argparse
import datetime
import html as _html
import json
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from skill_path import SITE_ROOT                                  # noqa: E402

import make_gearing_chart as M                                    # noqa: E402
from gearing import (CHAIN_SLOTS, LOADED_RADIUS_FACTOR, gear_set,  # noqa: E402
                     ratio, tyre_geometry)
from acrpkg import Package                                        # noqa: E402
from game_version import read_game_version                        # noqa: E402
import calibration as CAL                                         # noqa: E402
import drivetrain_page as DP                                      # noqa: E402
import changelog as CL                                            # noqa: E402
from extract_torque_curves import (CAR_MAP as CURVE_CARS,         # noqa: E402
                                   parse_rich_curve, summarise)
# The site's public base, the same constant the skill's car templates link to (their
# gearing_tool line). sitemap.xml is written against it, so it has to be where the site is served.
from extract_car_catalog import CAR_LAB_BASE as SITE              # noqa: E402

# Only the surfaces that resolve to a real tyre asset. MontecarloStudded is excluded:
# DA_PirelliTM00Studded does not exist under the name DT_Wheels gives it.
SURFACES = ('Tarmac_Dry', 'Tarmac_Wet', 'Gravel', 'Sweden', 'Montecarlo')

# Cars known to be unexportable for a reason that is not a regression, so a partial
# export is still a successful one. Empty today: the 206 WRC, once listed here for want of
# an engine curve, now exports on the Xsara WRC curve its car asset points at.
# Any car failing that is NOT listed here fails the run — see the end of main().
KNOWN_MISSING = set()

# LOADED_RADIUS_FACTOR is imported from gearing.py, the one copy. It is refitted from
# calibration.json (python calibration.py) and a test holds the two in step.


def _kw(torque_nm, rpm):
    """Engine power in kW from torque in Nm at a given engine speed."""
    return torque_nm * rpm / 9549


def build_car_json(slug, name, axle, gear_sets, engine_curve, final_drive, tyres,
                   fixed_final_drive=None, rev_limit=None):
    """One car's complete published record.

    `rev_limit` is `{'rpm', 'source', 'game_v4', 'curve_source', 'curve_from'}`: the resolved
    rev limit and where it came from (see calibration.resolve_rev_limit), the game's v4 value
    it was checked against, the vehicle folder the torque curve was read from, and — only when
    that curve belongs to another car — that car's `{'slug', 'name'}`. The rev limit is not
    the end of the curve: the curve is kept whole so the power chart can draw all of it.

    Every downstream number on the site is derived from this document, so anything the
    browser cannot recompute has to be in here.

    `gear_sets` is a list of `(gears, primary)`, where `primary` is that set's own
    `(spelling, value)`. The primary belongs to the gear set, not to the car: four cars
    ship a different primary in each set, so a single car-level primary is only true for
    set 1 and overstates the others by up to 26%. Speed therefore composes as
    `gear * set primary * rest * option`.

    `final_drive['primaries']` is a different thing and stays separate: it is the list of
    primaries the player can *select*, which only one car in the game has. When it is
    empty the primary is fixed at the gear set's own, and `gear_sets[i]['primary']` is
    also the default selection when it is not.

    `fixed_final_drive` covers the cars whose final drive cannot be adjusted, where
    `final_drive` is None and the combinations that would otherwise carry the ratio do
    not exist. It is the engine-to-wheel ratio below the gearbox *excluding* the primary,
    exactly like `final_drive['rest']`, because the primary now travels with the gear
    set — so speed is `rpm * circ * 0.06 / (gear * set primary * fixed)`. The two fields
    are mutually exclusive: when `final_drive` is present this is forced to None, because
    those combinations already carry the ratio and a second copy could drift out of step.
    """
    if final_drive is not None:
        fixed_final_drive = None
    curve = [[rpm, torque, _kw(torque, rpm)] for rpm, torque in engine_curve]
    peak_torque = max(curve, key=lambda r: r[1])
    peak_power = max(curve, key=lambda r: r[2])

    if rev_limit is None:
        raise ValueError(f'{slug}: a resolved rev limit is required')

    doc = {
        'slug': slug,
        'name': name,
        'axle': axle,
        'engine': {
            'redline': rev_limit['rpm'],
            'redline_source': rev_limit['source'],
            'game_v4': rev_limit.get('game_v4'),
            'peak_torque_rpm': peak_torque[0],
            'peak_power_rpm': peak_power[0],
            'curve_source': rev_limit.get('curve_source'),
            'curve_from': rev_limit.get('curve_from'),
            'curve': curve,
        },
        'gear_sets': [
            {'label': f'Gear set {i + 1}',
             'primary': {'name': primary[0], 'value': primary[1]},
             'gears': [{'name': n, 'value': v} for n, v in gears]}
            for i, (gears, primary) in enumerate(gear_sets)
        ],
        'final_drive': None,
        'fixed_final_drive': fixed_final_drive,
        'tyres': {key: {'asset': asset, 'free_radius': radius}
                  for key, (asset, radius) in tyres.items()},
        'defaults': {'loaded_radius_factor': LOADED_RADIUS_FACTOR},
        # lock-to-lock degrees from DA_<car> (calibration.steering_lock), None if unread
        'steering_lock': rev_limit.get('steering_lock'),
    }

    if final_drive is not None:
        doc['final_drive'] = {
            'adjustment': final_drive['adjustment'],
            'primaries': [{'name': n, 'value': v}
                          for n, v in final_drive['primaries']],
            'options': [{'name': n, 'value': v} for n, v in final_drive['options']],
            'stock_option': final_drive['stock_option'],
            'rest': final_drive['rest'],
        }
        # the averaged-axle cars only (see averaged_final_drive); every other car's
        # document keeps exactly the five fields above
        for field in ('settings', 'formula', 'rows'):
            if field in final_drive:
                doc['final_drive'][field] = final_drive[field]
    return doc


# Ruling R51, measured in game: on these cars the centre differential averages its two
# outputs, so the ratio below the gearbox is
#     fixed_pre * prod(pre) * (fixed_front * prod(front) + fixed_rear * prod(rear)) / 2
# and every ratio the setup screen offers on the chain is published as its own setting. The
# Audi has no centre differential and cannot be measured (it is undriveable with front and
# rear apart); the same formula is assumed. Not generalised to any other car.
AVERAGED_AXLE_CARS = frozenset({
    'lancia-delta-integrale-evoluzione-1992',
    'peugeot-206-wrc-1999',
    'subaru-impreza-555-s3-1993',
    'citroen-xsara-wrc-2003',
    'audi-quattro-gr4-1981',
})

# Of those, the cars with no centre differential: front and rear are geared together, and
# ratios set apart make the axles fight. Fred's ruling for the Audi (R51); its template has no
# centre adjustment of any kind.
NO_CENTRE_DIFFERENTIAL = frozenset({'audi-quattro-gr4-1981'})

# Short, stable URL-hash keys for the ratio settings. Never rename one: links carry them.
SETTING_KEYS = {
    'Center Differential Ratio': 'cdr',
    'Center Ratio to Front': 'ctf',
    'Center Ratio to Rear': 'ctr',
    'Differential Ratio Front': 'dfr',
    'Differential Ratio Rear': 'drr',
}


def template_ratio_settings(text):
    """[(adjustment, [step spellings])] for every drivetrain-chain ratio a car template makes
    selectable, in the template's (setup screen) order. Primary Gear is not a chain ratio."""
    out = []
    for block in re.split(r'\n\s*- section: ', text)[1:]:
        name = re.search(r'adjustment: "([^"]+)"', block)
        steps = re.search(r'discrete_steps: "(.*)"', block)
        if name and name.group(1) in CHAIN_SLOTS and steps and steps.group(1).strip():
            out.append((name.group(1), [s.strip() for s in steps.group(1).split(',')]))
    return out


def averaged_final_drive(text, chain, primaries, centre_differential=True, measured=True):
    """The `final_drive` record of an averaged-axle car, from its template and the drivetrain
    chain in its DA_<car> asset (drivetrain_chain: centre diff, centre->front, centre->rear,
    front diff, rear diff).

    - `settings`: every selectable chain ratio in template order, `{key, adjustment, steps:
      [{name, value}], stock}`; `stock` is the spelling in the car's own chain.
    - `formula`: which setting keys sit before the split (`pre`), on the front path and on the
      rear path, and the product of the chain ratios on each part that are not selectable;
      `centre_differential` (False: the axles are locked together) and `measured` (False: the
      formula is assumed for this car, no speed run backs it).
    - `rows`: the setting keys a Final drive chart row sets together — both differentials
      where both are selectable, otherwise the centre differential. `options` are the steps
      those settings share by name, in the first one's order.
    - `adjustment`, `options`, `stock_option` and `rest` keep their meaning for every other
      car, with every other setting at stock: below = rest * option.
    """
    settings = []
    for adjustment, steps in template_ratio_settings(text):
        stock = chain[CHAIN_SLOTS[adjustment]]
        if stock not in steps:
            raise SystemExit(f'{adjustment}: the car ships with {stock}, which is not one of '
                             f'its steps')
        settings.append({'key': SETTING_KEYS[adjustment], 'adjustment': adjustment,
                         'steps': [{'name': s, 'value': ratio(s)} for s in steps],
                         'stock': stock})
    by_slot = {CHAIN_SLOTS[s['adjustment']]: s['key'] for s in settings}

    def part(slots):
        fixed = 1.0
        for i in slots:
            if i not in by_slot:
                fixed *= ratio(chain[i])
        return [by_slot[i] for i in slots if i in by_slot], fixed

    pre, fixed_pre = part([0])
    front, fixed_front = part([1, 3])
    rear, fixed_rear = part([2, 4])
    # The notes on the site name a path by its settings alone, so a fixed ratio sharing a path
    # with a setting would make them wrong while the numbers stayed right: fail instead.
    for name, keys, fixed in (('pre', pre, fixed_pre), ('front', front, fixed_front),
                              ('rear', rear, fixed_rear)):
        if keys and abs(fixed - 1.0) > 1e-12:
            raise SystemExit(f'the {name} path has settings {keys} and a fixed ratio {fixed}; '
                             f'the site notes cannot describe that yet')
    formula = {'pre': pre, 'front': front, 'rear': rear,
               'fixed_pre': fixed_pre, 'fixed_front': fixed_front, 'fixed_rear': fixed_rear,
               'centre_differential': centre_differential, 'measured': measured}

    keyed = {s['key']: s for s in settings}
    rows = ['dfr', 'drr'] if 'dfr' in keyed and 'drr' in keyed else ['cdr']
    if any(k not in keyed for k in rows):
        raise SystemExit(f'no selectable {rows} to build the final drive rows from')
    names = [{st['name'] for st in keyed[k]['steps']} for k in rows]
    shared = [st['name'] for st in keyed[rows[0]]['steps']
              if all(st['name'] in n for n in names)]
    stock_row = keyed[rows[0]]['stock']
    if any(keyed[k]['stock'] != stock_row for k in rows):
        raise SystemExit(f'the car ships with different {rows} ratios, so no row is stock')
    return {
        'adjustment': ' + '.join(keyed[k]['adjustment'] for k in rows),
        'primaries': [(p, ratio(p)) for p in primaries],
        'options': [(o, ratio(o)) for o in shared],
        'stock_option': stock_row,
        'rest': averaged_below(formula, {s['key']: ratio(s['stock']) for s in settings})
        / ratio(stock_row),
        'settings': settings,
        'formula': formula,
        'rows': rows,
    }


def averaged_below(formula, values):
    """below the gearbox from a `formula` record and `{key: ratio}` for its settings."""
    def prod(keys):
        out = 1.0
        for k in keys:
            out *= values[k]
        return out
    return (formula['fixed_pre'] * prod(formula['pre'])
            * (formula['fixed_front'] * prod(formula['front'])
               + formula['fixed_rear'] * prod(formula['rear'])) / 2)


from layout import ANALYTICS, LANG_FILES, THEME_BUTTON, THEME_HEAD, THEME_KEY  # noqa: E402,F401

# A car's gearing page lives at <slug>/gears/, leaving <slug>/ free for more pages about the
# same car. CAR_ROOT is the way back to the site root from there: every shared asset and the
# picker link go through it, so moving the page again is one change here.
CAR_PAGE_DIR = 'gears'
CAR_ROOT = '../../'
# What the site is, in the served HTML of every page that may be indexed. A car page's h1
# is the car, and the line app.js builds under it is the car's numbers, so without this
# nothing a crawler reads says what the site does.
TAGLINE = 'Gearing calculator for Assetto Corsa Rally'
# The picker leads to both of a car's pages, so its own h1 and title name both.
HOME_TAGLINE = 'Gearing and setups for Assetto Corsa Rally'
# The car's drivetrain notes: a static page beside gears/, built by drivetrain_page.py.
DRIVETRAIN_PAGE_DIR = 'drivetrain'
# <slug>/changelog/: what changed in the car's data between game releases, from the
# cumulative CHANGELOG_FILE at the site root (see changelog.py). Not in data/, where every
# .json is a car.
CHANGELOG_PAGE_DIR = CL.CHANGELOG_PAGE_DIR
CHANGELOG_FILE = 'car-changelogs.json'
# The drivetrain pages are generated and kept current, but not linked from anywhere on the site
# yet (and carry noindex). True puts back both links: the picker's "Drivetrain notes" section
# and the "Drivetrain notes" crumb on every gears page.
PUBLISH_DRIVETRAIN_LINKS = False
# A car page's header, left to right: the wordmark (a link home), a muted dot, the back link, any
# further crumbs after their own dot, then the theme toggle on the right. drivetrain_page.py
# writes the same row. The chevron is hidden from assistive tech, so the link's name is "All cars".
CRUMB_SEP = '<span class="sep" aria-hidden="true">·</span>'
BRAND_LINK = '<a class="brand" href="{root}">ACR <b>Car Lab</b></a>'
ALL_CARS_CRUMB = ('<a class="crumb" href="{root}"><span class="chev" aria-hidden="true">‹</span>'
                  'All cars</a>')
DRIVETRAIN_CRUMB = f'<a class="crumb" href="../{DRIVETRAIN_PAGE_DIR}/">Drivetrain notes</a>'

CAR_PAGE = """<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{theme_head}
<title>{name} gearing — Assetto Corsa Rally</title>
<meta name="description" content="Gearing calculator for the {name} in Assetto Corsa \
Rally: gear ratios, final drive and power, read from the game files.">
<link rel="canonical" href="./">
<link rel="stylesheet" href="{root}app.css">
<link rel="icon" href="{root}favicon.svg" type="image/svg+xml">
<link rel="icon" href="{root}favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="{root}apple-touch-icon.png">
{analytics}
</head>
<body>
<div class="wrap" id="app" data-car="{slug}">
  <header>
    <div class="brandrow">
      {brand_link}
      {sep}
      {all_cars}
      {drivetrain_crumb}{theme_button}
    </div>
    <h1>{name}</h1>
    <p class="sub">{tagline}</p>
{tabs}  </header>
  <p class="loading">Loading…</p>
</div>
<script type="module" src="{root}js/app.js"></script>
</body></html>
"""

# <slug>/ was the car page before it moved under gears/, and links to it are already out
# there. The script keeps the query and hash (the page state), so it runs before the refresh;
# the refresh only covers a browser with scripts off. No GoatCounter: the page it forwards to
# counts the visit.
REDIRECT_PAGE = """<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="color-scheme" content="light dark">
<title>{name} — ACR Car Lab</title>
<link rel="canonical" href="{page}/">
<script>location.replace('{page}/'+location.search+location.hash)</script>
<meta http-equiv="refresh" content="0; url={page}/">
</head>
<body>
<p><a href="{page}/">{name}</a></p>
</body></html>
"""

INDEX_PAGE = """<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{theme_head}
<title>{tagline} — ACR Car Lab</title>
<meta name="description" content="Gearing calculator and setup editor for Assetto Corsa \
Rally: gear ratios, power, suspension and a replay of your drive, read from the game files.">
<link rel="canonical" href="./">
<link rel="stylesheet" href="app.css">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="icon" href="favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
{analytics}
</head>
<body>
<div class="wrap">
  <header>
    <div class="brandrow">
      <span class="brand">ACR <b>Car Lab</b></span>
      {theme_button}
    </div>
    <h1>{tagline}</h1>
    <p class="sub">Gearing, power and setups, read from the game files.</p>
  </header>
  <ul class="carlist">
{items}
  </ul>
{drivetrain_section}  <div class="foot">
    <site-footer></site-footer>
  </div>
</div>
<script type="module" src="js/theme.js"></script>
<script type="module" src="js/sitefooter.js"></script>
<script type="module" src="js/news.js"></script>
</body></html>
"""


# The picker, then per car its gearing page and its Setups page, and nothing else: the
# forward at <slug>/ canonicals to gears/, and a drivetrain page is noindex. Crawlers ignore
# the order, so it is by slug, which is the order the site's own test reads the directories in.
# With a language besides English, each page is listed once per language (see render_sitemap) and
# {xhtml} declares the namespace of the alternates; with English alone it is empty.
SITEMAP = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"{xhtml}>
{urls}
</urlset>
"""
SITEMAP_XHTML = ' xmlns:xhtml="http://www.w3.org/1999/xhtml"'

DRIVETRAIN_SECTION = """  <section class="dtlist">
    <h2>Drivetrain notes</h2>
    <p class="cap">Per car: layout, the settings that change the gearing, how the final drive is worked out, and what was measured in game.</p>
    <ul class="carlist minor">
{drivetrain_items}
    </ul>
  </section>
"""


# A car with a Setups page (<slug>/setups/, with setups-data/<slug>.json) gets
# tabs under its gears page's header: Gearing (this page) and Setups. The setups page carries
# the same tabs with Setups current.
SETUPS_DIR = 'setups-data'
CAR_TABS = """    <nav class="tabs" aria-label="Pages of this car">
      <a href="./" aria-current="page">Gearing</a>
      <a href="../setups/">Setups</a>
    </nav>
"""


# <slug>/setups/: the Setups tab's page. Everything on it is drawn by js/setups/page.js from
# setups-data/<slug>.json and <slug>.game.json; the shell carries the title, the header and the
# same tabs with Setups current.
SETUPS_PAGE_DIR = 'setups'
SETUPS_PAGE = """<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{theme_head}
<title>{name} setups — Assetto Corsa Rally</title>
<meta name="description" content="Setups for the {name} in Assetto Corsa Rally: the running gear in 3D, ride height, toe in degrees, wheel rates, and every setup value checked against the game.">
<link rel="canonical" href="./">
<link rel="stylesheet" href="{root}app.css">
<link rel="icon" href="{root}favicon.svg" type="image/svg+xml">
<link rel="icon" href="{root}favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="{root}apple-touch-icon.png">
{analytics}
</head>
<body>
<div class="wrap wide">
  <header>
    <div class="brandrow">
      {brand_link}
      {sep}
      {all_cars}
      {theme_button}
    </div>
    <h1>{name}</h1>
    <div class="subs">
      <p class="sub">Setups for Assetto Corsa Rally</p>
      <p class="sub">This is an approximation of the game's physics, not the game itself.</p>
    </div>
    <nav class="tabs" aria-label="Pages of this car">
      <a href="../gears/">Gearing</a>
      <a href="./" aria-current="page">Setups</a>
    </nav>
  </header>
  <div id="setups" data-car="{slug}"><p class="loading">Loading…</p></div>
  <div class="foot">
    <site-footer></site-footer>
  </div>
</div>
<script type="module" src="{root}js/setups/page.js"></script>
</body></html>
"""


def render_setups_page(slug, name):
    """The generated shell of one car's Setups page."""
    return SETUPS_PAGE.format(slug=_html.escape(slug), name=_html.escape(name), root=CAR_ROOT,
                              analytics=ANALYTICS, theme_head=THEME_HEAD, theme_button=THEME_BUTTON,
                              brand_link=BRAND_LINK.format(root=CAR_ROOT), sep=CRUMB_SEP,
                              all_cars=ALL_CARS_CRUMB.format(root=CAR_ROOT))


def has_setups(out, slug):
    """Whether the site has a Setups page for this car: its setups data is in place."""
    return os.path.isfile(os.path.join(out, SETUPS_DIR, slug + '.json'))


def setups_slugs(out, cars):
    """The cars that have a Setups page: what the sitemap lists beside their gearing pages."""
    return {c['slug'] for c in cars if has_setups(out, c['slug'])}


def render_car_page(slug, name, publish_drivetrain=None, setups=False):
    """The generated shell for one car. Title and h1 are baked in so the page is
    indexable without running the app. `publish_drivetrain` (default
    PUBLISH_DRIVETRAIN_LINKS) adds the crumb to the car's drivetrain page; `setups` adds the
    Gearing and Setups tabs."""
    if publish_drivetrain is None:
        publish_drivetrain = PUBLISH_DRIVETRAIN_LINKS
    safe = _html.escape(name)
    crumb = (CRUMB_SEP + '\n      ' + DRIVETRAIN_CRUMB + '\n      '
             if publish_drivetrain else '')
    return CAR_PAGE.format(slug=_html.escape(slug), name=safe, root=CAR_ROOT,
                           tagline=TAGLINE, analytics=ANALYTICS,
                           theme_head=THEME_HEAD, theme_button=THEME_BUTTON,
                           brand_link=BRAND_LINK.format(root=CAR_ROOT), sep=CRUMB_SEP,
                           all_cars=ALL_CARS_CRUMB.format(root=CAR_ROOT),
                           drivetrain_crumb=crumb, tabs=CAR_TABS if setups else '')


def render_redirect_page(slug, name):
    """What stays at <slug>/index.html: a forward to <slug>/gears/, hash intact."""
    return REDIRECT_PAGE.format(name=_html.escape(name), page=CAR_PAGE_DIR)


def write_car_pages(out, slug, name):
    """The car page under <slug>/gears/, the forward at <slug>/ and, for a car with setups data,
    its Setups page under <slug>/setups/. Returns their paths."""
    pages = [((slug, CAR_PAGE_DIR, 'index.html'),
              render_car_page(slug, name, setups=has_setups(out, slug))),
             ((slug, 'index.html'), render_redirect_page(slug, name))]
    if has_setups(out, slug):
        pages.append(((slug, SETUPS_PAGE_DIR, 'index.html'), render_setups_page(slug, name)))
    for parts, html in pages:
        path = os.path.join(out, *parts)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(html)
    return ['/'.join(parts) for parts, _html_text in pages]


def render_drivetrain_page(doc, template_text, calibration, notes, game_version=None,
                           generated=None):
    """<slug>/drivetrain/index.html for one exported car document, with the site's shared head
    and theme toggle."""
    return DP.render_drivetrain_page(doc, template_text, calibration, notes, game_version,
                                     generated, theme_head=THEME_HEAD,
                                     theme_button=THEME_BUTTON, root=CAR_ROOT)


def write_drivetrain_page(out, doc, template_text, calibration, notes, game_version=None,
                          generated=None):
    """Write the drivetrain page under <slug>/drivetrain/. Returns its path."""
    parts = (doc['slug'], DRIVETRAIN_PAGE_DIR, 'index.html')
    path = os.path.join(out, *parts)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(render_drivetrain_page(doc, template_text, calibration, notes, game_version,
                                        generated))
    return '/'.join(parts)


def build_index_json(cars, generated=None, game_version=None, fit=None):
    """The car list the picker reads, sorted by display name.

    The build date and game version live here and nowhere else. Stamping the date into
    every car document made a no-op re-run on a later day a diff in every car file, which buries
    a real change.
    """
    doc = {'cars': sorted(({'slug': c['slug'], 'name': c['name']} for c in cars),
                          key=lambda c: c['name'])}
    if generated is not None:
        doc['generated'] = generated
    if game_version is not None:
        doc['game_version'] = game_version
    if fit is not None:
        # what the rolling factor was fitted on (drivetrain_page.fit_summary): the gears page
        # footer names it from here rather than typing it
        doc['fit'] = fit
    return doc


def site_game_version(paks, whole_site):
    """The game version the site's footer names, read from the install ('0.6').

    Only a whole-site export writes index.json, so only that needs it. It is read before
    any car, so a version that cannot be read fails the run before anything is written.
    """
    if not whole_site:
        return None
    with tempfile.TemporaryDirectory() as tmp:
        return read_game_version(paks, tmp)


def existing_index_facts(out):
    """(game_version, generated) from the site's current data/index.json, or (None, None).

    A single-car export neither reads the version from the paks nor writes index.json, so its
    drivetrain page names the version and date the rest of the site already shows."""
    try:
        with open(os.path.join(out, 'data', 'index.json'), encoding='utf-8') as fh:
            doc = json.load(fh)
    except (OSError, ValueError):
        return None, None
    return doc.get('game_version'), doc.get('generated')


def engine_layout(out, slug):
    """The engine's type, size, induction and place for the Gearing page: a copy of the `engine`
    of setups-data/<slug>.json (written by tools/build_setups_data.py from the game's car table and
    the car's body), or None for a car with no setups data or no engine in it."""
    try:
        with open(os.path.join(out, SETUPS_DIR, slug + '.json'), encoding='utf-8') as fh:
            engine = json.load(fh).get('engine')
    except OSError:
        return None
    return dict(engine) if engine else None


def with_engine_layout(doc, layout):
    """`doc` with engine.layout set to `layout` (the last key of the engine), or without the key
    when `layout` is None."""
    if layout:
        doc['engine']['layout'] = layout
    else:
        doc['engine'].pop('layout', None)
    return doc


def write_car_json(out, slug, doc):
    """data/<slug>.json, as every path here writes it."""
    with open(os.path.join(out, 'data', slug + '.json'), 'w',
              encoding='utf-8', newline='\n') as fh:
        json.dump(doc, fh, indent=1)
        fh.write('\n')


def apply_engine_layouts(out):
    """Only engine.layout, on each car file data/index.json lists, in place: no game install, and
    nothing else in the files or the site changes. Returns the number of cars."""
    with open(os.path.join(out, 'data', 'index.json'), encoding='utf-8') as fh:
        cars = json.load(fh)['cars']
    for car in cars:
        slug = car['slug']
        with open(os.path.join(out, 'data', slug + '.json'), encoding='utf-8') as fh:
            doc = json.load(fh)
        write_car_json(out, slug, with_engine_layout(doc, engine_layout(out, slug)))
    return len(cars)


def export_car(out, slug, record, calibration, notes, game_version, generated, template_text):
    """Write one car's data document, gears page, forward and drivetrain page from its
    car_record tuple. Returns (document, gear set count).

    The drivetrain page is rendered before anything is written. A car whose notes no longer fit
    its data (say a game patch dropped a gear a placeholder reads) then fails as a whole, as a
    SystemExit, exactly like a car whose game files could not be read: main() skips it, finishes
    the others, and fails the run at the end."""
    name, axle, sets, curve, fd, fixed_fd, tyres, engine = record
    # each set keeps its own primary — four cars ship a different one per set
    gears = [([(g, ratio(g)) for g in forward], (p, ratio(p))) for forward, p, _r in sets]
    doc = build_car_json(slug, name, axle, gears, curve, fd, tyres,
                         fixed_final_drive=fixed_fd, rev_limit=engine)
    with_engine_layout(doc, engine_layout(out, slug))
    try:
        page = render_drivetrain_page(doc, template_text, calibration, notes, game_version,
                                      generated)
    except Exception as e:                  # noqa: BLE001 - any failure building the prose
        raise SystemExit(f'drivetrain page failed: {type(e).__name__}: {e}') from e
    write_car_json(out, slug, doc)
    write_car_pages(out, slug, name)
    path = os.path.join(out, slug, DRIVETRAIN_PAGE_DIR, 'index.html')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(page)
    return doc, len(gears)


def render_index_page(cars, publish_drivetrain=None):
    """The picker. `publish_drivetrain` (default PUBLISH_DRIVETRAIN_LINKS) adds the list of
    drivetrain pages after the gearing list."""
    if publish_drivetrain is None:
        publish_drivetrain = PUBLISH_DRIVETRAIN_LINKS
    listed = build_index_json(cars)['cars']
    items = '\n'.join(
        f'    <li><a href="{_html.escape(c["slug"])}/{CAR_PAGE_DIR}/">'
        f'{_html.escape(c["name"])}</a></li>'
        for c in listed)
    drivetrain_items = '\n'.join(
        f'      <li><a href="{_html.escape(c["slug"])}/{DRIVETRAIN_PAGE_DIR}/">'
        f'{_html.escape(c["name"])}</a></li>'
        for c in listed)
    section = (DRIVETRAIN_SECTION.format(drivetrain_items=drivetrain_items)
               if publish_drivetrain else '')
    return INDEX_PAGE.format(items=items, drivetrain_section=section,
                             analytics=ANALYTICS,
                             tagline=HOME_TAGLINE, theme_head=THEME_HEAD,
                             theme_button=THEME_BUTTON)


def lang_address(page, code):
    """A page's address in one language: English at the plain address, any other with
    ?lang=<code>, which js/i18n.js reads (and then names as the page's canonical)."""
    return page if code == 'en' else f'{page}?lang={code}'


def render_sitemap(cars, setups=(), lang_files=LANG_FILES):
    """sitemap.xml: the picker, then every car's gearing page and, for the slugs in `setups`,
    its Setups page, as absolute URLs. A car added to the export is added here in the same
    run, so the two cannot drift.

    `lang_files` are the languages besides English (layout.LANG_FILES). With any, each page is
    listed once per language, English first, every block carrying the same alternates: one
    hreflang per language, then x-default at the plain address. With none, one line per page."""
    pages = [SITE]
    for slug in sorted(c['slug'] for c in cars):
        pages.append(f'{SITE}{slug}/{CAR_PAGE_DIR}/')
        if slug in setups:
            pages.append(f'{SITE}{slug}/{SETUPS_PAGE_DIR}/')
    if not lang_files:
        return SITEMAP.format(
            xhtml='',
            urls='\n'.join(f'  <url><loc>{_html.escape(u)}</loc></url>' for u in pages))
    langs = ('en',) + tuple(lang_files)
    blocks = []
    for page in pages:
        links = [(code, lang_address(page, code)) for code in langs] + [('x-default', page)]
        alternates = ''.join(
            f'    <xhtml:link rel="alternate" hreflang="{code}" href="{_html.escape(u)}"/>\n'
            for code, u in links)
        for code in langs:
            blocks.append(f'  <url>\n    <loc>{_html.escape(lang_address(page, code))}</loc>\n'
                          f'{alternates}  </url>')
    return SITEMAP.format(xhtml=SITEMAP_XHTML, urls='\n'.join(blocks))


def car_record(paks, slug, tmp):
    """Everything build_car_json needs for one car, read from the game files."""
    asset, wheel_key, car_asset = M.CARS[slug]
    text = open(os.path.join(M.TEMPLATES, slug + '.yaml'), encoding='utf-8').read()

    files = M.extract(paks, f'DA_{asset}_GearSet_', tmp)
    if not files:
        raise SystemExit(f'{slug}: no gear set assets')
    sets = [gear_set(f) for f in files]

    # The driven axle decides which branch of the drivetrain chain counts, and which
    # tyre row to read. Start from the template's declared drivetrain — the same
    # Front-if-FWD rule make_gearing_chart.render_car uses, so the site and the PNG
    # charts agree. Only if that axle's chain holds none of the adjustable ratios do
    # we probe the other one: a few cars adjust a ratio that sits on the far branch.
    drivetrain = re.search(r'^drivetrain: "([^"]+)"', text, re.MULTILINE)
    axle = 'Front' if drivetrain and drivetrain.group(1) == 'FWD' else 'Rear'

    def read(ax):
        primaries, candidates, _t, _p, _max = M.template_facts(slug, ax, require_curve=False)
        fd_value, spelled, chain = M.stock_final_drive(paks, car_asset, ax, tmp)
        return (primaries, fd_value, chain) + M.pick_ratio(candidates, chain, ax)

    primaries, fd_value, chain, name, options, stock = read(axle)
    if not options:
        other = 'Rear' if axle == 'Front' else 'Front'
        probe = read(other)
        if probe[4]:                    # the far branch is where the adjustment lives
            axle = other
            primaries, fd_value, chain, name, options, stock = probe
        # else: nothing is adjustable either way — keep the declared axle, so the
        # published axle and tyre stay truthful rather than reporting the last probe

    final_drive = None
    fixed_final_drive = None
    if not options:
        # Nothing below the gearbox is adjustable, so there are no combinations to carry
        # the ratio — publish it on its own or the site has no way to reach an absolute
        # km/h for this car. The primary is NOT folded in: it travels on each gear set
        # now, so folding it here would double-count it.
        fixed_final_drive = fd_value
    else:
        # the part of the chain that never moves: everything below the gearbox with the
        # adjustable ratio divided back out. Same quantity chart_final_drive computes,
        # and like fixed_final_drive it excludes the primary.
        rest = fd_value / ratio(stock)
        final_drive = {
            'adjustment': name,
            # Only genuinely selectable primaries. The old `or [stock_primary]` fallback
            # published set 1's primary as if it were the car's, which is the bug that
            # overstated the other gear sets. An empty list means "not selectable" and
            # the gear set's own primary stands.
            'primaries': [(p, ratio(p)) for p in primaries],
            'options': [(o, ratio(o)) for o in options],
            'stock_option': stock,
            'rest': rest,
        }
    if slug in AVERAGED_AXLE_CARS:
        # the axle and tyre row above stay as they were: every one of these reads Rear
        measured = any(r['car'] == slug for r in CAL.load_calibration()['speed_runs'])
        final_drive = averaged_final_drive(text, chain, primaries,
                                           centre_differential=slug not in NO_CENTRE_DIFFERENTIAL,
                                           measured=measured)
        fixed_final_drive = None

    tyres = {}
    for surface in SURFACES:
        try:
            tyre_name, _circ, _compound = M.tyre(paks, wheel_key, surface, axle, tmp)
        except SystemExit:
            continue                       # a car with no tyre for this surface
        hits = M.extract(paks, f'DA_{tyre_name}', tmp)
        # DA_<name> is a prefix, so it also catches longer siblings (…Studded). Pick the
        # same file M.tyre picks — soft compound first, then the bare asset.
        #
        # THIS MUST STAY IN LOCKSTEP WITH M.tyre's selection rule (make_gearing_chart.py,
        # the `soft`/`exact` lines in tyre()). The duplication is deliberate: M.tyre
        # returns a rolling circumference and the site needs the free radius, and
        # changing its return signature would break the PNG generator that depends on it.
        # If that rule ever changes there, change it here too or the site and the charts
        # will quietly quote different tyres.
        soft = [h for h in hits if os.path.basename(h) == f'DA_{tyre_name}_S.uasset']
        exact = [h for h in hits if os.path.basename(h) == f'DA_{tyre_name}.uasset']
        pkg = Package(open((soft or exact or hits)[0], 'rb').read())
        geo = tyre_geometry(pkg.export_bytes(0)[1])
        tyres[surface] = (tyre_name, round(geo[1], 6))

    # A car with no winter tyre is normal; a car with no tyre at all is not. Without this
    # floor a pak rename turns "DT_Wheels not found" — a batch-wide failure — into a full
    # set of documents with an empty tyres map and a clean exit.
    if not tyres:
        raise SystemExit(f'{slug}: no tyre resolved on any of {len(SURFACES)} surfaces')

    display = re.search(r'^car: "(.*)"', text, re.MULTILINE)
    display_name = display.group(1) if display else slug

    engine = engine_facts(paks, slug, car_asset, text, tmp)
    return (display_name, axle, sets, engine.pop('curve'), final_drive, fixed_final_drive,
            tyres, engine)


def template_curve(text):
    """(curve points, vehicle folder) from a template's engine_curve block, or ([], None)."""
    curve = [(int(r), float(v)) for r, v in re.findall(r'\[(\d+), ([\d.]+)\]', text)]
    source = re.search(r'source: "ACR game files - FC_(\w+?)_Torque"', text)
    return curve, (source.group(1) if source else None)


def curve_from(folder, own_slug):
    """{'slug', 'name'} of the car a borrowed curve belongs to; None when it is the car's own."""
    owner = CURVE_CARS.get(folder)
    if owner is None or owner[0] == own_slug:
        return None
    return {'slug': owner[0], 'name': owner[1]}


def engine_facts(paks, slug, car_asset, text, tmp):
    """The torque curve and the resolved rev limit, with where each came from.

    The curve comes from the template's engine_curve block. A car without one (the 206 WRC)
    has no FC_*_Torque asset of its own either: its DA_<car> asset points at another car's,
    so that curve is read from the game files with the torque-curve extractor's own parser.
    """
    blob = open(CAL.car_asset(paks, car_asset, tmp), 'rb').read()
    curve, folder = template_curve(text)
    if not curve:
        ref = CAL.torque_curve_ref(blob)
        if ref is None:
            raise SystemExit(f'{slug}: no engine curve in the template and no FC_*_Torque '
                             f'reference in DA_{car_asset}')
        folder, asset = ref
        want = asset + '.uasset'
        hits = [h for h in M.extract(paks, want, tmp) if os.path.basename(h) == want]
        keys = parse_rich_curve(open(hits[0], 'rb').read()) if hits else None
        if not keys:
            raise SystemExit(f'{slug}: could not read the borrowed curve {asset}')
        curve = [(r, float(v)) for r, v in summarise(keys)['points']]

    stages = CAL.rev_stages(blob)
    v4 = stages[-1] if stages else None
    rpm, source, warning = CAL.resolve_rev_limit(slug, v4, CAL.load_calibration(),
                                                 CAL.rev_limiter(blob))
    if warning:
        print(f'  !! {warning}')
    return {'curve': curve, 'rpm': rpm, 'source': source,
            'game_v4': int(round(v4)) if v4 is not None else None,
            'curve_source': folder, 'curve_from': curve_from(folder, slug),
            'steering_lock': CAL.steering_lock(blob)}


def prune(out, exported):
    """Delete the generated files of cars this run did not export.

    Step 7 of the build commits with `git add -A`, so a car that drops out — removed from
    CARS, or broken by a game patch — would otherwise leave a stale data/<slug>.json and
    an orphaned <slug>/index.html committed and reachable while being absent from the
    index. Only `data/*.json` and the matching pages — <slug>/gears/index.html,
    <slug>/drivetrain/index.html and the forward at <slug>/index.html — are considered, so nothing hand-written (app.css, js/,
    anything Task 4 adds) is ever in scope. A folder is removed only once it is empty.
    """
    removed = []
    data = os.path.join(out, 'data')
    for entry in sorted(os.listdir(data)):
        stem, ext = os.path.splitext(entry)
        if ext != '.json' or stem == 'index' or stem in exported:
            continue
        os.remove(os.path.join(data, entry))
        removed.append(f'data/{entry}')
        for parts in ((stem, CAR_PAGE_DIR, 'index.html'),
                      (stem, DRIVETRAIN_PAGE_DIR, 'index.html'),
                      (stem, CHANGELOG_PAGE_DIR, 'index.html'), (stem, 'index.html')):
            page = os.path.join(out, *parts)
            if os.path.isfile(page):
                os.remove(page)
                removed.append('/'.join(parts))
        for folder in ((stem, CAR_PAGE_DIR), (stem, DRIVETRAIN_PAGE_DIR),
                       (stem, CHANGELOG_PAGE_DIR), (stem,)):
            try:
                os.rmdir(os.path.join(out, *folder))
            except OSError:
                pass                   # missing, or not empty: something else lives there
    return removed


def write_pages(out):
    """Every generated page, from the data already in the site: no game install needed.

    For a change to how the pages look (a template here, the notes in drivetrain_notes.json),
    where the numbers stay as the last export left them. Reads data/index.json for the car list,
    the game version and the build date, each car's data/<slug>.json, the skill's car template
    and calibration.json, and car-changelogs.json; writes the pages only."""
    with open(os.path.join(out, 'data', 'index.json'), encoding='utf-8') as fh:
        index = json.load(fh)
    version, generated = index.get('game_version'), index.get('generated')
    cars = index['cars']
    calibration = CAL.load_calibration()
    notes = DP.load_notes()
    log = CL.load(os.path.join(out, CHANGELOG_FILE))
    for car in cars:
        slug = car['slug']
        with open(os.path.join(out, 'data', slug + '.json'), encoding='utf-8') as fh:
            doc = json.load(fh)
        with open(os.path.join(M.TEMPLATES, slug + '.yaml'), encoding='utf-8') as fh:
            template_text = fh.read()
        write_car_pages(out, slug, doc['name'])
        write_drivetrain_page(out, doc, template_text, calibration, notes, version, generated)
        CL.write_page(out, slug, CL.render_page(
            doc['name'], log.get(slug, []), DP.data_line(version, generated),
            theme_head=THEME_HEAD, theme_button=THEME_BUTTON))
    with open(os.path.join(out, 'index.html'), 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(render_index_page(cars))
    with open(os.path.join(out, 'sitemap.xml'), 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(render_sitemap(cars, setups_slugs(out, cars)))
    return len(cars)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--paks', default=M.DEFAULT_PAKS)
    ap.add_argument('--car', default='lancia-stratos')
    ap.add_argument('--all', action='store_true')
    ap.add_argument('--pages', action='store_true',
                    help='rebuild every page from the data already here, without the game')
    ap.add_argument('--engine-layout', action='store_true',
                    help="only copy each car's engine from setups-data/ into data/<slug>.json, "
                         'in place, without the game')
    ap.add_argument('--out', default=SITE_ROOT)
    args = ap.parse_args()

    out = os.path.abspath(args.out)
    if not os.path.isdir(out):
        raise SystemExit(f'no acr-car-lab checkout at {out}')
    if args.pages:
        print(f'{write_pages(out)} cars: pages rebuilt from data/')
        return
    if args.engine_layout:
        print(f'{apply_engine_layouts(out)} cars: engine layout copied from setups-data/')
        return
    os.makedirs(os.path.join(out, 'data'), exist_ok=True)

    game_version = site_game_version(args.paks, args.all)
    slugs = sorted(M.CARS) if args.all else [args.car]
    today = datetime.date.today().isoformat()
    # the drivetrain page's footer and rev-limit line name these; a single-car export keeps
    # what the site's index already says
    page_version, page_date = ((game_version, today) if args.all
                               else existing_index_facts(out))
    cars, failed, docs = [], [], {}
    # the changelog diffs each car against its document as the last export wrote it, so
    # those are read before anything is overwritten
    old_version = existing_index_facts(out)[0]
    old_docs = {}
    for slug in slugs:
        try:
            with open(os.path.join(out, 'data', slug + '.json'), encoding='utf-8') as fh:
                old_docs[slug] = json.load(fh)
        except (OSError, ValueError):
            pass
    calibration = CAL.load_calibration()
    notes = DP.load_notes()
    with tempfile.TemporaryDirectory() as tmp:
        for slug in slugs:
            # One unreadable car must not lose the others — the same policy
            # make_gearing_chart's --all uses. A car whose engine curve cannot be found
            # (neither in its template nor through its car asset) is simply absent from
            # the site rather than published with a missing power curve.
            try:
                record = car_record(args.paks, slug, tmp)
                with open(os.path.join(M.TEMPLATES, slug + '.yaml'), encoding='utf-8') as fh:
                    template_text = fh.read()
                doc, n_sets = export_car(out, slug, record, calibration, notes, page_version,
                                         page_date, template_text)
            except SystemExit as e:
                if not args.all:
                    raise SystemExit(f'{slug}: {e}') from e
                print(f'  !! {slug}: {e}')
                failed.append(f'{slug}: {e}')
                continue
            cars.append({'slug': slug, 'name': doc['name']})
            docs[slug] = doc
            print(f'{slug}: {n_sets} gear sets, {len(doc["tyres"])} surfaces, rev limit '
                  f'{doc["engine"]["redline"]} ({doc["engine"]["redline_source"]}), '
                  f'curve ends {doc["engine"]["curve"][-1][0]}')

    log_path = os.path.join(out, CHANGELOG_FILE)
    log = CL.load(log_path)
    if args.all:
        log = CL.update_changelog(log, old_docs, docs, game_version, today, old_version)
        CL.save(log_path, log)
    for slug, doc in docs.items():
        CL.write_page(out, slug, CL.render_page(
            doc['name'], log.get(slug, []), DP.data_line(page_version, page_date),
            theme_head=THEME_HEAD, theme_button=THEME_BUTTON))

    if args.all:
        pruned = prune(out, {c['slug'] for c in cars})
        with open(os.path.join(out, 'data', 'index.json'), 'w',
                  encoding='utf-8', newline='\n') as fh:
            json.dump(build_index_json(cars, today, game_version,
                                       DP.fit_summary(calibration, notes)), fh, indent=1)
            fh.write('\n')
        with open(os.path.join(out, 'index.html'), 'w',
                  encoding='utf-8', newline='\n') as fh:
            fh.write(render_index_page(cars))
        with open(os.path.join(out, 'sitemap.xml'), 'w',
                  encoding='utf-8', newline='\n') as fh:
            fh.write(render_sitemap(cars, setups_slugs(out, cars)))
        for p in pruned:
            print(f'  -- pruned {p}')
        for f in failed:
            print(f'  !! skipped {f}')
        print(f'{len(cars)}/{len(slugs)} cars exported, game version {game_version}')

        # A partial export must not look like a complete one. index.json and index.html
        # have just been rebuilt from the survivors, so a car that broke in a game patch
        # would otherwise vanish from the site with `make car-lab` still reporting
        # success. KNOWN_MISSING is for a documented, long-standing gap that would make
        # the target permanently red — anything else is a real regression and fails.
        unexpected = [f for f in failed if f.split(':')[0] not in KNOWN_MISSING]
        if unexpected:
            raise SystemExit('export incomplete: '
                             + '; '.join(unexpected))


if __name__ == '__main__':
    main()
