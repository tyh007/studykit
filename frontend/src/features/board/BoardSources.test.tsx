import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { itemIdFor, type BoardEntities } from '../../domain/board';
import { knowledgeRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { placeObject, type BoardDeps } from '../../application/board/boardUseCases';
import { BoardView } from './BoardView';
import { BOARD_REF_MIME, LIBRARY_EXCERPT_MIME, encodeDraggedRef, sourceRef, type BoardContent, type BoardExcerpt, type BoardSource, type CardReaderProps } from './content';

const P = projectContainer(null, 'p1');

const SOURCES: BoardSource[] = [
  { id: 'w-sleep', title: 'Sleep and memory consolidation', authors: ['Walker, Matthew', 'Stickgold, Robert'], year: 2004, readable: true },
  { id: 'w-naps', title: 'Napping in the classroom', authors: ['Lee, A', 'Kim, B', 'Park, C'], year: 2019, readable: false },
];
const EXCERPTS: BoardExcerpt[] = [
  { id: 'e1', workId: 'w-sleep', quote: 'Sleep strengthens declarative memories', note: '', page: 3 },
  { id: 'e2', workId: 'w-sleep', quote: 'Procedural gains appear after REM', note: 'Only motor tasks?', page: 7 },
];

function content(sources = SOURCES, excerpts = EXCERPTS): BoardContent {
  const byWork = new Map<string, BoardExcerpt[]>();
  for (const e of excerpts) byWork.set(e.workId, [...(byWork.get(e.workId) ?? []), e]);
  return {
    loaded: true,
    sources,
    sourcesById: new Map(sources.map((s) => [s.id, s])),
    excerptsByWork: byWork,
    excerptsById: new Map(excerpts.map((e) => [e.id, e])),
    pointsById: new Map([['c1', { id: 'c1', title: 'Sleep helps some memories more than others', body: '' }]]),
  };
}

function setup(boardContent: BoardContent = content()) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  const openSource = vi.fn();
  const addSources = vi.fn();
  const view = render(<BoardView deps={deps} container={P} content={boardContent} actions={{ openSource, addSources }} />);
  const items = async () => (await repository.load(P)).items as readonly BoardEntities['item'][];
  return { deps, repository, items, openSource, addSources, view };
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('sources drawer', () => {
  it('lists the project’s sources with authors, year and excerpt count', async () => {
    setup();
    const drawer = await screen.findByTestId('board-drawer');
    const rows = within(drawer).getAllByTestId('board-drawer-item');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Walker & Stickgold · 2004 · 2 excerpts'),
      expect.stringContaining('Lee et al. · 2019'),
    ]);
  });

  it('Place puts a source on the board with its excerpts tucked in; placing again shows it instead', async () => {
    const { items } = setup();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Place “Sleep and memory consolidation” on the board' }))[0]!);
    await waitFor(async () => expect(await items()).toHaveLength(1));
    const [item] = await items();
    expect(item).toMatchObject({ ref: sourceRef('w-sleep'), w: 300, h: 220 });

    const card = await screen.findByTestId('board-card');
    expect(card.textContent).toContain('Sleep and memory consolidation');
    expect(card.textContent).toContain('p. 3');
    expect(card.textContent).toContain('Sleep strengthens declarative memories');
    expect(card.getAttribute('aria-selected')).toBe('true');

    const again = await screen.findByRole('button', { name: 'Show “Sleep and memory consolidation” on the board' });
    expect(again.textContent).toBe('Show');
    fireEvent.click(again);
    expect(await items()).toHaveLength(1);
  });

  it('an excerpt inside a source card opens the reader at its page; the Read button at the start', async () => {
    const { deps, openSource } = setup();
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
    const card = await screen.findByTestId('board-card');
    fireEvent.click(within(card).getByText('Procedural gains appear after REM'));
    expect(openSource).toHaveBeenLastCalledWith('w-sleep', 7);
    fireEvent.click(within(card).getByRole('button', { name: /Read/ }));
    expect(openSource).toHaveBeenLastCalledWith('w-sleep', undefined);
  });

  it('pressing a button in a card does not start a drag or move the card', async () => {
    const { deps, items } = setup();
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
    const card = await screen.findByTestId('board-card');
    const button = within(card).getByRole('button', { name: /Read/ });
    const before = (await items())[0]!;
    fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 20, clientY: 200 });
    fireEvent.pointerMove(screen.getByTestId('board-surface'), { pointerId: 1, button: 0, clientX: 120, clientY: 300 });
    fireEvent.pointerUp(screen.getByTestId('board-surface'), { pointerId: 1, button: 0, clientX: 120, clientY: 300 });
    await new Promise((r) => setTimeout(r, 20));
    expect((await items())[0]).toMatchObject({ x: before.x, y: before.y });
  });

  it('a source dropped on the board is placed', async () => {
    const { items } = setup();
    const surface = await screen.findByTestId('board-surface');
    const payload = encodeDraggedRef(sourceRef('w-naps'));
    const dataTransfer = { types: [BOARD_REF_MIME], getData: (type: string) => (type === BOARD_REF_MIME ? payload : ''), dropEffect: 'none' };
    fireEvent.dragOver(surface, { dataTransfer, clientX: 500, clientY: 400 });
    fireEvent.drop(surface, { dataTransfer, clientX: 500, clientY: 400 });
    await waitFor(async () => expect(await items()).toHaveLength(1));
    // (The test DOM has no drop coordinates, so it lands mid-view; a browser uses the drop point.)
    expect((await items())[0]).toMatchObject({ ref: sourceRef('w-naps'), w: 300, h: 220 });
  });

  it('anything else dropped on the board is ignored', async () => {
    const { items } = setup();
    const surface = await screen.findByTestId('board-surface');
    const dataTransfer = { types: [BOARD_REF_MIME], getData: () => '{"kind":"free","id":"x"}' };
    fireEvent.drop(surface, { dataTransfer, clientX: 10, clientY: 10 });
    await new Promise((r) => setTimeout(r, 20));
    expect(await items()).toHaveLength(0);
  });

  it('search narrows the list; no match says so', async () => {
    setup();
    const search = await screen.findByTestId('board-drawer-search');
    fireEvent.change(search, { target: { value: 'stickgold' } });
    expect(screen.getAllByTestId('board-drawer-item')).toHaveLength(1);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.queryAllByTestId('board-drawer-item')).toHaveLength(0);
    expect(screen.getByText('No source matches.')).toBeTruthy();
  });

  it('an empty project offers to add sources', async () => {
    const { addSources } = setup(content([], []));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Add sources' }))[0]!);
    expect(addSources).toHaveBeenCalled();
  });

  it('the drawer can be closed and stays closed next time', async () => {
    const first = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Close sources' }));
    expect(screen.queryByTestId('board-drawer')).toBeNull();
    first.view.unmount();
    setup();
    await screen.findByTestId('board-surface');
    expect(screen.queryByTestId('board-drawer')).toBeNull();
    fireEvent.click(screen.getByTestId('board-drawer-toggle'));
    expect(screen.getByTestId('board-drawer')).toBeTruthy();
  });

  it('the drawer is resized and hidden by its bar; width and state survive a reopen', async () => {
    const first = setup();
    const bar = await screen.findByTestId('board-drawer-separator');
    expect(bar.getAttribute('aria-controls')).toBe('board-drawer');
    fireEvent.keyDown(bar, { key: 'End' });
    expect(screen.getByTestId('board').style.getPropertyValue('--board-drawer-width')).toBe('460px');
    fireEvent.keyDown(bar, { key: 'Enter' });
    expect(screen.queryByTestId('board-drawer')).toBeNull();
    first.view.unmount();
    setup();
    await screen.findByTestId('board-surface');
    expect(screen.queryByTestId('board-drawer')).toBeNull();
    // Still there to drag or press, at the edge.
    fireEvent.keyDown(screen.getByTestId('board-drawer-separator'), { key: 'Enter' });
    expect(screen.getByTestId('board-drawer')).toBeTruthy();
    expect(screen.getByTestId('board').style.getPropertyValue('--board-drawer-width')).toBe('460px');
  });

  it('a drawer closed before it could be resized stays closed', async () => {
    localStorage.setItem('studykit.board.drawer', '0');
    setup();
    await screen.findByTestId('board-surface');
    expect(screen.queryByTestId('board-drawer')).toBeNull();
  });
});

