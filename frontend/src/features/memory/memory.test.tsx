/**
 * W7: what the AI remembers, and skills — on real records (in-memory board repository).
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { proposeMemory, confirmMemory, saveSkill } from '../../application/conversation/conversationUseCases';
import type { BoardDeps } from '../../application/board/boardUseCases';
import type { SourceLink } from '../../domain/conversation';
import { personalContainer, userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { useBoardState } from '../board/useBoardState';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { MemoryPage } from './MemoryPage';
import { SkillsPage, type SkillDraft } from './SkillsPage';

const P = projectContainer(null, 'p1');
const ME = personalContainer(null, 'u-me');

function setup() {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  return { repository, deps };
}

function Memory(props: { deps: BoardDeps; canEdit?: boolean; onOpenSource?: (s: SourceLink) => void; focusId?: string }) {
  const project = useBoardState(props.deps, P);
  const mine = useBoardState(props.deps, ME);
  const [on, setOn] = React.useState(true);
  return (
    <MemoryPage
      deps={props.deps}
      project={P}
      projectMemories={project.status === 'ready' ? project.state.memories : []}
      personal={ME}
      personalMemories={mine.status === 'ready' ? mine.state.memories : []}
      personalOn={on}
      onPersonalOn={setOn}
      canEditProject={props.canEdit ?? true}
      names={{ 'u-ben': 'Ben' }}
      focusId={props.focusId ?? null}
      onOpenSource={props.onOpenSource ?? (() => undefined)}
    />
  );
}

function Skills(props: { deps: BoardDeps; canEdit?: boolean; draft?: SkillDraft }) {
  const project = useBoardState(props.deps, P);
  const mine = useBoardState(props.deps, ME);
  return (
    <SkillsPage
      deps={props.deps}
      project={P}
      projectSkills={project.status === 'ready' ? project.state.skills : []}
      personal={ME}
      personalSkills={mine.status === 'ready' ? mine.state.skills : []}
      canEditProject={props.canEdit ?? true}
      names={{}}
      draft={props.draft ?? null}
    />
  );
}

afterEach(cleanup);

describe('what the AI remembers (W7)', () => {
  it('lists mine and the project’s; a draft is confirmed here; sources open', async () => {
    const { deps, repository } = setup();
    await proposeMemory(deps, P, { content: 'No single-source claims', layer: 'team', sources: [{ type: 'answer', id: 'm2' }] });
    const mine = await proposeMemory(deps, ME, { content: 'Explain terms simply', layer: 'personal', sources: [{ type: 'answer', id: 'm9', projectId: 'p-other' }] });
    await confirmMemory(deps, ME, mine.id);
    const onOpenSource = vi.fn();
    render(<Memory deps={deps} onOpenSource={onOpenSource} />);

    const group = await screen.findByTestId('memory-group-project');
    const row = await within(group).findByTestId('memory-row');
    expect(row).toHaveAttribute('data-memory-status', 'draft');
    fireEvent.click(within(row).getByTestId('memory-confirm'));
    await waitFor(async () => expect((await repository.load(P)).memories[0]).toMatchObject({ status: 'active', confirmedBy: { userId: 'u-me' } }));

    const mineRow = await within(screen.getByTestId('memory-group-mine')).findByTestId('memory-row');
    expect(mineRow).toHaveTextContent('Explain terms simply');
    expect(mineRow).toHaveTextContent('(another project)');
    fireEvent.click(within(mineRow).getByTestId('memory-source'));
    expect(onOpenSource).toHaveBeenCalledWith({ type: 'answer', id: 'm9', projectId: 'p-other' });
  });

  it('edit, set aside, use again, and delete only after saying so', async () => {
    const { deps, repository } = setup();
    const m = await proposeMemory(deps, P, { content: 'Old wording', layer: 'team', sources: [{ type: 'message', id: 'm1' }] });
    await confirmMemory(deps, P, m.id);
    render(<Memory deps={deps} />);
    const row = await within(await screen.findByTestId('memory-group-project')).findByTestId('memory-row');

    fireEvent.click(within(row).getByTestId('memory-edit'));
    fireEvent.change(within(row).getByTestId('memory-edit-input'), { target: { value: 'New wording' } });
    fireEvent.click(within(row).getByTestId('memory-edit-save'));
    await waitFor(async () => expect(readText((await repository.load(P)).memories[0]!.content)).toBe('New wording'));

    fireEvent.click(await within(row).findByTestId('memory-retire'));
    await waitFor(async () => expect((await repository.load(P)).memories[0]!.status).toBe('retired'));
    fireEvent.click(await within(row).findByTestId('memory-confirm'));
    await waitFor(async () => expect((await repository.load(P)).memories[0]!.status).toBe('active'));

    fireEvent.click(await within(row).findByTestId('memory-delete'));
    expect((await repository.load(P)).memories).toHaveLength(1);
    fireEvent.click(within(row).getByTestId('memory-delete-confirm'));
    await waitFor(async () => expect((await repository.load(P)).memories).toEqual([]));
  });

  it('personal memory can be switched off as a whole; the project’s is read-only without the right', async () => {
    const { deps } = setup();
    await proposeMemory(deps, P, { content: 'Team rule', layer: 'team', sources: [{ type: 'message', id: 'm1' }] });
    render(<Memory deps={deps} canEdit={false} />);
    const group = await screen.findByTestId('memory-group-project');
    await within(group).findByText('Team rule');
    expect(within(group).queryByTestId('memory-confirm')).toBeNull();
    expect(within(group).queryByTestId('memory-delete')).toBeNull();
    const toggle = screen.getByTestId('memory-personal-switch') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
    expect(screen.getByText(/not using your memories/)).toBeTruthy();
  });
});

describe('skills (W7)', () => {
  it('writes a skill of my own, shares it with the project, and exports it as text', async () => {
    const { deps, repository } = setup();
    render(<Skills deps={deps} />);
    fireEvent.click(await screen.findByTestId('skills-new'));
    fireEvent.change(screen.getByTestId('skill-editor-name'), { target: { value: 'Sample check' } });
    fireEvent.change(screen.getByTestId('skill-editor-summary'), { target: { value: 'Is n big enough?' } });
    fireEvent.change(screen.getByTestId('skill-editor-instructions'), { target: { value: 'Ask about n and power.' } });
    fireEvent.click(screen.getByTestId('skill-editor-save'));
    await waitFor(async () => expect((await repository.load(ME)).skills).toMatchObject([{ name: 'Sample check', origin: 'own', scope: 'personal', version: 1 }]));

    const row = await within(screen.getByTestId('skills-group-mine')).findByTestId('skill-row');
    fireEvent.click(within(row).getByTestId('skill-show'));
    expect(within(row).getByTestId('skill-text').textContent).toContain('name: Sample check');
    fireEvent.click(within(row).getByTestId('skill-share'));
    await waitFor(async () => expect((await repository.load(P)).skills).toMatchObject([{ origin: 'shared', sharedFrom: { version: 1 } }]));
    // Shared and current: no share button until it changes.
    await waitFor(() => expect(within(row).queryByTestId('skill-share')).toBeNull());
  });

  it('a skill started from a conversation links back to it', async () => {
    const { deps, repository } = setup();
    render(<Skills deps={deps} draft={{ instructions: 'Check the sample size of each study', sources: [{ type: 'message', id: 'q1', projectId: 'p1' }] }} />);
    expect((screen.getByTestId('skill-editor-instructions') as HTMLTextAreaElement).value).toBe('Check the sample size of each study');
    fireEvent.change(screen.getByTestId('skill-editor-name'), { target: { value: 'Sample size' } });
    fireEvent.click(screen.getByTestId('skill-editor-where-project'));
    fireEvent.click(screen.getByTestId('skill-editor-save'));
    await waitFor(async () =>
      expect((await repository.load(P)).skills).toMatchObject([{ origin: 'distilled', scope: 'team', sources: [{ type: 'message', id: 'q1', projectId: 'p1' }] }]),
    );
  });

  it('built-in skills are listed read-only; the project’s cannot be changed without the right', async () => {
    const { deps } = setup();
    await saveSkill(deps, P, { name: 'Team way', summary: '', instructions: 'x', origin: 'own' });
    render(<Skills deps={deps} canEdit={false} />);
    expect(screen.getAllByTestId('skill-builtin').length).toBeGreaterThanOrEqual(5);
    const row = await within(screen.getByTestId('skills-group-project')).findByTestId('skill-row');
    expect(within(row).queryByTestId('skill-edit')).toBeNull();
    expect(within(row).queryByTestId('skill-delete')).toBeNull();
    expect(within(row).getByTestId('skill-export')).toBeTruthy();
  });
});
