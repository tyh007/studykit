import { describe, expect, it } from 'vitest';
import { makeClaim, makeEvidence } from '../../domain/__fixtures__/domain-fixtures';
import { isClaim, isEvidence } from '../../domain/research';
import { withAuthorStamps } from './authorStamps';
import { MemoryResearchRepository } from './researchRepository';

describe('withAuthorStamps', () => {
  it('records who created and changed a record, and that it is shared', async () => {
    let user = 'u-me';
    const repository = withAuthorStamps(new MemoryResearchRepository(), () => user);
    const claim = makeClaim({ id: 'c1', createdAt: '2026-12-04T10:00:00.000Z', updatedAt: '2026-12-04T10:00:00.000Z' });
    await repository.transact(async (tx) => tx.putClaim(claim));
    expect(await repository.getClaim('c1')).toMatchObject({ createdBy: 'u-me', updatedBy: 'u-me', visibility: 'shared' });

    user = 'u-li';
    const stored = (await repository.getClaim('c1'))!;
    await repository.transact(async (tx) => tx.putClaim({ ...stored, title: 'Edited', updatedAt: '2026-12-04T11:00:00.000Z' }));
    const edited = await repository.getClaim('c1');
    expect(edited).toMatchObject({ createdBy: 'u-me', updatedBy: 'u-li' });
    expect(isClaim(edited)).toBe(true);
  });

  it('never guesses the author of a record from before', async () => {
    const repository = withAuthorStamps(new MemoryResearchRepository(), () => 'u-me');
    const old = makeEvidence({ id: 'e1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-06-01T00:00:00.000Z' });
    await repository.transact(async (tx) => tx.putEvidence(old));
    const stored = await repository.getEvidence('e1');
    expect(stored?.createdBy).toBeUndefined();
    expect(stored).toMatchObject({ updatedBy: 'u-me', visibility: 'shared' });
    expect(isEvidence(stored)).toBe(true);
  });

  it('a bad stamp fails the record check', () => {
    expect(isClaim({ ...makeClaim(), visibility: 'everyone' })).toBe(false);
    expect(isClaim({ ...makeClaim(), createdBy: '' })).toBe(false);
  });
});
