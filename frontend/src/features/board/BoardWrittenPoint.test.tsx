/**
 * A card you wrote can become a point (plan §3.1 "升级为观点"). Linking an
 * excerpt to it asks what the excerpt does; picking makes the card a
 * point in its place and the relation with it, so the gap closes.
 * Before, the line stayed plain and the excerpt stayed "not on a point".
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addFreeCard, placeObject, type BoardDeps } from '../../application/board/boardUseCases';
import { knowledgeRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { BoardView } from './BoardView';
import { EMPTY_BOARD_CONTENT, type BoardActions, type BoardContent, type BoardRelation } from './content';

const P = projectContainer(null, 'p1');
const excerpt = { id: 'e1', workId: 'w1', quote: 'Students who napped recalled more.', note: '', page: 2 };

function Harness(props: { deps: BoardDeps; made: ReturnType<typeof vi.fn> }) {
  const [relations, setRelations] = React.useState<BoardRelation[]>([]);
  const [points, setPoints] = React.useState<{ id: string; title: string; body: string }[]>([]);
  const actions = React.useMemo<BoardActions>(
    () => ({
      relate: async (excerptId, pointId, relation) => {
        setRelations((rs) => [...rs, { id: 'l1', excerptId, pointId, relation }]);
        return { ok: true, relationId: 'l1', undo: async () => setRelations([]) };
      },
      makePoint: async (title) => {
        props.made(title);
        setPoints((ps) => [...ps, { id: 'c9', title, body: '' }]);
        return 'c9';
      },
    }),
    [props],
  );
  const content = React.useMemo<BoardContent>(
    () => ({
      ...EMPTY_BOARD_CONTENT,
      loaded: true,
      excerptsById: new Map([[excerpt.id, excerpt]]),
      excerptsByWork: new Map([['w1', [excerpt]]]),
      pointsById: new Map(points.map((p) => [p.id, p])),
      relations,
    }),
    [points, relations],
  );
  return (
    <>
      <BoardView deps={props.deps} container={P} content={content} actions={actions} />
      <output data-testid="relations">{relations.map((r) => `${r.excerptId}>${r.pointId}:${r.relation}`).join(',')}</output>
    </>
  );
}

async function setup(text: string) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  await placeObject(deps, P, knowledgeRef('e1', 'evidence'), { x: 0, y: 0 });
  const { card } = await addFreeCard(deps, P, { x: 500, y: 40, text });
  const made = vi.fn();
  render(<Harness deps={deps} made={made} />);
  const board = await screen.findByTestId('board-surface');
  fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(board, { key: 'l' });
  return { repository, made, card };
}

afterEach(cleanup);

describe('an excerpt linked to a card you wrote', () => {
  it('asks what the excerpt does; picking makes the card a point, in its place, with the relation', async () => {
    const { repository, made, card } = await setup('A short nap helps memory');
    const chooser = await screen.findByTestId('board-relation-chooser');
    expect(chooser).toHaveTextContent('What does this excerpt do for this card?');
    expect(screen.getByTestId('board-relation-note')).toHaveTextContent('this card becomes a point');

    fireEvent.click(screen.getByTestId('board-relation-supports'));
    await waitFor(() => expect(screen.getByTestId('relations').textContent).toBe('e1>c9:supports'));
    expect(made).toHaveBeenCalledWith('A short nap helps memory');
    const state = await repository.load(P);
    expect(state.freeCards.find((c) => c.id === card.id)).toBeUndefined();
    const point = state.items.find((i) => i.ref.kind === 'knowledge' && i.ref.id === 'c9');
    expect(point).toMatchObject({ x: 500, y: 40 });
    expect(state.links).toEqual([]);
    expect(screen.getByTestId('board-relation-notice')).toHaveTextContent('The card is now a point');
  });

  it('Esc leaves the card as it was', async () => {
    const { repository, made, card } = await setup('A short nap helps memory');
    fireEvent.keyDown(await screen.findByTestId('board-relation-chooser'), { key: 'Escape' });
    expect(made).not.toHaveBeenCalled();
    const state = await repository.load(P);
    expect(state.freeCards.map((c) => c.id)).toEqual([card.id]);
    expect(state.links).toEqual([]);
  });

  it('a question stays a question: the line is a plain one', async () => {
    const { repository, made } = await setup('Did both studies control caffeine?');
    await waitFor(async () => expect((await repository.load(P)).links).toHaveLength(1));
    expect(screen.queryByTestId('board-relation-chooser')).toBeNull();
    expect(made).not.toHaveBeenCalled();
  });
});
