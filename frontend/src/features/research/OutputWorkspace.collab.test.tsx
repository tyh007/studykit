/**
 * W4 in the full document editor: one person changes a paragraph at a
 * time, and a change made alongside someone else's waits for a choice.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { OutputWorkspace } from './OutputWorkspace';
import { ResearchProvider } from './researchContext';
import { MemoryResearchRepository } from '../../application/research/researchRepository';
import { OpenAlexSearchProvider } from '../../application/research/openAlexProvider';
import { addSection, addStatement, createOutput } from '../../application/output/outputUseCases';
import { makeResearchProject } from '../../domain/__fixtures__/domain-fixtures';
import { SOLO_WRITING, WritingCollabContext, type WritingCollab } from '../writing/collab';
import type { KeptAside } from '../../application/sync/keptAside';

const P = 'p-001';
afterEach(cleanup);

async function setup() {
  const repo = new MemoryResearchRepository();
  await repo.transact(async (tx) => {
    tx.putProject(makeResearchProject({ id: P }));
  });
  const output = await createOutput(repo, { projectId: P, title: 'Essay' });
  const section = await addSection(repo, { outputId: output.id, title: 'Intro' });
  const first = await addStatement(repo, { sectionId: section.id, body: 'Sleep helps memory.' });
  const second = await addStatement(repo, { sectionId: section.id, body: 'Samples are narrow.' });
  return { repo, output, first, second };
}

function collabWith(overrides: Partial<WritingCollab> = {}): WritingCollab {
  return {
    ...SOLO_WRITING,
    me: 'u-me',
    mode: 'live',
    names: { 'u-me': 'Me', 'u-li': 'Li Wei' },
    acquire: vi.fn(),
    renew: vi.fn(),
    release: vi.fn(),
    typed: vi.fn(),
    resolveKept: vi.fn(),
    ...overrides,
  };
}

function renderEditor(repo: MemoryResearchRepository, outputId: string, collab: WritingCollab) {
  return render(
    <ResearchProvider value={{ repository: repo, openAlex: new OpenAlexSearchProvider({ fetchImpl: async () => new Response('{}') }) }}>
      <WritingCollabContext.Provider value={collab}>
        <OutputWorkspace projectId={P} outputId={outputId} onBackToProject={() => undefined} onJumpToEvidence={() => undefined} onJumpToClaim={() => undefined} onOpenReader={() => undefined} />
      </WritingCollabContext.Provider>
    </ResearchProvider>,
  );
}

const rowOf = async (id: string) => (await screen.findAllByTestId('output-statement-row')).find((r) => r.getAttribute('data-statement-id') === id)!;

describe('document editor in a shared project', () => {
  it('a paragraph someone else is changing is read-only here and says who; mine is taken while I write', async () => {
    const { repo, output, first, second } = await setup();
    const li = { userId: 'u-li', name: 'Li Wei' };
    const collab = collabWith({ holders: new Map([[first.id, li]]) });
    renderEditor(repo, output.id, collab);
    const held = await rowOf(first.id);
    expect(within(held).getByTestId('output-statement-body')).toHaveAttribute('readonly');
    expect(within(held).getByTestId('output-statement-holder')).toHaveTextContent('Li Wei');

    const mine = within(await rowOf(second.id)).getByTestId('output-statement-body');
    fireEvent.focus(mine);
    expect(collab.acquire).toHaveBeenCalledWith(second.id);
    fireEvent.change(mine, { target: { value: 'Samples are narrow and young.' } });
    expect(collab.typed).toHaveBeenCalledWith(second.id);
    fireEvent.blur(mine);
    await waitFor(() => expect(collab.release).toHaveBeenCalledWith(second.id));
    expect((await repo.getOutputStatement(second.id))?.body).toBe('Samples are narrow and young.');
  });

  it('a paragraph kept aside offers theirs, mine, or a mix', async () => {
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
    renderEditor(repo, output.id, collab);
    const box = within(await rowOf(first.id)).getByTestId('writer-kept');
    fireEvent.click(within(box).getByTestId('writer-kept-mine-use'));
    await waitFor(() => expect(collab.resolveKept).toHaveBeenCalledWith(first.id));
    expect((await repo.getOutputStatement(first.id))?.body).toBe('My offline version.');
  });
});
