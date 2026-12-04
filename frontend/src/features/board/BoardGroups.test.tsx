import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addFreeCard, addGroup, type BoardDeps } from '../../application/board/boardUseCases';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { BoardView } from './BoardView';

const P = projectContainer(null, 'p1');

async function setup(seed?: (deps: BoardDeps) => Promise<void>) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  await seed?.(deps);
  render(<BoardView deps={deps} container={P} />);
  const board = await screen.findByTestId('board-surface');
  const state = () => repository.load(P);
  return { deps, state, board };
}

const pointer = { pointerId: 1, button: 0, pointerType: 'mouse' } as const;

afterEach(cleanup);

describe('board groups', () => {
  it('G draws a named group around the selected cards; Enter saves the name', async () => {
    const { state, board } = await setup(async (deps) => {
      await addFreeCard(deps, P, { x: 100, y: 100, text: 'a' });
      await addFreeCard(deps, P, { x: 400, y: 160, text: 'b' });
    });
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(board, { key: 'g' });
    const input = (await screen.findByTestId('board-group-name')) as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    const [group] = (await state()).groups;
    // Around both cards (240 × 120 each), with room on top for the name.
    expect(group!.bounds).toEqual({ x: 76, y: 64, w: 588, h: 240 });

    fireEvent.change(input, { target: { value: 'Sleep studies' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(async () => expect((await state()).groups[0]!.name).toBe('Sleep studies'));
    expect(screen.getByTestId('board-group').textContent).toContain('Sleep studies');
    expect(document.activeElement).toBe(board);
  });

  it('a name typed straight after G, before the field appears, is not lost', async () => {
    const { state, board } = await setup();
    fireEvent.keyDown(board, { key: 'g' });
    // The group is still being saved: these reach the board, not the field.
    for (const key of ['N', 'a', 'x', 'Backspace', 'p', 's']) fireEvent.keyDown(board, { key });
    const input = (await screen.findByTestId('board-group-name')) as HTMLInputElement;
    expect(input.value).toBe('Naps');
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(async () => expect((await state()).groups.map((g) => g.name)).toEqual(['Naps']));
  });

  it('with nothing selected, the toolbar adds an empty group in the view; Escape keeps it unnamed', async () => {
    const { state } = await setup();
    fireEvent.click(screen.getByTestId('board-group-add'));
    const input = await screen.findByTestId('board-group-name');
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('board-group-name')).toBeNull());
    expect((await state()).groups).toHaveLength(1);
    expect(screen.getByTestId('board-group').textContent).toContain('Untitled group');
  });

  it('dragging the name tab moves the group with the cards in it, not the others', async () => {
    const { state } = await setup(async (deps) => {
      await addFreeCard(deps, P, { x: 40, y: 60, text: 'inside' });
      await addFreeCard(deps, P, { x: 700, y: 60, text: 'outside' });
      await addGroup(deps, P, { name: 'Methods', bounds: { x: 0, y: 0, w: 400, h: 300 } });
    });
    const tab = screen.getByTestId('board-group').querySelector('[data-group-grip]')!;
    const board = screen.getByTestId('board-surface');
    fireEvent.pointerDown(tab, { ...pointer, clientX: 30, clientY: 15 });
    fireEvent.pointerMove(board, { ...pointer, clientX: 80, clientY: 45 });
    fireEvent.pointerMove(board, { ...pointer, clientX: 130, clientY: 65 });
    fireEvent.pointerUp(board, { ...pointer, clientX: 130, clientY: 65 });
    await waitFor(async () => expect((await state()).groups[0]!.bounds).toMatchObject({ x: 100, y: 50 }));
    const items = (await state()).items;
    expect(items.map((i) => [i.x, i.y])).toEqual([[140, 110], [700, 60]]);
  });

  it('keyboard: a selected group moves with arrows, renames with Enter, and Delete removes only the group', async () => {
    const { state, board } = await setup(async (deps) => {
      await addFreeCard(deps, P, { x: 40, y: 60, text: 'inside' });
      await addGroup(deps, P, { name: 'Methods', bounds: { x: 0, y: 0, w: 400, h: 300 } });
    });
    // Picked from ⌘K, as a keyboard user would.
    fireEvent.keyDown(board, { key: 'k', ctrlKey: true });
    const input = await screen.findByTestId('board-palette-input');
    fireEvent.change(input, { target: { value: 'meth' } });
    const option = screen.getAllByTestId('board-palette-option')[0]!;
    expect(option.textContent).toContain('Methods');
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('board-group').classList.contains('is-selected')).toBe(true));

    fireEvent.keyDown(board, { key: 'ArrowRight' });
    await waitFor(async () => expect((await state()).groups[0]!.bounds.x).toBe(10));
    expect((await state()).items[0]!.x).toBe(50);

    fireEvent.keyDown(board, { key: 'Enter' });
    const name = await screen.findByTestId('board-group-name');
    fireEvent.change(name, { target: { value: 'Method' } });
    act(() => (name as HTMLInputElement).blur());
    await waitFor(async () => expect((await state()).groups[0]!.name).toBe('Method'));

    fireEvent.keyDown(board, { key: 'Delete' });
    await waitFor(async () => expect((await state()).groups).toHaveLength(0));
    expect((await state()).items).toHaveLength(1);
  });

  it('the inside of a group is board background: double-click there writes a card', async () => {
    const { state } = await setup(async (deps) => {
      await addGroup(deps, P, { name: 'Methods', bounds: { x: 0, y: 0, w: 600, h: 500 } });
    });
    fireEvent.doubleClick(screen.getByTestId('board-surface'), { clientX: 300, clientY: 300 });
    await screen.findByTestId('board-card-editor');
    expect((await state()).items).toHaveLength(1);
  });
});
