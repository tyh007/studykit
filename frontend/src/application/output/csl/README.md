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
CC BY-SA 3.0 License. Only the author-date variant is included: StudyKit
formats each citation on its own, so the numeric variant (which numbers
sources in order of first citation across a document) would need
document-wide ordering first.
