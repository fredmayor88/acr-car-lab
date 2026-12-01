"""Puts acr-setup-engineer's game-file readers on the import path.

The site builds its own pages and data, but how a car is read from the game files lives in
the skill: make_gearing_chart, gearing, calibration and game_version (tools/gearing-charts),
acrpkg and extract_car_catalog (tools/car-catalog), extract_torque_curves (tools/torque-curves),
and the car templates. Builds run where both repos are checked out side by side, as
build_setups_data.py already assumes. Nothing in the skill is written.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
# the site's own checkout: tools/car-lab -> the repo root
SITE_ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
SKILL = os.path.abspath(os.path.join(SITE_ROOT, '..', 'acr-setup-engineer'))

if not os.path.isdir(os.path.join(SKILL, 'tools', 'gearing-charts')):
    raise SystemExit(f'no acr-setup-engineer checkout at {SKILL}: the game-file readers live there')

for sub in ('torque-curves', 'car-catalog', 'gearing-charts'):
    path = os.path.join(SKILL, 'tools', sub)
    if path not in sys.path:
        sys.path.insert(0, path)
# the site's own modules first, ahead of anything of the same name in the skill
if HERE in sys.path:
    sys.path.remove(HERE)
sys.path.insert(0, HERE)
