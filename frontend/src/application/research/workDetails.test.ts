import { describe, expect, it } from 'vitest';
import { makeWork } from '../../domain/__fixtures__/domain-fixtures';
import { isWork } from '../../domain/research';
import { MemoryResearchRepository } from './researchRepository';
import { checkWorkDetails, updateWorkDetails, USER_PROVIDER_ID, WorkDetailsError, workDetailsOf } from './workDetails';

const AT = '2026-12-04T10:00:00.000Z';

async function setup(overrides: Parameters<typeof makeWork>[0] = {}) {
  const repository = new MemoryResearchRepository();
  const work = makeWork(overrides);
  await repository.transact(async (tx) => {
    tx.putWork(work);
  });
  return { repository, work };
}

describe('updateWorkDetails', () => {
  it('saves the changed fields and records the user as their source; the rest keep theirs', async () => {
    const { repository, work } = await setup();
    const saved = await updateWorkDetails(
      repository,
      work.id,
      { ...workDetailsOf(work), workType: 'journal-article', volume: ' 12 ', issue: '3', pages: '10-20' },
      AT,
    );
    expect(saved).toMatchObject({ workType: 'journal-article', volume: '12', issue: '3', pages: '10-20', title: work.title });
    expect(saved.metadataProvenance.volume).toEqual({ providerId: USER_PROVIDER_ID, at: AT });
    expect(saved.metadataProvenance.workType).toEqual({ providerId: USER_PROVIDER_ID, at: AT });
    expect(saved.metadataProvenance.title).toEqual(work.metadataProvenance.title);
    expect(saved.metadataProvenance.publisher).toBeUndefined();
    expect(await repository.getWork(work.id)).toEqual(saved);
    expect(isWork(saved)).toBe(true);
  });

  it('removes a cleared field and its source', async () => {
    const { repository, work } = await setup({ volume: '7', metadataProvenance: { ...makeWork().metadataProvenance, volume: { providerId: 'openalex', at: AT } } });
    const saved = await updateWorkDetails(repository, work.id, { ...workDetailsOf(work), volume: '  ', year: '', venue: '' }, AT);
    expect('volume' in saved).toBe(false);
    expect('year' in saved).toBe(false);
    expect('venue' in saved).toBe(false);
    expect(saved.metadataProvenance.volume).toBeUndefined();
    expect(saved.metadataProvenance.year).toBeUndefined();
  });

  it('writes nothing when nothing changed', async () => {
    const { repository, work } = await setup();
    let writes = 0;
    const transact = repository.transact.bind(repository);
    repository.transact = (fn) => {
      writes += 1;
      return transact(fn);
    };
    const same = await updateWorkDetails(repository, work.id, { ...workDetailsOf(work), title: ` ${work.title} ` }, AT);
    expect(same).toBe(work);
    expect(writes).toBe(0);
  });

  it('splits authors one per line and drops blank ones', async () => {
    const { repository, work } = await setup();
    const saved = await updateWorkDetails(repository, work.id, { ...workDetailsOf(work), authors: ['Doe, J.', '', '  王小明 '] }, AT);
    expect(saved.authors).toEqual(['Doe, J.', '王小明']);
    expect(saved.metadataProvenance.authors?.providerId).toBe(USER_PROVIDER_ID);
  });

  it('rejects a missing title, a bad year and overlong text', async () => {
    const { repository, work } = await setup();
    const base = workDetailsOf(work);
    expect(checkWorkDetails({ ...base, title: ' ' })).toEqual(['title-missing']);
    expect(checkWorkDetails({ ...base, year: '20x5' })).toEqual(['year-invalid']);
    expect(checkWorkDetails({ ...base, year: '0' })).toEqual(['year-invalid']);
    expect(checkWorkDetails({ ...base, publisher: 'x'.repeat(301) })).toEqual(['too-long']);
    await expect(updateWorkDetails(repository, work.id, { ...base, title: '' }, AT)).rejects.toBeInstanceOf(WorkDetailsError);
    expect(await repository.getWork(work.id)).toEqual(work);
  });
});
