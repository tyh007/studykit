import { describe, expect, it } from 'vitest';
import { importFromZotero, type ZoteroClient } from './importFromZotero';
import { MemoryResearchRepository } from './researchRepository';

function client(items: Array<Record<string, unknown>>): ZoteroClient {
  return {
    importCollectionItems: async () => ({ citationItems: items }),
    listCollections: async () => ({ collections: [] }),
  };
}

const article = {
  id: 'z1',
  title: 'Sleep and memory consolidation',
  creators_json: [{ lastName: 'Doe', firstName: 'Jane' }],
  issued_year: 2025,
  publisher: 'Elsevier',
  csl_json: {
    type: 'article-journal',
    'container-title': 'Journal of Sleep',
    volume: '12',
    issue: 3,
    page: '10-20',
    publisher: 'Elsevier',
    'publisher-place': 'Amsterdam',
  },
};

describe('importFromZotero details', () => {
  it('reads type, journal, volume, issue, pages, publisher and place from the CSL data', async () => {
    const repository = new MemoryResearchRepository();
    const { works } = await importFromZotero(repository, { projectId: 'p1', collectionId: 'c1', zotero: client([article]) });
    expect(works[0]).toMatchObject({
      venue: 'Journal of Sleep',
      workType: 'journal-article',
      volume: '12',
      issue: '3',
      pages: '10-20',
      publisher: 'Elsevier',
      publisherPlace: 'Amsterdam',
    });
    expect(works[0]!.metadataProvenance.pages?.providerId).toBe('zotero');
  });

  it('without CSL data, keeps the old publisher-as-venue and takes the Zotero item type', async () => {
    const repository = new MemoryResearchRepository();
    const { works } = await importFromZotero(repository, {
      projectId: 'p1',
      collectionId: 'c1',
      zotero: client([{ id: 'z2', title: 'A book', publisher: 'MIT Press', item_type: 'book' }]),
    });
    expect(works[0]).toMatchObject({ venue: 'MIT Press', workType: 'book', publisher: 'MIT Press' });
  });

  it('fills only the gaps of a work already in the library', async () => {
    const repository = new MemoryResearchRepository();
    const first = await importFromZotero(repository, { projectId: 'p1', collectionId: 'c1', zotero: client([{ ...article, csl_json: {} }]) });
    const id = first.works[0]!.id;
    const corrected = { ...(await repository.getWork(id))!, pages: '11-21' };
    await repository.transact(async (tx) => {
      tx.putWork(corrected);
    });
    const { works } = await importFromZotero(repository, { projectId: 'p2', collectionId: 'c1', zotero: client([article]) });
    expect(works[0]).toMatchObject({ pages: '11-21', volume: '12', workType: 'journal-article', projectIds: ['p1', 'p2'] });
  });
});