describe('cards for research objects', () => {
  it('excerpt and point cards show their content; Enter on an excerpt opens its page', async () => {
    const { deps, openSource } = setup();
    await placeObject(deps, P, knowledgeRef('e2', 'evidence'), { x: 0, y: 0 });
    await placeObject(deps, P, knowledgeRef('c1', 'claim'), { x: 400, y: 0 });
    const board = await screen.findByTestId('board-surface');
    await waitFor(() => expect(screen.getAllByTestId('board-card')).toHaveLength(2));
    const [excerpt, point] = screen.getAllByTestId('board-card');
    expect(excerpt!.textContent).toContain('Procedural gains appear after REM');
    expect(excerpt!.textContent).toContain('Only motor tasks?');
    expect(excerpt!.textContent).toContain('Walker & Stickgold · 2004, p. 7');
    expect(point!.textContent).toContain('Sleep helps some memories more than others');

    fireEvent.keyDown(board, { key: 'Tab' });
    fireEvent.keyDown(board, { key: 'Enter' });
    expect(openSource).toHaveBeenCalledWith('w-sleep', 7);
  });

  it('a card whose object was deleted says so instead of showing stale text', async () => {
    const { deps } = setup(content([SOURCES[1]!], []));
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0 });
    const card = await screen.findByTestId('board-card');
    expect(card.textContent).toContain('This item has been deleted');
    expect(card.getAttribute('aria-label')).toBe('This item has been deleted');
  });

  it('before the content has loaded, nothing is shown as deleted', async () => {
    const { deps } = setup({ ...content(), loaded: false, sourcesById: new Map() });
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0 });
    const card = await screen.findByTestId('board-card');
    expect(card.textContent).not.toContain('deleted');
    expect(itemIdFor(P, sourceRef('w-sleep'))).toBe(card.dataset.itemId);
  });
});

