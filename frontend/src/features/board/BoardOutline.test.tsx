/**
 * The outline lens on a real board: the argument in order with its
 * four parts, keyboard-only navigation, reordering, and the way back to
 * the board.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { itemIdFor, type BoardEntities } from '../../domain/board';
import { knowledgeRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { addFreeCard, editFreeCardText, placeObject, type BoardDeps } from '../../application/board/boardUseCases';
import { BoardView } from './BoardView';
import type { BoardArgumentPoint, BoardContent, BoardExcerpt, BoardSource } from './content';

const P = projectContainer(null, 'p1');

const SOURCES: BoardSource[] = [{ id: 'w-sleep', title: 'Sleep and memory consolidation', authors: ['Walker, Matthew', 'Stickgold, Robert'], year: 2004, readable: true }];
const EXCERPTS: BoardExcerpt[] = [
  { id: 'e1', workId: 'w-sleep', quote: 'Sleep strengthens declarative memories', note: '', page: 3 },
  { id: 'e2', workId: 'w-sleep', quote: 'Procedural gains appear after REM', note: '', page: 7 },
];
const POINT_A: BoardArgumentPoint = {
  id: 'c-a',
  title: 'Sleep helps declarative memory',
  reasoning: 'Replay during slow-wave sleep',
  evidence: [{ id: 'l1', excerptId: 'e1', workId: 'w-sleep', quote: 'Sleep strengthens declarative memories', note: '', page: 3 }],
  counter: [],
  limits: [],
  noCounter: true,
  noLimits: false,
  gaps: ['limits'],
};
const POINT_B: BoardArgumentPoint = {
  id: 'c-b',
  title: 'Naps are enough',
  reasoning: '',
  evidence: [],
  counter: [],
  limits: [],
  noCounter: false,
  noLimits: false,
  gaps: ['evidence', 'reasoning', 'counter', 'limits'],
};

function contentWith(argument: readonly BoardArgumentPoint[]): BoardContent {
  return {
    loaded: true,
    sources: SOURCES,
    sourcesById: new Map(SOURCES.map((s) => [s.id, s])),
    excerptsByWork: new Map([['w-sleep', EXCERPTS]]),
    excerptsById: new Map(EXCERPTS.map((e) => [e.id, e])),
    pointsById: new Map(argument.map((p) => [p.id, { id: p.id, title: p.title, body: p.reasoning }])),
    argument,
  };
}

/** Holds the argument like the research repository would, so moving a point really moves it. */
function Harness(props: { deps: BoardDeps; openArgument: (id?: string) => void; argument: readonly BoardArgumentPoint[] }) {
  const [argument, setArgument] = React.useState(props.argument);
  const movePoint = React.useCallback(async (id: string, offset: -1 | 1) => {
    setArgument((prev) => {
      const from = prev.findIndex((p) => p.id === id);
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(from + offset, 0, moved!);
      return next;
    });
  }, []);
  const content = React.useMemo(() => contentWith(argument), [argument]);
  return <BoardView deps={props.deps} container={P} content={content} actions={{ movePoint, openArgument: props.openArgument }} />;
}

async function setup(argument: readonly BoardArgumentPoint[] = [POINT_A, POINT_B]) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  const { card } = await addFreeCard(deps, P, { x: 400, y: 300 });
  await editFreeCardText(deps, P, card.id, 'Ask about shift workers');
  await placeObject(deps, P, knowledgeRef('c-a', 'claim'), { x: 0, y: 0 });
  await placeObject(deps, P, knowledgeRef('e1', 'evidence'), { x: 0, y: 200 });
  await placeObject(deps, P, knowledgeRef('e2', 'evidence'), { x: 400, y: 0 });
  const openArgument = vi.fn();
  const view = render(<Harness deps={deps} openArgument={openArgument} argument={argument} />);
  await screen.findByTestId('board-surface');
  const items = async () => (await repository.load(P)).items as readonly BoardEntities['item'][];
  return { deps, repository, items, openArgument, view };
}

