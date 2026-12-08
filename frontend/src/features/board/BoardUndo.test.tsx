/**
 * ⌘Z on the board takes back your own last step: a line, a deleted card
 * (with its text and lines), a relation. Before, ⌘Z did nothing on the
 * board; only the notice's Undo button could take a relation back.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { addFreeCard, placeObject, type BoardDeps } from '../../application/board/boardUseCases';
import { knowledgeRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { BoardView } from './BoardView';
import { EMPTY_BOARD_CONTENT, type BoardActions, type BoardContent, type BoardRelation } from './content';

const P = projectContainer(null, 'p1');

async function setupCards() {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  await addFreeCard(deps, P, { x: 0, y: 0, text: 'Naps help' });
  await addFreeCard(deps, P, { x: 400, y: 0, text: 'Sleep helps more' });
  render(<BoardView deps={deps} container={P} content={{ ...EMPTY_BOARD_CONTENT, loaded: true }} actions={{}} />);
  const board = await screen.findByTestId('board-surface');
  const undo = () => fireEvent.keyDown(board, { key: 'z', metaKey: true });
  return { repository, board, undo };
}

afterEach(cleanup);

describe('⌘Z on the board', () => {
  it('takes back a line', async () => {
    const { repository, board, undo } = await setupCards();
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(board, { key: 'l' });
    await waitFor(async () => expect((await repository.load(P)).links).toHaveLength(1));
    undo();
    await waitFor(async () => expect((await repository.load(P)).links).toHaveLength(0));
  });

  it('puts deleted cards back, with their text and their lines', async () => {
    const { repository, board, undo } = await setupCards();
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(board, { key: 'l' });
    await waitFor(async () => expect((await repository.load(P)).links).toHaveLength(1));
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(board, { key: 'Delete' });
    await waitFor(async () => expect((await repository.load(P)).items).toHaveLength(0));

    undo();
    await waitFor(async () => expect((await repository.load(P)).items).toHaveLength(2));
    const state = await repository.load(P);
    expect(state.freeCards.map((c) => readText(c.text)).sort()).toEqual(['Naps help', 'Sleep helps more']);
    expect(state.links).toHaveLength(1);
    expect(await screen.findAllByTestId('board-card')).toHaveLength(2);
  });

  it('takes back a new group (every board step is undoable now, not only a few)', async () => {
    const { repository, board, undo } = await setupCards();
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(board, { key: 'g' });
    await waitFor(async () => expect((await repository.load(P)).groups).toHaveLength(1));
    // Naming the group is the same step's business; leave the name field.
    fireEvent.keyDown(document.activeElement ?? board, { key: 'Escape' });
    expect((await repository.load(P)).groups).toHaveLength(1);
    undo();
    await waitFor(async () => expect((await repository.load(P)).groups).toHaveLength(0));
    expect((await repository.load(P)).items).toHaveLength(2);
  });

  it('says so when there is nothing to undo', async () => {
    const { undo } = await setupCards();
    undo();
    expect(await screen.findByText('Nothing on this board to undo.')).toBeInTheDocument();
  });

  it('takes back a relation, once (the notice’s Undo and ⌘Z are the same step)', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps: BoardDeps = { repository, actor: userActor('u-me') };
    await placeObject(deps, P, knowledgeRef('e1', 'evidence'), { x: 0, y: 0 });
    await placeObject(deps, P, knowledgeRef('c1', 'claim'), { x: 500, y: 0 });
    const excerpt = { id: 'e1', workId: 'w1', quote: 'Q', note: '', page: 1 };
    function Harness() {
      const [relations, setRelations] = React.useState<BoardRelation[]>([]);
      const actions = React.useMemo<BoardActions>(
        () => ({
          relate: async (excerptId, pointId, relation) => {
            setRelations([{ id: 'l1', excerptId, pointId, relation }]);
            return { ok: true, relationId: 'l1', undo: async () => setRelations([]) };
          },
        }),
        [],
      );
      const content = React.useMemo<BoardContent>(
        () => ({
          ...EMPTY_BOARD_CONTENT,
          loaded: true,
          excerptsById: new Map([[excerpt.id, excerpt]]),
          excerptsByWork: new Map([['w1', [excerpt]]]),
          pointsById: new Map([['c1', { id: 'c1', title: 'P', body: '' }]]),
          relations,
        }),
        [relations],
      );
      return <BoardView deps={deps} container={P} content={content} actions={actions} />;
    }
    render(<Harness />);
    const board = await screen.findByTestId('board-surface');
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(board, { key: 'l' });
    fireEvent.click(await screen.findByTestId('board-relation-supports'));
    await screen.findByTestId('board-relation-line');

    fireEvent.keyDown(board, { key: 'z', metaKey: true });
    await waitFor(() => expect(screen.queryByTestId('board-relation-line')).toBeNull());
    fireEvent.keyDown(board, { key: 'z', metaKey: true });
    expect(await screen.findByText('Nothing on this board to undo.')).toBeInTheDocument();
  });
});