describe('reading a source in its card', () => {
  function setupReading() {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
    const openSource = vi.fn();
    const reader = { last: null as null | CardReaderProps };
    const renderReader = (props: CardReaderProps) => {
      reader.last = props;
      return (
        <div data-card-reader="" data-testid="fake-reader">
          <header data-board-grip="" data-testid="fake-grip">
            {props.workId} p{props.page}
          </header>
          <p data-testid="fake-page">page text</p>
          <button type="button" onClick={() => props.onPageCount(9)}>
            count
          </button>
          <button type="button" onClick={props.onClose}>
            close
          </button>
        </div>
      );
    };
    render(<BoardView deps={deps} container={P} content={content()} actions={{ openSource, renderReader }} />);
    const items = async () => (await repository.load(P)).items as readonly BoardEntities['item'][];
    return { deps, items, openSource, reader };
  }

  it('Read opens the PDF inside the card, larger, without changing the stored card', async () => {
    const { deps, items, openSource, reader } = setupReading();
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
    const card = await screen.findByTestId('board-card');
    fireEvent.click(within(card).getByRole('button', { name: /Read/ }));
    expect(await within(card).findByTestId('fake-reader')).toBeTruthy();
    expect(openSource).not.toHaveBeenCalled();
    expect(reader.last).toMatchObject({ workId: 'w-sleep', page: 1 });
    expect(card.classList.contains('is-reading')).toBe(true);
    expect(card.style.width).toBe('700px');
    // As tall as the view allows (the test view is 1000×700), so its bars stay in view.
    expect(card.style.height).toBe('588px');
    expect((await items())[0]).toMatchObject({ w: 300, h: 220 });
  });

  it('an excerpt tucked into the card opens the reader at its page', async () => {
    const { deps, reader } = setupReading();
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
    const card = await screen.findByTestId('board-card');
    fireEvent.click(within(card).getByText('Procedural gains appear after REM'));
    await within(card).findByTestId('fake-reader');
    expect(reader.last).toMatchObject({ workId: 'w-sleep', page: 7 });
  });

  it('an excerpt card whose source is on the board reads in that card', async () => {
    const { deps, openSource, reader } = setupReading();
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
    await placeObject(deps, P, knowledgeRef('e1', 'evidence'), { x: 600, y: 0 });
    await waitFor(() => expect(screen.getAllByTestId('board-card')).toHaveLength(2));
    const excerpt = screen.getAllByTestId('board-card').find((c) => c.textContent?.includes('Sleep strengthens'))!;
    fireEvent.click(within(excerpt).getByRole('button', { name: /p\. 3/ }));
    expect(await screen.findByTestId('fake-reader')).toBeTruthy();
    expect(reader.last).toMatchObject({ workId: 'w-sleep', page: 3 });
    expect(openSource).not.toHaveBeenCalled();
  });

  it('arrow keys turn pages within the page count; Escape closes', async () => {
    const { deps, reader } = setupReading();
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
    const card = await screen.findByTestId('board-card');
    fireEvent.click(within(card).getByText('Procedural gains appear after REM'));
    await within(card).findByTestId('fake-reader');
    fireEvent.click(within(card).getByRole('button', { name: 'count' }));
    const board = screen.getByTestId('board-surface');
    fireEvent.keyDown(board, { key: 'ArrowRight' });
    fireEvent.keyDown(board, { key: 'ArrowRight' });
    fireEvent.keyDown(board, { key: 'ArrowRight' });
    await waitFor(() => expect(reader.last?.page).toBe(9));
    fireEvent.keyDown(board, { key: 'PageUp' });
    await waitFor(() => expect(reader.last?.page).toBe(8));
    // Board shortcuts wait while reading: Delete does not remove the card.
    fireEvent.keyDown(board, { key: 'Delete' });
    fireEvent.keyDown(board, { key: 'Escape' });
    await waitFor(() => expect(within(card).queryByTestId('fake-reader')).toBeNull());
    expect(screen.getAllByTestId('board-card')).toHaveLength(1);
  });

  it('the reader’s close button closes it', async () => {
    const { deps } = setupReading();
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
    const card = await screen.findByTestId('board-card');
    fireEvent.click(within(card).getByRole('button', { name: /Read/ }));
    fireEvent.click(await within(card).findByRole('button', { name: 'close' }));
    await waitFor(() => expect(within(card).queryByTestId('fake-reader')).toBeNull());
  });

  it('dragging on the page selects text instead of moving the card; the bar still moves it', async () => {
    const { deps, items } = setupReading();
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
    const card = await screen.findByTestId('board-card');
    fireEvent.click(within(card).getByRole('button', { name: /Read/ }));
    const page = await within(card).findByTestId('fake-page');
    const surface = screen.getByTestId('board-surface');
    fireEvent.pointerDown(page, { pointerId: 1, button: 0, clientX: 50, clientY: 100 });
    fireEvent.pointerMove(surface, { pointerId: 1, button: 0, clientX: 150, clientY: 200 });
    fireEvent.pointerUp(surface, { pointerId: 1, button: 0, clientX: 150, clientY: 200 });
    await new Promise((r) => setTimeout(r, 20));
    expect((await items())[0]).toMatchObject({ x: 0, y: 0 });

    const grip = within(card).getByTestId('fake-grip');
    fireEvent.pointerDown(grip, { pointerId: 2, button: 0, clientX: 50, clientY: 10 });
    fireEvent.pointerMove(surface, { pointerId: 2, button: 0, clientX: 150, clientY: 60 });
    fireEvent.pointerUp(surface, { pointerId: 2, button: 0, clientX: 150, clientY: 60 });
    await waitFor(async () => expect((await items())[0]!.x).not.toBe(0));
  });

  it('an excerpt dragged out onto the board is linked to its source card', async () => {
    const { deps, items } = setupReading();
    const repository = deps.repository;
    await placeObject(deps, P, sourceRef('w-sleep'), { x: 0, y: 0, w: 300, h: 220 });
    const surface = await screen.findByTestId('board-surface');
    const payload = encodeDraggedRef(knowledgeRef('e2', 'evidence'));
    const dataTransfer = { types: [BOARD_REF_MIME], getData: (type: string) => (type === BOARD_REF_MIME ? payload : ''), dropEffect: 'none' };
    fireEvent.drop(surface, { dataTransfer, clientX: 900, clientY: 300 });
    await waitFor(async () => expect(await items()).toHaveLength(2));
    const board = await repository.load(P);
    const excerptItem = board.items.find((i) => i.ref.id === 'e2')!;
    expect(excerptItem).toMatchObject({ w: 280, h: 150 });
    expect(board.links).toHaveLength(1);
    expect(board.links[0]).toMatchObject({ from: { id: 'w-sleep' }, to: { id: 'e2' } });
  });
});

