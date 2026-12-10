/**
 * v0.6 W4 (plan §9 W4): a piece of writing as a Word file or as rich
 * text for Google Docs, with its citations.
 *
 * Each paragraph cites the sources behind it: the excerpts attached to
 * it (at their page) and the citations inserted in it. The in-text
 * citations and the reference list are formatted by the chosen style
 * (APA, MLA, Chicago, GB/T 7714) in the manuscript's language. A DOI is
 * written as a link, so a reader of the file can get to the source too.
 *
 * Plain data in, plain data out: the caller loads the records and saves
 * or copies the result.
 */

import type { StatementCitation } from '../../domain/citation';
import { citeKeyForWork, workToCslJson, type CslJsonItem } from '../../domain/citation';
import type { OutputDocument, OutputSection, OutputStatement, StatementSupport } from '../../domain/output';
import type { Evidence, Work } from '../../domain/research';
import { zip } from '../../lib/zip';
import { formatDocumentCitations, type CitationLanguage, type CitationStyle, type CitedPlace, type CiteRun, type FormattedReference } from './citationFormatting';
import { documentOutline } from './writingUseCases';

export interface ExportInput {
  readonly output: OutputDocument;
  readonly sections: readonly OutputSection[];
  readonly statements: readonly OutputStatement[];
  readonly supports: readonly StatementSupport[];
  readonly citations: readonly StatementCitation[];
  readonly evidence: readonly Evidence[];
  readonly works: readonly Work[];
  readonly style: CitationStyle;
  readonly language: CitationLanguage;
  /** The heading of the reference list, in the manuscript's language. */
  readonly referencesHeading: string;
}

export interface ExportParagraph {
  readonly text: string;
  /** The formatted in-text citation, '' when it cites nothing. */
  readonly cite: string;
  /** The same in parts, where some are superscript (GB/T 7714 pages); absent: `cite` as one part. */
  readonly citeRuns?: readonly CiteRun[];
}

export interface ExportReference extends FormattedReference {
  readonly doi?: string;
}

export interface ExportedDocument {
  readonly title: string;
  readonly sections: readonly { readonly title: string; readonly paragraphs: readonly ExportParagraph[] }[];
  readonly referencesHeading: string;
  readonly references: readonly ExportReference[];
  /** Numeric styles: the in-text citation is a superscript right after the text ("…睡眠[1]"). */
  readonly citeSuperscript?: boolean;
}

/** A paragraph with its citation as plain text: after a space, or straight after the text when it is a superscript number. */
function withCite(p: ExportParagraph, superscript: boolean | undefined): string {
  if (!p.cite) return p.text;
  return superscript ? `${p.text}${p.cite}` : `${p.text} ${p.cite}`;
}

const pageOf = (e: Evidence): number | undefined => {
  const n = (e.locator as { pageNumber?: unknown }).pageNumber;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined;
};

/** The sources a paragraph cites, in order: its excerpts first (with pages), then inserted citations. */
export function citedPlaces(
  statement: OutputStatement,
  supports: readonly StatementSupport[],
  citations: readonly StatementCitation[],
  evidenceById: ReadonlyMap<string, Evidence>,
): { readonly workId: string; readonly page?: number }[] {
  const out: { workId: string; page?: number }[] = [];
  const seen = new Map<string, number>();
  const add = (workId: string, page: number | undefined) => {
    const at = seen.get(workId);
    if (at !== undefined) {
      if (page !== undefined && out[at]!.page === undefined) out[at] = { workId, page };
      return;
    }
    seen.set(workId, out.length);
    out.push(page !== undefined ? { workId, page } : { workId });
  };
  for (const s of supports) {
    if (s.statementId !== statement.id || s.ref.kind !== 'evidence') continue;
    const e = evidenceById.get(s.ref.id);
    if (e) add(e.workId, pageOf(e));
  }
  for (const c of citations) if (c.statementId === statement.id) add(c.workId, undefined);
  return out;
}

