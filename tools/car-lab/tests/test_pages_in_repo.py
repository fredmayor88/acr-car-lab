"""Every generated page in this repo is exactly what the build writes from the data here.

A hand edit to a generated page (the way the preview's pages once drifted from the exporter)
would be lost on the next export without anyone noticing. This fails instead: change the
template in tools/car-lab, then run `python tools/car-lab/export_car_data.py --pages`.
"""
import json
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import skill_path  # noqa: E402  the skill's game-file readers
import export_car_data as E  # noqa: E402

ROOT = skill_path.SITE_ROOT


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding='utf-8') as fh:
        return fh.read()


class PagesInRepo(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # build into a scratch copy of what the build reads, never into the repo itself
        cls.tmp = tempfile.mkdtemp()
        shutil.copytree(os.path.join(ROOT, 'data'), os.path.join(cls.tmp, 'data'))
        shutil.copytree(os.path.join(ROOT, E.SETUPS_DIR), os.path.join(cls.tmp, E.SETUPS_DIR))
        shutil.copy(os.path.join(ROOT, E.CHANGELOG_FILE), cls.tmp)
        E.write_pages(cls.tmp)
        with open(os.path.join(ROOT, 'data', 'index.json'), encoding='utf-8') as fh:
            cls.slugs = [c['slug'] for c in json.load(fh)['cars']]

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def same(self, *parts):
        with open(os.path.join(self.tmp, *parts), encoding='utf-8') as fh:
            built = fh.read()
        self.assertEqual(read(*parts), built, '/'.join(parts) + ' differs from what the build writes')

    def test_the_site_wide_pages(self):
        self.same('index.html')
        self.same('sitemap.xml')

    def test_every_car_page(self):
        for slug in self.slugs:
            for parts in ((slug, 'index.html'), (slug, E.CAR_PAGE_DIR, 'index.html'),
                          (slug, E.DRIVETRAIN_PAGE_DIR, 'index.html'),
                          (slug, E.CHANGELOG_PAGE_DIR, 'index.html'),
                          (slug, E.SETUPS_PAGE_DIR, 'index.html')):
                with self.subTest(page='/'.join(parts)):
                    self.same(*parts)

    def test_every_page_with_the_theme_script_has_the_language_script_after_it(self):
        # the generated pages through the build, the hand-kept ones (the site changelog) by hand:
        # each holds LANG_HEAD exactly, on the line after the theme script
        import layout
        found = 0
        for folder, dirs, files in os.walk(ROOT):
            dirs[:] = [d for d in dirs if not d.startswith('.') and d not in ('node_modules', 'test')]
            for name in files:
                if not name.endswith('.html'):
                    continue
                with open(os.path.join(folder, name), encoding='utf-8') as fh:
                    lines = fh.read().split('\n')
                at = [i for i, line in enumerate(lines) if f"getItem('{layout.THEME_KEY}')" in line]
                if not at:
                    continue
                found += 1
                with self.subTest(page=os.path.relpath(os.path.join(folder, name), ROOT)):
                    self.assertEqual(lines[at[0] + 1], layout.LANG_HEAD)
        self.assertGreater(found, 80)


class SetupsTabs(unittest.TestCase):
    def test_a_car_with_setups_data_gets_the_tabs_and_only_then(self):
        with_tabs = E.render_car_page('lancia-stratos', 'Lancia Stratos HF', setups=True)
        self.assertIn('<a href="./" aria-current="page">Gearing</a>', with_tabs)
        self.assertIn('<a href="../setups/">Setups</a>', with_tabs)
        self.assertNotIn('class="tabs"', E.render_car_page('lancia-stratos', 'Lancia Stratos HF'))

    def test_the_setups_data_decides(self):
        self.assertTrue(E.has_setups(ROOT, 'lancia-stratos'))
        self.assertTrue(E.has_setups(ROOT, 'mini-cooper-s-1964'))
        self.assertFalse(E.has_setups(ROOT, 'a-car-with-no-setups-data'))

    def test_the_setups_page_names_its_car_and_marks_its_tab(self):
        page = E.render_setups_page('mini-cooper-s-1964', 'Mini Cooper S 1964')
        self.assertIn('<title>Mini Cooper S 1964 setups — Assetto Corsa Rally</title>', page)
        self.assertIn('<h1>Mini Cooper S 1964</h1>', page)
        self.assertIn('<div id="setups" data-car="mini-cooper-s-1964">', page)
        self.assertIn('<a href="./" aria-current="page">Setups</a>', page)
        self.assertIn('<a href="../gears/">Gearing</a>', page)
        self.assertIn('<site-footer></site-footer>', page)


if __name__ == '__main__':
    unittest.main()