const rows = () => screen.getAllByRole('treeitem');
const rowTexts = () => rows().map((r) => r.textContent ?? '');
const focused = () => document.activeElement as HTMLElement;
/** As a click does in a browser: focus the row and make it the current one. */
const pick = (row: HTMLElement) => {
  row.focus();
  fireEvent.focus(row);
};
const key = (k: string, extra: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(focused(), { key: k, ...extra });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('outline lens', () => {
  it('switching shows the argument instead of the board, focuses it, and is remembered', async () => {
    const { repository, view, deps } = await setup();
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    expect(screen.getByRole('tree', { name: 'Outline of the argument' })).toBeTruthy();
    expect(screen.getByTestId('board-surface').hidden).toBe(true);
    expect(screen.getByTestId('board-lens-outline').getAttribute('aria-pressed')).toBe('true');
    expect(focused().textContent).toContain('Sleep helps declarative memory');
    // Board-only tools go away; the lens switch, search and drawer stay.
    expect(screen.queryByTestId('board-add')).toBeNull();
    await waitFor(async () => expect((await repository.load(P)).board?.lens).toBe('outline'));

    view.unmount();
    render(<Harness deps={deps} openArgument={() => undefined} argument={[POINT_A]} />);
    expect(await screen.findByRole('tree')).toBeTruthy();
    // Opening the board in the outline does not grab focus.
    expect(focused()).toBe(document.body);
  });

  it('lists points in argument order with their four parts, then the other cards', async () => {
    await setup();
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    expect(rowTexts()).toEqual([
      expect.stringMatching(/^1\.Sleep helps declarative memory1 part missing · On the board/),
      expect.stringMatching(/^EvidenceSleep strengthens declarative memoriesWalker & Stickgold · 2004, p\. 3/),
      expect.stringMatching(/^Why it holdsReplay during slow-wave sleep/),
      expect.stringMatching(/^Against itLooked; found none/),
      expect.stringMatching(/^LimitsStill empty/),
      expect.stringMatching(/^2\.Naps are enough4 parts missing/),
      expect.stringMatching(/^EvidenceStill empty/),
      expect.stringMatching(/^Why it holdsStill empty/),
      expect.stringMatching(/^Against itStill empty/),
      expect.stringMatching(/^LimitsStill empty/),
      expect.stringMatching(/^On the board, not in the argument/),
      // Reading order (top to bottom, left to right); the cited excerpt and the point are left out.
      expect.stringMatching(/^Procedural gains appear after REMWalker & Stickgold · 2004, p\. 7/),
      expect.stringMatching(/^Ask about shift workers/),
    ]);
    expect(rowTexts()[5]).not.toContain('On the board');
    expect(rows()[0]!.getAttribute('aria-level')).toBe('1');
    expect(rows()[1]!.getAttribute('aria-level')).toBe('2');
    // One tab stop.
    expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);
  });

  it('arrow keys move between rows, open and close points, and go back to the point', async () => {
    await setup();
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    key('ArrowDown');
    expect(focused().textContent).toMatch(/^Evidence/);
    key('ArrowLeft');
    expect(focused().textContent).toMatch(/^1\./);
    key('ArrowLeft');
    expect(focused().getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toHaveLength(9);
    key('ArrowDown');
    expect(focused().textContent).toMatch(/^2\./);
    key('ArrowUp');
    key('ArrowRight');
    expect(rows()).toHaveLength(13);
    key('End');
    expect(focused().textContent).toContain('Ask about shift workers');
    key('Home');
    expect(focused().textContent).toMatch(/^1\./);
  });

  it('Alt+↓ moves a point later in the argument and keeps focus on it', async () => {
    await setup();
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    await act(async () => {
      key('ArrowDown', { altKey: true });
    });
    expect(rowTexts()[0]).toMatch(/^1\.Naps are enough/);
    expect(focused().textContent).toMatch(/^2\.Sleep helps declarative memory/);
    expect(screen.getByText('Moved to 2 of 2')).toBeTruthy();
    // Past the end does nothing.
    await act(async () => {
      key('ArrowDown', { altKey: true });
    });
    expect(rowTexts()[0]).toMatch(/^1\.Naps are enough/);
  });

  it('Enter on a point not on the board places it there and switches to the board', async () => {
    const { items } = await setup();
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    key('End');
    // Up to "2. Naps are enough": past the others section and its parts.
    const target = rows().find((r) => r.textContent?.startsWith('2.'))!;
    pick(target);
    key('Enter');
    await waitFor(async () => expect((await items()).some((i) => i.ref.id === 'c-b')).toBe(true));
    expect(screen.queryByRole('tree')).toBeNull();
    expect(screen.getByTestId('board-surface').hidden).toBe(false);
    const placed = (await items()).find((i) => i.ref.id === 'c-b')!;
    await waitFor(() =>
      expect(screen.getAllByTestId('board-card').find((c) => c.dataset.itemId === placed.id)?.getAttribute('aria-selected')).toBe('true'),
    );
  });

  it('Enter on a cited excerpt or another card shows it on the board', async () => {
    await setup();
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    key('ArrowDown');
    key('Enter');
    const excerptId = itemIdFor(P, knowledgeRef('e1', 'evidence'));
    await waitFor(() => expect(screen.getAllByTestId('board-card').find((c) => c.dataset.itemId === excerptId)?.getAttribute('aria-selected')).toBe('true'));
    expect(focused()).toBe(screen.getByTestId('board-surface'));
  });

  it('Enter on an empty part opens the argument at that point', async () => {
    const { openArgument } = await setup();
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    const gap = rows().find((r) => r.textContent?.startsWith('LimitsStill empty'))!;
    pick(gap);
    key('Enter');
    expect(openArgument).toHaveBeenCalledWith('c-a');
  });

  it('the row buttons do the same for the mouse', async () => {
    const { openArgument } = await setup();
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    const second = rows().find((r) => r.textContent?.startsWith('2.'))!;
    await act(async () => {
      fireEvent.click(within(second).getByRole('button', { name: 'Move earlier in the argument' }));
    });
    expect(rowTexts()[0]).toMatch(/^1\.Naps are enough/);
    const gap = rows().find((r) => r.textContent?.startsWith('EvidenceStill empty'))!;
    fireEvent.click(within(gap).getByRole('button', { name: 'Fill in' }));
    expect(openArgument).toHaveBeenCalledWith('c-b');
  });

  it('with no points yet it says so and offers the argument', async () => {
    const { openArgument } = await setup([]);
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    expect(screen.getByText(/No points yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open the argument' }));
    expect(openArgument).toHaveBeenCalledWith();
    // The other cards are still listed.
    expect(rowTexts()[0]).toMatch(/^On the board, not in the argument/);
  });

  it('⌘K works in the outline; going to a card from it switches to the board', async () => {
    await setup();
    fireEvent.click(screen.getByTestId('board-lens-outline'));
    fireEvent.keyDown(focused(), { key: 'k', metaKey: true });
    const input = screen.getByTestId('board-palette-input');
    fireEvent.change(input, { target: { value: 'shift workers' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.queryByRole('tree')).toBeNull();
    expect(focused()).toBe(screen.getByTestId('board-surface'));

    fireEvent.keyDown(focused(), { key: 'k', metaKey: true });
    fireEvent.change(screen.getByTestId('board-palette-input'), { target: { value: 'outline' } });
    fireEvent.keyDown(screen.getByTestId('board-palette-input'), { key: 'Enter' });
    expect(screen.getByRole('tree')).toBeTruthy();
  });
});
