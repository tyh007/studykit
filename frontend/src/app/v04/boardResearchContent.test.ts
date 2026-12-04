import { describe, expect, it } from 'vitest';
import { makeClaim, makeClaimEvidenceLink, makeEvidence, makeWork } from '../../domain/__fixtures__/domain-fixtures';
import { buildBoardArgument, buildBoardContent } from './boardResearchContent';
import type { Disagreement } from '../../domain/brainstorm';

describe('board content from research data', () => {
  const works = [
    makeWork({ id: 'w2', title: 'Zebra study', assetIds: [] }),
    makeWork({ id: 'w1', title: 'Alpha study', assetIds: ['a1'], year: 2020 }),
  ];
  const locator = (page?: number, start?: number) => ({ kind: 'pdf-page' as const, workId: 'w1', capturedAt: '2026-12-01T00:00:00Z', ...(page !== undefined ? { pageNumber: page } : {}), ...(start !== undefined ? { start, end: start + 5 } : {}) });
  const evidence = [
    makeEvidence({ id: 'late', workId: 'w1', locator: locator(9), exactQuote: ' later ' }),
    makeEvidence({ id: 'gone', workId: 'w1', locator: locator(1), status: 'rejected' }),
    makeEvidence({ id: 'nopage', workId: 'w1', locator: locator() }),
    makeEvidence({ id: 'early-b', workId: 'w1', locator: locator(2, 50) }),
    makeEvidence({ id: 'early-a', workId: 'w1', locator: locator(2, 10) }),
  ];

  it('lists sources by title, marks which can be read, and orders excerpts by page and position', () => {
    const content = buildBoardContent(works, evidence, [makeClaim({ id: 'c1', title: '', body: 'Body only' })]);
    expect(content.loaded).toBe(true);
    expect(content.sources.map((s) => [s.id, s.readable])).toEqual([['w1', true], ['w2', false]]);
    expect(content.excerptsByWork.get('w1')!.map((e) => e.id)).toEqual(['early-a', 'early-b', 'late', 'nopage']);
    expect(content.excerptsById.get('late')).toMatchObject({ quote: 'later', page: 9 });
    expect(content.excerptsById.has('gone')).toBe(false);
    expect(content.pointsById.get('c1')).toEqual({ id: 'c1', title: 'Body only', body: 'Body only' });
  });

  it('builds the argument for the outline lens: argument order, four parts, only checked excerpts cited', () => {
    const claims = [
      makeClaim({ id: 'c2', title: 'Second', body: '', argument: { order: 1, noLimits: true } }),
      makeClaim({ id: 'c1', title: 'First', body: ' Because replay ', argument: { order: 0, noCounter: true } }),
    ];
    const ev = [
      makeEvidence({ id: 'ok', workId: 'w1', locator: locator(4), exactQuote: ' checked quote ', status: 'verified' }),
      makeEvidence({ id: 'unchecked', workId: 'w1', locator: locator(5), status: 'candidate' }),
    ];
    const links = [
      makeClaimEvidenceLink({ id: 'l1', claimId: 'c1', evidenceId: 'ok', relation: 'supports' }),
      makeClaimEvidenceLink({ id: 'l2', claimId: 'c1', evidenceId: 'unchecked', relation: 'contradicts' }),
      makeClaimEvidenceLink({ id: 'l3', claimId: 'c2', evidenceId: 'ok', relation: 'qualifies' }),
    ];
    const argument = buildBoardArgument(claims, ev, links);
    expect(argument.map((p) => p.id)).toEqual(['c1', 'c2']);
    expect(argument[0]).toMatchObject({
      title: 'First',
      reasoning: 'Because replay',
      evidence: [{ id: 'l1', excerptId: 'ok', workId: 'w1', quote: 'checked quote', page: 4 }],
      counter: [],
      noCounter: true,
      gaps: ['limits'],
    });
    expect(argument[1]).toMatchObject({ limits: [{ excerptId: 'ok' }], noLimits: true, gaps: ['evidence', 'reasoning', 'counter'] });
    expect(buildBoardContent(works, ev, claims, links).argument).toEqual(argument);
  });
});

describe('research gaps for the gaps lens', () => {
  const loc = (workId: string, page: number) => ({ kind: 'pdf-page' as const, workId, assetId: 'a', pageNumber: page, capturedAt: '2026-12-01T00:00:00Z' });
  const works = [makeWork({ id: 'w1' }), makeWork({ id: 'w2' })];
  const kinds = (content: ReturnType<typeof buildBoardContent>) => (content.gaps ?? []).map((g) => [g.kind, g.ref?.id ?? null]);

  it('finds unsupported, single-source, unanswered and reason-less points, loose excerpts and open disagreements', () => {
    const claims = [
      makeClaim({ id: 'none', title: 'Nothing yet', body: '' }),
      makeClaim({ id: 'one', title: 'One source', body: 'Because' }),
      makeClaim({ id: 'two', title: 'Two sources but contested', body: '' }),
      makeClaim({ id: 'done', title: 'Done', body: 'Because' }),
    ];
    const evidence = [
      makeEvidence({ id: 'a', workId: 'w1', locator: loc('w1', 1) }),
      makeEvidence({ id: 'b', workId: 'w2', locator: loc('w2', 2) }),
      makeEvidence({ id: 'c', workId: 'w1', locator: loc('w1', 3) }),
      makeEvidence({ id: 'loose', workId: 'w1', locator: loc('w1', 4) }),
    ];
    const links = [
      makeClaimEvidenceLink({ id: 'l1', claimId: 'one', evidenceId: 'a', relation: 'supports' }),
      makeClaimEvidenceLink({ id: 'l2', claimId: 'two', evidenceId: 'a', relation: 'supports' }),
      makeClaimEvidenceLink({ id: 'l3', claimId: 'two', evidenceId: 'b', relation: 'supports' }),
      makeClaimEvidenceLink({ id: 'l4', claimId: 'two', evidenceId: 'c', relation: 'contradicts' }),
      makeClaimEvidenceLink({ id: 'l5', claimId: 'done', evidenceId: 'a', relation: 'supports' }),
      makeClaimEvidenceLink({ id: 'l6', claimId: 'done', evidenceId: 'b', relation: 'supports' }),
    ];
    const disagreements = [
      { id: 'd1', projectId: 'p-001', claimId: 'done', question: 'Is the effect real?', status: 'open' },
      { id: 'd2', projectId: 'p-001', claimId: null, question: 'Which method?', status: 'open' },
      { id: 'd3', projectId: 'p-001', claimId: null, question: 'Old one', status: 'settled' },
    ] as unknown as Disagreement[];
    const content = buildBoardContent(works, evidence, claims, links, disagreements);
    expect(kinds(content)).toEqual([
      ['no-support', 'none'],
      ['no-reasoning', 'none'],
      ['single-source', 'one'],
      ['contested', 'two'],
      ['unconnected-excerpt', 'loose'],
      ['open-disagreement', 'done'],
      ['open-disagreement', null],
    ]);
    expect(content.gaps!.find((g) => g.kind === 'open-disagreement' && !g.ref)?.title).toBe('Which method?');
  });
});
