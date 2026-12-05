import { describe, expect, it } from 'vitest';
import { MemoryResearchRepository } from './researchRepository';
import { listEvidenceLibrary, reuseEvidence } from './evidenceLibrary';
import { makeEvidence, makeResearchLocator, makeResearchProject, makeWork } from '../../domain/__fixtures__/domain-fixtures';

const W = 'w-1';

async function seed(): Promise<MemoryResearchRepository> {
  const repo = new MemoryResearchRepository();
  await repo.transact(async (tx) => {
    tx.putProject(makeResearchProject({ id: 'old', name: 'Sleep 2025' }));
    tx.putProject(makeResearchProject({ id: 'new', name: 'Naps' }));
    tx.putWork(makeWork({ id: W, title: 'Walker 2004', projectIds: ['old'], identifiers: { doi: '10.1/w1' } }));
    const at = (page: number) => makeResearchLocator({ workId: W, pageNumber: page });
    tx.putEvidence(
      makeEvidence({ id: 'e-mine', projectId: 'old', workId: W, locator: at(4), exactQuote: 'Recall rose.', userInterpretation: 'Supports it', status: 'verified', createdBy: 'u-me', updatedAt: '2026-11-01T00:00:00.000Z' }),
    );
    tx.putEvidence(makeEvidence({ id: 'e-draft', projectId: 'old', workId: W, locator: at(5), exactQuote: 'Maybe.', userInterpretation: '', status: 'candidate', createdBy: 'u-me' }));
    tx.putEvidence(makeEvidence({ id: 'e-other', projectId: 'old', workId: W, locator: at(6), exactQuote: 'Theirs.', userInterpretation: 'x', status: 'verified', createdBy: 'u-ben' }));
  });
  return repo;
}

describe('evidence library (W7)', () => {
  it('lists what I verified in my other projects', async () => {
    const repo = await seed();
    const list = await listEvidenceLibrary(repo, { projectId: 'new', userId: 'u-me' });
    expect(list).toEqual([
      expect.objectContaining({ id: 'e-mine', rootId: 'e-mine', projectName: 'Sleep 2025', workTitle: 'Walker 2004', quote: 'Recall rose.', page: 4, here: false }),
    ]);
    // Not the project's own excerpts.
    expect(await listEvidenceLibrary(repo, { projectId: 'old', userId: 'u-me' })).toEqual([]);
  });

  it('reusing makes a verified copy here that keeps where it came from, and brings its source', async () => {
    const repo = await seed();
    const copy = await reuseEvidence(repo, { evidenceId: 'e-mine', projectId: 'new', idFactory: () => 'e-copy' });
    expect(copy).toMatchObject({
      id: 'e-copy',
      projectId: 'new',
      workId: W,
      exactQuote: 'Recall rose.',
      userInterpretation: 'Supports it',
      status: 'verified',
      reusedFrom: { projectId: 'old', evidenceId: 'e-mine', verifiedBy: 'u-me', verifiedAt: '2026-11-01T00:00:00.000Z' },
    });
    expect(copy.locator.pageNumber).toBe(4);
    expect((await repo.getWork(W))?.projectIds).toEqual(['old', 'new']);
    // The original is untouched.
    expect((await repo.getEvidence('e-mine'))?.projectId).toBe('old');

    // Once here, it is not copied again, and the library says so.
    expect((await reuseEvidence(repo, { evidenceId: 'e-mine', projectId: 'new', idFactory: () => 'e-twice' })).id).toBe('e-copy');
    expect((await listEvidenceLibrary(repo, { projectId: 'new', userId: 'u-me' }))[0]).toMatchObject({ id: 'e-mine', here: true });
  });

  it('a copy of a copy points at the first excerpt, and appears once in the library', async () => {
    const repo = await seed();
    await repo.transact(async (tx) => tx.putProject(makeResearchProject({ id: 'third', name: 'Dreams' })));
    await reuseEvidence(repo, { evidenceId: 'e-mine', projectId: 'new', idFactory: () => 'e-copy' });
    const again = await reuseEvidence(repo, { evidenceId: 'e-copy', projectId: 'third', idFactory: () => 'e-copy2' });
    expect(again.reusedFrom).toMatchObject({ projectId: 'old', evidenceId: 'e-mine', verifiedBy: 'u-me' });
    const list = await listEvidenceLibrary(repo, { projectId: 'third', userId: 'u-me' });
    expect(list.map((x) => x.rootId)).toEqual(['e-mine']);
    expect(list[0]!.here).toBe(true);
  });

  it('only a verified excerpt can be reused', async () => {
    const repo = await seed();
    await expect(reuseEvidence(repo, { evidenceId: 'e-draft', projectId: 'new' })).rejects.toThrow(/verified/);
    await expect(reuseEvidence(repo, { evidenceId: 'missing', projectId: 'new' })).rejects.toThrow(/not found/);
  });
});
