/**
 * v0.6 W4: exporting a piece of writing with its citations — a Word file
 * any word processor opens, and rich text for Google Docs.
 */

import { describe, expect, it } from 'vitest';
import { crc32, unzipStored, zip } from '../../lib/zip';
import { buildExport, referenceRuns, toDocx, toHtml, toPlainText, xmlText, type ExportInput } from './documentExport';
import { makeEvidence, makeResearchLocator, makeWork } from '../../domain/__fixtures__/domain-fixtures';
import type { OutputDocument, OutputSection, OutputStatement, StatementSupport } from '../../domain/output';
import type { StatementCitation } from '../../domain/citation';

const at = '2026-12-04T10:00:00.000Z';
const output: OutputDocument = { id: 'out1', projectId: 'p1', title: 'Sleep & memory <draft>', status: 'draft', authorType: 'user', createdAt: at, updatedAt: at };
const sections: OutputSection[] = [
  { id: 's2', projectId: 'p1', outputId: 'out1', title: 'Discussion', order: 1, createdAt: at, updatedAt: at },
  { id: 's1', projectId: 'p1', outputId: 'out1', title: 'Background', order: 0, createdAt: at, updatedAt: at },
];
const para = (id: string, sectionId: string, body: string, order: number): OutputStatement => ({
  id,
  projectId: 'p1',
  outputId: 'out1',
  sectionId,
  body,
  order,
  authorType: 'user',
  status: 'draft',
  createdAt: at,
  updatedAt: at,
  origin: { kind: 'written' },
});
const statements = [para('a', 's1', 'Sleep helps recall.', 1), para('b', 's1', 'Not for every task.\nSee below.', 2), para('c', 's2', 'An open question.', 1)];
const supports: StatementSupport[] = [
  { id: 'sup1', projectId: 'p1', outputId: 'out1', statementId: 'a', ref: { kind: 'evidence', id: 'e1' }, relation: 'supports', authorType: 'user', createdAt: at, updatedAt: at },
  { id: 'sup2', projectId: 'p1', outputId: 'out1', statementId: 'a', ref: { kind: 'evidence', id: 'e2' }, relation: 'supports', authorType: 'user', createdAt: at, updatedAt: at },
];
const citations: StatementCitation[] = [
  { id: 'cit1', projectId: 'p1', outputId: 'out1', statementId: 'b', workId: 'w2', citeKey: 'roe2019', authorType: 'user', createdAt: at, updatedAt: at },
];
const works = [
  makeWork({ id: 'w1', title: 'Sleep and memory', authors: ['Doe, Jane', 'Li, Wei'], year: 2020, identifiers: { doi: '10.1000/sleep' }, projectIds: ['p1'] }),
  makeWork({ id: 'w2', title: 'Rest', authors: ['Roe, R.'], year: 2019, identifiers: {}, projectIds: ['p1'] }),
];
const evidence = [
  makeEvidence({ id: 'e1', projectId: 'p1', workId: 'w1', locator: makeResearchLocator({ workId: 'w1', pageNumber: 5 }) }),
  makeEvidence({ id: 'e2', projectId: 'p1', workId: 'w1', locator: makeResearchLocator({ workId: 'w1', pageNumber: 9 }) }),
];
const input: ExportInput = { output, sections, statements, supports, citations, evidence, works, style: 'apa', language: 'en-GB', referencesHeading: 'References' };

describe('zip', () => {
  it('computes the standard CRC-32 and reads back what it wrote', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const files = unzipStored(zip([{ name: 'a.txt', data: 'hello' }, { name: '目录/b.xml', data: '<x/>' }]));
    expect([...files.keys()]).toEqual(['a.txt', '目录/b.xml']);
    expect(new TextDecoder().decode(files.get('目录/b.xml'))).toBe('<x/>');
  });
});

