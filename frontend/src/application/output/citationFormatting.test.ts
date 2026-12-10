import { describe, expect, it } from 'vitest';
import type { CslJsonItem } from '../../domain/citation';
import {
  exportCitationsBibtex,
  exportCitationsRis,
  britishLocale,
  formatCitationsWithCsl,
  numericCitation,
  numericCitationWithPages,
} from './citationFormatting';

const item: CslJsonItem = {
  id: 'doe2025sleep',
  type: 'article',
  title: 'Sleep and Memory',
  author: [{ family: 'Doe', given: 'Jane' }],
  issued: { 'date-parts': [[2025]] },
  'container-title': 'Journal of Sleep',
  DOI: '10.1234/example',
};

describe('citation formatting', () => {
  it.each(['apa', 'mla', 'chicago-author-date'] as const)(
    'renders deterministic %s citations and bibliography through CSL',
    async (style) => {
      const result = await formatCitationsWithCsl([item], style);
      expect(result.citations[item.id]).toContain('Doe');
      expect(result.bibliography).toContain('Sleep and Memory');
      expect(result.bibliography).toContain('2025');
    },
  );

  it('each style is really applied (MLA and Chicago used to come out as APA)', async () => {
    expect((await formatCitationsWithCsl([item], 'apa')).bibliography).toMatch(/^Doe, J\. \(2025\)/);
    expect((await formatCitationsWithCsl([item], 'mla')).bibliography).toMatch(/^Doe, Jane\. “Sleep and Memory\.”/);
    expect((await formatCitationsWithCsl([item], 'chicago-author-date')).bibliography).toMatch(/^Doe, Jane\. 2025\./);
  });

  it('exports valid-looking BibTeX and RIS from the same CSL-JSON', async () => {
    const bibtex = await exportCitationsBibtex([item]);
    expect(bibtex).toContain('@article{doe2025sleep');
    expect(bibtex).toContain('doi = {10.1234/example}');
    const ris = await exportCitationsRis([item]);
    expect(ris).toContain('TY  - JOUR');
    expect(ris).toContain('DO  - 10.1234/example');
    expect(ris).toContain('ER  -');
  });

  it('typesets in the chosen citation language, not the interface language', async () => {
    const two: CslJsonItem = { ...item, author: [{ family: 'Doe', given: 'Jane' }, { family: 'Roe', given: 'Rick' }] };
    const us = await formatCitationsWithCsl([two], 'mla', 'en-US');
    const uk = await formatCitationsWithCsl([two], 'mla', 'en-GB');
    const de = await formatCitationsWithCsl([two], 'mla', 'de-DE');
    expect(us.bibliography).toContain('“Sleep and Memory.”');
    expect(uk.bibliography).toContain('‘Sleep and Memory’.');
    expect(de.bibliography).toContain('und');
    // Unchanged default: existing outputs format as before.
    expect((await formatCitationsWithCsl([two], 'mla')).bibliography).toBe(us.bibliography);
  });

  it('Chinese uses the official CSL zh-CN terms', async () => {
    const three: CslJsonItem = {
      ...item,
      author: [{ family: 'Doe', given: 'Jane' }, { family: 'Roe', given: 'Rick' }, { family: 'Poe', given: 'Pat' }],
    };
    const mla = await formatCitationsWithCsl([three], 'mla', 'zh-CN');
    expect(mla.bibliography).toContain('Doe, Jane, 等.');
    expect(mla.bibliography).toContain('《Sleep and Memory》');
    expect((await formatCitationsWithCsl([three], 'apa', 'zh-CN')).citations[three.id]).toBe('(Doe等, 2025)');
  });

  it('GB/T 7714—2015 (author-date): national-standard names, "等" and citations', async () => {
    const four: CslJsonItem = {
      ...item,
      author: [{ family: 'Doe', given: 'Jane' }, { family: 'Roe', given: 'Rick' }, { family: 'Poe', given: 'Pat' }, { family: 'Lu', given: 'Li' }],
    };
    const zh: CslJsonItem = { id: 'wang2024', type: 'article', title: '睡眠与记忆', author: [{ family: '王', given: '小明' }], issued: { 'date-parts': [[2024]] } };
    const result = await formatCitationsWithCsl([four, zh], 'gb-t-7714-author-date', 'zh-CN');
    // Surnames in capitals with initials; "等" after three authors; year after the names.
    expect(result.bibliography).toContain('DOE J, ROE R, POE P, 等, 2025. Sleep and Memory[');
    expect(result.bibliography).toContain('DOI:10.1234/example');
    expect(result.bibliography).toContain('王小明, 2024. 睡眠与记忆[');
    expect(result.citations[four.id]).toBe('(Doe等, 2025)');
    expect(result.citations[zh.id]).toBe('(王, 2024)');
  });

  it('GB/T 7714 gives each type its code and lays out volume(issue): pages and publisher', async () => {
    const journal: CslJsonItem = { ...item, type: 'article-journal', volume: '12', issue: '3', page: '10-20' };
    const book: CslJsonItem = {
      id: 'li2020', type: 'book', title: '认知心理学', author: [{ family: '李', given: '明' }],
      issued: { 'date-parts': [[2020]] }, publisher: '科学出版社', 'publisher-place': '北京',
    };
    const result = await formatCitationsWithCsl([journal, book], 'gb-t-7714-author-date', 'zh-CN');
    // With a DOI the official style marks it as an online resource ([J/OL]).
    expect(result.bibliography).toContain('DOE J, 2025. Sleep and Memory[J/OL]. Journal of Sleep, 12(3): 10-20. DOI:10.1234/example.');
    const { DOI: _doi, ...printed } = journal;
    expect((await formatCitationsWithCsl([printed], 'gb-t-7714-author-date', 'zh-CN')).bibliography).toContain(
      'DOE J, 2025. Sleep and Memory[J]. Journal of Sleep, 12(3): 10-20.',
    );
    expect(result.bibliography).toContain('李明, 2020. 认知心理学[M]. 北京: 科学出版社.');
  });

  it('British English differs from US English only in dates, quotes and punctuation', () => {
    const us = '<locale xml:lang="en-US"><style-options punctuation-in-quote="true"/><date form="text"><date-part name="month" suffix=" "/></date><term name="open-quote">“</term><term name="and">and</term></locale>';
    const uk = britishLocale(us);
    expect(uk).toContain('xml:lang="en-GB"');
    expect(uk).toContain('punctuation-in-quote="false"');
    expect(uk).toContain('<date-part name="day" suffix=" "/><date-part name="month" suffix=" "/>');
    expect(uk).toContain('<term name="open-quote">‘</term>');
    expect(uk).toContain('<term name="and">and</term>');
  });

  it('GB/T 7714—2015 (numeric): numbered in the order first cited, three or more in a row joined', async () => {
    expect(numericCitation([3, 1, 2, 5])).toBe('[1–3,5]');
    expect(numericCitation([2, 1, 2])).toBe('[1,2]');
    expect(numericCitation([])).toBe('');
    const second: CslJsonItem = { id: 'wang2019', type: 'book', title: '睡眠与记忆', author: [{ family: '王', given: '小明' }], issued: { 'date-parts': [[2019]] }, publisher: '科学出版社', 'publisher-place': '北京' };
    const result = await formatCitationsWithCsl([item, second], 'gb-t-7714-numeric', 'zh-CN', ['wang2019', 'doe2025sleep']);
    expect(result.citations).toEqual({ wang2019: '[1]', doe2025sleep: '[2]' });
    expect(result.bibliography.split('\n')[0]).toBe('[1] 王小明. 睡眠与记忆[M]. 北京: 科学出版社, 2019.');
    expect(result.bibliography.split('\n')[1]).toMatch(/^\[2\] DOE J\. Sleep and Memory/);
  });

  it('GB/T 7714 numeric with pages: each paged work in its own brackets, pages after; the rest combined', () => {
    expect(numericCitationWithPages([{ n: 1 }, { n: 2 }, { n: 3 }])).toBe('[1–3]');
    expect(numericCitationWithPages([{ n: 3, page: 25 }])).toBe('[3]25');
    expect(numericCitationWithPages([{ n: 1 }, { n: 2 }, { n: 4, page: 12 }, { n: 4, page: 30 }, { n: 4, page: 12 }])).toBe('[1,2][4]12,30');
  });
});
