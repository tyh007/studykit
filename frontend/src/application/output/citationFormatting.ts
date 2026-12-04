import type { CslJsonItem } from '../../domain/citation';

export type CitationStyle = 'apa' | 'mla' | 'chicago-author-date' | 'gb-t-7714-author-date';

/**
 * The language citations are typeset in (terms such as "and", "edited by",
 * months, quotation marks). It belongs to the manuscript, not to the
 * interface: switching the interface language never changes a reference
 * list (plan §3.5).
 */
export const CITATION_LANGUAGES = ['en-GB', 'en-US', 'zh-CN', 'de-DE', 'fr-FR', 'es-ES', 'nl-NL'] as const;
export type CitationLanguage = (typeof CITATION_LANGUAGES)[number];
/** Names shown for each language, in that language (as language menus do). */
export const CITATION_LANGUAGE_NAMES: Readonly<Record<CitationLanguage, string>> = {
  'en-GB': 'English (UK)',
  'en-US': 'English (US)',
  'zh-CN': '中文（简体）',
  'de-DE': 'Deutsch',
  'fr-FR': 'Français',
  'es-ES': 'Español',
  'nl-NL': 'Nederlands',
};
export const DEFAULT_CITATION_LANGUAGE: CitationLanguage = 'en-US';

/**
 * British English, derived from the bundled US English locale the way the
 * official CSL en-GB locale differs from it: day-month-year dates, single
 * quotation marks outside double, and punctuation outside quotes.
 */
export function britishLocale(usLocale: string): string {
  return usLocale
    .replace('xml:lang="en-US"', 'xml:lang="en-GB"')
    .replace(/<style-options punctuation-in-quote="true"\/>/, '<style-options punctuation-in-quote="false"/>')
    .replace(
      /<date form="text">[\s\S]*?<\/date>/,
      '<date form="text"><date-part name="day" suffix=" "/><date-part name="month" suffix=" "/><date-part name="year"/></date>',
    )
    .replace(
      /<date form="numeric">[\s\S]*?<\/date>/,
      '<date form="numeric"><date-part name="day" form="numeric-leading-zeros" suffix="/"/><date-part name="month" form="numeric-leading-zeros" suffix="/"/><date-part name="year"/></date>',
    )
    .replace('<term name="open-quote">“</term>', '<term name="open-quote">‘</term>')
    .replace('<term name="close-quote">”</term>', '<term name="close-quote">’</term>')
    .replace('<term name="open-inner-quote">‘</term>', '<term name="open-inner-quote">“</term>')
    .replace('<term name="close-inner-quote">’</term>', '<term name="close-inner-quote">”</term>');
}

export interface FormattedCitations {
  readonly style: CitationStyle;
  readonly citations: Readonly<Record<string, string>>;
  readonly bibliography: string;
}

interface StyleInfo {
  readonly content: string;
}

let modulesPromise: Promise<{
  Cite: new (data?: unknown) => { format(kind: string, options?: Record<string, unknown>): string };
}> | null = null;

function unwrapStyle(value: StyleInfo | { readonly default: StyleInfo }): StyleInfo {
  return 'content' in value ? value : value.default;
}

async function loadCitationModules(): Promise<{
  Cite: new (data?: unknown) => { format(kind: string, options?: Record<string, unknown>): string };
}> {
  if (!modulesPromise) {
    modulesPromise = Promise.all([
      import('@citation-js/core'),
      import('@citation-js/plugin-csl'),
      import('@citation-js/plugin-bibtex'),
      import('@citation-js/plugin-ris'),
      import('@citation/csl-style-modern-language-association'),
      import('@citation/csl-style-chicago-author-date'),
      // Official CSL zh-CN locale (CC BY-SA 3.0); citation-js does not bundle it. See csl/README.md.
      import('./csl/locales-zh-CN.xml?raw'),
      // Official CSL GB/T 7714-2015 author-date style (CC BY-SA 3.0). See csl/README.md.
      import('./csl/china-national-standard-gb-t-7714-2015-author-date.csl?raw'),
    ]).then(([core, _csl, _bibtex, _ris, mlaModule, chicagoModule, zhCN, gbt]) => {
      const config = core.plugins.config.get('@csl');
      const styles = config.styles ?? config.templates;
      if (!styles) throw new Error('Citation processor did not expose a CSL style registry.');
      const locales = config.locales;
      if (locales && !locales.has('en-GB') && locales.has('en-US')) locales.add('en-GB', britishLocale(locales.get('en-US')));
      if (locales && !locales.has('zh-CN')) locales.add('zh-CN', zhCN.default);
      styles.add('studykit-mla', unwrapStyle(mlaModule.default).content);
      styles.add('studykit-chicago-author-date', unwrapStyle(chicagoModule.default).content);
      styles.add('studykit-gb-t-7714-author-date', gbt.default);
      return { Cite: core.Cite };
    });
  }
  return modulesPromise;
}

