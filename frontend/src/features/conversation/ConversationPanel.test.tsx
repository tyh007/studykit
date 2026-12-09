import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type BoardDeps } from '../../application/board/boardUseCases';
import { postMessage } from '../../application/conversation/conversationUseCases';
import { knowledgeRef, type CanvasObjectRef } from '../../domain/canvas';
import { containerKey, userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { conversationTarget, registerBoardTarget } from '../board/boardBridge';
import { useBoardState } from '../board/useBoardState';
import { ConversationPanel } from './ConversationPanel';
import { unreadCount } from './unread';

const P = projectContainer(null, 'p1');
const POINT = knowledgeRef('c1', 'claim');

function Harness(props: { deps: BoardDeps; router: ProviderRouter | null }) {
  const load = useBoardState(props.deps, P);
  const state = load.status === 'ready' ? load.state : null;
  return (
    <ConversationPanel
      deps={props.deps}
      container={P}
      state={state}
      describe={(ref: CanvasObjectRef) => (ref.id === 'c1' ? { label: 'Sleep helps memory', text: 'Point: Sleep helps memory' } : null)}
      router={props.router}
      ai={props.router ? 'available' : 'off'}
      solo
    />
  );
}

function fakeRouter(reply: string) {
  const chat = vi.fn(async () => ({ content: reply, provider: 'cloud' as const, model: 'test' }));
  return { router: { probe: async () => ({ aiAvailable: true, providerName: 'cloud' }), chat } as unknown as ProviderRouter, chat };
}

async function setup(router: ProviderRouter | null = null) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  render(<Harness deps={deps} router={router} />);
  const input = await screen.findByTestId('conversation-input');
  const type = (text: string) => fireEvent.change(input, { target: { value: text } });
  const load = () => repository.load(P);
  return { repository, deps, input, type, load };
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the conversation panel', () => {
  it('sends a message with Enter; the AI says nothing unless asked', async () => {
    const { router, chat } = fakeRouter('unused');
    const { input, type, load } = await setup(router);
    type('Shall we use method A?');
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('Shall we use method A?');
    expect(chat).not.toHaveBeenCalled();
    expect((await load()).messages).toHaveLength(1);
  });

  it('/ lists the skills; picking one asks the AI, whose answer says the skill it used and offers draft cards', async () => {
    const { router, chat } = fakeRouter('One counterexample: shift workers.\n```cards\n{"cards":[{"kind":"critique","text":"Shift workers may differ","from":["m1"]}]}\n```');
    const { input, type, load } = await setup(router);
    type('/');
    const menu = await screen.findByTestId('conversation-skill-menu');
    expect(within(menu).getByText('Skeptic')).toBeInTheDocument();
    expect(within(menu).getByText('Screening')).toBeInTheDocument();
    type('/skep');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByTestId('conversation-skill-chip')).toHaveTextContent('Skill: Skeptic');
    type('Is this right?');
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await screen.findByTestId('conversation-used-skill')).toHaveTextContent('Used skill: Skeptic');
    expect(chat).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(chat.mock.calls[0])).toContain('Speak as a skeptic');
    // The suggestion is only a draft: nothing on the board yet.
    const draft = await screen.findByTestId('conversation-draft');
    expect(draft).toHaveTextContent('Shift workers may differ');
    expect((await load()).items).toEqual([]);

    fireEvent.click(within(draft).getByTestId('conversation-draft-place'));
    await waitFor(async () => expect((await load()).items).toHaveLength(1));
    expect(await within(screen.getByTestId('conversation-draft')).findByText('On the board')).toBeInTheDocument();
    expect((await load()).freeCards[0]).toMatchObject({ hintRole: 'counterevidence' });
  });

  it('marking a message puts a card on the board and shows who marked it; undo takes it back', async () => {
    const { deps, load } = await setup();
    await act(async () => {
      await postMessage(deps, P, { body: 'Email the author about the data' });
    });
    fireEvent.click(await screen.findByTestId('conversation-mark-todo'));
    expect(await screen.findByTestId('conversation-mark')).toHaveTextContent('You marked this as a to-do');
    expect((await load()).items).toHaveLength(1);
    const status = screen.getByTestId('status-todos');
    expect(status).toHaveTextContent('Email the author about the data');
    expect(within(status).getByTestId('status-source')).toHaveTextContent('From 1 message');

    fireEvent.click(screen.getByTestId('conversation-mark-undo'));
    await waitFor(async () => expect((await load()).items).toEqual([]));
  });

  it('cards from the board become the context; the board can show messages about a card', async () => {
    const { router, chat } = fakeRouter('Fine.');
    const { type } = await setup(router);
    await act(async () => conversationTarget(containerKey(P))!.attach([POINT]));
    expect(await screen.findByTestId('conversation-attached')).toHaveTextContent('Sleep helps memory');
    type('Is this well supported?');
    fireEvent.click(screen.getByTestId('conversation-ask'));
    await screen.findByTestId('conversation-context');
    expect(JSON.stringify(chat.mock.calls[0])).toContain('Point: Sleep helps memory');
    expect(screen.getByTestId('conversation-context')).toHaveTextContent('Looked at: Sleep helps memory');

    await act(async () => conversationTarget(containerKey(P))!.discuss(POINT));
    expect(screen.getByTestId('conversation-filter')).toHaveTextContent('Only messages about Sleep helps memory');
    expect(screen.getAllByTestId('conversation-message')).toHaveLength(1);
  });

  it('with nothing referred to, the AI looks at the cards visible on the board', async () => {
    const { router, chat } = fakeRouter('Ok.');
    const off = registerBoardTarget(containerKey(P), { show: () => true, highlight: () => true, bring: () => undefined, visible: () => [POINT] });
    try {
      const { input, type } = await setup(router);
      type('@AI what is missing?');
      fireEvent.keyDown(input, { key: 'Enter' });
      await screen.findByTestId('conversation-context');
      expect(JSON.stringify(chat.mock.calls[0])).toContain('Cards visible on the board');
      expect(screen.getByTestId('conversation-context')).toHaveTextContent('cards visible on the board');
    } finally {
      off();
    }
  });

  it('a person confirms "seems settled"; the guess is never listed as settled before that', async () => {
    const { deps, load } = await setup();
    await act(async () => {
      const a = await postMessage(deps, P, { body: 'Let us use method A' });
      await postMessage({ ...deps, actor: userActor('u-li') }, P, { body: 'Agreed', replyTo: a.id });
    });
    const guess = await screen.findByTestId('status-guess');
    expect(guess).toHaveTextContent('Let us use method A');
    expect(screen.getByTestId('status-settled')).toHaveTextContent('Nothing yet.');
    fireEvent.click(within(guess).getByTestId('status-confirm'));
    await waitFor(async () => expect((await load()).decisions).toHaveLength(1));
    expect(await within(screen.getByTestId('status-settled')).findByText('Let us use method A')).toBeInTheDocument();
    expect(screen.queryByTestId('status-guess')).toBeNull();
  });

  it('counts messages from others as unread until seen', async () => {
    const { deps, load } = await setup();
    await act(async () => {
      await postMessage({ ...deps, actor: userActor('u-li') }, P, { body: 'hi' });
    });
    // The open panel has read it.
    await waitFor(async () => expect(unreadCount(containerKey(P), (await load()).messages, 'u-me')).toBe(0));
    localStorage.clear();
    expect(unreadCount(containerKey(P), (await load()).messages, 'u-me')).toBe(1);
  });

  it('without AI, asking is off and says so; messages still work', async () => {
    const { type } = await setup(null);
    type('@AI hello');
    expect(screen.getByTestId('conversation-ask')).toBeDisabled();
    expect(screen.getByText('The AI is not available here. Messages still work.')).toBeInTheDocument();
    expect(screen.getByTestId('conversation-send')).toBeEnabled();
  });
});