describe('my evidence library in the drawer (W7)', () => {
  it('lists excerpts from my other projects; "Use here" brings one in and puts it on the board', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
    let here = false;
    const evidenceLibrary = {
      load: vi.fn(async () => [{ id: 'e-old', quote: 'Recall rose after sleep', reading: 'Supports it', workTitle: 'Walker 2004', projectName: 'Sleep 2025', page: 4, here }]),
      reuse: vi.fn(async () => {
        here = true;
        return 'e-new';
      }),
    };
    render(<BoardView deps={deps} container={P} content={content()} actions={{ evidenceLibrary }} />);
    const drawer = await screen.findByTestId('board-drawer');
    fireEvent.click(within(drawer).getByTestId('board-drawer-tab-library'));
    const item = await within(drawer).findByTestId('board-library-item');
    expect(item).toHaveTextContent('Recall rose after sleep');
    expect(item).toHaveTextContent('Walker 2004 · p. 4 · from Sleep 2025');

    fireEvent.click(within(item).getByTestId('board-library-use'));
    await waitFor(() => expect(evidenceLibrary.reuse).toHaveBeenCalledWith('e-old'));
    await waitFor(async () => expect((await repository.load(P)).items.map((i) => i.ref)).toEqual([knowledgeRef('e-new', 'evidence')]));
    // Already here now: the button shows it instead.
    expect(await within(drawer).findByText('Show')).toBeTruthy();

    fireEvent.click(within(drawer).getByTestId('board-drawer-tab-sources'));
    expect(within(drawer).getAllByTestId('board-drawer-item')).toHaveLength(2);
  });

  it('an excerpt dragged from the library onto the board is brought in and placed', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
    let here = false;
    const evidenceLibrary = {
      load: vi.fn(async () => [{ id: 'e-old', quote: 'Recall rose after sleep', reading: '', workTitle: 'Walker 2004', projectName: 'Sleep 2025', page: 4, here }]),
      reuse: vi.fn(async () => {
        here = true;
        return 'e-new';
      }),
    };
    render(<BoardView deps={deps} container={P} content={content()} actions={{ evidenceLibrary }} />);
    const drawer = await screen.findByTestId('board-drawer');
    fireEvent.click(within(drawer).getByTestId('board-drawer-tab-library'));
    const item = await within(drawer).findByTestId('board-library-item');
    expect(item).toHaveAttribute('draggable', 'true');
    expect(drawer).toHaveTextContent('Drag an excerpt onto the board');

    const set = vi.fn();
    fireEvent.dragStart(item, { dataTransfer: { setData: set, effectAllowed: 'none' } });
    expect(set).toHaveBeenCalledWith(LIBRARY_EXCERPT_MIME, 'e-old');

    const surface = screen.getByTestId('board-surface');
    const dataTransfer = { types: [LIBRARY_EXCERPT_MIME], getData: (type: string) => (type === LIBRARY_EXCERPT_MIME ? 'e-old' : ''), dropEffect: 'none' };
    // Accepted: the board takes the drag over (prevents the default).
    expect(fireEvent.dragOver(surface, { dataTransfer, clientX: 500, clientY: 400 })).toBe(false);
    fireEvent.drop(surface, { dataTransfer, clientX: 500, clientY: 400 });
    await waitFor(() => expect(evidenceLibrary.reuse).toHaveBeenCalledWith('e-old'));
    await waitFor(async () => expect((await repository.load(P)).items.map((i) => i.ref)).toEqual([knowledgeRef('e-new', 'evidence')]));
    // The list catches up: it is here now.
    expect(await within(drawer).findByText('Show')).toBeTruthy();
  });

  it('a library excerpt dropped on a board without a library is ignored', async () => {
    const { items } = setup();
    const surface = await screen.findByTestId('board-surface');
    const dataTransfer = { types: [LIBRARY_EXCERPT_MIME], getData: () => 'e-old', dropEffect: 'none' };
    expect(fireEvent.dragOver(surface, { dataTransfer })).toBe(true);
    fireEvent.drop(surface, { dataTransfer });
    await new Promise((r) => setTimeout(r, 20));
    expect(await items()).toEqual([]);
  });

  it('no library tab without one', async () => {
    setup();
    const drawer = await screen.findByTestId('board-drawer');
    expect(within(drawer).queryByTestId('board-drawer-tab-library')).toBeNull();
  });
});