function processorStyle(style: CitationStyle): string {
  if (style === 'mla') return 'studykit-mla';
  if (style === 'chicago-author-date') return 'studykit-chicago-author-date';
  if (style === 'gb-t-7714-author-date') return 'studykit-gb-t-7714-author-date';
  return 'apa';
}

export async function formatCitationsWithCsl(
  items: readonly CslJsonItem[],
  style: CitationStyle,
  language: CitationLanguage = DEFAULT_CITATION_LANGUAGE,
): Promise<FormattedCitations> {
  const { Cite } = await loadCitationModules();
  const selectedStyle = processorStyle(style);
  const bibliography = new Cite(items).format('bibliography', {
    format: 'text',
    template: selectedStyle,
    lang: language,
  }).trim();
  const citations: Record<string, string> = {};
  for (const item of items) {
    citations[item.id] = new Cite([item]).format('citation', {
      format: 'text',
      template: selectedStyle,
      lang: language,
    }).trim();
  }
  return { style, citations, bibliography };
}

export async function exportCitationsBibtex(items: readonly CslJsonItem[]): Promise<string> {
  const { Cite } = await loadCitationModules();
  // Citation.js derives a fresh BibTeX label by default.
  // Replace only the entry header so StudyKit's stable
  // canonical citekey survives the exchange format.
  return items.map((item) =>
    new Cite([item]).format('bibtex').trimEnd().replace(
      /^(@[a-z]+\{)[^,]+/i,
      `$1${item.id}`,
    ),
  ).join('\n\n');
}

export async function exportCitationsRis(items: readonly CslJsonItem[]): Promise<string> {
  const { Cite } = await loadCitationModules();
  return new Cite(items).format('ris').trimEnd();
}

/** One work cited in a paragraph, at a page when known. */
export interface CitedPlace {
  readonly id: string;
  readonly page?: number;
}

export interface FormattedDocumentCitations {
  /** In-text citation per paragraph group, '' when the group cites nothing. */
  readonly inText: readonly string[];
  /** Reference list entries, in the style's order, as plain text. */
  readonly references: readonly FormattedReference[];
}

/** A reference list entry; `runs` keep the style's italics (titles of books and journals). */
export interface FormattedReference {
  readonly id: string;
  readonly text: string;
  readonly runs: readonly { readonly text: string; readonly italic: boolean }[];
}

/**
 * v0.6 W4: the in-text citation of each paragraph (with page numbers, as
 * the style writes them) and the reference list, for exporting a text.
 */
export async function formatDocumentCitations(
  items: readonly CslJsonItem[],
  paragraphs: readonly (readonly CitedPlace[])[],
  style: CitationStyle,
  language: CitationLanguage = DEFAULT_CITATION_LANGUAGE,
): Promise<FormattedDocumentCitations> {
  if (items.length === 0) return { inText: paragraphs.map(() => ''), references: [] };
  const { Cite } = await loadCitationModules();
  const template = processorStyle(style);
  const cite = new Cite(items);
  const inText = paragraphs.map((places) =>
    places.length === 0
      ? ''
      : cite
          .format('citation', {
            format: 'text',
            template,
            lang: language,
            entry: places.map((p) => (p.page ? { id: p.id, locator: String(p.page), label: 'page' } : { id: p.id })),
          })
          .trim(),
  );
  const html = cite.format('bibliography', { format: 'html', template, lang: language });
  const references: FormattedReference[] = [];
  const entry = /<div data-csl-entry-id="([^"]+)" class="csl-entry">([\s\S]*?)<\/div>/g;
  for (let m = entry.exec(html); m; m = entry.exec(html)) {
    const runs: { text: string; italic: boolean }[] = [];
    let italic = false;
    for (const part of m[2]!.replace(/\s+/g, ' ').trim().split(/(<\/?i>)/)) {
      if (part === '<i>') italic = true;
      else if (part === '</i>') italic = false;
      else {
        const text = decodeEntities(part.replace(/<[^>]+>/g, ''));
        if (text) runs.push({ text, italic });
      }
    }
    references.push({ id: m[1]!, text: runs.map((r) => r.text).join(''), runs });
  }
  return { inText, references };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}
