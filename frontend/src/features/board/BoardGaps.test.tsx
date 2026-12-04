import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addFreeCard, connect, placeObject, type BoardDeps } from '../../application/board/boardUseCases';
import { freeRef, knowledgeRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { BoardView } from './BoardView';
import { EMPTY_BOARD_CONTENT, type BoardContent } from './content';
import { boardGaps, isQuestionText } from './gaps';

const P = projectContainer(null, 'p1');

const content: BoardContent = {
  ...EMPTY_BOARD_CONTENT,
  loaded: true,
  pointsById: new Map([
    ['c1', { id: 'c1', title: 'Sleep helps memory', body: '' }],
    ['c2', { id: 'c2', title: 'Naps help too', body: '' }],
  ]),
  gaps: [
    { kind: 'no-support', ref: knowledgeRef('c1', 'claim'), title: 'Sleep helps memory' },
    { kind: 'no-reasoning', ref: knowledgeRef('c1', 'claim'), title: 'Sleep helps memory' },
    { kind: 'single-source', ref: knowledgeRef('c2', 'claim'), title: 'Naps help too' },
    { kind: 'open-disagreement', ref: null, title: 'Which method?' },
  ],
};

async function setup() {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${++n}` };
  await placeObject(deps, P, knowledgeRef('c1', 'claim'), { x: 0, y: 0 });
  await addFreeCard(deps, P, { x: 400, y: 0, text: 'Does it hold for children?' });
  await addFreeCard(deps, P, { x: 800, y: 0, text: 'just a note' });
  render(<BoardView deps={deps} container={P} content={content} />);
  const board = await screen.findByTestId('board-surface');
  return { deps, repository, board };
}

afterEach(cleanup);

describe('gaps lens', () => {
  it('lists every gap, marks the cards that have them and fades the rest', async () => {
    const { repository } = await setup();
    expect(screen.getByTestId('board-lens-gaps')).toHaveTextContent('Gaps5');
    fireEvent.click(screen.getByTestId('board-lens-gaps'));
    const panel = await screen.findByTestId('board-gaps');
    expect(panel).toHaveTextContent('5 gaps');
    expect(within(panel).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'No support yet1',
      'Disagreement not settled1',
      'Only one source1',
      '“Why it holds” is empty1',
      'Question not answered1',
    ]);

    const cards = screen.getAllByTestId('board-card');
    const byText = (text: string) => cards.find((c) => c.textContent?.includes(text))!;
    expect(within(byText('Sleep helps memory')).getByTestId('board-card-gaps')).toHaveTextContent('No support yet“Why it holds” is empty');
    expect(byText('Does it hold for children?')).toHaveClass('has-gaps');
    expect(byText('just a note')).toHaveClass('is-faded');
    // The lens is saved with the board.
    await waitFor(async () => expect((await repository.load(P)).board?.lens).toBe('gaps'));
  });

  it('a gap whose card is not on the board places it; one that is shows it', async () => {
    const { repository } = await setup();
    fireEvent.click(screen.getByTestId('board-lens-gaps'));
    const rows = await screen.findAllByTestId('board-gap-row');
    const naps = rows.find((r) => r.textContent?.includes('Naps help too'))!;
    expect(naps).toHaveTextContent('Place');
    fireEvent.click(naps);
    await waitFor(async () => expect((await repository.load(P)).items.some((i) => i.ref.kind === 'knowledge' && i.ref.id === 'c2')).toBe(true));
    // Still in the gaps lens.
    expect(screen.getByTestId('board-gaps')).toBeInTheDocument();
    const disagreement = rows.find((r) => r.textContent?.includes('Which method?'))!;
    expect(disagreement.tagName).toBe('P');
  });

  it('a question card linked to something is no longer open', async () => {
    const { deps, repository } = await setup();
    const question = (await repository.load(P)).freeCards.find((c) => c.text && JSON.stringify(c.text).includes('children'))!;
    await connect(deps, P, { from: freeRef(question.id), to: knowledgeRef('c1', 'claim') });
    fireEvent.click(screen.getByTestId('board-lens-gaps'));
    await waitFor(() => expect(screen.getByTestId('board-gaps')).toHaveTextContent('4 gaps'));
  });
});

describe('isQuestionText', () => {
  it('knows a question by its last mark, in English or Chinese', () => {
    expect(isQuestionText('Does it hold? ')).toBe(true);
    expect(isQuestionText('样本够大吗？')).toBe(true);
    expect(isQuestionText('Why? Because.')).toBe(false);
    expect(boardGaps({ container: P, researchGaps: [], items: [], freeCards: [], links: [], relations: [] }).list).toEqual([]);
  });
});
