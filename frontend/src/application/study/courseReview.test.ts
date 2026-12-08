import { describe, expect, it } from 'vitest';
import type { FreeCard } from '../../domain/board';
import { userActor } from '../../domain/entityMeta';
import { plainText, readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { addFreeCard, type BoardDeps } from '../board/boardUseCases';
import {
  EMPTY_REVIEW,
  loadReview,
  questionCards,
  reviewOrder,
  saveReview,
  withExamDate,
  withFlipped,
  withSeeAgain,
  writeAnswer,
  type ReviewStore,
} from './courseReview';

const card = (id: string, createdAt: string, extra: Partial<FreeCard> = {}) =>
  ({ id, createdAt, text: plainText(id), hintRole: 'question', mark: 'question', ...extra }) as unknown as FreeCard;

describe('flipping through question cards (S3)', () => {
  it('only question cards with words; the board order without an exam date', () => {
    const cards = [card('b', '2026-12-02'), card('a', '2026-12-01'), card('idea', '2026-12-01', { hintRole: 'free', mark: undefined }), card('', '2026-12-03')];
    expect(questionCards(cards).map((c) => c.id)).toEqual(['b', 'a']);
    expect(reviewOrder(questionCards(cards), EMPTY_REVIEW).map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('with an exam date: "see again" first, then the ones not turned for longest', () => {
    const cards = [card('a', '1'), card('b', '2'), card('c', '3'), card('d', '4')];
    let state = withExamDate(EMPTY_REVIEW, '2027-01-15');
    state = withFlipped(state, 'a', '2026-12-05T10:00:00Z');
    state = withFlipped(state, 'b', '2026-12-01T10:00:00Z');
    state = withSeeAgain(state, 'd', true);
    // d (see again), then c (never turned), b (longest ago), a.
    expect(reviewOrder(cards, state).map((c) => c.id)).toEqual(['d', 'c', 'b', 'a']);
    expect(reviewOrder(cards, withExamDate(state, null)).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('kept per person and course; unreadable data is an empty start', () => {
    const map = new Map<string, string>();
    const store: ReviewStore = { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
    saveReview(store, 'u1', 'c1', withSeeAgain(EMPTY_REVIEW, 'x', true));
    expect(loadReview(store, 'u1', 'c1').seeAgain).toEqual(['x']);
    expect(loadReview(store, 'u2', 'c1')).toEqual(EMPTY_REVIEW);
    map.set('studykit.review.u1.c2', '{oops');
    expect(loadReview(store, 'u1', 'c2')).toEqual(EMPTY_REVIEW);
  });

  it('the answer is written on the back of the card; emptied, it is gone', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps: BoardDeps = { repository, actor: userActor('u-me') };
    const C = projectContainer(null, 'course-1');
    const { card: q } = await addFreeCard(deps, C, { x: 0, y: 0, text: 'Why 4?' });
    await writeAnswer(deps, C, q.id, 'Chunks, not items.');
    let saved = (await repository.load(C)).freeCards[0]!;
    expect(readText(saved.answer!)).toBe('Chunks, not items.');
    await writeAnswer(deps, C, q.id, '  ');
    saved = (await repository.load(C)).freeCards[0]!;
    expect(saved.answer).toBeUndefined();
  });
});
