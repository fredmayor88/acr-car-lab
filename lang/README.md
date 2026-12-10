# Translations

Each file here holds the site's texts in one language: `es.json` is Spanish (of Spain), `ja.json`
is Japanese.

`es.game.json` is not a translation: it is the game's own Spanish for the labels the site shows
from the game (the setup screen's settings, sections and options, the tyre compounds, the
surfaces, the default setups, the stages and their locations), copied out of the game by
`tools/build_game_labels.mjs`. Do not edit it; the tool writes it again after each game update.

Every line is one pair: the English text on the left, the translation on the right.

```
"All cars": "全車種",
```

- **Never change the left side.** It is the English text exactly as the site shows it, and the
  site finds each translation by it. Change only the text on the right.
- **`{0}`, `{1}` stand for values** that the site puts in: a car's name, a number. Keep each one
  in the translation, in the place where the value belongs in your language. Their order may
  change.
- **`<a>` and `</a>` mark the words that become a link.** Keep both, around the words of your
  translation that mean the same thing.
- **The game's own words.** Where a sentence names one of the game's labels (a setting of the setup
  screen, a section, a tyre compound, a surface, a default setup), write it as players see it in
  the game in your language. The game has Spanish: Spanish writes the game's Spanish exactly
  (`Gear set` is `Conjunto de cambios`, `Camber` is `Ángulo de caída`, `Tarmac` is `Asfalto`),
  and uses the game's words for the rest too (setup is `configuración`, stage `etapa`, replay
  `repetición`). The game has no Japanese, so players see these labels in English: Japanese
  writes `Gear set` and `Gear set 1` in its sentences, as the game does.
- **These stay in English:** the names of cars; units such as `km/h`, `rpm`, `Nm`, `hp`, `kg`,
  `mm` and `°`; `ACR Car Lab`, `Assetto Corsa Rally` and `YouTube`; file names and file formats.
  The game's labels themselves (a setting's name, a stage) are not in this file at all: where the
  page shows one, it shows the game's own words (`es.game.json`), or the English where the game
  has no such language.
- Keep the quotation marks, and the comma at the end of every line but the last one. A `"`
  inside a translation is written `\"`.
- **The first two lines are what a search engine shows** for the site in your language, so they
  should read well on their own: `{0} — ACR Car Lab` is the home page's title (`{0}` is its
  heading, `Gearing and setups for Assetto Corsa Rally`, a few lines further down), and
  `Gearing calculator and setup editor for Assetto Corsa Rally: …` is its description.

## Lines with few or no words

Some lines are not sentences. They are small pieces that the site fits together: a word, or a
pattern that only says how words are joined. Read the line on its own and you cannot tell where
it goes, so here is each one, where it is on the page, and what the finished text looks like.
The examples are from the Gearing page (`…/gears/`).

**The engine, under the car's name.** The site joins the engine's words with these patterns. Each
`{0}`, `{1}`, `{2}` is a word that is translated on its own line (`inline-4`, `turbo`,
`mid-mounted` and the others).

| Line | Where | English | Spanish | Japanese |
| --- | --- | --- | --- | --- |
| `{0} {1}` | size and type, then turbo | 2.0 L inline-4 turbo | 2.0 L 4 en línea turbo | 2.0 L 直列4気筒ターボ |
| `{0} {1}, {2}` | the same, then the place of the engine | 2.0 L inline-4 turbo, front-mounted | 2.0 L 4 en línea turbo, delantero | 2.0 L 直列4気筒ターボ、フロントエンジン |
| `{0}, {1}, {2}` | size and type, the supercharger, the place | 1.8 L inline-4, supercharger and turbo, mid-mounted | 1.8 L 4 en línea, compresor volumétrico y turbo, central | 1.8 L 直列4気筒、スーパーチャージャー＋ターボ、ミッドシップ |
| `{0}, {1}` | two parts of the engine line | 2.4 L V6, mid-mounted | 2.4 L V6, central | 2.4 L V型6気筒、ミッドシップ |

**The list in the Final drive caption.** On the five cars whose final drive is made of several
settings, the first sentence of the Final drive chart's caption names those settings in a list.
`{0} and {1}` joins the last two items of the list, and `{0}, {1}` joins the ones before them.

| Line | Where | English | Spanish | Japanese |
| --- | --- | --- | --- | --- |
| `{0} and {1}` | the last two items of that list | front diff and rear diff | el diferencial delantero y el diferencial trasero | フロントデフとリアデフ |
| `{0}, {1}` | the items before them, in a list of three or more | front diff, rear diff and centre diff | el diferencial delantero, el diferencial trasero y el diferencial central | フロントデフ、リアデフとセンターデフ |
| `front diff`, `rear diff`, `centre diff`, `centre to front`, `centre to rear` | the settings' names inside that sentence (English writes them in small letters there; `Front diff` and the others with a capital are the labels of the controls). Spanish writes them with their article (`el diferencial delantero`), so the sentence around them has none | Rows are front diff and rear diff on the same ratio. | Cada fila pone el diferencial delantero y el diferencial trasero en la misma relación. | 各行はフロントデフとリアデフを同じギア比にした組み合わせです。 |

**`{0}, {1}` is used in both places**, the engine line and this list (no car has a list of three
today, but one may). Your translation of it must read well in both: in Spanish `{0}, {1}` does
(2.4 L V6, central; el diferencial delantero, el diferencial trasero y el diferencial central),
and in Japanese `{0}、{1}` does (2.4 L V型6気筒、ミッドシップ; フロントデフ、リアデフとセンターデフ).

**The tooltips of the Setups page's charts.** The mouse over a chart shows the value under it in a
small box. Each `{n}` is a value the page has already written in your language.

| Line | Where | English | Spanish | Japanese |
| --- | --- | --- | --- | --- |
| `{0} / {1}` | the G chart: the sideways g (as in the Lat g box), then the forward g (as in the Long g box) | 0.56 R / +0.44 | 0.56 D / +0.44 | 右 0.56 / +0.44 |
| `{0} {1}% / {2} {3}%` | the car in the panel of values: the larger share front to rear, then the larger share left to right | Rear 62% / Left 55% | Trasero 62% / Izquierda 55% | リア 62% / 左 55% |

**Counts written as words.** `one`, `two` … `ten` are the number of cars in the note under
"Rolling radius factor": "This factor was fitted … on two cars (A, B)". English writes a small
number as a word, and so does Spanish: `one` is `un` because it stands before `coche` ("en dos
coches (A, B)"). Japanese writes the digit, so `two` is `2`: "2車種（A, B）".

**A gear set's name and its number of gears.** `{0}  ({1}-speed)` (two spaces) is the name of a
gear set in the "Gear set" menu and in the short line of settings at the top of a phone screen:
"Gear set 1  (5-speed)", in Spanish "Conjunto de cambios 1  (5 marchas)", in Japanese "Gear set
1（5段）". The name itself is the line `Gear set {0}`, written as the game writes it: `Conjunto de
cambios {0}` in Spanish, `Gear set {0}` in Japanese. `{0}   ({1}-speed)` (three spaces) is the
same thing as the name of a lane in the chart "Where each gear tops out". They are two lines only
because the spaces differ in English; translate both the same way.
