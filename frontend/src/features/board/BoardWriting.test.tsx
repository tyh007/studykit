/**
 * v0.6 W4: writing on the board — the chosen points become a draft whose
 * card lands beside them and opens in place; a writing card opens again
 * from its buttons.
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knowledgeRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { placeObject, type BoardDeps } from '../../application/board/boardUseCases';
import { BoardView } from './BoardView';
import type { BoardContent, BoardOutput, CardWriterProps } from './content';

const P = projectContainer(null, 'p1');

const OUTPUT: BoardOutput = {
  id: 'out1',
  title: 'Sleep and memory',
  sections: [{ id: 's1', title: 'Sleep helps', owner: 'u-li' }],
  paragraphs: 3,
  backed: 2,
  words: 40,
  updatedAt: '2026-12-04T10:00:00.000Z',
};

function Harness(props: { deps: BoardDeps; writeFromPoints: (ids: readonly string[]) => Promise<string> }) {
  const [outputs, setOutputs] = React.useState<readonly BoardOutput[]>([]);
  const content = React.useMemo<BoardContent>(
    () => ({
      loaded: true,
      sources: [],
      sourcesById: new Map(),
      excerptsByWork: new Map(),
      excerptsById: new Map(),
      pointsById: new Map([
        ['c-a', { id: 'c-a', title: 'Sleep helps', body: '' }],
        ['c-b', { id: 'c-b', title: 'Naps', body: '' }],
      ]),
      argument: [],
      outputsById: new Map(outputs.map((o) => [o.id, o])),
    }),
    [outputs],
  );
  const writeFromPoints = React.useCallback(
    async (ids: readonly string[]) => {
      const id = await props.writeFromPoints(ids);
      setOutputs([OUTPUT]);
      return id;
    },
    [props],
  );
  const renderWriter = React.useCallback(
    (w: CardWriterProps) => (
      <div data-testid="test-writer" data-output={w.outputId} data-view={w.view}>
        <button type="button" onClick={w.onClose}>
          close writer
        </button>
      </div>
    ),
    [],
  );
  return <BoardView deps={props.deps} container={P} content={content} actions={{ writeFromPoints, renderWriter, names: { 'u-li': 'Li Wei' } }} />;
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('writing on the board', () => {
  it('the selected points become a draft; its card is placed beside them and opens to write', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
    await placeObject(deps, P, knowledgeRef('c-a', 'claim'), { x: 0, y: 0 });
    await placeObject(deps, P, knowledgeRef('c-b', 'claim'), { x: 0, y: 300 });
    const writeFromPoints = vi.fn(async (_ids: readonly string[]) => 'out1');
    render(<Harness deps={deps} writeFromPoints={writeFromPoints} />);
    const board = await screen.findByTestId('board-surface');
    await screen.findByText('Naps');
    expect(screen.queryByTestId('board-write-up')).toBeNull();
    fireEvent.keyDown(board, { key: 'a', ctrlKey: true });
    fireEvent.click(await screen.findByTestId('board-write-up'));
    await waitFor(() => expect(writeFromPoints).toHaveBeenCalledTimes(1));
    expect([...writeFromPoints.mock.calls[0]![0]].sort()).toEqual(['c-a', 'c-b']);

    const writer = await screen.findByTestId('test-writer');
    expect(writer.dataset.output).toBe('out1');
    expect(writer.dataset.view).toBe('write');
    const state = await repository.load(P);
    const placed = state.items.find((i) => i.ref.kind === 'knowledge' && i.ref.id === 'out1')!;
    const points = state.items.filter((i) => i.ref.kind === 'knowledge' && i.ref.objectKind === 'claim');
    // To the right of the points.
    expect(placed.x).toBeGreaterThan(Math.max(...points.map((p) => p.x + p.w)));

    // Closed, the card shows the draft and opens again from it.
    fireEvent.click(within(writer).getByText('close writer'));
    await waitFor(() => expect(screen.queryByTestId('test-writer')).toBeNull());
    const card = await screen.findByTestId('board-output');
    expect(card).toHaveTextContent('Sleep and memory');
    fireEvent.click(within(card).getByTestId('board-output-report'));
    expect((await screen.findByTestId('test-writer')).dataset.view).toBe('report');
  });
});