describe('export', () => {
  it('cites each paragraph’s sources with pages, in section order, and lists the references', async () => {
    const doc = await buildExport(input);
    expect(doc.sections.map((s) => s.title)).toEqual(['Background', 'Discussion']);
    // Two excerpts from one source: cited once, at the first page.
    expect(doc.sections[0]!.paragraphs[0]).toEqual({ text: 'Sleep helps recall.', cite: '(Doe & Li, 2020, p. 5)' });
    expect(doc.sections[0]!.paragraphs[1]!.cite).toBe('(Roe, 2019)');
    expect(doc.sections[1]!.paragraphs[0]!.cite).toBe('');
    expect(doc.references).toHaveLength(2);
    expect(doc.references[0]!.text).toMatch(/^Doe/);
    expect(doc.references[1]!.text).toMatch(/^Roe/);
    // Italics (the journal, in APA) survive as runs, for Word.
    expect(doc.references[0]!.runs.filter((r) => r.italic).map((r) => r.text)).toEqual(['Nature Sleep']);
    expect(doc.references[0]!.doi).toBe('10.1000/sleep');
  });

  it('a Word file: valid parts, styles, escaped text, the DOI as a link', async () => {
    const files = unzipStored(toDocx(await buildExport(input)));
    expect([...files.keys()].sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml']);
    const xml = new TextDecoder().decode(files.get('word/document.xml'));
    expect(xml).toContain('Sleep &amp; memory &lt;draft&gt;');
    expect(xml).toContain('<w:pStyle w:val="Heading1"/>');
    expect(xml).toContain('Sleep helps recall. (Doe &amp; Li, 2020, p. 5)');
    // A line break inside a paragraph stays one.
    expect(xml).toContain('Not for every task.</w:t></w:r><w:r><w:br/></w:r>');
    expect(xml).toContain('<w:i/>');
    const rels = new TextDecoder().decode(files.get('word/_rels/document.xml.rels'));
    // The DOI APA prints is itself the link, once.
    expect(rels).toContain('Target="https://doi.org/10.1000/sleep" TargetMode="External"');
    expect(xml.match(/<w:hyperlink /g)).toHaveLength(1);
    expect(xml).toMatch(/<w:hyperlink r:id="rIdLink1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/><\/w:rPr><w:t xml:space="preserve">https:\/\/doi.org\/10.1000\/sleep<\/w:t>/);
  });

  it('rich text for Google Docs, and plain text beside it', async () => {
    const doc = await buildExport(input);
    const html = toHtml(doc);
    expect(html).toContain('<h1>Sleep &amp; memory &lt;draft&gt;</h1>');
    expect(html).toContain('<h2>Background</h2>');
    expect(html).toContain('<p>Not for every task.<br>See below. (Roe, 2019)</p>');
    expect(html).toContain('<i>');
    expect(html).toContain('<a href="https://doi.org/10.1000/sleep">https://doi.org/10.1000/sleep</a>');
    expect(toPlainText(doc)).toContain('References');
  });

  it('GB/T 7714 in Chinese', async () => {
    const doc = await buildExport({ ...input, style: 'gb-t-7714-author-date', language: 'zh-CN', referencesHeading: '参考文献' });
    expect(doc.referencesHeading).toBe('参考文献');
    expect(doc.references[0]!.text).toMatch(/DOE J/);
    // The page as a superscript after the parentheses (GB/T 7714—2015 §10.2.4).
    const cited = doc.sections[0]!.paragraphs[0]!;
    expect(cited.citeRuns).toEqual([{ text: '(Doe等, 2020)', superscript: false }, { text: '5', superscript: true }]);
    expect(doc.sections[0]!.paragraphs[1]!.citeRuns).toBeUndefined();
    const word = new TextDecoder().decode(unzipStored(toDocx(doc)).get('word/document.xml'));
    expect(word).toContain('<w:t xml:space="preserve">(Doe等, 2020)</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">5</w:t>');
    expect(toHtml(doc)).toContain('<p>Sleep helps recall. (Doe等, 2020)<sup>5</sup></p>');
  });

  it('GB/T 7714 numeric: numbers in the order first cited, as a superscript right after the text', async () => {
    // Paragraph a cites Roe by hand; paragraph b cites Doe through an excerpt: Roe is [1] although Doe sorts first.
    const numeric: ExportInput = {
      ...input,
      supports: [{ ...supports[0]!, statementId: 'b' }],
      citations: [{ ...citations[0]!, statementId: 'a' }],
      style: 'gb-t-7714-numeric',
      language: 'zh-CN',
      referencesHeading: '参考文献',
    };
    const doc = await buildExport(numeric);
    expect(doc.citeSuperscript).toBe(true);
    // Doe is cited through an excerpt on page 5: the page right after its number (GB/T 7714—2015 §10.1.3).
    expect(doc.sections.flatMap((s) => s.paragraphs.map((p) => p.cite))).toEqual(['[1]', '[2]5', '']);
    expect(doc.references.map((r) => r.text.slice(0, 7))).toEqual(['[1] ROE', '[2] DOE']);
    const word = new TextDecoder().decode(unzipStored(toDocx(doc)).get('word/document.xml'));
    expect(word).toContain('<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">[1]</w:t></w:r>');
    expect(toHtml(doc)).toContain('<p>Sleep helps recall.<sup>[1]</sup></p>');
    expect(toPlainText(doc)).toContain('Sleep helps recall.[1]\n');
  });

  it('a DOI the style leaves out is added as a link; a bare DOI becomes one', () => {
    const base = { id: 'x', doi: '10.1/a' };
    expect(referenceRuns({ ...base, text: 'Doe. Title.', runs: [{ text: 'Doe. Title.', italic: false }] })).toEqual([
      { text: 'Doe. Title.', italic: false },
      { text: ' ', italic: false },
      { text: 'https://doi.org/10.1/a', italic: false, link: 'https://doi.org/10.1/a' },
    ]);
    expect(referenceRuns({ ...base, text: 'Doe. doi:10.1/a.', runs: [{ text: 'Doe. doi:10.1/a.', italic: false }] })).toEqual([
      { text: 'Doe. doi:', italic: false },
      { text: '10.1/a', italic: false, link: 'https://doi.org/10.1/a' },
      { text: '.', italic: false },
    ]);
  });

  it('drops characters XML does not allow', () => {
    expect(xmlText('a\u0001b<')).toBe('ab&lt;');
  });
});
