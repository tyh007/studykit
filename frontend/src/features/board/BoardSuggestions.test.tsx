/** AI agent plan §2: suggestions no one has answered yet are drawn on the board, dashed. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addFreeCard, placeObject, type BoardDeps } from '../../application/board/boardUseCases';
import { freeRef, knowledgeRef } from '../../domain/canvas';
import { containerKey, userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { BoardView } from './BoardView';
import { registerConversationTarget, setBoardSuggestions } from './boardBridge';
import { EMPTY_BOARD_CONTENT, type BoardContent } from './content';

const P = projectContainer(null, 'p-suggest');
const KEY = containerKey(P);

const content: BoardContent = {
  ...EMPTY_BOARD_CONTENT,
  loaded: true,
  excerptsById: new Map([['e1', { id: 'e1', workId: 'w1', quote: 'Sleep strengthens memories.', note: '', page: 3 }]]),
  pointsById: new Map([['c1', { id: 'c1', title: 'Sleep helps memory', body: '' }]]),
};

afterEach(() => {
  setBoardSuggestions(KEY, []);
  cleanup();
});

describe('AI suggestions on the board', () => {
  it('marks a card suggested for removal and draws a suggested relation; the chip opens the message', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
    const card = await addFreeCard(deps, P, { x: 0, y: 300, text: 'Old idea' });
    await placeObject(deps, P, knowledgeRef('e1', 'evidence'), { x: 0, y: 0 });
    await placeObject(deps, P, knowledgeRef('c1', 'claim'), { x: 500, y: 0 });
    const showMessage = vi.fn();
    const off = registerConversationTarget(KEY, { attach: () => undefined, discuss: () => undefined, showMessage });

    render(<BoardView deps={deps} container={P} content={content} actions={{}} />);
    await screen.findByTestId('board-surface');
    expect(screen.queryByTestId('board-card-suggested')).toBeNull();

    act(() =>
      setBoardSuggestions(KEY, [
        { messageId: 'm1', suggestionId: 's1', op: 'remove', refs: [freeRef(card.card.id)] },
        { messageId: 'm1', suggestionId: 's2', op: 'relate', evidenceId: 'e1', claimId: 'c1', relation: 'supports' },
      ]),
    );
    const chip = await screen.findByTestId('board-card-suggested');
    expect(chip).toHaveTextContent('AI suggests removing');
    expect(chip.closest('[data-testid="board-card"]')?.className).toContain('is-ai-suggested');
    expect(screen.getByTestId('board-suggested-line')).toHaveTextContent('AI suggests: Supports it');
    fireEvent.click(chip);
    expect(showMessage).toHaveBeenCalledWith('m1');

    // Answered in the conversation: the marks go.
    act(() => setBoardSuggestions(KEY, []));
    expect(screen.queryByTestId('board-card-suggested')).toBeNull();
    expect(screen.queryByTestId('board-suggested-line')).toBeNull();
    off();
  });
});
