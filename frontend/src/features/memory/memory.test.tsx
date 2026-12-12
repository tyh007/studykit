/**
 * W7: what the AI remembers, and skills — on real records (in-memory board repository).
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { proposeMemory, confirmMemory, saveSkill, pinMemory, shareSkill } from '../../application/conversation/conversationUseCases';
import type { MemoryItem } from '../../domain/conversation';
import type { BoardDeps } from '../../application/board/boardUseCases';
import type { SourceLink } from '../../domain/conversation';
import { personalContainer, userActor } from '../../domain/entityMeta';
import { plainText, readText } from '../../domain/text';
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
      initialView="list"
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
      initialView="list"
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

describe('memory P1: anchors and organised memories, pin, earlier wordings, search', () => {
  it('an organised memory needs its tidy-up, a passed check and two sources in the record; an anchor needs a person', async () => {
    const { deps, repository } = setup();
    const m = await proposeMemory(deps, P, { content: 'Only 2015 on', layer: 'team', sources: [{ type: 'message', id: 'm1' }] });
    expect(m).toMatchObject({ standing: 'anchor', wordedBy: 'person' });
    const organized = (more: Partial<MemoryItem>): MemoryItem => ({ ...m, id: 'mem_o', standing: 'organized', status: 'active', confirmedBy: null, confirmedAt: null, ...more });
    const save = (x: MemoryItem) => repository.transact(P, (tx) => tx.save('memory', x));
    await expect(save(organized({}))).rejects.toThrow(/names the tidy-up/);
    await expect(save(organized({ tidyRunId: 't1', check: { passed: true, by: 'model', at: '2026-12-08T00:00:00Z' } }))).rejects.toThrow(/at least two/);
    await save(
      organized({
        tidyRunId: 't1',
        check: { passed: true, by: 'model', at: '2026-12-08T00:00:00Z' },
        sources: [{ type: 'message', id: 'm1' }, { type: 'decision', id: 'd1' }],
      }),
    );
    // An anchor in use was confirmed by a person, never the AI.
    await expect(save({ ...m, id: 'mem_a', status: 'active', confirmedBy: { kind: 'ai', userId: 'u-me', provider: 'x', model: 'y' }, confirmedAt: '2026-12-08T00:00:00Z' })).rejects.toThrow(/never the AI/);
  });

  it('editing keeps the earlier wording, which can be put back; pinning stops at five', async () => {
    const { deps, repository } = setup();
    const m = await proposeMemory(deps, P, { content: 'Old wording', layer: 'team', sources: [{ type: 'message', id: 'm1' }] });
    await confirmMemory(deps, P, m.id);
    render(<Memory deps={deps} />);
    const row = await within(await screen.findByTestId('memory-group-project')).findByTestId('memory-row');
    fireEvent.click(within(row).getByTestId('memory-edit'));
    fireEvent.change(within(row).getByTestId('memory-edit-input'), { target: { value: 'New wording' } });
    fireEvent.click(within(row).getByTestId('memory-edit-save'));
    const history = await within(row).findByTestId('memory-history');
    expect(history).toHaveTextContent('Old wording');
    fireEvent.click(within(history).getByTestId('memory-restore'));
    await waitFor(async () => expect(readText((await repository.load(P)).memories[0]!.content)).toBe('Old wording'));
    expect((await repository.load(P)).memories[0]!.revisions!.map((r) => readText(r.content))).toEqual(['New wording']);

    fireEvent.click(within(row).getByTestId('memory-pin'));
    await waitFor(async () => expect((await repository.load(P)).memories[0]!.pinned).toBe(true));
    for (let i = 0; i < 4; i++) {
      const x = await proposeMemory(deps, P, { content: `Rule ${i}`, layer: 'team', sources: [{ type: 'message', id: 'm1' }] });
      await confirmMemory(deps, P, x.id);
      await pinMemory(deps, P, x.id, true);
    }
    const sixth = await proposeMemory(deps, P, { content: 'One too many', layer: 'team', sources: [{ type: 'message', id: 'm1' }] });
    await confirmMemory(deps, P, sixth.id);
    await expect(pinMemory(deps, P, sixth.id, true)).rejects.toThrow(/At most 5/);
  });

  it('search finds by words and topic', async () => {
    const { deps } = setup();
    for (const content of ['筛选只纳入 2015 年以后的文献', '图表用 APA 第 7 版']) {
      const x = await proposeMemory(deps, P, { content, layer: 'team', sources: [{ type: 'message', id: 'm1' }] });
      await confirmMemory(deps, P, x.id);
    }
    render(<Memory deps={deps} />);
    const group = await screen.findByTestId('memory-group-project');
    await within(group).findByText('图表用 APA 第 7 版');
    fireEvent.change(screen.getByTestId('memory-search'), { target: { value: '筛选标准' } });
    await waitFor(() => expect(within(group).getAllByTestId('memory-row')).toHaveLength(1));
    expect(within(group).getByTestId('memory-row')).toHaveTextContent('筛选只纳入');
  });
});

describe('skills that improve with use (memory P3)', () => {
  it('a hand-written skill: an addition waits for me; taking it makes a new version, and the old one can be restored', async () => {
    const { deps, repository } = setup();
    const skill = await saveSkill(deps, ME, { name: '查引用', summary: '', instructions: '检查引用格式', origin: 'own' });
    await repository.transact(ME, (tx) => {
      const s = tx.get('skill', skill.id)!;
      tx.save('skill', {
        ...s,
        challenger: { instructions: plainText('检查引用格式\n只看正文'), added: '只看正文', why: '两次都追问了正文', sources: [], startedAt: s.updatedAt, fromVersion: 1, fingerprint: 'add:只看正文' },
      });
    });
    render(<Skills deps={deps} />);
    const addition = await screen.findByTestId('skill-addition');
    expect(addition).toHaveTextContent('An improved version: adds “只看正文”');
    expect(screen.getByTestId('skill-auto-improve')).not.toBeChecked();
    fireEvent.click(screen.getByTestId('skill-addition-accept'));
    await waitFor(() => expect(screen.queryByTestId('skill-addition')).toBeNull());
    expect(readText((await repository.load(ME)).skills[0]!.instructions)).toBe('检查引用格式\n只看正文');
    fireEvent.click(screen.getByText('Earlier versions (1)'));
    fireEvent.click(screen.getByTestId('skill-history-restore'));
    await waitFor(async () => expect(readText((await repository.load(ME)).skills[0]!.instructions)).toBe('检查引用格式'));
  });

  it('a trial skill is marked and can be kept; a put-away one can be put back', async () => {
    const { deps, repository } = setup();
    const trial = await saveSkill(deps, ME, { name: '列方法', summary: '', instructions: '列出每篇的研究方法', origin: 'own' });
    const away = await saveSkill(deps, ME, { name: '旧技能', summary: '', instructions: '很久没用', origin: 'own' });
    await repository.transact(ME, (tx) => {
      tx.save('skill', { ...tx.get('skill', trial.id)!, standing: 'trial' });
      tx.save('skill', { ...tx.get('skill', away.id)!, putAway: { at: away.updatedAt, reason: 'unused' } });
    });
    render(<Skills deps={deps} />);
    const mine = await screen.findByTestId('skills-group-mine');
    await waitFor(() => expect(within(mine).getAllByTestId('skill-row')).toHaveLength(1));
    expect(within(mine).getByTestId('skill-row')).toHaveTextContent('Trial');
    fireEvent.click(within(mine).getByTestId('skill-keep'));
    await waitFor(async () => expect((await repository.load(ME)).skills.find((s) => s.id === trial.id)!.standing).toBeUndefined());
    fireEvent.click(screen.getByText('Put away (1)'));
    fireEvent.click(screen.getByTestId('skill-put-back'));
    await waitFor(() => expect(within(mine).getAllByTestId('skill-row')).toHaveLength(2));
  });
});

describe('mine only, outside a project (discoverability P4)', () => {
  it('the memory and skills pages show only what is mine', async () => {
    const { deps } = setup();
    await proposeMemory(deps, P, { content: 'Team rule', layer: 'team', sources: [{ type: 'answer', id: 'm1' }] });
    const mine = await proposeMemory(deps, ME, { content: 'Explain terms simply', layer: 'personal', sources: [{ type: 'answer', id: 'm2', projectId: 'p1' }] });
    await confirmMemory(deps, ME, mine.id);
    render(
      <MemoryPage
        personalOnly
        initialView="list"
        deps={deps}
        project={ME}
        projectMemories={[]}
        personal={ME}
        personalMemories={(await deps.repository.load(ME)).memories}
        personalOn
        onPersonalOn={() => undefined}
        canEditProject={false}
        names={{}}
        onOpenSource={() => undefined}
      />,
    );
    expect(await within(screen.getByTestId('memory-group-mine')).findByText(/Explain terms simply/)).toBeInTheDocument();
    expect(screen.queryByTestId('memory-group-project')).toBeNull();
    cleanup();
    render(
      <SkillsPage personalOnly initialView="list" deps={deps} project={ME} projectSkills={[]} personal={ME} personalSkills={[]} canEditProject={false} names={{}} draft={null} />,
    );
    expect(screen.getByTestId('skills-group-mine')).toBeInTheDocument();
    expect(screen.queryByTestId('skills-group-project')).toBeNull();
    fireEvent.click(screen.getByTestId('skills-new'));
    expect(screen.queryByTestId('skill-editor-where-project')).toBeNull();
  });
});

describe('the memory map', () => {
  it('shows how memory moves, the memories by topic, and one memory’s sources and changes', async () => {
    const { deps } = setup();
    const a = await proposeMemory(deps, ME, { content: 'Explain terms simply', layer: 'personal', sources: [{ type: 'answer', id: 'm1' }] });
    await confirmMemory(deps, ME, a.id);
    await proposeMemory(deps, ME, { content: 'Seen once', layer: 'personal', sources: [{ type: 'card', id: 'c1' }] });
    const onOpenSource = vi.fn();
    const onOpenSkills = vi.fn();
    function Page() {
      const mine = useBoardState(deps, ME);
      return (
        <MemoryPage
          personalOnly
          deps={deps}
          project={ME}
          projectMemories={[]}
          personal={ME}
          personalMemories={mine.status === 'ready' ? mine.state.memories : []}
          personalOn
          onPersonalOn={() => undefined}
          canEditProject={false}
          names={{}}
          onOpenSource={onOpenSource}
          skillCounts={{ personal: 2 }}
          onOpenSkills={onOpenSkills}
        />
      );
    }
    render(<Page />);
    expect(await screen.findByTestId('memory-map')).toBeInTheDocument();
    expect(await screen.findByTestId('memory-map-layer-staged')).toHaveTextContent('1');
    expect(screen.getByTestId('memory-map-layer-long')).toHaveTextContent('1 / 60');
    fireEvent.click(within(screen.getByTestId('memory-map-layer-skills')).getByRole('button'));
    expect(onOpenSkills).toHaveBeenCalled();

    const dots = screen.getAllByTestId('memory-map-dot');
    expect(dots.map((d) => d.getAttribute('data-kind')).sort()).toEqual(['anchor', 'staged']);
    fireEvent.click(dots.find((d) => d.getAttribute('data-kind') === 'anchor')!);
    const detail = screen.getByTestId('memory-map-detail');
    expect(detail).toHaveTextContent('Explain terms simply');
    fireEvent.click(within(detail).getByTestId('memory-map-source'));
    expect(onOpenSource).toHaveBeenCalledWith({ type: 'answer', id: 'm1' });

    // To change it: the list, at that memory.
    fireEvent.click(within(detail).getByTestId('memory-map-edit'));
    expect(screen.queryByTestId('memory-map')).toBeNull();
    expect(document.getElementById(`memory-${a.id}`)).toHaveClass('is-focus');
  });

  it('lays topics out without overlap and fades what has not been used', async () => {
    const { layoutMap } = await import('./MemoryMap');
    const make = (id: string, topic: string, createdAt: string) =>
      ({ id, topic, createdAt, status: 'active', standing: 'anchor', sources: [], content: plainText(id) }) as unknown as MemoryItem;
    const now = Date.parse('2026-12-12T00:00:00Z');
    const fresh = make('a', 'one', '2026-12-11T00:00:00Z');
    const old = make('b', 'one', '2026-01-01T00:00:00Z');
    const { clusters } = layoutMap([fresh, old, make('c', 'two', '2026-12-01T00:00:00Z')], new Map(), now);
    expect(clusters).toHaveLength(2);
    const [one, two] = clusters;
    expect(Math.hypot(one!.cx - two!.cx, one!.cy - two!.cy)).toBeGreaterThanOrEqual(one!.R + two!.R);
    const op = (id: string) => one!.dots.find((d) => d.memory.id === id)!.opacity;
    expect(op('a')).toBeGreaterThan(op('b'));
  });
});

describe('skills drawn as versions', () => {
  it('shows each version, the one in use, and the one shared with the project; a version shows its words', async () => {
    const { deps } = setup();
    const v1 = await saveSkill(deps, ME, { name: 'Reviewer', summary: 'Check claims', instructions: 'Check each claim', origin: 'own', sources: [] });
    await saveSkill(deps, ME, { id: v1.id, name: 'Reviewer', summary: 'Check claims', instructions: 'Check each claim and its sample', params: v1.params, origin: 'own', sources: [], sharedFrom: null });
    const mine = (await deps.repository.load(ME)).skills;
    await shareSkill(deps, P, mine[0]!);
    const project = (await deps.repository.load(P)).skills;
    render(<SkillsPage deps={deps} project={P} projectSkills={project} personal={ME} personalSkills={mine} canEditProject names={{}} draft={null} />);

    const line = within(screen.getByTestId('skills-map-mine')).getByTestId('skill-line');
    expect(within(line).getAllByTestId(/skill-point-/).map((b) => b.getAttribute('data-testid'))).toEqual(['skill-point-old', 'skill-point-current']);
    expect(within(line).getByTestId('skill-point-current')).toHaveTextContent('shared with the project');
    fireEvent.click(within(line).getByTestId('skill-point-old'));
    expect(within(line).getByTestId('skill-line-detail')).toHaveTextContent('Check each claim');
    fireEvent.click(within(line).getByTestId('skill-line-edit'));
    expect(screen.queryByTestId('skills-map-mine')).toBeNull();
    expect(document.getElementById(`skill-${v1.id}`)).toHaveClass('is-focus');
  });
});
