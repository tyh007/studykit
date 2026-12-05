/**
 * v0.6 W6 — a project opens on its board; views open over it (plan §8).
 *
 * The board and the surfaces are stubbed: this file tests the project
 * view itself (URL ⇄ view, the way back, the conversation), not the
 * surfaces, which keep their own suites.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('./BoardEditor', () => ({
  BoardEditor: (p: {
    onOpenSource: (workId: string, page?: number) => void;
    onAddSources: () => void;
    onOpenArgument: (pointId?: string) => void;
    places?: readonly { id: string; run: () => void }[];
  }) => (
    <div data-testid="stub-board">
      <button type="button" onClick={() => p.onOpenSource('w-1', 4)}>
        open source
      </button>
      <button type="button" onClick={p.onAddSources}>
        add sources
      </button>
      <button type="button" onClick={() => p.onOpenArgument('c-1')}>
        open argument
      </button>
      {p.places?.map((place) => (
        <button key={place.id} type="button" onClick={place.run}>
          {`place ${place.id}`}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('./ConversationAside', () => ({
  default: (p: {
    onClose: () => void;
    onOpenMemory?: (id?: string) => void;
    onSaveSkill?: (from: { question: string; messageIds: readonly string[] }) => void;
    focusMessageId?: string | null;
  }) => (
    <div data-testid="stub-conversation" data-focus={p.focusMessageId ?? ''}>
      <button type="button" onClick={p.onClose}>
        close conversation
      </button>
      <button type="button" onClick={() => p.onOpenMemory?.('mem-1')}>
        open memory
      </button>
      <button type="button" onClick={() => p.onSaveSkill?.({ question: 'Check n', messageIds: ['q1', 'a1'] })}>
        save skill
      </button>
    </div>
  ),
}));
vi.mock('./MemoryViews', () => ({
  MemoryView: (p: { focusId?: string | null; onOpenSource: (s: { type: 'answer'; id: string; projectId?: string }) => void }) => (
    <div data-testid="stub-memory">
      {p.focusId ?? ''}
      <button type="button" onClick={() => p.onOpenSource({ type: 'answer', id: 'm-9' })}>
        open memory source
      </button>
    </div>
  ),
  SkillsView: (p: { draft?: { instructions: string; sources: readonly { id: string; projectId?: string }[] } | null }) => (
    <div data-testid="stub-skills">{p.draft ? `${p.draft.instructions} ${p.draft.sources.map((x) => `${x.projectId}/${x.id}`).join(',')}` : 'empty'}</div>
  ),
}));
vi.mock('./useAiSync', () => ({
  useAiSync: () => ({ role: null, hasMembers: false, memberNames: {}, thinking: null }),
}));
vi.mock('./useThinkingSync', () => ({ useThinkingSync: () => undefined }));
vi.mock('../../features/research/ProjectHome', () => ({
  ProjectHome: (p: { initialDetailsOpen?: boolean }) => <div data-testid="stub-details">{p.initialDetailsOpen ? 'details-open' : ''}</div>,
}));
vi.mock('../../features/research/Sources', () => ({
  Sources: (p: { initialAdd?: boolean; onBackToProject: () => void }) => (
    <div data-testid="stub-sources">
      {p.initialAdd ? 'add-open' : 'list'}
      <button type="button" onClick={p.onBackToProject}>
        sources back
      </button>
    </div>
  ),
}));
vi.mock('../../features/research/Discovery', () => ({ Discovery: () => <div data-testid="stub-search" /> }));
vi.mock('../../features/research/ResearchReader', () => ({
  ResearchReader: (p: { workId: string; initialPageNumber?: number }) => (
    <div data-testid="stub-reader">
      {p.workId}
      {p.initialPageNumber ? ` @p${p.initialPageNumber}` : ''}
    </div>
  ),
}));
vi.mock('../../features/research/EvidenceWorkspace', () => ({ EvidenceWorkspace: () => <div data-testid="stub-evidence" /> }));
vi.mock('../../features/research/OutputWorkspace', () => ({ OutputWorkspace: () => <div data-testid="stub-output" /> }));
vi.mock('../../features/research/ArgumentEditor', () => ({
  ArgumentEditor: (p: { focusPointId?: string }) => <div data-testid="stub-argument">{p.focusPointId ?? ''}</div>,
}));
vi.mock('../../features/research/DesignWorkspace', () => ({ DesignWorkspace: () => <div data-testid="stub-design" /> }));
vi.mock('../../features/research/TaskDetail', () => ({ TaskDetail: () => <div data-testid="stub-task" /> }));

import { ProjectView } from './ProjectView';
import { locationStore } from './locationStore';
import { __resetFeatureFlagsForTests, __setFeatureFlagForTests } from '../feature-flags';
import { makeAppLocation, type AppLocation } from '../../domain/workspace';
import { MemoryResearchRepository } from '../../application/research/researchRepository';
import { OpenAlexSearchProvider } from '../../application/research/openAlexProvider';
import { ResearchProvider, type ResearchContextValue } from '../../features/research/researchContext';
import { makeResearchProject, makeWork } from '../../domain/__fixtures__/domain-fixtures';

const P = 'p-001';
const container = { workspaceId: null, mode: 'research' as const, kind: 'project' as const, id: P };

async function seed(): Promise<MemoryResearchRepository> {
  const repo = new MemoryResearchRepository();
  await repo.transact(async (tx) => {
    tx.putProject(makeResearchProject({ id: P, name: 'Sleep and memory' }));
    tx.putWork(makeWork({ id: 'w-1', title: 'Walker 2004', projectIds: [P], identifiers: { doi: '10.1/1' } }));
  });
  return repo;
}

function mount(repo: MemoryResearchRepository, location: AppLocation) {
  act(() => locationStore.replace(location));
  const value: ResearchContextValue = {
    repository: repo,
    openAlex: new OpenAlexSearchProvider({ fetchImpl: async () => new Response('{}', { status: 200 }) }),
  };
  return render(
    <ResearchProvider value={value}>
      <ProjectView projectId={P} />
    </ResearchProvider>,
  );
}

const board = (): HTMLElement => screen.getByTestId('stub-board').parentElement!;
const workbench = (params?: Record<string, string>): AppLocation =>
  makeAppLocation({ mode: 'research', surface: 'workbench', container, ...(params ? { params } : {}) });

beforeEach(() => {
  __setFeatureFlagForTests('v04Research', true);
  __setFeatureFlagForTests('v05Workbench', true);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  __resetFeatureFlagsForTests();
  localStorage.clear();
});

describe('Project view', () => {
  it('opens on the board, with the project name and a way to all projects', async () => {
    mount(await seed(), workbench());
    expect(await screen.findByText('Sleep and memory', { selector: '[data-testid="project-name"]' })).toBeInTheDocument();
    expect(screen.getByTestId('stub-board')).toBeInTheDocument();
    expect(screen.queryByTestId('project-opened')).toBeNull();
    expect(board()).not.toHaveAttribute('inert');
    expect(screen.getByTestId('project-all-projects')).toBeInTheDocument();
  });

  it('a link to a project that is not here says so instead of opening an empty board; it opens once the project arrives', async () => {
    const repo = new MemoryResearchRepository();
    mount(repo, workbench());
    expect(await screen.findByTestId('project-missing')).toHaveTextContent("This project isn't here");
    expect(screen.queryByTestId('stub-board')).toBeNull();

    // A shared project pulled a moment later opens by itself.
    await act(async () => {
      await repo.transact(async (tx) => tx.putProject(makeResearchProject({ id: P, name: 'Sleep and memory' })));
    });
    expect(await screen.findByTestId('stub-board')).toBeInTheDocument();
    expect(screen.queryByTestId('project-missing')).toBeNull();

    // And the way back goes to all projects.
    cleanup();
    mount(new MemoryResearchRepository(), workbench());
    const push = vi.spyOn(locationStore, 'push');
    fireEvent.click(await screen.findByTestId('project-missing-back'));
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ mode: 'research', surface: 'research-home' }));
    push.mockRestore();
  });

  it('opens a source over the board at its page, and goes back to the board', async () => {
    mount(await seed(), workbench());
    fireEvent.click(await screen.findByText('open source'));
    expect(await screen.findByTestId('stub-reader')).toHaveTextContent('w-1 @p4');
    expect(locationStore.getSnapshot().params).toMatchObject({ open: 'work:w-1', page: '4' });
    expect(await screen.findByText('Walker 2004', { selector: '[data-testid="project-open-title"]' })).toBeInTheDocument();
    // The board stays mounted underneath, out of reach.
    expect(board()).toHaveAttribute('inert');
    expect(board()).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(screen.getByTestId('project-back-to-board'));
    await waitFor(() => expect(screen.queryByTestId('project-opened')).toBeNull());
    expect(locationStore.getSnapshot().params?.open).toBeUndefined();
    expect(board()).not.toHaveAttribute('inert');
  });

  it("a surface's own way back returns to the board", async () => {
    mount(await seed(), workbench());
    fireEvent.click(await screen.findByText('add sources'));
    expect(await screen.findByTestId('stub-sources')).toHaveTextContent('add-open');
    fireEvent.click(screen.getByText('sources back'));
    await waitFor(() => expect(screen.queryByTestId('stub-sources')).toBeNull());
  });

  it('opens a point in the argument, and the places ⌘K lists', async () => {
    mount(await seed(), workbench());
    fireEvent.click(await screen.findByText('open argument'));
    expect(await screen.findByTestId('stub-argument')).toHaveTextContent('c-1');
    fireEvent.click(screen.getByTestId('project-back-to-board'));
    fireEvent.click(await screen.findByText('place details'));
    expect(await screen.findByTestId('stub-details')).toHaveTextContent('details-open');
    fireEvent.click(screen.getByTestId('project-back-to-board'));
    fireEvent.click(await screen.findByText('place design'));
    expect(await screen.findByTestId('stub-design')).toBeInTheDocument();
  });

  it('rewrites older project links to the project URL', async () => {
    const repo = await seed();
    mount(repo, makeAppLocation({ mode: 'research', surface: 'reader', surfaceId: 'w-1', container, params: { page: '7' } }));
    expect(await screen.findByTestId('stub-reader')).toHaveTextContent('w-1 @p7');
    await waitFor(() => expect(locationStore.getSnapshot()).toMatchObject({ surface: 'workbench', params: { open: 'work:w-1', page: '7' } }));
    cleanup();

    // A v0.5 tab the board took over opens the board.
    mount(repo, workbench({ open: `brainstorm:${P}` }));
    expect(await screen.findByTestId('stub-board')).toBeInTheDocument();
    expect(screen.queryByTestId('project-opened')).toBeNull();
    cleanup();

    // The old overview with its details open is the details view.
    mount(repo, workbench({ open: `overview:${P}`, details: '1' }));
    expect(await screen.findByTestId('stub-details')).toBeInTheDocument();
    await waitFor(() => expect(locationStore.getSnapshot().params).toEqual({ open: `details:${P}` }));
  });

  it('the conversation opens beside the board and closes again; the choice is kept', async () => {
    const repo = await seed();
    mount(repo, workbench());
    expect(await screen.findByTestId('stub-conversation')).toBeInTheDocument();
    fireEvent.click(screen.getByText('close conversation'));
    await waitFor(() => expect(screen.queryByTestId('project-conversation')).toBeNull());
    cleanup();

    mount(repo, workbench());
    await screen.findByTestId('stub-board');
    expect(screen.queryByTestId('project-conversation')).toBeNull();
  });

  it('W7: what the AI remembers and skills open from ⌘K and from the conversation; a source message opens the conversation there', async () => {
    mount(await seed(), workbench());
    fireEvent.click(await screen.findByText('place memory'));
    expect(await screen.findByTestId('stub-memory')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('project-back-to-board'));
    fireEvent.click(await screen.findByText('place skills'));
    expect(await screen.findByTestId('stub-skills')).toHaveTextContent('empty');
    fireEvent.click(screen.getByTestId('project-back-to-board'));

    // From an answer's "used memory": the memory page, at that memory.
    fireEvent.click(await screen.findByText('open memory'));
    expect(await screen.findByTestId('stub-memory')).toHaveTextContent('mem-1');
    expect(locationStore.getSnapshot().params).toMatchObject({ open: `memory:${P}`, focus: 'mem-1' });

    // Its source is a message: back to the board, the conversation open at it.
    fireEvent.click(screen.getByText('open memory source'));
    await waitFor(() => expect(screen.queryByTestId('project-opened')).toBeNull());
    expect(locationStore.getSnapshot().params).toEqual({ message: 'm-9' });
    expect(await screen.findByTestId('stub-conversation')).toHaveAttribute('data-focus', 'm-9');

    // "Save as skill": the skills page with the question filled in.
    fireEvent.click(screen.getByText('save skill'));
    expect(await screen.findByTestId('stub-skills')).toHaveTextContent(`Check n ${P}/q1,${P}/a1`);
  });
});