describe('files from the computer (v0.6 S1)', () => {
  it('PDFs dropped on the board come in as sources, placed where dropped; what could not be read is said', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (() => { let n = 0; return (p: string) => `${p}_${++n}`; })() };
    const importFiles = vi.fn(async () => ({ sourceIds: ['w-sleep', 'w-naps'], failed: 1 }));
    render(<BoardView deps={deps} container={P} content={content()} actions={{ importFiles }} />);
    const surface = (await screen.findByTestId('board')).querySelector('.board__surface')!;
    const file = new File(['%PDF-1.4'], 'lecture.pdf', { type: 'application/pdf' });
    const dataTransfer = { types: ['Files'], files: [file], getData: () => '', dropEffect: 'none' };
    fireEvent.dragOver(surface, { dataTransfer, clientX: 100, clientY: 100 });
    fireEvent.drop(surface, { dataTransfer, clientX: 100, clientY: 100 });
    await waitFor(async () => expect((await repository.load(P)).items).toHaveLength(2));
    expect(importFiles).toHaveBeenCalledWith([file]);
    const items = (await repository.load(P)).items;
    expect(items.map((i) => i.ref)).toEqual([sourceRef('w-sleep'), sourceRef('w-naps')]);
    expect(items[1]!.x).toBeGreaterThan(items[0]!.x);
    expect(await screen.findByText('1 file could not be added (only PDFs can be added).')).toBeTruthy();
  });

  it('"Choose files" on an empty board places what was chosen', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (() => { let n = 0; return (p: string) => `${p}_${++n}`; })() };
    const chooseFiles = vi.fn(async () => ({ sourceIds: ['w-sleep'], failed: 0 }));
    const empty = { ...content([], []), loaded: true };
    render(<BoardView deps={deps} container={P} content={empty} actions={{ chooseFiles }} />);
    fireEvent.click(await screen.findByTestId('board-start-add'));
    await waitFor(async () => expect((await repository.load(P)).items).toHaveLength(1));
  });
});
