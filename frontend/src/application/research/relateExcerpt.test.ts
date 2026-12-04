import { describe, expect, it } from 'vitest';
import { makeClaim, makeEvidence, makeResearchLocator, makeWork } from '../../domain/__fixtures__/domain-fixtures';
import type { Evidence } from '../../domain/research';
import { MemoryResearchRepository } from './researchRepository';
import { RelateError, relateExcerptToPoint, undoRelate, unrelate } from './relateExcerpt';

const P = 'p-001';

async function setup(evidence: Partial<Evidence> = {}) {
  const repository = new MemoryResearchRepository();
  let n = 0;
  await repository.transact(async (tx) => {
    tx.putWork(makeWork({ projectIds: [P] }));
    tx.putClaim(makeClaim({ id: 'c1', title: 'Sleep helps memory' }));
    tx.putEvidence(makeEvidence({ id: 'e1', ...evidence }));
  });
  const input = (relation: 'supports' | 'contradicts' | 'qualifies' = 'supports') => ({
    projectId: P,
    evidenceId: 'e1',
    claimId: 'c1',
    relation,
    idFactory: () => `l${++n}`,
    at: '2026-12-04T12:00:00.000Z',
  });
  return { repository, input };
}

describe('relateExcerptToPoint', () => {
  it('writes the relation; a verified excerpt is left as it was', async () => {
    const { repository, input } = await setup();
    const before = await repository.getEvidence('e1');
    const result = await relateExcerptToPoint(repository, input('contradicts'));
    expect(result).toMatchObject({ created: true, link: { id: 'l1', claimId: 'c1', evidenceId: 'e1', relation: 'contradicts', authorType: 'user' } });
    expect(result.verifiedFrom).toBeUndefined();
    expect(await repository.listLinks({ projectId: P })).toHaveLength(1);
    expect(await repository.getEvidence('e1')).toEqual(before);
  });

  it('choosing the relation verifies a candidate excerpt, with the relation as its meaning', async () => {
    const { repository, input } = await setup({ status: 'candidate', userInterpretation: '' });
    const result = await relateExcerptToPoint(repository, input('qualifies'));
    const evidence = await repository.getEvidence('e1');
    expect(evidence).toMatchObject({ status: 'verified', userInterpretation: 'Qualifies: Sleep helps memory' });
    expect(result.verifiedFrom?.status).toBe('candidate');
  });

  it('keeps what the reader wrote about the excerpt', async () => {
    const { repository, input } = await setup({ status: 'candidate', userInterpretation: 'Only in adults' });
    await relateExcerptToPoint(repository, input());
    expect((await repository.getEvidence('e1'))?.userInterpretation).toBe('Only in adults');
  });

  it('the same relation twice is one relation', async () => {
    const { repository, input } = await setup();
    await relateExcerptToPoint(repository, input());
    const again = await relateExcerptToPoint(repository, input());
    expect(again.created).toBe(false);
    expect(await repository.listLinks({ projectId: P })).toHaveLength(1);
  });

  it('refuses an excerpt without an exact place, a set-aside one, or a missing one — and writes nothing', async () => {
    const noPlace = await setup({ status: 'candidate', userInterpretation: '', locator: { ...makeResearchLocator(), pageNumber: undefined, start: undefined, end: undefined } as never });
    await expect(relateExcerptToPoint(noPlace.repository, noPlace.input())).rejects.toMatchObject({ problem: 'locator-incomplete' });
    expect(await noPlace.repository.listLinks({ projectId: P })).toEqual([]);
    expect((await noPlace.repository.getEvidence('e1'))?.status).toBe('candidate');

    const rejected = await setup({ status: 'rejected' });
    await expect(relateExcerptToPoint(rejected.repository, rejected.input())).rejects.toMatchObject({ problem: 'rejected' });

    const missing = await setup();
    await expect(relateExcerptToPoint(missing.repository, { ...missing.input(), claimId: 'nope' })).rejects.toBeInstanceOf(RelateError);
  });
});

describe('undoRelate and unrelate', () => {
  it('undo takes back the relation and the verification it made', async () => {
    const { repository, input } = await setup({ status: 'candidate', userInterpretation: '' });
    const result = await relateExcerptToPoint(repository, input());
    await undoRelate(repository, result);
    expect(await repository.listLinks({ projectId: P })).toEqual([]);
    expect(await repository.getEvidence('e1')).toMatchObject({ status: 'candidate', userInterpretation: '' });
  });

  it('undo keeps the verification when another relation now relies on it', async () => {
    const { repository, input } = await setup({ status: 'candidate', userInterpretation: '' });
    const first = await relateExcerptToPoint(repository, input('supports'));
    await relateExcerptToPoint(repository, input('qualifies'));
    await undoRelate(repository, first);
    expect((await repository.listLinks({ projectId: P })).map((l) => l.relation)).toEqual(['qualifies']);
    expect((await repository.getEvidence('e1'))?.status).toBe('verified');
  });

  it('removing a relation leaves the excerpt verified', async () => {
    const { repository, input } = await setup({ status: 'candidate', userInterpretation: '' });
    const result = await relateExcerptToPoint(repository, input());
    await unrelate(repository, result.link.id);
    expect(await repository.listLinks({ projectId: P })).toEqual([]);
    expect((await repository.getEvidence('e1'))?.status).toBe('verified');
  });
});
