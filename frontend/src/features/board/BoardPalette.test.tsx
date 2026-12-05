/**
 * The board's ⌘K palette, on a real board: find cards and research
 * objects, go to them or place them, run commands; keyboard only.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardEntities } from '../../domain/board';
import { knowledgeRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { addFreeCard, editFreeCardText, placeObject, type BoardDeps } from '../../application/board/boardUseCases';
import { BoardView } from './BoardView';
import { sourceRef, type BoardContent, type BoardExcerpt, type BoardSource } from './content';

const P = projectContainer(null, 'p1');

const SOURCES: BoardSource[] = [
  { id: 'w-sleep', title: 'Sleep and memory consolidation', authors: ['Walker, Matthew', 'Stickgold, Robert'], year: 2004, readable: true },
  { id: 'w-naps', title: 'Napping in the classroom', authors: ['Lee, A', 'Kim, B', 'Park, C'], year: 2019, readable: false },
];
const EXCERPTS: BoardExcerpt[] = [{ id: 'e2', workId: 'w-sleep', quote: 'Procedural gains appear after REM', note: '', page: 7 }];
const CONTENT: BoardContent = {
  loaded: true,
  sources: SOURCES,
  sourcesById: new Map(SOURCES.map((s) => [s.id, s])),
  excerptsByWork: new Map([['w-sleep', EXCERPTS]]),
  excerptsById: new Map(EXCERPTS.map((e) => [e.id, e])),
  pointsById: new Map([['c1', { id: 'c1', title: 'Sleep helps some memories more than others', body: '' }]]),
};

async function setup() {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  const { card } = await addFreeCard(deps, P, { x: 400, y: 300 });
  await editFreeCardText(deps, P, card.id, 'Is the effect only for motor skills?\nCheck the REM papers');
  await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
  const ask = vi.fn();
  const addSources = vi.fn();
  render(<BoardView deps={deps} container={P} content={CONTENT} actions={{ ask, addSources }} />);
  await waitFor(() => expect(screen.getAllByTestId('board-card')).toHaveLength(2));
  const items = async () => (await repository.load(P)).items as readonly BoardEntities['item'][];
  return { deps, repository, items, ask, addSources };
}

const cmdK = (target: Element = document.body) => fireEvent.keyDown(target, { key: 'k', metaKey: true });
const palette = () => screen.getByTestId('board-palette');
const input = () => screen.getByTestId('board-palette-input') as HTMLInputElement;
const options = () => screen.queryAllByTestId('board-palette-option');
const type = (text: string) => fireEvent.change(input(), { target: { value: text } });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('board palette (⌘K)', () => {
  it('⌘K or Ctrl+K opens it with the field focused; the app-wide ⌘K does not also fire', async () => {
    await setup();
    const appWide = vi.fn();
    window.addEventListener('keydown', appWide);
    cmdK();
    expect(palette()).toBeTruthy();
    expect(document.activeElement).toBe(input());
    expect(appWide).not.toHaveBeenCalled();
    window.removeEventListener('keydown', appWide);

    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(screen.queryByTestId('board-palette')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('board-surface'));
    fireEvent.keyDown(document.body, { key: 'K', ctrlKey: true });
    expect(palette()).toBeTruthy();
    cmdK(input());
    expect(screen.queryByTestId('board-palette')).toBeNull();
  });

  it('with nothing typed it lists the commands, then the cards', async () => {
    await setup();
    cmdK();
    const labels = options().map((o) => o.textContent);
    expect(labels.slice(0, 7)).toEqual([
      expect.stringContaining('New card'),
      expect.stringContaining('New group'),
      expect.stringContaining('Show all cards'),
      expect.stringContaining('Reset zoom to 100%'),
      expect.stringContaining('Hide the sources drawer'),
      expect.stringContaining('Add sources'),
      expect.stringContaining('Ask AI'),
    ]);
    expect(labels[7]).toContain('Switch to the outline');
    expect(labels[8]).toContain('Is the effect only for motor skills?');
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true');
  });

  it('finds a written card by any of its words and goes to it', async () => {
    const { items } = await setup();
    cmdK();
    type('rem papers');
    expect(options()).toHaveLength(1);
    expect(options()[0]!.textContent).toContain('On the board');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(screen.queryByTestId('board-palette')).toBeNull();
    const card = screen.getAllByTestId('board-card').find((c) => c.textContent?.includes('motor skills'))!;
    await waitFor(() => expect(card.getAttribute('aria-selected')).toBe('true'));
    expect(document.activeElement).toBe(screen.getByTestId('board-surface'));
    expect(await items()).toHaveLength(2);
  });

  it('a source not on the board is placed; one already there is shown', async () => {
    const { items } = await setup();
    cmdK();
    type('stickgold');
    const [onBoard] = options();
    expect(onBoard!.textContent).toContain('Sleep and memory consolidation');
    expect(onBoard!.textContent).toContain('On the board');

    type('lee 2019');
    expect(options()).toHaveLength(1);
    expect(options()[0]!.textContent).toContain('Place');
    fireEvent.click(options()[0]!);
    await waitFor(async () => expect(await items()).toHaveLength(3));
    expect((await items()).some((i) => i.ref.id === 'w-naps')).toBe(true);
  });

  it('an excerpt is found by its words or its source, and placed linked to its source card', async () => {
    const { repository } = await setup();
    cmdK();
    type('walker procedural');
    expect(options().map((o) => o.textContent)).toEqual([expect.stringContaining('Walker & Stickgold · 2004, p. 7')]);
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(async () => expect((await repository.load(P)).links).toHaveLength(1));
    expect((await repository.load(P)).links[0]).toMatchObject({ from: { id: 'w-sleep' }, to: knowledgeRef('e2', 'evidence') });
  });

  it('arrow keys move through the results and wrap; Enter runs the highlighted one', async () => {
    const { ask } = await setup();
    cmdK();
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    const last = options().length - 1;
    expect(options()[last]!.getAttribute('aria-selected')).toBe('true');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[last]!.id);
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true');

    type('ask');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(ask).toHaveBeenCalled();
  });

  it('New card from the palette starts a card ready to type', async () => {
    const { items } = await setup();
    cmdK();
    type('new card');
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(async () => expect(await items()).toHaveLength(3));
    expect(await screen.findByRole('textbox', { name: 'Card text' })).toBeTruthy();
  });

  it('says so when nothing matches', async () => {
    await setup();
    cmdK();
    type('zzz');
    expect(options()).toHaveLength(0);
    expect(screen.getByText('Nothing matches “zzz”.')).toBeTruthy();
  });

  it('opens from the toolbar too, and from inside a card being written', async () => {
    await setup();
    fireEvent.click(screen.getByTestId('board-palette-open'));
    expect(palette()).toBeTruthy();
    fireEvent.keyDown(input(), { key: 'Escape' });

    const card = screen.getAllByTestId('board-card').find((c) => c.textContent?.includes('motor skills'))!;
    fireEvent.doubleClick(card);
    const editor = await within(card).findByRole('textbox');
    cmdK(editor);
    expect(palette()).toBeTruthy();
  });

  it('leaves ⌘K alone inside another dialog', async () => {
    await setup();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const field = document.createElement('textarea');
    dialog.append(field);
    document.body.append(dialog);
    cmdK(field);
    expect(screen.queryByTestId('board-palette')).toBeNull();
    dialog.remove();
  });

  it('lists the project places (W6) and opens one', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_1` };
    const details = vi.fn();
    const places = [{ id: 'details', icon: 'settings' as const, label: 'Project details and members', run: details }];
    render(<BoardView deps={deps} container={P} content={CONTENT} actions={{ places }} />);
    await screen.findByTestId('board-surface');
    cmdK();
    type('details');
    expect(options().map((o) => o.textContent)).toContain('Project details and members');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(details).toHaveBeenCalledTimes(1);
  });

  it('leaves ⌘K alone while the board is covered by an opened view (W6)', async () => {
    await setup();
    const surface = screen.getByTestId('board-surface');
    surface.closest('[data-testid]')!.parentElement!.setAttribute('inert', '');
    cmdK(surface);
    expect(screen.queryByTestId('board-palette')).toBeNull();
  });
});
