/**
 * W7 in the conversation: remember for the project or just for me, the
 * memories an answer used (each a link), my own skills in `/`, and
 * "Save as skill".
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { confirmMemory, proposeMemory, saveSkill } from '../../application/conversation/conversationUseCases';
import { personalContainer, userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { useBoardState } from '../board/useBoardState';
import { ConversationPanel } from './ConversationPanel';

const P = projectContainer(null, 'p1');
const ME = personalContainer(null, 'u-me');

function Harness(props: {
  deps: BoardDeps;
  router: ProviderRouter;
  memoryOn: boolean;
  solo: boolean;
  onOpenMemory: (id?: string) => void;
  onSaveSkill: (from: { question: string; messageIds: readonly string[] }) => void;
}) {
  const load = useBoardState(props.deps, P);
  const mine = useBoardState(props.deps, ME);
  const personal = mine.status === 'ready' ? mine.state : null;
  return (
    <ConversationPanel
      deps={props.deps}
      container={P}
      state={load.status === 'ready' ? load.state : null}
      describe={() => null}
      router={props.router}
      ai="available"
      solo={props.solo}
      personal={{ container: ME, memories: personal?.memories ?? [], skills: personal?.skills ?? [], memoryOn: props.memoryOn }}
      onOpenMemory={props.onOpenMemory}
      onSaveSkill={props.onSaveSkill}
    />
  );
}

function fakeRouter(reply: string) {
  const chat = vi.fn(async () => ({ content: reply, provider: 'cloud' as const, model: 'test' }));
  return { router: { probe: async () => ({ aiAvailable: true, providerName: 'cloud' }), chat } as unknown as ProviderRouter, chat };
}

const MEMORY_REPLY = 'Noted.\n```cards\n{"cards":[{"kind":"memory","text":"We reject single-source claims","from":["m1"]}]}\n```';

async function setup(reply: string, opts: { memoryOn?: boolean; solo?: boolean } = {}) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  const { router, chat } = fakeRouter(reply);
  const onOpenMemory = vi.fn();
  const onSaveSkill = vi.fn();
  const view = render(<Harness deps={deps} router={router} memoryOn={opts.memoryOn ?? true} solo={opts.solo ?? true} onOpenMemory={onOpenMemory} onSaveSkill={onSaveSkill} />);
  const input = await screen.findByTestId('conversation-input');
  const ask = async (text: string) => {
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(chat).toHaveBeenCalled());
  };
  return { repository, deps, chat, ask, input, onOpenMemory, onSaveSkill, view };
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('memory and skills in the conversation (W7)', () => {
  it('a memory the AI offers can be kept for the project or just for me', async () => {
    const { repository, ask } = await setup(MEMORY_REPLY);
    await ask('@AI remember this rule');
    const draft = await screen.findByTestId('conversation-draft');
    expect(within(draft).getByTestId('conversation-draft-place')).toHaveTextContent('Remember for this project');
    fireEvent.click(within(draft).getByTestId('conversation-draft-remember-mine'));
    await waitFor(async () => expect((await repository.load(ME)).memories).toHaveLength(1));
    const [memory] = (await repository.load(ME)).memories;
    expect(memory).toMatchObject({ layer: 'personal', status: 'active' });
    expect(readText(memory!.content)).toBe('We reject single-source claims');
    expect((await repository.load(P)).memories).toEqual([]);
    expect(await within(draft).findByText('Remembered')).toBeTruthy();
  });

  async function rememberBoth(deps: BoardDeps, repository: ReturnType<typeof createBoardRepository>) {
    const team = await proposeMemory(deps, P, { content: 'No single-source claims', layer: 'team', sources: [{ type: 'message', id: 'x' }] });
    await confirmMemory(deps, P, team.id);
    const mine = await proposeMemory(deps, ME, { content: 'Explain terms simply', layer: 'personal', sources: [{ type: 'message', id: 'y' }] });
    await confirmMemory(deps, ME, mine.id);
    // Wait for both shelves to load.
    await waitFor(async () => expect((await repository.load(ME)).memories[0]?.status).toBe('active'));
    await new Promise((r) => setTimeout(r, 10));
    return { team, mine };
  }

  it('the AI is given the project’s memory and mine; the answer names the one it says it used, the rest folded', async () => {
    const { repository, deps, chat, ask, onOpenMemory } = await setup('Fine, in plain words [k2].');
    const { mine } = await rememberBoth(deps, repository);

    await ask('@AI is this fine?');
    const sent = JSON.stringify(chat.mock.calls[0]);
    expect(sent).toContain('No single-source claims');
    expect(sent).toContain('Explain terms simply');
    expect(await screen.findByText('Fine, in plain words.')).toBeTruthy();
    const used = await screen.findByTestId('conversation-used-memory');
    expect(used).toHaveTextContent('The AI says it used 1 memory');
    const refs = within(used).getAllByTestId('conversation-memory-ref');
    expect(refs.map((r) => r.textContent)).toEqual(['Explain terms simply']);
    fireEvent.click(refs[0]!);
    expect(onOpenMemory).toHaveBeenCalledWith(mine.id);
    const shown = screen.getByTestId('conversation-shown-memory');
    expect(within(shown).getAllByTestId('conversation-memory-ref').map((r) => r.textContent)).toEqual(['No single-source claims']);
  });

  it('memory P0 (D6): with others in the project, my own memories are not given', async () => {
    const { repository, deps, chat, ask } = await setup('Fine.', { solo: false });
    await rememberBoth(deps, repository);
    await ask('@AI is this fine?');
    const sent = JSON.stringify(chat.mock.calls[0]);
    expect(sent).toContain('No single-source claims');
    expect(sent).not.toContain('Explain terms simply');
  });

  it('memory P0: "No memory this time" sends none, for the next question only', async () => {
    const { repository, deps, chat, ask } = await setup('Fine.');
    await rememberBoth(deps, repository);
    const toggle = await screen.findByTestId('conversation-without-memory');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await ask('@AI first');
    expect(JSON.stringify(chat.mock.calls[0])).not.toContain('No single-source claims');
    await waitFor(() => expect(screen.getByTestId('conversation-without-memory')).toHaveAttribute('aria-pressed', 'false'));
    await screen.findByText('Fine.');
    chat.mockClear();
    await ask('@AI second');
    expect(JSON.stringify(chat.mock.calls[0])).toContain('No single-source claims');
  });

  it('with personal memory off, only the project’s is given', async () => {
    const { deps, chat, ask, repository } = await setup('Fine.', { memoryOn: false });
    const mine = await proposeMemory(deps, ME, { content: 'Explain terms simply', layer: 'personal', sources: [{ type: 'message', id: 'y' }] });
    await confirmMemory(deps, ME, mine.id);
    await waitFor(async () => expect((await repository.load(ME)).memories[0]?.status).toBe('active'));
    await new Promise((r) => setTimeout(r, 10));
    await ask('@AI hello');
    expect(JSON.stringify(chat.mock.calls[0])).not.toContain('Explain terms simply');
  });

  it('my own skills are in the / list; an answer can be saved as a skill', async () => {
    const { deps, input, ask, onSaveSkill } = await setup('Here is a check.');
    await saveSkill(deps, ME, { name: 'Sample check', summary: 'Is n big enough?', instructions: 'Ask about n.', origin: 'own' });
    fireEvent.change(input, { target: { value: '/sample' } });
    const menu = await screen.findByTestId('conversation-skill-menu');
    expect(await within(menu).findByText('Sample check')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });

    await ask('@AI check the sample sizes');
    fireEvent.click(await screen.findByTestId('conversation-save-skill'));
    expect(onSaveSkill).toHaveBeenCalledWith({ question: '@AI check the sample sizes', messageIds: [expect.any(String), expect.any(String)] });
  });
  it('a skill the AI offers can be kept as my own skill, listed under /', async () => {
    const reply = 'Here is a check.\n```cards\n{"cards":[{"kind":"skill","name":"Sample size check","text":"For each study, ask whether n is big enough.","from":["m1"]},{"kind":"skill","name":"Second","text":"dropped"}]}\n```';
    const { repository, ask, input } = await setup(reply);
    await ask('@AI check the sample sizes');
    const drafts = await screen.findAllByTestId('conversation-draft');
    expect(drafts).toHaveLength(1);
    const [draft] = drafts;
    expect(within(draft!).getByTestId('conversation-draft-skill-name')).toHaveTextContent('Sample size check');
    expect(within(draft!).queryByTestId('conversation-draft-place')).toBeNull();
    fireEvent.click(within(draft!).getByTestId('conversation-draft-save-skill'));
    await waitFor(async () => expect((await repository.load(ME)).skills).toHaveLength(1));
    const [skill] = (await repository.load(ME)).skills;
    expect(skill).toMatchObject({ name: 'Sample size check', origin: 'distilled', scope: 'personal' });
    expect(readText(skill!.instructions)).toBe('For each study, ask whether n is big enough.');
    expect(skill!.sources[0]).toMatchObject({ type: 'answer', projectId: 'p1' });
    expect((await repository.load(P)).skills).toEqual([]);
    expect(await within(draft!).findByText('Saved as your skill')).toBeTruthy();

    fireEvent.change(input, { target: { value: '/sample' } });
    const menu = await screen.findByTestId('conversation-skill-menu');
    expect(await within(menu).findByText('Sample size check')).toBeTruthy();
  });
});