export async function buildExport(input: ExportInput): Promise<ExportedDocument> {
  const evidenceById = new Map(input.evidence.map((e) => [e.id, e]));
  const workById = new Map(input.works.map((w) => [w.id, w]));
  const keyOf = new Map<string, string>();
  for (const c of input.citations) keyOf.set(c.workId, c.citeKey);
  const items = new Map<string, CslJsonItem>();
  const taken = new Set<string>();
  const itemFor = (workId: string): string | null => {
    const work = workById.get(workId);
    if (!work) return null;
    const known = items.get(workId);
    if (known) return known.id;
    let key = keyOf.get(workId) ?? citeKeyForWork(work);
    for (let n = 2; taken.has(key); n += 1) key = `${keyOf.get(workId) ?? citeKeyForWork(work)}-${n}`;
    taken.add(key);
    const item = workToCslJson(work, key);
    items.set(workId, item);
    return item.id;
  };

  const outline = documentOutline(input.sections, input.statements);
  const groups: CitedPlace[][] = [];
  for (const { paragraphs } of outline) {
    for (const p of paragraphs) {
      groups.push(
        citedPlaces(p, input.supports, input.citations, evidenceById).flatMap((place) => {
          const id = itemFor(place.workId);
          return id ? [place.page !== undefined ? { id, page: place.page } : { id }] : [];
        }),
      );
    }
  }
  const formatted = await formatDocumentCitations([...items.values()], groups, input.style, input.language);
  const doiOf = new Map([...items.entries()].flatMap(([workId, item]) => {
    const doi = workById.get(workId)?.identifiers?.doi;
    return doi ? [[item.id, doi] as const] : [];
  }));

  let i = 0;
  return {
    title: input.output.title,
    sections: outline.map(({ section, paragraphs }) => ({
      title: section.title,
      paragraphs: paragraphs.map((p) => {
        const at = i++;
        const runs = formatted.inTextRuns[at] ?? [];
        return { text: p.body, cite: formatted.inText[at] ?? '', ...(runs.some((r) => r.superscript) && !formatted.superscript ? { citeRuns: runs } : {}) };
      }),
    })),
    referencesHeading: input.referencesHeading,
    references: formatted.references.map((r) => (doiOf.has(r.id) ? { ...r, doi: doiOf.get(r.id)! } : r)),
    ...(formatted.superscript ? { citeSuperscript: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// Word (.docx)
// ---------------------------------------------------------------------------

// Characters XML 1.0 does not allow, which pasted text sometimes carries.
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;

export function xmlText(s: string): string {
  return s.replace(INVALID_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const run = (text: string, props = ''): string => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;
const para = (style: string | null, runs: string, extra = ''): string =>
  `<w:p>${style || extra ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>` : ''}${runs}</w:p>`;

function paragraphXml(text: string): string {
  // A line break inside a paragraph stays a line break.
  return text
    .split('\n')
    .map((line, i) => (i === 0 ? run(line) : `<w:r><w:br/></w:r>${run(line)}`))
    .join('');
}

const DOCX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei" w:cs="Calibri"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Bibliography"><w:name w:val="Bibliography"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720" w:hanging="720"/></w:pPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;

/**
 * A reference's runs with its DOI as a link: the DOI the style printed
 * becomes the link; a style that leaves it out gets it added at the end.
 */
export function referenceRuns(r: ExportReference): readonly { readonly text: string; readonly italic: boolean; readonly link?: string }[] {
  if (!r.doi) return r.runs;
  const url = `https://doi.org/${r.doi}`;
  const out: { text: string; italic: boolean; link?: string }[] = [];
  let linked = false;
  for (const x of r.runs) {
    const shown = linked ? -1 : x.text.indexOf(url) >= 0 ? x.text.indexOf(url) : x.text.indexOf(r.doi);
    if (shown < 0) {
      out.push(x);
      continue;
    }
    const length = x.text.startsWith(url, shown) ? url.length : r.doi.length;
    if (shown > 0) out.push({ text: x.text.slice(0, shown), italic: x.italic });
    out.push({ text: x.text.slice(shown, shown + length), italic: false, link: url });
    if (shown + length < x.text.length) out.push({ text: x.text.slice(shown + length), italic: x.italic });
    linked = true;
  }
  if (!linked) out.push({ text: ' ', italic: false }, { text: url, italic: false, link: url });
  return out;
}

export function toDocx(doc: ExportedDocument): Uint8Array {
  const links: string[] = [];
  const body: string[] = [para('Title', run(doc.title))];
  for (const section of doc.sections) {
    body.push(para('Heading1', run(section.title)));
    for (const p of section.paragraphs) {
      body.push(
        para(
          null,
          doc.citeSuperscript && p.cite
            ? paragraphXml(p.text) + run(p.cite, '<w:vertAlign w:val="superscript"/>')
            : p.citeRuns
              ? paragraphXml(`${p.text} `) + p.citeRuns.map((r) => run(r.text, r.superscript ? '<w:vertAlign w:val="superscript"/>' : '')).join('')
              : paragraphXml(withCite(p, false)),
        ),
      );
    }
  }
  if (doc.references.length > 0) {
    body.push(para('Heading1', run(doc.referencesHeading)));
    for (const r of doc.references) {
      const linkId = (url: string) => {
        const id = `rIdLink${links.length + 1}`;
        links.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlText(url)}" TargetMode="External"/>`);
        return id;
      };
      const runs = referenceRuns(r)
        .map((x) => (x.link ? `<w:hyperlink r:id="${linkId(x.link)}">${run(x.text, '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>` : run(x.text, x.italic ? '<w:i/>' : '')))
        .join('');
      body.push(para('Bibliography', runs));
    }
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    },
    {
      name: 'docProps/core.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlText(doc.title)}</dc:title><dc:creator>StudyKit</dc:creator></cp:coreProperties>`,
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${links.join('')}</Relationships>`,
    },
    { name: 'word/styles.xml', data: DOCX_STYLES },
    { name: 'word/document.xml', data: document },
  ]);
}

// ---------------------------------------------------------------------------
// Google Docs (rich text to paste; Google Docs also opens the .docx)
// ---------------------------------------------------------------------------

const html = (s: string): string => xmlText(s).replace(/\n/g, '<br>');

export function toHtml(doc: ExportedDocument): string {
  const out: string[] = [`<h1>${html(doc.title)}</h1>`];
  for (const section of doc.sections) {
    out.push(`<h2>${html(section.title)}</h2>`);
    for (const p of section.paragraphs) {
      const cited =
        doc.citeSuperscript && p.cite
          ? `${html(p.text)}<sup>${html(p.cite)}</sup>`
          : p.citeRuns
            ? `${html(p.text)} ${p.citeRuns.map((r) => (r.superscript ? `<sup>${html(r.text)}</sup>` : html(r.text))).join('')}`
            : html(withCite(p, false));
      out.push(`<p>${cited}</p>`);
    }
  }
  if (doc.references.length > 0) {
    out.push(`<h2>${html(doc.referencesHeading)}</h2>`);
    for (const r of doc.references) {
      const text = referenceRuns(r)
        .map((x) => (x.link ? `<a href="${xmlText(x.link)}">${html(x.text)}</a>` : x.italic ? `<i>${html(x.text)}</i>` : html(x.text)))
        .join('');
      out.push(`<p style="padding-left:36pt;text-indent:-36pt">${text}</p>`);
    }
  }
  return `<meta charset="utf-8">${out.join('\n')}`;
}

/** The same text without formatting, for the clipboard's plain-text copy. */
export function toPlainText(doc: ExportedDocument): string {
  const out: string[] = [doc.title, ''];
  for (const section of doc.sections) {
    out.push(section.title, '');
    for (const p of section.paragraphs) out.push(withCite(p, doc.citeSuperscript), '');
  }
  if (doc.references.length > 0) {
    out.push(doc.referencesHeading, '');
    for (const r of doc.references) out.push(r.doi && !r.text.includes(r.doi) ? `${r.text} https://doi.org/${r.doi}` : r.text);
  }
  return out.join('\n');
}

export function exportFileBase(title: string): string {
  return title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'writing';
}
