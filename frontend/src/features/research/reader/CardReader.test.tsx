/**
 * v0.6 — reading inside a board card: select → "Excerpt this" saves an
 * excerpt with its page. The PDF viewer is stubbed with selectable text
 * and reports a page count; the use case and repository are real.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const resolveSource = vi.fn(async () => ({ kind: 'ok', source: { kind: 'local-blob', assetId: 'asset-1' } }) as unknown);

vi.mock('./PdfViewer', () => ({
  default: (props: { currentPageIndex: number; onTotalPagesChange: (n: number) => void }) => {
    React.useEffect(() => props.onTotalPagesChange(12), [props.onTotalPagesChange]);
    return (
      <div data-testid="pdf-page">
        <p data-testid="stub-pdf-text">Page {props.currentPageIndex + 1}: sleep after learning strengthens memory.</p>
      </div>
    );
  },
}));
vi.mock('../../../application/research/workReaderSource', () => ({
  resolveWorkReaderSource: () => resolveSource(),
}));

import CardReader from './CardReader';
import { ResearchProvider, type ResearchContextValue } from '../researchContext';
import { MemoryResearchRepository } from '../../../application/research/researchRepository';
import { OpenAlexSearchProvider } from '../../../application/research/openAlexProvider';
import { makeResearchProject, makeWork } from '../../../domain/__fixtures__/domain-fixtures';

const P = 'p-001';

async function mount(page = 4) {
  const repo = new MemoryResearchRepository();
  await repo.transact(async (tx) => {
    tx.putProject(makeResearchProject({ id: P }));
    tx.putWork(makeWork({ id: 'w-1', projectIds: [P], title: 'Walker 2004' }));
  });
  const value: ResearchContextValue = {
    repository: repo,
    openAlex: new OpenAlexSearchProvider({ fetchImpl: async () => new Response('{}', { status: 200 }) }),
  };
  const calls = { page: vi.fn(), count: vi.fn(), close: vi.fn(), full: vi.fn() };
  const view = render(
    <ResearchProvider value={value}>
      <CardReader
        projectId={P}
        workId="w-1"
        page={page}
        onPageChange={calls.page}
        onPageCount={calls.count}
        onClose={calls.close}
        onOpenFull={calls.full}
      />
    </ResearchProvider>,
  );
  await screen.findByTestId('stub-pdf-text');
  return { repo, calls, view, value };
}

function select(el: Element): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  const text = el.textContent ?? '';
  const original = sel.toString.bind(sel);
  sel.toString = () => original() || text;
  fireEvent.mouseUp(document);
}

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
  resolveSource.mockImplementation(async () => ({ kind: 'ok', source: { kind: 'local-blob', assetId: 'asset-1' } }));
});

describe('card reader', () => {
  it('shows the title and page, reports the page count, and turns pages through the board', async () => {
    const { calls } = await mount(4);
    expect(screen.getByText('Walker 2004')).toBeTruthy();
    await waitFor(() => expect(calls.count).toHaveBeenCalledWith(12));
    expect(screen.getByTestId('card-reader-page').textContent).toBe('p. 4 of 12');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(calls.page).toHaveBeenLastCalledWith(5);
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(calls.page).toHaveBeenLastCalledWith(3);
    fireEvent.click(screen.getByRole('button', { name: 'Open in the full reader' }));
    expect(calls.full).toHaveBeenCalledWith(4);
    fireEvent.click(screen.getByTestId('card-reader-close'));
    expect(calls.close).toHaveBeenCalled();
  });

  it('selected text becomes an excerpt from the page being read, in one click', async () => {
    const { repo } = await mount(4);
    expect(screen.queryByTestId('card-reader-excerpt')).toBeNull();
    select(screen.getByTestId('stub-pdf-text'));
    fireEvent.click(await screen.findByTestId('card-reader-excerpt'));
    expect(await screen.findByText('Excerpt from p. 4 saved to this source.')).toBeTruthy();
    const [evidence] = await repo.listEvidence({ projectId: P });
    expect(evidence).toMatchObject({
      workId: 'w-1',
      status: 'candidate',
      exactQuote: 'Page 4: sleep after learning strengthens memory.',
      locator: { kind: 'paper-page', workId: 'w-1', assetId: 'asset-1', pageNumber: 4 },
    });
    expect(screen.queryByTestId('card-reader-excerpt')).toBeNull();
  });

  it('ignores selections outside the page', async () => {
    await mount();
    select(screen.getByText('Walker 2004'));
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByTestId('card-reader-excerpt')).toBeNull();
  });

  it('turning the page drops a selection made on the previous one', async () => {
    const { view, value, calls } = await mount(4);
    select(screen.getByTestId('stub-pdf-text'));
    await screen.findByTestId('card-reader-excerpt');
    view.rerender(
      <ResearchProvider value={value}>
        <CardReader projectId={P} workId="w-1" page={5} onPageChange={calls.page} onPageCount={calls.count} onClose={calls.close} />
      </ResearchProvider>,
    );
    await waitFor(() => expect(screen.queryByTestId('card-reader-excerpt')).toBeNull());
  });

  it('a source without a PDF offers to add one', async () => {
    resolveSource.mockImplementation(async () => ({ kind: 'error', error: { kind: 'no-asset', message: 'none' } }));
    const repo = new MemoryResearchRepository();
    await repo.transact(async (tx) => {
      tx.putProject(makeResearchProject({ id: P }));
      tx.putWork(makeWork({ id: 'w-1', projectIds: [P], title: 'Walker 2004', assetIds: [] }));
    });
    render(
      <ResearchProvider value={{ repository: repo, openAlex: new OpenAlexSearchProvider({ fetchImpl: async () => new Response('{}') }) }}>
        <CardReader projectId={P} workId="w-1" page={1} onPageChange={() => undefined} onPageCount={() => undefined} onClose={() => undefined} />
      </ResearchProvider>,
    );
    expect(await screen.findByText('This source has no PDF yet.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a PDF' })).toBeTruthy();
  });
});
