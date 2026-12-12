import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { addFreeCard } from '../../application/board/boardUseCases';
import { loadReview, questionCards, saveReview, type ReviewStore } from '../../application/study/courseReview';
import type { Recall } from '../../application/study/fsrs';
import { CourseReview } from './CourseReview';

const C = projectContainer(null, 'course-1');

describe('review: 按遗忘曲线排序 (S5, D3)', () => {
  it('off by default; when on, the back asks how it went, and a tap records it and moves on', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps = { repository, actor: userActor('u1'), newId: (p: string) => `${p}_${++n}` };
    await addFreeCard(deps, C, { x: 0, y: 0, text: 'What is chunking?', mark: 'question' });
    await addFreeCard(deps, C, { x: 0, y: 0, text: 'How large is working memory?', mark: 'question' });
    const map = new Map<string, string>();
    const store: ReviewStore = { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };

    render(<CourseReview deps={deps} container={C} courseId="course-1" userId="u1" onOpenSource={() => undefined} store={store} />);
    const toggle = (await screen.findByTestId('course-review-spaced')) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(screen.getByTestId('course-review-flip'));
    expect(screen.queryByTestId('course-review-recall')).toBeNull();

    fireEvent.click(toggle);
    expect(screen.getByTestId('course-review-spaced-note')).toBeTruthy();
    expect(screen.getByTestId('course-review-recall-3').textContent).toBe('Recalled');
    const first = screen.getByTestId('course-review-question').textContent;
    fireEvent.click(screen.getByTestId('course-review-recall-1'));
    await waitFor(() => expect(screen.getByTestId('course-review-question').textContent).not.toBe(first));

    const saved = loadReview(store, 'u1', 'course-1');
    expect(saved.spaced).toBe(true);
    expect(Object.values(saved.memory ?? {})).toHaveLength(1);
    expect(Object.values(saved.memory ?? {})[0]!.s).toBeCloseTo(0.4872, 4);
  });

  it('a card written on the board ending in a question mark is a question card; a marked to-do is not', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps = { repository, actor: userActor('u1'), newId: (p: string) => `${p}_${++n}` };
    await addFreeCard(deps, C, { x: 0, y: 0, text: '什么是组块？' });
    await addFreeCard(deps, C, { x: 0, y: 0, text: 'Why does sleep help? ' });
    await addFreeCard(deps, C, { x: 0, y: 0, text: '组块是把信息合成更大的单位。' });
    await addFreeCard(deps, C, { x: 0, y: 0, text: 'Ask the teacher?', mark: 'todo' });
    const cards = (await repository.load(C)).freeCards;
    expect(questionCards(cards)).toHaveLength(2);
    expect(questionCards(cards).every((c) => c.mark !== 'todo')).toBe(true);
  });

  it('with enough ratings, offers to fit the curve to them; fitted weights can be dropped again', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const deps = { repository, actor: userActor('u1'), newId: (p: string) => `${p}_${++n}` };
    await addFreeCard(deps, C, { x: 0, y: 0, text: 'What is chunking?', mark: 'question' });
    const map = new Map<string, string>();
    const store: ReviewStore = { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
    // A forgetful learner: 40 cards, six ratings each, mostly forgotten after a few days.
    const log: [string, string, Recall][] = [];
    for (let c = 0; c < 40; c++) {
      for (let i = 0; i < 6; i++) log.push([`c${c}`, new Date(Date.UTC(2026, 0, 1 + i * 3, c)).toISOString(), i === 0 || (c + i) % 5 === 0 ? 3 : 1]);
    }
    saveReview(store, 'u1', 'course-1', { seeAgain: [], flipped: {}, spaced: true, log });

    render(<CourseReview deps={deps} container={C} courseId="course-1" userId="u1" onOpenSource={() => undefined} store={store} />);
    const offer = await screen.findByTestId('course-review-fit');
    expect(offer.textContent).toBe('Fit the curve to my 200 ratings');
    fireEvent.click(offer);
    expect(await screen.findByTestId('course-review-fitted')).toHaveTextContent('Fitted to your 200 ratings.');
    expect(loadReview(store, 'u1', 'course-1').fitted?.weights).toHaveLength(17);
    fireEvent.click(screen.getByTestId('course-review-fit-reset'));
    await waitFor(() => expect(loadReview(store, 'u1', 'course-1').fitted).toBeUndefined());
    expect(screen.getByTestId('course-review-fit')).toBeTruthy();
  });
});
