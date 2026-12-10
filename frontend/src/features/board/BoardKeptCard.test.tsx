/**
 * Someone else changed a card while this device did: the card shows
 * their text, and a "Two versions" badge lets the person keep theirs,
 * use their own, or combine the two in the card's editor. Before, the
 * other text became a second card beside it.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addFreeCard, type BoardDeps } from '../../application/board/boardUseCases';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { BoardView } from './BoardView';
import { EMPTY_BOARD_CONTENT, type BoardActions } from './content';

const P = projectContainer(null, 'p1');

afterEach(cleanup);

async function setup() {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-a'), newId: (p: string) => `${p}_${++n}` };
  const { card } = await addFreeCard(deps, P, { x: 0, y: 0, text: 'B version' });
  const resolve = vi.fn();
  function Harness() {
    const [kept, setKept] = React.useState(true);
    const actions = React.useMemo<BoardActions>(
      () => ({
        names: { 'u-b': 'Bea' },
        ...(kept
          ? {
              keptCards: new Map([[card.id, { mine: 'A version', theirsBy: 'u-b' }]]),
              resolveKeptCard: (id: string) => {
                resolve(id);
                setKept(false);
              },
            }
          : {}),
      }),
      [kept],
    );
    return <BoardView deps={deps} container={P} content={{ ...EMPTY_BOARD_CONTENT, loaded: true }} actions={actions} />;
  }
  render(<Harness />);
  const text = async () => readText((await repository.load(P)).freeCards[0]!.text);
  return { card, resolve, text, repository };
}

describe('a card changed by two people at once', () => {
  it('shows a badge; the panel offers both; "use mine" writes mine and clears it', async () => {
    const { card, resolve, text } = await setup();
    fireEvent.click(await screen.findByTestId('board-card-kept'));
    expect(screen.getByTestId('board-card-kept-panel').getAttribute('aria-label')).toBe('Bea changed this card at the same time. The card shows their version.');
    expect(screen.getByTestId('board-card-kept-mine').textContent).toBe('A version');
    fireEvent.click(screen.getByTestId('board-card-kept-use-mine'));
    await waitFor(() => expect(resolve).toHaveBeenCalledWith(card.id));
    expect(await text()).toBe('A version');
    expect(screen.queryByTestId('board-card-kept')).toBeNull();
  });

  it('"keep theirs" changes nothing on the card', async () => {
    const { resolve, text } = await setup();
    fireEvent.click(await screen.findByTestId('board-card-kept'));
    fireEvent.click(screen.getByTestId('board-card-kept-theirs'));
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(await text()).toBe('B version');
  });

  it('"combine" opens the card with both texts', async () => {
    const { text } = await setup();
    fireEvent.click(await screen.findByTestId('board-card-kept'));
    fireEvent.click(screen.getByTestId('board-card-kept-merge'));
    const editor = (await screen.findByTestId('board-card-editor')) as HTMLTextAreaElement;
    expect(editor.value).toBe('B version\n\nA version');
    fireEvent.blur(editor);
    await waitFor(async () => expect(await text()).toBe('B version\n\nA version'));
  });
});
