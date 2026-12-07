/**
 * v0.6 W4 (plan §7.6): the in-place writer — one person per paragraph,
 * others' changes shown, nothing typed is lost.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { DraftWriter } from './DraftWriter';
import { SOLO_WRITING, type WritingCollab, type WritingPerson } from './collab';
import { ResearchProvider } from '../research/researchContext';
import { MemoryResearchRepository } from '../../application/research/researchRepository';
import { OpenAlexSearchProvider } from '../../application/research/openAlexProvider';
import { addSection, addStatement, attachSupport, createOutput } from '../../application/output/outputUseCases';
import { stableStatementOrder } from '../../domain/output';
import { makeEvidence, makeResearchLocator, makeResearchProject, makeWork } from '../../domain/__fixtures__/domain-fixtures';
import type { KeptAside } from '../../application/sync/keptAside';
import { I18nProvider, createFakeSystemLanguageSource, createInMemoryLanguageStorage, loadLocale } from '../../shared/i18n';

const P = 'p-001';
afterEach(cleanup);

const li: WritingPerson = { userId: 'u-li', name: 'Li Wei' };

async function setup() {
  const repo = new MemoryResearchRepository();
  await repo.transact(async (tx) => {
    tx.putProject(makeResearchProject({ id: P }));
    tx.putWork(makeWork({ id: 'w-1', title: 'Walker 2004', authors: ['Walker, M.'], year: 2004, projectIds: [P] }));
    tx.putEvidence(makeEvidence({ id: 'e-1', projectId: P, workId: 'w-1', status: 'verified', locator: makeResearchLocator({ workId: 'w-1', pageNumber: 11 }) }));
  });
  const output = await createOutput(repo, { projectId: P, title: 'Essay' });
  const section = await addSection(repo, { outputId: output.id, title: 'Intro' });
  const first = await addStatement(repo, { sectionId: section.id, body: 'Sleep helps memory.' });
  const second = await addStatement(repo, { sectionId: section.id, body: 'Samples are narrow.' });
  await attachSupport(repo, { statementId: first.id, ref: { kind: 'evidence', id: 'e-1' }, relation: 'supports' });
  return { repo, output, section, first, second };
}

function collabWith(overrides: Partial<WritingCollab> = {}): WritingCollab {
  return {
    ...SOLO_WRITING,
    me: 'u-me',
    mode: 'live',
    names: { 'u-me': 'Me', 'u-li': 'Li Wei' },
    members: [{ userId: 'u-me', name: 'Me' }, li],
    acquire: vi.fn(),
    renew: vi.fn(),
    release: vi.fn(),
    typed: vi.fn(),
    resolveKept: vi.fn(),
    ...overrides,
  };
}

function renderWriter(repo: MemoryResearchRepository, outputId: string, collab: WritingCollab, extra: Partial<React.ComponentProps<typeof DraftWriter>> = {}) {
  return render(
    <ResearchProvider value={{ repository: repo, openAlex: new OpenAlexSearchProvider({ fetchImpl: async () => new Response('{}') }) }}>
      <DraftWriter projectId={P} outputId={outputId} view="write" onView={() => undefined} onClose={() => undefined} collab={collab} {...extra} />
    </ResearchProvider>,
  );
}

describe('DraftWriter', () => {
  it('a paragraph someone else holds cannot be changed here and says who is on it', async () => {
    const { repo, output, first } = await setup();
    const collab = collabWith({ holders: new Map([[first.id, li]]), typing: new Map([[first.id, li]]) });
    renderWriter(repo, output.id, collab);
    const [held, free] = await screen.findAllByTestId('writer-paragraph');
    expect(within(held!).getByTestId('writer-paragraph-holder')).toHaveTextContent('Li Wei is typing…');
    const input = within(held!).getByTestId('writer-paragraph-input');
    expect(input).toHaveAttribute('readonly');
    fireEvent.focus(input);
    expect(collab.acquire).not.toHaveBeenCalled();
    expect(within(free!).getByTestId('writer-paragraph-input')).not.toHaveAttribute('readonly');
  });

  it('typing takes the paragraph, saves after a pause, and leaving lets it go', async () => {
    const { repo, output, first } = await setup();
    const collab = collabWith();
    renderWriter(repo, output.id, collab);
    const input = within((await screen.findAllByTestId('writer-paragraph'))[0]!).getByTestId('writer-paragraph-input');
    fireEvent.focus(input);
    expect(collab.acquire).toHaveBeenCalledWith(first.id);
    fireEvent.change(input, { target: { value: 'Sleep helps memory a lot.' } });
    expect(collab.typed).toHaveBeenCalledWith(first.id);
    await waitFor(async () => expect((await repo.getOutputStatement(first.id))?.body).toBe('Sleep helps memory a lot.'));
    fireEvent.change(input, { target: { value: 'Sleep helps memory, mostly.' } });
    fireEvent.blur(input);
    expect(collab.release).toHaveBeenCalledWith(first.id);
    await waitFor(async () => expect((await repo.getOutputStatement(first.id))?.body).toBe('Sleep helps memory, mostly.'));
  });

  it('when someone else takes the paragraph mid-typing, what was typed is saved', async () => {
    const { repo, output, first } = await setup();
    const collab = collabWith();
    const view = renderWriter(repo, output.id, collab);
    const input = within((await screen.findAllByTestId('writer-paragraph'))[0]!).getByTestId('writer-paragraph-input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Typed before the lock was lost.' } });
    view.rerender(
      <ResearchProvider value={{ repository: repo, openAlex: new OpenAlexSearchProvider({ fetchImpl: async () => new Response('{}') }) }}>
        <DraftWriter projectId={P} outputId={output.id} view="write" onView={() => undefined} onClose={() => undefined} collab={{ ...collab, holders: new Map([[first.id, li]]) }} />
      </ResearchProvider>,
    );
    await waitFor(async () => expect((await repo.getOutputStatement(first.id))?.body).toBe('Typed before the lock was lost.'));
    expect(input).toHaveAttribute('readonly');
  });

  it('offline: only paragraphs held before the drop can be changed', async () => {
    const { repo, output, first } = await setup();
    const collab = collabWith();
    const view = renderWriter(repo, output.id, collab);
    const [held] = await screen.findAllByTestId('writer-paragraph');
    fireEvent.focus(within(held!).getByTestId('writer-paragraph-input'));
    view.rerender(
      <ResearchProvider value={{ repository: repo, openAlex: new OpenAlexSearchProvider({ fetchImpl: async () => new Response('{}') }) }}>
        <DraftWriter projectId={P} outputId={output.id} view="write" onView={() => undefined} onClose={() => undefined} collab={{ ...collab, mode: 'offline' }} />
      </ResearchProvider>,
    );
    const [a, b] = screen.getAllByTestId('writer-paragraph');
    expect(a!.dataset.statementId).toBe(first.id);
    expect(within(a!).getByTestId('writer-paragraph-input')).not.toHaveAttribute('readonly');
    expect(within(b!).getByTestId('writer-paragraph-input')).toHaveAttribute('readonly');
    expect(b).toHaveTextContent('Offline: this paragraph can be changed once you are connected');
  });

  it('a paragraph kept aside offers theirs, mine, or both; mine is written under the lock', async () => {
    const { repo, output, first } = await setup();
    const kept: KeptAside = {
      id: 'k1',
      projectId: P,
      type: 'research/output_statement',
      entityId: first.id,
      mine: { body: 'My offline version.' },
      theirs: { body: 'Sleep helps memory.' },
      theirsBy: 'u-li',
      rev: 7,
      at: '2026-12-04T10:00:00.000Z',
    };
    const collab = collabWith({ kept: [kept] });
    renderWriter(repo, output.id, collab);
    const box = await screen.findByTestId('writer-kept');
    expect(box).toHaveTextContent('While you were offline, Li Wei changed this paragraph too.');
    fireEvent.click(within(box).getByTestId('writer-kept-merge'));
    expect(within(box).getByTestId('writer-kept-merge-text')).toHaveValue('Sleep helps memory.\n\nMy offline version.');
    fireEvent.click(within(box).getByText('Cancel'));
    fireEvent.click(within(box).getByTestId('writer-kept-mine-use'));
    await waitFor(() => expect(collab.resolveKept).toHaveBeenCalledWith(first.id));
    expect((await repo.getOutputStatement(first.id))?.body).toBe('My offline version.');
    expect(collab.acquire).toHaveBeenCalledWith(first.id);
    expect(collab.release).toHaveBeenCalledWith(first.id);
  });

  it('a section given to someone tells the app, which adds their task', async () => {
    const { repo, output, section } = await setup();
    const ownerSet = vi.fn();
    renderWriter(repo, output.id, collabWith({ ownerSet }));
    fireEvent.change(await screen.findByTestId('writer-section-owner'), { target: { value: 'u-li' } });
    await waitFor(() => expect(ownerSet).toHaveBeenCalledWith({ sectionId: section.id, outputTitle: 'Essay', sectionTitle: 'Intro', sectionNumber: 1, owner: 'u-li' }));
    expect((await repo.listOutputSections({ outputId: output.id }))[0]!.owner).toBe('u-li');
  });

  it('a paragraph added between two; a source opens at its page', async () => {
    const { repo, output, section, first } = await setup();
    const onOpenSource = vi.fn();
    renderWriter(repo, output.id, collabWith(), { onOpenSource });
    await screen.findAllByTestId('writer-paragraph');
    const source = screen.getByTestId('writer-source');
    expect(source).toHaveTextContent('p. 11');
    fireEvent.click(source);
    expect(onOpenSource).toHaveBeenCalledWith('w-1', 11);
    // The second insert point sits after the first paragraph.
    fireEvent.click(screen.getAllByTestId('writer-insert')[1]!);
    const box = screen.getByTestId('writer-new-paragraph');
    fireEvent.change(box, { target: { value: 'A new middle.' } });
    fireEvent.blur(box);
    await waitFor(async () =>
      expect(stableStatementOrder(await repo.listOutputStatements({ sectionId: section.id })).map((s) => s.body)).toEqual(['Sleep helps memory.', 'A new middle.', 'Samples are narrow.']),
    );
    expect(await repo.getOutputStatement(first.id)).toMatchObject({ body: 'Sleep helps memory.' });
  });

  it('a reader sees the text without changing it', async () => {
    const { repo, output } = await setup();
    renderWriter(repo, output.id, collabWith({ canWrite: false }));
    for (const input of await screen.findAllByTestId('writer-paragraph-input')) expect(input).toHaveAttribute('readonly');
    expect(screen.queryByTestId('writer-insert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('writer-section-owner')).not.toBeInTheDocument();
  });

  it('export defaults to GB/T 7714 numeric in the Chinese interface, APA in English', async () => {
    const { repo, output } = await setup();
    renderWriter(repo, output.id, collabWith());
    expect(((await screen.findByTestId('writer-export-style')) as HTMLSelectElement).value).toBe('apa');
    cleanup();
    await loadLocale('zh-CN');
    render(
      <I18nProvider adapters={{ storage: createInMemoryLanguageStorage('zh-CN'), systemLanguage: createFakeSystemLanguageSource(['en-GB']) }}>
        <ResearchProvider value={{ repository: repo, openAlex: new OpenAlexSearchProvider({ fetchImpl: async () => new Response('{}') }) }}>
          <DraftWriter projectId={P} outputId={output.id} view="write" onView={() => undefined} onClose={() => undefined} collab={collabWith()} />
        </ResearchProvider>
      </I18nProvider>,
    );
    expect(((await screen.findByTestId('writer-export-style')) as HTMLSelectElement).value).toBe('gb-t-7714-numeric');
  });
});
