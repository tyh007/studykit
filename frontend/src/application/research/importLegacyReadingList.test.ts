import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryResearchRepository } from './researchRepository';
import { importLegacyReadingList, listLegacyReadingLists, readingListIds, type LegacyReadingListSource } from './importLegacyReadingList';
import { loadProvenanceReport } from './provenanceReport';
import { makeWork } from '../../domain/__fixtures__/domain-fixtures';
import { makeWorkIdFromIdentifiers } from '../../domain/research';

const T = '2025-04-01T10:00:00.000Z';

const source = (): LegacyReadingListSource => ({
  listReadingLists: async () => [
    { id: 'RL1', name: 'Week 3: sleep', description: 'What to read before the seminar', created_at: T },
    { id: 'RL2', name: 'Old', deleted_at: T },
  ],
  getReadingList: async (id) => ({
    id,
    name: 'Week 3: sleep',
    description: 'What to read before the seminar',
    created_at: T,
    items: [
      {
        item_id: 'I2',
        citation_item_id: 'C2',
        sort_order: 2,
        title: 'Sleep-dependent learning',
        creators_json: [{ firstName: 'Matthew', lastName: 'Walker', creatorType: 'author' }, { lastName: 'Ed', firstName: 'X', creatorType: 'editor' }],
        issued_year: 2004,
        doi: 'https://doi.org/10.1016/J.NEURON.2004.09.012',
        notes: 'Start with the figures.',
      },
      { item_id: 'I1', citation_item_id: 'C1', sort_order: 1, title: 'Naps and memory', creators_json: [{ name: 'Mednick Lab', creatorType: 'author' }], notes: '  ' },
      { item_id: 'I3', citation_item_id: 'C3', sort_order: 3, title: '  ' },
    ],
  }),
});

let repo: MemoryResearchRepository;
beforeEach(() => {
  repo = new MemoryResearchRepository();
});

describe('reading lists of the old literature hub (ADR-004)', () => {
  it('lists them, minus deleted ones, and knows which were brought in', async () => {
    expect(await listLegacyReadingLists(repo, source())).toEqual([{ listId: 'RL1', name: 'Week 3: sleep', projectId: null }]);
    await importLegacyReadingList(repo, source(), { readingListId: 'RL1', now: T });
    expect((await listLegacyReadingLists(repo, source()))[0]!.projectId).toBe('lr_RL1');
  });

  it('becomes a project of unread sources, with item notes as imported writing', async () => {
    const report = await importLegacyReadingList(repo, source(), { readingListId: 'RL1', now: T });
    expect(report).toEqual({ projectId: 'lr_RL1', works: { added: 2, alreadyThere: 0 }, notes: 1, skippedUntitled: 1 });
    expect(await repo.getProject('lr_RL1')).toMatchObject({ name: 'Week 3: sleep', livingBrief: 'What to read before the seminar', authorType: 'imported' });
    const works = await repo.listWorks({ projectId: 'lr_RL1' });
    expect(works.find((w) => w.title === 'Sleep-dependent learning')).toMatchObject({
      authors: ['Walker, Matthew'],
      year: 2004,
      identifiers: { doi: '10.1016/j.neuron.2004.09.012' },
      readingStatus: 'unread',
      assetIds: [],
    });
    expect(works.find((w) => w.title === 'Naps and memory')?.authors).toEqual(['Mednick Lab']);
    const [note] = await repo.listOutputStatements({ outputId: readingListIds.notesOutput('RL1') });
    expect(note).toMatchObject({ body: 'Sleep-dependent learning: Start with the figures.', origin: { kind: 'imported' } });
    expect((await loadProvenanceReport(repo, readingListIds.notesOutput('RL1'))).bySource).toMatchObject({ imported: 1, own: 0 });
  });

  it('runs again without duplicating, keeps edits, and reuses a source the user already has', async () => {
    const id = makeWorkIdFromIdentifiers({ doi: '10.1016/j.neuron.2004.09.012' }, 'x', [], undefined);
    await repo.transact(async (tx) => tx.putWork(makeWork({ id, title: 'Mine', identifiers: { doi: '10.1016/j.neuron.2004.09.012' }, projectIds: ['p-other'] })));
    const first = await importLegacyReadingList(repo, source(), { readingListId: 'RL1', now: T });
    expect(first.works).toEqual({ added: 1, alreadyThere: 1 });
    expect(await repo.getWork(id)).toMatchObject({ title: 'Mine', projectIds: ['p-other', 'lr_RL1'] });
    const [note] = await repo.listOutputStatements({ outputId: readingListIds.notesOutput('RL1') });
    await repo.transact(async (tx) => tx.putOutputStatement({ ...note!, body: 'Edited.' }));
    const again = await importLegacyReadingList(repo, source(), { readingListId: 'RL1', now: T });
    expect(again).toMatchObject({ works: { added: 0, alreadyThere: 2 }, notes: 0 });
    expect((await repo.listOutputStatements({ outputId: readingListIds.notesOutput('RL1') })).map((s) => s.body)).toEqual(['Edited.']);
  });
});
