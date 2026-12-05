import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addFreeCard, connect, type BoardDeps } from '../../application/board/boardUseCases';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { BoardView } from './BoardView';
import { EMPTY_BOARD_CONTENT } from './content';

const P = projectContainer(null, 'p1');

function setup() {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  const view = render(<BoardView deps={deps} container={P} />);
  const state = () => repository.load(P);
  return { deps, repository, state, view };
}

async function surface() {
  return screen.findByTestId('board-surface');
}

const cards = () => screen.queryAllByTestId('board-card');

/** Press, drag and release with the mouse (the board sits at 0,0 at 100%). */
function drag(el: Element, from: [number, number], to: [number, number], opts: { shiftKey?: boolean } = {}) {
  const base = { pointerId: 1, button: 0, pointerType: 'mouse', ...opts };
  fireEvent.pointerDown(el, { ...base, clientX: from[0], clientY: from[1] });
  const board = screen.getByTestId('board-surface');
  fireEvent.pointerMove(board, { ...base, clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2 });
  fireEvent.pointerMove(board, { ...base, clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(board, { ...base, clientX: to[0], clientY: to[1] });
}

afterEach(cleanup);

describe('board view', () => {
  it('opens an empty board with a hint and creates the board record', async () => {
    const { state } = setup();
    expect(await screen.findByTestId('board-empty')).toBeTruthy();
    expect((await state()).board?.viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('double-click writes a card where you clicked; the text is saved', async () => {
    const { state } = setup();
    fireEvent.doubleClick(await surface(), { clientX: 400, clientY: 300 });
    const editor = (await screen.findByTestId('board-card-editor')) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(editor);
    const [item] = (await state()).items;
    expect(item).toMatchObject({ x: 280, y: 240 });

    fireEvent.change(editor, { target: { value: 'Sleep helps memory' } });
    fireEvent.keyDown(editor, { key: 'Escape' });
    await waitFor(async () => expect(readText((await state()).freeCards[0]!.text)).toBe('Sleep helps memory'));
    expect(screen.queryByTestId('board-card-editor')).toBeNull();
    expect(cards()[0]!.textContent).toContain('Sleep helps memory');
  });

  it("keys typed before the new card's editor appears go into the card", async () => {
    const { state } = setup();
    const board = await surface();
    fireEvent.doubleClick(board, { clientX: 300, clientY: 300 });
    // The card is still being created: these reach the board, not an editor.
    for (const key of ['H', 'x', 'Backspace', 'i']) fireEvent.keyDown(board, { key });
    const editor = (await screen.findByTestId('board-card-editor')) as HTMLTextAreaElement;
    expect(editor.value).toBe('Hi');
    fireEvent.keyDown(editor, { key: 'Escape' });
    await waitFor(async () => expect(readText((await state()).freeCards[0]!.text)).toBe('Hi'));
  });

  it('double-clicking a card edits it, even when the browser sends the double-click to the board', async () => {
    // Pressing a card captures the pointer on the board, so a real browser
    // targets the board with the double-click; what is under the pointer
    // decides.
    const { deps, state } = setup();
    await addFreeCard(deps, P, { x: 100, y: 100, text: 'Keep me' });
    const board = await surface();
    const text = await screen.findByText('Keep me');
    const original = document.elementFromPoint;
    document.elementFromPoint = () => text;
    try {
      fireEvent.doubleClick(board, { clientX: 150, clientY: 150 });
    } finally {
      document.elementFromPoint = original;
    }
    const editor = (await screen.findByTestId('board-card-editor')) as HTMLTextAreaElement;
    expect(editor.value).toBe('Keep me');
    expect((await state()).items).toHaveLength(1);
  });

  it('a view change is saved when the board closes, even straight away', async () => {
    const { state, view } = setup();
    await surface();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    view.unmount();
    await waitFor(async () => expect((await state()).board?.viewport.zoom).toBe(1.2));
  });

  it('a new card left empty is taken away again', async () => {
    const { state } = setup();
    fireEvent.doubleClick(await surface(), { clientX: 200, clientY: 200 });
    const editor = await screen.findByTestId('board-card-editor');
    expect((await state()).items).toHaveLength(1);
    fireEvent.keyDown(editor, { key: 'Escape' });
    await waitFor(async () => expect((await state()).items).toHaveLength(0));
  });

  it('dragging a card moves it, and only lands once', async () => {
    const { deps, state } = setup();
    await addFreeCard(deps, P, { x: 100, y: 100, text: 'A' });
    await surface();
    const card = await screen.findByText('A');
    const before = (await state()).revision;
    drag(card, [150, 150], [250, 190]);
    await waitFor(async () => expect((await state()).items[0]).toMatchObject({ x: 200, y: 140 }));
    // One move (and bring-to-front is skipped for the only card).
    expect((await state()).revision).toBe(before + 1);
  });

  it('a click without moving changes nothing', async () => {
    const { deps, state } = setup();
    await addFreeCard(deps, P, { x: 100, y: 100, text: 'A' });
    const card = await screen.findByText('A');
    const before = (await state()).revision;
    drag(card, [150, 150], [151, 151]);
    await new Promise((r) => setTimeout(r, 20));
    expect((await state()).revision).toBe(before);
    expect(cards()[0]!.getAttribute('aria-selected')).toBe('true');
  });

  it('a rectangle on the background selects the cards it touches; Delete removes them', async () => {
    const { deps, state } = setup();
    await addFreeCard(deps, P, { x: 0, y: 0, text: 'A' });
    await addFreeCard(deps, P, { x: 300, y: 0, text: 'B' });
    await addFreeCard(deps, P, { x: 0, y: 400, text: 'C' });
    const board = await surface();
    await screen.findByText('C');
    drag(board, [-20, -20], [320, 50]);
    expect(cards().filter((c) => c.getAttribute('aria-selected') === 'true').map((c) => c.textContent)).toEqual(['A', 'B']);

    fireEvent.keyDown(board, { key: 'Delete' });
    await waitFor(async () => expect((await state()).freeCards.map((c) => readText(c.text))).toEqual(['C']));
  });

  it('keyboard: Enter writes a card in view, Tab moves between cards, arrows move them', async () => {
    const { state } = setup();
    const board = await surface();
    board.focus();
    fireEvent.keyDown(board, { key: 'Enter' });
    const editor = await screen.findByTestId('board-card-editor');
    fireEvent.change(editor, { target: { value: 'First' } });
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true });
    await waitFor(async () => expect(readText((await state()).freeCards[0]!.text)).toBe('First'));
    expect(document.activeElement).toBe(board);

    // The card is still selected; arrows move it.
    const { x, y } = (await state()).items[0]!;
    fireEvent.keyDown(board, { key: 'ArrowRight' });
    fireEvent.keyDown(board, { key: 'ArrowDown', shiftKey: true });
    await waitFor(async () => expect((await state()).items[0]).toMatchObject({ x: x + 10, y: y + 50 }));

    // Escape clears the selection; Tab selects the first card; Tab again leaves the board.
    fireEvent.keyDown(board, { key: 'Escape' });
    expect(cards()[0]!.getAttribute('aria-selected')).toBe('false');
    const tab = fireEvent.keyDown(board, { key: 'Tab' });
    expect(tab).toBe(false);
    expect(cards()[0]!.getAttribute('aria-selected')).toBe('true');
    expect(fireEvent.keyDown(board, { key: 'Tab' })).toBe(true);
  });

  it('L links two selected cards; the line can be selected and removed', async () => {
    const { deps, state } = setup();
    await addFreeCard(deps, P, { x: 0, y: 0, text: 'A' });
    await addFreeCard(deps, P, { x: 400, y: 0, text: 'B' });
    const board = await surface();
    await screen.findByText('B');
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(board, { key: 'l' });
    await waitFor(async () => expect((await state()).links).toHaveLength(1));
    const line = await waitFor(() => {
      const el = board.querySelector('[data-link-id]');
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.pointerDown(line.querySelector('.board__link-hit')!, { pointerId: 2, button: 0, clientX: 300, clientY: 60 });
    expect(line.getAttribute('class')).toContain('is-selected');
    fireEvent.keyDown(board, { key: 'Backspace' });
    await waitFor(async () => expect((await state()).links).toHaveLength(0));
    expect((await state()).items).toHaveLength(2);
  });

  it('draws only cards near the visible area', async () => {
    const { deps } = setup();
    await addFreeCard(deps, P, { x: 100, y: 100, text: 'near' });
    await addFreeCard(deps, P, { x: 50_000, y: 50_000, text: 'far' });
    await screen.findByText('near');
    expect(screen.queryByText('far')).toBeNull();
  });

  it('zoom buttons change the zoom and the view is saved', async () => {
    const { state } = setup();
    await surface();
    const zoom = screen.getByTestId('board-zoom');
    expect(zoom.textContent).toBe('100%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoom.textContent).toBe('120%');
    await waitFor(async () => expect((await state()).board?.viewport.zoom).toBe(1.2), { timeout: 2000 });
    fireEvent.click(zoom);
    expect(zoom.textContent).toBe('100%');
  });

  it('shows changes made elsewhere (e.g. by sync or another tab)', async () => {
    const { deps } = setup();
    await surface();
    await act(async () => {
      const a = await addFreeCard(deps, P, { x: 0, y: 0, text: 'A' });
      const b = await addFreeCard(deps, P, { x: 300, y: 0, text: 'B' });
      await connect(deps, P, { from: a.item.ref, to: b.item.ref });
    });
    expect(cards()).toHaveLength(2);
    expect(screen.getByTestId('board-surface').querySelectorAll('[data-link-id]')).toHaveLength(1);
  });

  it('a new project shows one sentence and two ways to start (W6)', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_1` };
    const content = { ...EMPTY_BOARD_CONTENT, loaded: true };
    const addSources = vi.fn();
    render(<BoardView deps={deps} container={P} content={content} actions={{ addSources }} />);
    fireEvent.click(await screen.findByTestId('board-start-add'));
    expect(addSources).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('board-start-write'));
    expect(await screen.findByTestId('board-card-editor')).toBeTruthy();
    expect((await repository.load(P)).items).toHaveLength(1);
  });
});
