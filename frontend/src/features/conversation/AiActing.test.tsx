import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addFreeCard, type BoardDeps } from '../../application/board/boardUseCases';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import type { ProviderChatResponse, ProviderRouter } from '../../features/ai/kernel/providerRouter';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { useBoardState } from '../board/useBoardState';
import { registerBoardTarget } from '../board/boardBridge';
import { containerKey } from '../../domain/entityMeta';
import type { CanvasObjectRef } from '../../domain/canvas';
import { ConversationPanel } from './ConversationPanel';

const P = projectContainer(null, 'p-acting');

function Harness(props: { deps: BoardDeps; router: ProviderRouter }) {
  const load = useBoardState(props.deps, P);
  return (
    <ConversationPanel
      deps={props.deps}
      container={P}
      state={load.status === 'ready' ? load.state : null}
      describe={() => null}
      router={props.router}
      ai="available"
      solo
    />
  );
}

function scripted(turns: ProviderChatResponse[]): ProviderRouter {
  return {
    probe: async () => ({ aiAvailable: true, providerName: 'cloud' }),
    supportsTools: () => true,
    chat: async () => turns.shift() ?? { content: 'Done.', provider: 'cloud' },
  };
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the AI acting from the conversation', () => {
  it('says what it did, with the tokens it used; "undo all of it" takes the cards away', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps: BoardDeps = { repository, actor: userActor('u-me') };
    const router = scripted([
      { content: '', provider: 'cloud', model: 'm', toolCalls: [{ id: '1', name: 'add_cards', arguments: { cards: [{ text: 'A' }, { text: 'B' }] } }], usage: { input: 1000, output: 50 } },
      { content: 'Put up two cards.', provider: 'cloud', model: 'm', usage: { input: 1200, output: 20 } },
    ]);
    render(<Harness deps={deps} router={router} />);
    const input = await screen.findByTestId('conversation-input');
    fireEvent.change(input, { target: { value: '@AI two cards please' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    const line = await screen.findByTestId('conversation-ai-actions');
    expect(line).toHaveTextContent('On the board: made 2 cards');
    expect(screen.getByTestId('conversation-ai-usage')).toHaveTextContent('2,270 tokens, 2 calls');
    expect((await repository.load(P)).freeCards).toHaveLength(2);

    fireEvent.click(screen.getByTestId('conversation-ai-undo'));
    await waitFor(async () => expect((await repository.load(P)).freeCards).toHaveLength(0));
    expect(await screen.findByText('Undone.')).toBeInTheDocument();
  });

  it('a suggestion to remove a card waits: "No" leaves the card, "Remove" removes it', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps: BoardDeps = { repository, actor: userActor('u-me') };
    await addFreeCard(deps, P, { x: 0, y: 0, text: 'Old note' });
    const suggestRemove = (id: string): ProviderChatResponse => ({
      content: '',
      provider: 'cloud',
      toolCalls: [{ id, name: 'suggest_remove', arguments: { cards: ['c1'], reason: 'Out of date' } }],
    });
    const router = scripted([suggestRemove('1'), { content: 'Suggested removing it.', provider: 'cloud' }, suggestRemove('2'), { content: 'Again.', provider: 'cloud' }]);
    render(<Harness deps={deps} router={router} />);
    const input = await screen.findByTestId('conversation-input');
    fireEvent.change(input, { target: { value: '@AI clean up' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    const first = await screen.findByTestId('conversation-suggestion');
    expect(first).toHaveTextContent('Remove “Old note”');
    expect(first).toHaveTextContent('Out of date');
    fireEvent.click(screen.getByTestId('conversation-suggestion-dismiss'));
    await waitFor(() => expect(screen.getByTestId('conversation-suggestion')).toHaveTextContent('said no'));
    expect(readText((await repository.load(P)).freeCards[0]!.text)).toBe('Old note');

    fireEvent.change(input, { target: { value: '@AI clean up again' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getAllByTestId('conversation-suggestion')).toHaveLength(2));
    fireEvent.click(screen.getByTestId('conversation-suggestion-confirm'));
    await waitFor(async () => expect((await repository.load(P)).items).toHaveLength(0));
  });

  it('what it changed is lit on the board right after; "Replay" walks through the steps', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps: BoardDeps = { repository, actor: userActor('u-me') };
    const lit: { refs: readonly CanvasObjectRef[]; caption: string | null }[] = [];
    const mine = new Set<string>();
    const off = registerBoardTarget(containerKey(P), {
      show: () => true,
      highlight: (refs, caption) => {
        // A retry left over from an earlier test (same board key) is not this board's.
        if (mine.size && !refs.every((r) => mine.has(r.id))) return false;
        lit.push({ refs, caption: caption ?? null });
        return true;
      },
      bring: () => undefined,
      visible: () => [],
    });
    try {
      const router = scripted([
        { content: '', provider: 'cloud', model: 'm', toolCalls: [{ id: '1', name: 'add_cards', arguments: { cards: [{ text: 'A' }, { text: 'B' }] } }] },
        { content: '', provider: 'cloud', model: 'm', toolCalls: [{ id: '2', name: 'arrange', arguments: { cards: ['c1', 'c2'], columns: 2 } }] },
        { content: 'Done.', provider: 'cloud', model: 'm' },
      ]);
      render(<Harness deps={deps} router={router} />);
      const input = await screen.findByTestId('conversation-input');
      fireEvent.change(input, { target: { value: '@AI two cards side by side' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await screen.findByTestId('conversation-ai-actions');
      (await repository.load(P)).freeCards.forEach((c) => mine.add(c.id));
      await waitFor(() => expect(lit.filter((l) => l.refs.every((r) => mine.has(r.id)))).toHaveLength(1));
      lit.splice(0, lit.length, ...lit.filter((l) => l.refs.every((r) => mine.has(r.id))));
      expect(lit[0]!.refs).toHaveLength(2);
      expect(lit[0]!.caption).toBeNull();

      fireEvent.click(screen.getByTestId('conversation-ai-replay'));
      await waitFor(() => expect(lit).toHaveLength(2));
      expect(lit[1]!.caption).toBe('Step 1 of 2: made cards');
      expect(screen.getByTestId('conversation-ai-replay')).toHaveTextContent('Stop replay');
      await waitFor(() => expect(lit).toHaveLength(3), { timeout: 4000 });
      expect(lit[2]!.caption).toBe('Step 2 of 2: arranged cards');
      await waitFor(() => expect(screen.getByTestId('conversation-ai-replay')).toHaveTextContent('Replay'), { timeout: 4000 });
    } finally {
      off();
    }
  }, 12000);
});
