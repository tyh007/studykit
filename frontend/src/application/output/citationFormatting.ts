import type { CslJsonItem } from '../../domain/citation';

export type CitationStyle = 'apa' | 'mla' | 'chicago-author-date' | 'gb-t-7714-author-date' | 'gb-t-7714-numeric';

/** Styles that number sources in the order they are first cited ("[1]"), rather than naming author and year. */
export function isNumericStyle(style: CitationStyle): boolean {
  return style === 'gb-t-7714-numeric';
}

/** Styles written in Chinese by default (the language can still be changed). */
export function isChineseStyle(style: CitationStyle): boolean {
  return style === 'gb-t-7714-author-date' || style === 'gb-t-7714-numeric';
}

/**
 * A numeric in-text citation as GB/T 7714—2015 writes it (and as its
 * official CSL style does): the numbers in order, three or more in a row
 * joined with an en dash, the rest with commas, in square brackets — "[1–3,5]".
 */
export function numericCitation(numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j += 1;
    if (j - i >= 2) parts.push(`${sorted[i]}–${sorted[j]}`);
    else for (let k = i; k <= j; k += 1) parts.push(String(sorted[k]));
    i = j + 1;
  }
  return parts.length > 0 ? `[${parts.join(',')}]` : '';
}

/** Each work once, in the order first cited, with the pages cited from it (in order, without repeats). */
function pagesById(places: readonly CitedPlace[]): { id: string; pages: number[] }[] {
  const out = new Map<string, number[]>();
  for (const p of places) {
    const pages = out.get(p.id) ?? [];
    if (p.page && !pages.includes(p.page)) pages.push(p.page);
    out.set(p.id, pages);
  }
  return [...out.entries()].map(([id, pages]) => ({ id, pages }));
}

/**
 * GB/T 7714 numeric with pages: works cited without a page keep the
 * combined form ("[1,2]"); a work cited at a page gets its own brackets
 * with the page right after ("[3]25", the whole set as a superscript).
 */
export function numericCitationWithPages(cited: readonly { readonly n: number; readonly page?: number }[]): string {
  const pages = new Map<number, number[]>();
  for (const c of cited) {
    const list = pages.get(c.n) ?? [];
    if (c.page && !list.includes(c.page)) list.push(c.page);
    pages.set(c.n, list);
  }
  const plain = [...pages.entries()].filter(([, p]) => p.length === 0).map(([n]) => n);
  const paged = [...pages.entries()].filter(([, p]) => p.length > 0).sort((a, b) => a[0] - b[0]);
  return numericCitation(plain) + paged.map(([n, p]) => `[${n}]${p.join(',')}`).join('');
}

/** The items in the order they are first cited (`order`, ids); any not in it keep their place after. */
function inCitedOrder(items: readonly CslJsonItem[], order: readonly string[]): CslJsonItem[] {
  const rank = new Map<string, number>();
  for (const id of order) if (!rank.has(id)) rank.set(id, rank.size);
  return items
    .map((item, i) => ({ item, key: rank.get(item.id) ?? order.length + i }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.item);
}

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
      // Official CSL GB/T 7714-2015 author-date and numeric styles (CC BY-SA 3.0). See csl/README.md.
      import('./csl/china-national-standard-gb-t-7714-2015-author-date.csl?raw'),
      import('./csl/china-national-standard-gb-t-7714-2015-numeric.csl?raw'),
    ]).then(([core, _csl, _bibtex, _ris, mlaModule, chicagoModule, zhCN, gbt, gbtNumeric]) => {
      const config = core.plugins.config.get('@csl');
      const styles = config.styles ?? config.templates;
      if (!styles) throw new Error('Citation processor did not expose a CSL style registry.');
      const locales = config.locales;
      if (locales && !locales.has('en-GB') && locales.has('en-US')) locales.add('en-GB', britishLocale(locales.get('en-US')));
      if (locales && !locales.has('zh-CN')) locales.add('zh-CN', zhCN.default);
      styles.add('studykit-mla', unwrapStyle(mlaModule.default).content);
      styles.add('studykit-chicago-author-date', unwrapStyle(chicagoModule.default).content);
      styles.add('studykit-gb-t-7714-author-date', gbt.default);
      styles.add('studykit-gb-t-7714-numeric', gbtNumeric.default);
      return { Cite: core.Cite };
    });
  }
  return modulesPromise;
}

function processorStyle(style: CitationStyle): string {
  if (style === 'mla') return 'studykit-mla';
  if (style === 'chicago-author-date') return 'studykit-chicago-author-date';
  if (style === 'gb-t-7714-author-date') return 'studykit-gb-t-7714-author-date';
  if (style === 'gb-t-7714-numeric') return 'studykit-gb-t-7714-numeric';
  return 'apa';
}

