import { beforeEach, describe, expect, it } from 'vitest';
import { makeWork, makeWorkAsset } from '../../domain/__fixtures__/domain-fixtures';
import { MemoryResearchRepository } from './researchRepository';
import { forgetOpenSources, readSourcePages, type PdfOpener } from './sourceText';

beforeEach(() => forgetOpenSources());

async function setup(withFile = true) {
  const repository = new MemoryResearchRepository();
  await repository.transact(async (tx) => {
    tx.putWork(makeWork({ id: 'w-1', title: 'Baddeley 2000', identifiers: {}, projectIds: withFile ? ['p-001'] : [], assetIds: withFile ? ['asset-1'] : [] }));
    if (withFile) tx.putWorkAsset(makeWorkAsset({ id: 'asset-1', workId: 'w-1' }));
  });
  let opened = 0;
  const opener: PdfOpener = async () => {
    opened += 1;
    return { numPages: 5, pageText: async (n) => `text of page ${n}` };
  };
  const sourceAssets = { getBlob: async () => new Blob(['%PDF']) };
  return { repository, opener, sourceAssets, opened: () => opened };
}

describe("reading a source's pages (AI agent plan §2)", () => {
  it('reads up to three pages from the one asked, kept within the file; the file is opened once', async () => {
    const { repository, opener, sourceAssets, opened } = await setup();
    const deps = { repository, sourceAssets, opener };
    expect(await readSourcePages(deps, 'w-1', 2, 2)).toEqual({
      title: 'Baddeley 2000',
      total: 5,
      pages: [
        { page: 2, text: 'text of page 2' },
        { page: 3, text: 'text of page 3' },
      ],
    });
    expect((await readSourcePages(deps, 'w-1', 4, 10)).pages.map((p) => p.page)).toEqual([4, 5]);
    expect((await readSourcePages(deps, 'w-1', 99)).pages.map((p) => p.page)).toEqual([5]);
    expect(opened()).toBe(1);
  });

  it('a source without a file says so', async () => {
    const { repository, opener } = await setup(false);
    await expect(readSourcePages({ repository, opener }, 'w-1', 1)).rejects.toThrow('no file attached');
    await expect(readSourcePages({ repository, opener }, 'w-404', 1)).rejects.toThrow('not in the project');
  });
});
