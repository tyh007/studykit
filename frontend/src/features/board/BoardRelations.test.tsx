import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addFreeCard, placeObject, type BoardDeps } from '../../application/board/boardUseCases';
import { knowledgeRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { BoardView } from './BoardView';
import {
  EMPTY_BOARD_CONTENT,
  type BoardActions,
  type BoardContent,
  type BoardRelateOutcome,
  type BoardRelation,
  type BoardRelationKind,
} from './content';
import { relationPair } from './relations';

const P = projectContainer(null, 'p1');

function contentWith(relations: readonly BoardRelation[]): BoardContent {
  const excerpt = { id: 'e1', workId: 'w1', quote: 'Sleep strengthens memories.', note: '', page: 3 };
  return {
    ...EMPTY_BOARD_CONTENT,
    loaded: true,
    excerptsById: new Map([[excerpt.id, excerpt]]),
    excerptsByWork: new Map([['w1', [excerpt]]]),
    pointsById: new Map([['c1', { id: 'c1', title: 'Sleep helps memory', body: '' }]]),
    relations,
  };
}

/** The app's side: relations live in research data; the board reads them back through its content. */
function Harness(props: { deps: BoardDeps; problem?: 'locator-incomplete'; spy: { undo: ReturnType<typeof vi.fn> } }) {
  const [relations, setRelations] = React.useState<BoardRelation[]>([]);
  const n = React.useRef(0);
  const actions = React.useMemo<BoardActions>(
    () => ({
      relate: async (excerptId, pointId, relation: BoardRelationKind): Promise<BoardRelateOutcome> => {
        if (props.problem) return { ok: false, problem: props.problem };
        const id = `l${++n.current}`;
        setRelations((rs) => [...rs, { id, excerptId, pointId, relation }]);
        return {
          ok: true,
          relationId: id,
          undo: async () => {
            props.spy.undo(id);
            setRelations((rs) => rs.filter((r) => r.id !== id));
          },
        };
      },
      unrelate: async (id) => setRelations((rs) => rs.filter((r) => r.id !== id)),
    }),
    [props.problem, props.spy],
  );
  const content = React.useMemo(() => contentWith(relations), [relations]);
  return (
    <>
      <BoardView deps={props.deps} container={P} content={content} actions={actions} />
      <output data-testid="relations">{relations.map((r) => r.relation).join(',')}</output>
    </>
  );
}

async function setup(problem?: 'locator-incomplete') {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  await placeObject(deps, P, knowledgeRef('e1', 'evidence'), { x: 0, y: 0 });
  await placeObject(deps, P, knowledgeRef('c1', 'claim'), { x: 500, y: 0 });
  const spy = { undo: vi.fn() };
  render(<Harness deps={deps} spy={spy} {...(problem ? { problem } : {})} />);
  const board = await screen.findByTestId('board-surface');
  const relations = () => screen.getByTestId('relations').textContent;
  const linkBoth = () => {
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(board, { key: 'l' });
  };
  return { deps, repository, board, relations, linkBoth, spy };
}

afterEach(cleanup);

describe('lines between excerpts and points are relations', () => {
  it('linking asks what the excerpt does; a key picks it and the line shows it', async () => {
    const { linkBoth, relations, repository } = await setup();
    linkBoth();
    const chooser = await screen.findByTestId('board-relation-chooser');
    expect(chooser).toHaveTextContent('What does this excerpt do for the point?');
    expect(screen.getByTestId('board-relation-supports')).toHaveFocus();

    fireEvent.keyDown(chooser, { key: '2' });
    await waitFor(() => expect(relations()).toBe('contradicts'));
    expect(screen.queryByTestId('board-relation-chooser')).toBeNull();
    const line = await screen.findByTestId('board-relation-line');
    expect(line).toHaveTextContent('Against it');
    expect(line.getAttribute('class')).toContain('board__link--contradicts');
    expect(screen.getByTestId('board-relation-notice')).toHaveTextContent('Linked: Against it');
    // No plain board line is stored for it: the relation is the line.
    expect((await repository.load(P)).links).toEqual([]);
  });

  it('Esc cancels: nothing is written', async () => {
    const { linkBoth, relations, board } = await setup();
    linkBoth();
    fireEvent.keyDown(await screen.findByTestId('board-relation-chooser'), { key: 'Escape' });
    expect(screen.queryByTestId('board-relation-chooser')).toBeNull();
    expect(relations()).toBe('');
    expect(board).toHaveFocus();
  });

  it('Undo takes the relation back', async () => {
    const { linkBoth, relations, spy } = await setup();
    linkBoth();
    fireEvent.click(await screen.findByTestId('board-relation-supports'));
    await waitFor(() => expect(relations()).toBe('supports'));
    fireEvent.click(screen.getByTestId('board-relation-undo'));
    await waitFor(() => expect(relations()).toBe(''));
    expect(spy.undo).toHaveBeenCalledWith('l1');
    expect(screen.queryByTestId('board-relation-line')).toBeNull();
  });

  it('a selected relation line can be changed or removed', async () => {
    const { linkBoth, relations, board } = await setup();
    linkBoth();
    fireEvent.click(await screen.findByTestId('board-relation-supports'));
    await waitFor(() => expect(relations()).toBe('supports'));

    const line = screen.getByTestId('board-relation-line');
    fireEvent.pointerDown(line.querySelector('.board__link-hit')!, { pointerId: 1, button: 0 });
    const chooser = await screen.findByTestId('board-relation-chooser');
    expect(screen.getByTestId('board-relation-supports')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(chooser, { key: '3' });
    await waitFor(() => expect(relations()).toBe('qualifies'));

    fireEvent.pointerDown(screen.getByTestId('board-relation-line').querySelector('.board__link-hit')!, { pointerId: 1, button: 0 });
    fireEvent.click(await screen.findByTestId('board-relation-remove'));
    await waitFor(() => expect(relations()).toBe(''));
    expect(screen.getByTestId('board-relation-notice')).toHaveTextContent('Relation removed (Limits it)');
    // Undo puts it back.
    fireEvent.click(screen.getByTestId('board-relation-undo'));
    await waitFor(() => expect(relations()).toBe('qualifies'));
    expect(board).toBeTruthy();
  });

  it('linking a pair that is already related selects its line instead of asking again', async () => {
    const { linkBoth, relations } = await setup();
    linkBoth();
    fireEvent.click(await screen.findByTestId('board-relation-supports'));
    await waitFor(() => expect(relations()).toBe('supports'));
    linkBoth();
    const chooser = await screen.findByTestId('board-relation-chooser');
    expect(chooser).toHaveTextContent('What this excerpt does for the point');
    expect(screen.getByTestId('board-relation-line').getAttribute('class')).toContain('is-selected');
  });

  it('says why when the excerpt cannot back a point', async () => {
    const { linkBoth, relations } = await setup('locator-incomplete');
    linkBoth();
    fireEvent.click(await screen.findByTestId('board-relation-supports'));
    expect(await screen.findByRole('alert')).toHaveTextContent('no exact place in the source');
    expect(relations()).toBe('');
  });

  it('other pairs of cards still get a plain line', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
    await addFreeCard(deps, P, { x: 0, y: 0, text: 'an idea' });
    await placeObject(deps, P, knowledgeRef('c1', 'claim'), { x: 500, y: 0 });
    render(<Harness deps={deps} spy={{ undo: vi.fn() }} />);
    const board = await screen.findByTestId('board-surface');
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    await act(async () => {
      fireEvent.keyDown(board, { key: 'l' });
    });
    await waitFor(async () => expect((await repository.load(P)).links).toHaveLength(1));
    expect(screen.queryByTestId('board-relation-chooser')).toBeNull();
  });
});

describe('relationPair', () => {
  it('pairs an excerpt with a point, in either order, and nothing else', () => {
    const e = knowledgeRef('e1', 'evidence');
    const c = knowledgeRef('c1', 'claim');
    expect(relationPair(e, c)).toEqual({ excerptId: 'e1', pointId: 'c1' });
    expect(relationPair(c, e)).toEqual({ excerptId: 'e1', pointId: 'c1' });
    expect(relationPair(e, knowledgeRef('w1', 'source'))).toBeNull();
    expect(relationPair(c, c)).toBeNull();
  });
});

describe('the undo notice', () => {
  it('stays while the pointer is on it, and goes some seconds after', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { linkBoth, relations } = await setup();
      linkBoth();
      fireEvent.click(await screen.findByTestId('board-relation-supports'));
      await waitFor(() => expect(relations()).toBe('supports'));
      const notice = screen.getByTestId('board-relation-notice');
      fireEvent.pointerEnter(notice);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      expect(screen.getByTestId('board-relation-notice')).toBeInTheDocument();
      fireEvent.pointerLeave(notice);
      await act(async () => {
        vi.advanceTimersByTime(10_001);
      });
      expect(screen.queryByTestId('board-relation-notice')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