/**
 * Each item's in-text citation and the reference list. For a numeric
 * style, `order` gives the ids in the order they are first cited in the
 * text, which decides the numbers.
 */
export async function formatCitationsWithCsl(
  items: readonly CslJsonItem[],
  style: CitationStyle,
  language: CitationLanguage = DEFAULT_CITATION_LANGUAGE,
  order: readonly string[] = [],
): Promise<FormattedCitations> {
  const { Cite } = await loadCitationModules();
  const selectedStyle = processorStyle(style);
  if (isNumericStyle(style)) {
    const ordered = inCitedOrder(items, order);
    const bibliography = new Cite(ordered).format('bibliography', { format: 'text', template: selectedStyle, lang: language }).trim();
    const citations = Object.fromEntries(ordered.map((item, i) => [item.id, numericCitation([i + 1])]));
    return { style, citations, bibliography };
  }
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

/** Part of an in-text citation; GB/T 7714 sets pages as a superscript after the brackets ("[1]²⁵", "(张三, 2010)²⁵"). */
export interface CiteRun {
  readonly text: string;
  readonly superscript: boolean;
}

export interface FormattedDocumentCitations {
  /** In-text citation per paragraph group, '' when the group cites nothing. */
  readonly inText: readonly string[];
  /** The same, in parts, for formats that can set superscripts. */
  readonly inTextRuns: readonly (readonly CiteRun[])[];
  /** Numeric styles set the in-text citation as a superscript, right after the text. */
  readonly superscript: boolean;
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
  const superscript = isNumericStyle(style);
  if (items.length === 0) return { inText: paragraphs.map(() => ''), inTextRuns: paragraphs.map(() => []), references: [], superscript };
  const { Cite } = await loadCitationModules();
  const template = processorStyle(style);
  if (superscript) {
    // Numbered in the order first cited; the processor numbers only within one citation, so the text's numbers are ours.
    const ordered = inCitedOrder(items, paragraphs.flatMap((places) => places.map((p) => p.id)));
    const number = new Map(ordered.map((item, i) => [item.id, i + 1]));
    const inText = paragraphs.map((places) => numericCitationWithPages(places.flatMap((p) => (number.has(p.id) ? [{ n: number.get(p.id)!, page: p.page }] : []))));
    return {
      inText,
      inTextRuns: inText.map((text) => (text ? [{ text, superscript: true }] : [])),
      references: referencesFrom(new Cite(ordered).format('bibliography', { format: 'html', template, lang: language })),
      superscript,
    };
  }
  const cite = new Cite(items);
  const citation = (entry: readonly object[]): string => cite.format('citation', { format: 'text', template, lang: language, entry }).trim();
  const inTextRuns = paragraphs.map((places): CiteRun[] => {
    if (places.length === 0) return [];
    if (isChineseStyle(style) && places.some((p) => p.page)) {
      // GB/T 7714 author-date: each work in its own parentheses, its pages as a superscript after them.
      return pagesById(places).flatMap(({ id, pages }) => [
        { text: citation([{ id }]), superscript: false },
        ...(pages.length > 0 ? [{ text: pages.join(','), superscript: true }] : []),
      ]);
    }
    return [{ text: citation(places.map((p) => (p.page ? { id: p.id, locator: String(p.page), label: 'page' } : { id: p.id }))), superscript: false }];
  });
  return {
    inText: inTextRuns.map((runs) => runs.map((r) => r.text).join('')),
    inTextRuns,
    references: referencesFrom(cite.format('bibliography', { format: 'html', template, lang: language })),
    superscript,
  };
}

/** The reference list from the processor's HTML; a numbered entry ("[1]" in its own column) becomes "[1] …". */
function referencesFrom(html: string): FormattedReference[] {
  const references: FormattedReference[] = [];
  const entry =
    /<div data-csl-entry-id="([^"]+)" class="csl-entry">(?:\s*<div class="csl-left-margin">([\s\S]*?)<\/div><div class="csl-right-inline">([\s\S]*?)<\/div>\s*<\/div>|([\s\S]*?)<\/div>)/g;
  for (let m = entry.exec(html); m; m = entry.exec(html)) {
    const body = m[3] !== undefined ? `${m[2]!.trim()} ${m[3]}` : m[4]!;
    const runs: { text: string; italic: boolean }[] = [];
    let italic = false;
    for (const part of body.replace(/\s+/g, ' ').trim().split(/(<\/?i>)/)) {
      if (part === '<i>') italic = true;
      else if (part === '</i>') italic = false;
      else {
        const text = decodeEntities(part.replace(/<[^>]+>/g, ''));
        if (text) runs.push({ text, italic });
      }
    }
    references.push({ id: m[1]!, text: runs.map((r) => r.text).join(''), runs });
  }
  return references;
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
