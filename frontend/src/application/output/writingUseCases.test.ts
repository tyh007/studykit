/**
 * v0.6 W4: writing on the board — a draft from chosen points, and
 * paragraph changes that touch only the paragraphs they must (several
 * people write the same text, one paragraph each).
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryResearchRepository } from '../research/researchRepository';
import { makeClaim, makeClaimEvidenceLink, makeEvidence, makeResearchLocator, makeResearchProject, makeWork } from '../../domain/__fixtures__/domain-fixtures';
import { composeFromPoints, insertParagraph, moveParagraph, orderBetween, renameSection, setSectionOwner, WritingError, documentOutline } from './writingUseCases';
import { addSection, addStatement, createOutput } from './outputUseCases';
import { stableStatementOrder } from '../../domain/output';

const P = 'p-001';
let repo: MemoryResearchRepository;
let n = 0;
const ids = { idFactory: (prefix: string) => `${prefix}_${++n}` };

beforeEach(async () => {
  repo = new MemoryResearchRepository();
  await repo.transact(async (tx) => {
    tx.putProject(makeResearchProject({ id: P }));
    tx.putWork(makeWork({ id: 'w-1', title: 'Walker 2004', projectIds: [P] }));
    tx.putEvidence(makeEvidence({ id: 'e-1', projectId: P, workId: 'w-1', status: 'verified', userInterpretation: 'Recall improved after sleep', locator: makeResearchLocator({ workId: 'w-1', pageNumber: 4 }) }));
    tx.putEvidence(makeEvidence({ id: 'e-2', projectId: P, workId: 'w-1', status: 'verified', userInterpretation: '只在年轻人中测过', locator: makeResearchLocator({ workId: 'w-1', pageNumber: 9 }) }));
    tx.putClaim(makeClaim({ id: 'c-2', projectId: P, title: 'Second point', body: 'Second because', argument: { order: 1 } }));
    tx.putClaim(makeClaim({ id: 'c-1', projectId: P, title: 'First point', body: 'Sleep helps', argument: { order: 0 }, aiSuggested: true }));
    tx.putClaim(makeClaim({ id: 'c-3', projectId: P, title: 'Not chosen', body: 'x' }));
    tx.putLink(makeClaimEvidenceLink({ id: 'l-1', projectId: P, claimId: 'c-1', evidenceId: 'e-1', relation: 'supports' }));
    tx.putLink(makeClaimEvidenceLink({ id: 'l-2', projectId: P, claimId: 'c-1', evidenceId: 'e-2', relation: 'qualifies' }));
  });
});

describe('composeFromPoints', () => {
  it('writes the chosen points in argument order, one section each, citing their excerpts; gaps do not stop it', async () => {
    const result = await composeFromPoints(
      repo,
      {
        projectId: P,
        pointIds: ['c-2', 'c-1'],
        title: '',
        phrases: { against: (x) => `反对：${x}`, againstBare: '反对。', limits: (x) => `范围：${x}`, limitsBare: '有范围。' },
      },
      ids,
    );
    expect(result).toMatchObject({ sections: 2, paragraphs: 3, citations: 2 });
    expect(result.output.title).toBe('First point');
    const outline = documentOutline(await repo.listOutputSections({ outputId: result.output.id }), await repo.listOutputStatements({ outputId: result.output.id }));
    expect(outline.map((o) => o.section.title)).toEqual(['First point', 'Second point']);
    const [first, limits] = outline[0]!.paragraphs;
    expect(first!.body).toBe('First point. Sleep helps.');
    // The joining words are the caller's; a Chinese note ends with a full-width stop.
    expect(limits!.body).toBe('范围：只在年轻人中测过。');
    // Where it came from is recorded: the point, which the AI first suggested.
    expect(first!.origin).toEqual({ kind: 'argument', claimId: 'c-1', pointFromAi: true });
    // Numbered from 1: there is room before the first paragraph.
    expect(outline[0]!.paragraphs.map((p) => p.order)).toEqual([1, 2]);
    const supports = await repo.listStatementSupports({ outputId: result.output.id });
    expect(supports.map((s) => [s.ref.id, s.relation])).toEqual([
      ['e-1', 'supports'],
      ['e-2', 'qualifies'],
    ]);
  });

  it('needs at least one point', async () => {
    await expect(composeFromPoints(repo, { projectId: P, pointIds: ['nope'], title: 'x' })).rejects.toBeInstanceOf(WritingError);
  });
});

describe('paragraphs', () => {
  async function section() {
    const output = await createOutput(repo, { projectId: P, title: 'Text' });
    const s = await addSection(repo, { outputId: output.id, title: 'One' });
    return s.id;
  }

  it('orders between neighbours without renumbering others', () => {
    expect(orderBetween(undefined, undefined)).toBe(1);
    expect(orderBetween(1, 2)).toBe(1.5);
    expect(orderBetween(undefined, 1)).toBe(0.5);
    expect(orderBetween(3, undefined)).toBe(4);
    expect(orderBetween(undefined, 0)).toBeNull();
    expect(orderBetween(2, 2)).toBeNull();
  });

  it('a new paragraph between two changes nothing else', async () => {
    const sectionId = await section();
    const a = await insertParagraph(repo, { sectionId, after: null, body: 'A' });
    const c = await insertParagraph(repo, { sectionId, after: a.id, body: 'C' });
    const before = await repo.listOutputStatements({ sectionId });
    const b = await insertParagraph(repo, { sectionId, after: a.id, body: 'B' });
    const after = await repo.listOutputStatements({ sectionId });
    expect(stableStatementOrder(after).map((s) => s.body)).toEqual(['A', 'B', 'C']);
    for (const s of before) expect(after.find((x) => x.id === s.id)).toEqual(s);
    expect(b.origin).toEqual({ kind: 'written' });
    expect(c.order).toBeGreaterThan(b.order);
  });

  it('a text numbered from 0 is renumbered once when a paragraph goes first', async () => {
    const sectionId = await section();
    await addStatement(repo, { sectionId, body: 'old first' });
    await addStatement(repo, { sectionId, body: 'old second' });
    await insertParagraph(repo, { sectionId, after: null, body: 'new first' });
    const list = stableStatementOrder(await repo.listOutputStatements({ sectionId }));
    expect(list.map((s) => [s.body, s.order])).toEqual([
      ['new first', 1],
      ['old first', 2],
      ['old second', 3],
    ]);
  });

  it('a move swaps two paragraphs and leaves the rest', async () => {
    const sectionId = await section();
    const a = await insertParagraph(repo, { sectionId, after: null, body: 'A' });
    const b = await insertParagraph(repo, { sectionId, after: a.id, body: 'B' });
    const c = await insertParagraph(repo, { sectionId, after: b.id, body: 'C' });
    await moveParagraph(repo, { statementId: c.id, offset: -1 });
    const list = stableStatementOrder(await repo.listOutputStatements({ sectionId }));
    expect(list.map((s) => s.body)).toEqual(['A', 'C', 'B']);
    expect(list[0]).toEqual(a);
  });

  it('an empty paragraph is refused', async () => {
    const sectionId = await section();
    await expect(insertParagraph(repo, { sectionId, after: null, body: '  ' })).rejects.toBeInstanceOf(WritingError);
  });

  it('a section can be given to someone, renamed, and given back', async () => {
    const sectionId = await section();
    expect((await setSectionOwner(repo, { sectionId, owner: 'u-li' })).owner).toBe('u-li');
    await renameSection(repo, { sectionId, title: 'Methods' });
    const cleared = await setSectionOwner(repo, { sectionId, owner: null });
    expect(cleared.owner).toBeUndefined();
    expect(cleared.title).toBe('Methods');
  });
});
