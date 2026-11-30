/**
 * v0.5 P7b — excerpts shown on their page in the Reader, and checked
 * there. The PDF viewer is stubbed with one page of text; the overlay,
 * the panel, the use case and the repository are real.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

vi.mock('./reader/PdfViewer', () => ({
  default: (props: {
    annotationOverlay?: React.ReactNode;
    onPageRendered?: (p: { pageEl: HTMLElement; textLayer: HTMLElement; pageIndex: number }) => void;
    currentPageIndex: number;
  }) => {
    const page = React.useRef<HTMLDivElement>(null);
    const text = React.useRef<HTMLDivElement>(null);
    const { onPageRendered, currentPageIndex } = props;
    React.useEffect(() => {
      if (page.current && text.current) onPageRendered?.({ pageEl: page.current, textLayer: text.current, pageIndex: currentPageIndex });
    }, [onPageRendered, currentPageIndex]);
    return (
      <div ref={page} data-testid="pdf-page">
        <div ref={text}>
          <span>Recall improved after sleep.</span>
        </div>
        {props.annotationOverlay}
      </div>
    );
  },
}));
vi.mock('../../application/research/workReaderSource', () => ({
  resolveWorkReaderSource: async () => ({ kind: 'ok', source: { kind: 'remote', paperId: 'P1', assetId: 'lit_P1' } }),
}));

import { ResearchReader } from './ResearchReader';
import { ResearchProvider, type ResearchContextValue } from './researchContext';
import { MemoryResearchRepository } from '../../application/research/researchRepository';
import { OpenAlexSearchProvider } from '../../application/research/openAlexProvider';
import { makeEvidence, makeResearchLocator, makeResearchProject, makeWork } from '../../domain/__fixtures__/domain-fixtures';

const P = 'p-001';

async function mount(): Promise<MemoryResearchRepository> {
  const repo = new MemoryResearchRepository();
  const at = (page: number, rects?: { x: number; y: number; width: number; height: number }[]) =>
    makeResearchLocator({ workId: 'w-1', assetId: 'lit_P1', pageNumber: page, ...(rects ? { rects } : {}) });
  await repo.transact(async (tx) => {
    tx.putProject(makeResearchProject({ id: P }));
    tx.putWork(makeWork({ id: 'w-1', projectIds: [P], title: 'Walker 2004' }));
    tx.putEvidence(
      makeEvidence({
        id: 'e-hl',
        projectId: P,
        workId: 'w-1',
        status: 'candidate',
        exactQuote: 'Recall improved after sleep.',
        userInterpretation: '',
        note: 'Highlighted in the old literature hub',
        locator: at(1, [{ x: 0.1, y: 0.2, width: 0.5, height: 0.02 }]),
      }),
    );
    tx.putEvidence(makeEvidence({ id: 'e-lost', projectId: P, workId: 'w-1', status: 'candidate', exactQuote: 'Not on this page at all.', userInterpretation: '', locator: at(1) }));
    tx.putEvidence(makeEvidence({ id: 'e-p2', projectId: P, workId: 'w-1', status: 'verified', exactQuote: 'Elsewhere.', locator: at(2) }));
  });
  const value: ResearchContextValue = {
    repository: repo,
    openAlex: new OpenAlexSearchProvider({ fetchImpl: async () => new Response('{}', { status: 200 }) }),
  };
  render(
    <ResearchProvider value={value}>
      <ResearchReader projectId={P} workId="w-1" onBackToLibrary={() => undefined} onOpenEvidence={() => undefined} />
    </ResearchProvider>,
  );
  await screen.findByTestId('pdf-page');
  return repo;
}

afterEach(() => cleanup());

describe('Reader: excerpts on their page', () => {
  it('draws this page’s excerpts and lists the one it can’t place', async () => {
    await mount();
    const marker = await screen.findByTestId('reader-highlight-e-hl');
    expect(marker).toHaveAccessibleName(/Excerpt 1, not checked yet: Recall improved/);
    const panel = screen.getByTestId('reader-page-excerpts');
    expect(panel).toHaveTextContent('2 excerpts from this page · 2 not checked yet');
    await waitFor(() => expect(within(panel).getByText(/Not on this page at all\./)).toBeInTheDocument());
    expect(screen.queryByText('Elsewhere.')).not.toBeInTheDocument();
  });

  it('an imported highlight is checked at the page, then shows as checked', async () => {
    const repo = await mount();
    fireEvent.click(await screen.findByTestId('reader-highlight-e-hl'));
    const card = await screen.findByTestId('reader-excerpt-card');
    expect(card).toHaveTextContent('Highlighted in the old literature hub');
    const button = within(card).getByRole('button', { name: 'Mark as checked' });
    expect(button).toBeDisabled();
    fireEvent.change(within(card).getByLabelText(/What does it show\?/), { target: { value: 'Sleep helps recall the next day.' } });
    fireEvent.click(button);
    await waitFor(async () => expect((await repo.getEvidence('e-hl'))?.status).toBe('verified'));
    expect(await screen.findByText('Checked by you')).toBeInTheDocument();
    expect(screen.getByTestId('reader-highlight-e-hl')).toHaveAccessibleName(/checked: Recall/);
  });
});
