"""The skill's speed runs (calibration.json) against this site's exported data.

The rolling-radius fit lives in acr-setup-engineer's calibration.json and is computed from
the gearing stored with each run; the gearing the site draws is in data/. These must agree.
"""
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import skill_path  # noqa: E402,F401  the skill's game-file readers
import calibration as C  # noqa: E402


class TheExportUsesTheFit(unittest.TestCase):
    def test_the_constant_is_the_fit(self):
        import export_car_data
        self.assertEqual(export_car_data.LOADED_RADIUS_FACTOR, C.fit_factor(C.load_calibration()))


SITE_DATA = os.path.join(HERE, '..', '..', '..', 'data')   # this site's own data


@unittest.skipUnless(os.path.isdir(SITE_DATA), 'no data/ in this checkout')
class SpeedRunsMatchTheExportedGearing(unittest.TestCase):
    """The fit is computed from the gearing stored with each run. If a game patch changed a
    gear, a primary, the fixed ratio or a tyre, the stored runs would keep fitting the old car
    while the site drew the new one, so every stored run is checked against the exported data
    (this site's data/, what export_car_data.py last wrote)."""

    def test_every_run_matches_its_car_in_the_exported_data(self):
        import json
        for run in C.load_calibration()['speed_runs']:
            with self.subTest(car=run['car'], set=run['gear_set']):
                with open(os.path.join(SITE_DATA, run['car'] + '.json'), encoding='utf-8') as fh:
                    car = json.load(fh)
                sets = {s['label']: s for s in car['gear_sets']}
                self.assertIn(run['gear_set'], sets)
                gear_set = sets[run['gear_set']]
                self.assertEqual(run['gears'], [g['name'] for g in gear_set['gears']])
                fd = car['final_drive']
                self.assertIsNotNone(fd, 'every speed run is on a car with a final drive option')
                # the run's primary is the set's own, or a selectable one that replaces it
                selectable = [p['name'] for p in fd['primaries']]
                self.assertIn(run['primary'], [gear_set['primary']['name']] + selectable)
                self.assertEqual(run['free_radius'], car['tyres']['Tarmac_Dry']['free_radius'])
                if 'settings' not in run:
                    self.assertIn(run['option'], [o['name'] for o in fd['options']])
                    self.assertAlmostEqual(run['rest'], fd['rest'], places=9)
                    continue
                self.check_settings_run(run, fd)

    def check_settings_run(self, run, fd):
        """A run that stores its settings: every ratio setting is one the car publishes, with a
        step of that spelling; the chain slots it did not set agree with the published fixed
        ratios; and the published formula gives the ratio the fit used. The published *stock* of
        a setting the run set is not compared: it never enters the run (see
        test_every_settings_run_stores_the_chain_in_the_game_files)."""
        from gearing import CHAIN_SLOTS, ratio
        import export_car_data as E
        by_name = {st['adjustment']: st for st in fd['settings']}
        self.assertEqual({n for n in run['settings'] if n != 'Primary Gear'}, set(by_name))
        values = {}
        for name, spelling in run['settings'].items():
            if name == 'Primary Gear':
                self.assertIn(spelling, [p['name'] for p in fd['primaries']])
                continue
            published = by_name[name]
            self.assertIn(spelling, [st['name'] for st in published['steps']])
            values[published['key']] = ratio(spelling)
        taken = {CHAIN_SLOTS[n] for n in by_name}
        for field, slots in (('fixed_pre', [0]), ('fixed_front', [1, 3]),
                             ('fixed_rear', [2, 4])):
            want = 1.0
            for i in slots:
                if i not in taken:
                    want *= ratio(run['chain'][i])
            self.assertAlmostEqual(fd['formula'][field], want, places=12)
        self.assertAlmostEqual(E.averaged_below(fd['formula'], values), C.run_below(run),
                               places=12)
