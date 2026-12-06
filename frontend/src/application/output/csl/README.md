# CSL locale and style files

`locales-zh-CN.xml` is the official Simplified Chinese locale from the
Citation Style Language project
(<https://github.com/citation-style-language/locales>, `master`, fetched
2026-12-04), unchanged. It is licensed under the Creative Commons
Attribution-ShareAlike 3.0 License (see the `<rights>` element in the file);
its translators are listed in its `<info>` block.

citation-js bundles only en-US, de-DE, es-ES, fr-FR and nl-NL; locales it
lacks are added here and registered in `../citationFormatting.ts`, which
loads them only when citations are formatted (never in the entry bundle).

`china-national-standard-gb-t-7714-2015-author-date.csl` is the official
GB/T 7714—2015 author-date style from
<https://github.com/citation-style-language/styles> (`master`, fetched
2026-12-04, last updated upstream 2024-01-22), unchanged, under the same
CC BY-SA 3.0 License.

`china-national-standard-gb-t-7714-2015-numeric.csl` is the official
GB/T 7714—2015 numeric style from the same repository (`master`, fetched
2026-12-05, last updated upstream 2024-01-22), unchanged, under the same
CC BY-SA 3.0 License. The processor numbers sources only within a single
citation, so `citationFormatting.ts` orders the sources by first citation
in the text itself and writes the in-text numbers the way this style does
(superscript, in square brackets, three or more in a row joined with an
en dash: "[1–3,5]"); the reference list comes from the style.
