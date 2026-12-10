// The home page's one entry module: index.html loads only this (tools/car-lab/export_car_data.py writes it so).
//
// A page has exactly one entry module. The three below each import js/i18n.js, which loads the language with a
// top-level await. In WebKit (Safari, and every browser on an iPhone), when several module scripts of one page import
// the same module with a top-level await, only the first runs to its end; the others stop at that import without an
// error. The home page had the three as scripts of their own, and on an iPhone the footer's language switcher did not
// show. Imported from here they are one module graph: each runs itself when imported (theme.js wires the toggle and the
// head's promo line, sitefooter.js defines <site-footer>, news.js puts the news bar up), in this order, as before.
import './theme.js';
import './sitefooter.js';
import './news.js';
