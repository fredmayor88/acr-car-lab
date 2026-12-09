# Translations

Each file here holds the site's texts in one language: `ja.json` is Japanese.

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
- **These stay in English:** the names of cars, stages and tyre compounds; the names of the game's
  settings and of its default setups (players see them in English in the game); units such as
  `km/h`, `rpm`, `Nm`, `hp`, `kg`, `mm` and `°`; `ACR Car Lab`, `Assetto Corsa Rally` and
  `YouTube`; file names and file formats.
- Keep the quotation marks, and the comma at the end of every line but the last one. A `"`
  inside a translation is written `\"`.
