/** Discoverability P1: what can be done with the selection is on screen, not only on keys. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addFreeCard, setFreeCardMark, type BoardDeps } from '../../application/board/boardUseCases';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { BoardView } from './BoardView';

const P = projectContainer(null, 'p-actions');

async function setup(texts: readonly string[]) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  for (const [i, text] of texts.entries()) await addFreeCard(deps, P, { x: 40 + i * 260, y: 200, text });
  render(<BoardView deps={deps} container={P} />);
  const board = await screen.findByTestId('board-surface');
  await waitFor(() => expect(screen.getAllByTestId('board-card')).toHaveLength(texts.length));
  return { deps, repository, board, state: () => repository.load(P) };
}

afterEach(cleanup);

describe('the selection bar', () => {
  it('appears for a selected card; marking and deleting are a click away', async () => {
    const { board, state } = await setup(['Ask the teacher']);
    expect(screen.queryByTestId('board-selection-bar')).toBeNull();
    fireEvent.keyDown(board, { key: 'Tab' });
    const bar = await screen.findByTestId('board-selection-bar');
    expect(screen.getByTestId('board-action-delete').getAttribute('title')).toBe('Delete (⌫)');
    expect(bar.querySelector('[data-testid="board-action-link"]')).toBeNull();

    fireEvent.click(screen.getByTestId('board-action-mark'));
    fireEvent.click(screen.getByTestId('board-action-mark-todo'));
    await waitFor(async () => expect((await state()).freeCards[0]!.mark).toBe('todo'));
    expect(screen.getByTestId('board-card')).toHaveTextContent('To-do');

    fireEvent.click(screen.getByTestId('board-action-delete'));
    await waitFor(async () => expect((await state()).items).toHaveLength(0));
    // ⌘Z brings it back, mark and all.
    fireEvent.keyDown(board, { key: 'z', metaKey: true });
    await waitFor(async () => expect((await state()).freeCards[0]?.mark).toBe('todo'));
  });

  it('with two cards selected, offers to link them', async () => {
    const { board, state } = await setup(['Sleep helps memory', 'Naps help too']);
    fireEvent.keyDown(board, { key: 'a', metaKey: true });
    fireEvent.click(await screen.findByTestId('board-action-link'));
    await waitFor(async () => expect((await state()).links).toHaveLength(1));
  });
});

describe('the right-click menu', () => {
  it('on a card: the same actions with their keys; on the board: a new card where clicked', async () => {
    const { board, state } = await setup(['Old idea']);
    fireEvent.contextMenu(screen.getByTestId('board-card'), { clientX: 60, clientY: 220 });
    const menu = await screen.findByTestId('board-context-menu');
    expect(menu).toHaveTextContent('Delete⌫');
    fireEvent.click(screen.getByTestId('board-menu-mark-question'));
    await waitFor(async () => expect((await state()).freeCards[0]!.mark).toBe('question'));
    expect(screen.queryByTestId('board-context-menu')).toBeNull();

    fireEvent.contextMenu(board, { clientX: 700, clientY: 500 });
    fireEvent.click(await screen.findByTestId('board-menu-new-card'));
    await waitFor(async () => expect((await state()).items).toHaveLength(2));
  });
});

describe('setFreeCardMark', () => {
  it('marks and unmarks several cards; leaves other boards alone', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
    const a = await addFreeCard(deps, P, { x: 0, y: 0, text: 'A' });
    const b = await addFreeCard(deps, P, { x: 0, y: 0, text: 'B' });
    await setFreeCardMark(deps, P, [a.card.id, b.card.id], 'parked');
    expect((await repository.load(P)).freeCards.map((c) => c.mark)).toEqual(['parked', 'parked']);
    await setFreeCardMark(deps, P, [a.card.id], null);
    const cards = (await repository.load(P)).freeCards;
    expect(cards.find((c) => c.id === a.card.id)!.mark).toBeUndefined();
    await expect(setFreeCardMark(deps, P, ['nope'], 'todo')).rejects.toThrow(/not on this board/);
  });
});

describe('the toolbar (P2)', () => {
  it('has undo, the find-and-commands button with words, a more menu and the shortcuts list', async () => {
    const { board, state } = await setup(['Keep me']);
    const undo = screen.getByTestId('board-undo') as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    expect(screen.getByTestId('board-palette-open')).toHaveTextContent('Find & commands');

    fireEvent.keyDown(board, { key: 'Tab' });
    fireEvent.click(await screen.findByTestId('board-action-delete'));
    await waitFor(async () => expect((await state()).items).toHaveLength(0));
    await waitFor(() => expect(undo.disabled).toBe(false));
    fireEvent.click(undo);
    await waitFor(async () => expect((await state()).items).toHaveLength(1));

    fireEvent.click(screen.getByTestId('board-more'));
    expect(await screen.findByTestId('board-menu-agenda')).toBeTruthy();
    expect(screen.getByTestId('board-menu-snapshot')).toBeTruthy();
    // Pressing the button again closes it.
    fireEvent.mouseDown(screen.getByTestId('board-more'));
    fireEvent.click(screen.getByTestId('board-more'));
    expect(screen.queryByTestId('board-context-menu')).toBeNull();

    fireEvent.keyDown(board, { key: '?' });
    const keys = await screen.findByTestId('board-shortcuts');
    expect(keys).toHaveTextContent('Link the two selected cards');
    fireEvent.keyDown(keys, { key: 'Escape' });
    expect(screen.queryByTestId('board-shortcuts')).toBeNull();
    fireEvent.click(screen.getByTestId('board-keys'));
    expect(screen.getByTestId('board-shortcuts')).toBeTruthy();
  });
});
