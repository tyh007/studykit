/**
 * StudyKit v0.6 S3 — flipping through a course's question cards.
 *
 * One card at a time, like paper flashcards: the question, then "Flip"
 * for the back (the answer written there, an AI answer kept with it, and
 * the page of the slides it came from). Writing is optional; "See again"
 * is a label the person may stick on; "Next" moves on either way. An exam
 * date only changes the order. No scores, no counts to reach, no reminders.
 *
 * S5 (D3): "Sort by forgetting curve" (off unless turned on). When on,
 * the back offers "Did not recall / Hard / Recalled"; a tap is the
 * person's own word on the card and moves on. It changes the order only.
 */

import React from 'react';
import type { BoardDeps } from '../../application/board/boardUseCases';
import {
  loadReview,
  questionCards,
  reviewOrder,
  saveReview,
  withExamDate,
  withFitted,
  withFlipped,
  withRecall,
  withSeeAgain,
  withRetention,
  withSpaced,
  writeAnswer,
  RETENTION_CHOICES,
  type ReviewState,
  type ReviewStore,
} from '../../application/study/courseReview';
import { fitData, fitWeights, MIN_FIT_CARDS, MIN_FIT_REVIEWS, TARGET_RETENTION } from '../../application/study/fsrs';
import type { EntityContainer } from '../../domain/entityMeta';
import { MAX_TEXT_LENGTH, readText } from '../../domain/text';
import { useT } from '../../shared/i18n';
import { useBoardState } from '../board/useBoardState';
import './course-review.css';

export interface CourseReviewProps {
  readonly deps: BoardDeps;
  readonly container: EntityContainer;
  readonly courseId: string;
  readonly userId: string;
  /** Open the slides a question came from, at its page. */
  readonly onOpenSource: (workId: string, page?: number) => void;
  /** Kept per person and course; the browser's local storage by default. */
  readonly store?: ReviewStore;
}

const localStore: ReviewStore = {
  get: (key) => {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      /* private mode: the order is simply not kept */
    }
  },
};

export function CourseReview(props: CourseReviewProps): React.ReactElement {
  const t = useT();
  const store = props.store ?? localStore;
  const { deps, container, courseId, userId } = props;
  const load = useBoardState(deps, container);
  const [review, setReview] = React.useState<ReviewState>(() => loadReview(store, userId, courseId));
  const update = (next: ReviewState) => {
    setReview(next);
    saveReview(store, userId, courseId, next);
  };

  // The order is fixed when a round starts, so labelling a card does not reshuffle it.
  const [round, setRound] = React.useState<readonly string[] | null>(null);
  const [index, setIndex] = React.useState(0);
  const [flipped, setFlipped] = React.useState(false);
  const [answer, setAnswer] = React.useState('');

  const cards = React.useMemo(() => (load.status === 'ready' ? questionCards(load.state.freeCards) : []), [load]);
  const byId = React.useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  React.useEffect(() => {
    if (load.status === 'ready' && round === null) setRound(reviewOrder(cards, review).map((c) => c.id));
  }, [load.status, round, cards, review]);

  const ids = (round ?? []).filter((id) => byId.has(id));
  const card = index < ids.length ? byId.get(ids[index]!) ?? null : null;
  const cardId = card?.id ?? null;
  React.useEffect(() => {
    setFlipped(false);
    setAnswer(card?.answer ? readText(card.answer) : '');
    // Only when moving to another card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId]);

  const keepAnswer = () => {
    if (!card) return;
    const saved = card.answer ? readText(card.answer) : '';
    if (answer !== saved) void writeAnswer(deps, container, card.id, answer).catch(() => undefined);
  };
  const flip = () => {
    if (!card) return;
    setFlipped(true);
    update(withFlipped(review, card.id, new Date().toISOString()));
  };
  const next = () => {
    keepAnswer();
    setIndex((i) => i + 1);
  };
  const recall = (g: 1 | 2 | 3) => {
    if (!card) return;
    update(withRecall(review, card.id, g, new Date().toISOString()));
    next();
  };
  const again = () => {
    setRound(reviewOrder(cards, review).map((c) => c.id));
    setIndex(0);
  };

  if (load.status !== 'ready' || round === null) {
    return (
      <p className="project-loading" role="status">
        {t('board.loading')}
      </p>
    );
  }

  const seeAgain = card ? review.seeAgain.includes(card.id) : false;

  return (
    <div className="course-review" data-testid="course-review">
      <header className="course-review__bar">
        <label className="course-review__exam">
          <span>{t('courseReview.examDate')}</span>
          <input
            type="date"
            value={review.examDate ?? ''}
            onChange={(e) => {
              const nextState = withExamDate(review, e.target.value || null);
              update(nextState);
              // A new order from the card shown now on would be confusing: the next round uses it.
            }}
            data-testid="course-review-exam"
          />
        </label>
        <label className="course-review__spaced">
          <input
            type="checkbox"
            checked={review.spaced === true}
            onChange={(e) => update(withSpaced(review, e.target.checked))}
            data-testid="course-review-spaced"
          />
          <span>{t('courseReview.spaced')}</span>
        </label>
        {ids.length > 0 && card && (
          <span className="course-review__where" data-testid="course-review-where">
            {t('courseReview.where', { n: index + 1, total: ids.length })}
          </span>
        )}
      </header>

      {review.spaced && (
        <p className="course-review__note" data-testid="course-review-spaced-note">
          {t('courseReview.spacedNote')}{' '}
          <label className="course-review__retention">
            {t('courseReview.retention')}
            <select
              value={String(review.retention ?? TARGET_RETENTION)}
              onChange={(e) => update(withRetention(review, Number(e.target.value)))}
              data-testid="course-review-retention"
            >
              {RETENTION_CHOICES.map((r) => (
                <option key={r} value={String(r)}>
                  {t(r === TARGET_RETENTION ? 'courseReview.retention.default' : 'courseReview.retention.choice', { percent: Math.round(r * 100) })}
                </option>
              ))}
            </select>
          </label>
          <FitLine review={review} update={update} />
        </p>
      )}
      {cards.length === 0 ? (
        <p className="course-review__empty" data-testid="course-review-empty">
          {t('courseReview.empty')}
        </p>
      ) : !card ? (
        <div className="course-review__done" data-testid="course-review-done">
          <p>{t('review.done')}</p>
          <button type="button" className="sk-btn sk-btn-md sk-btn-secondary" onClick={again} data-testid="course-review-again">
            {t('courseReview.again')}
          </button>
        </div>
      ) : (
        <article className={`course-review__card${flipped ? ' is-flipped' : ''}`} data-testid="course-review-card">
          <p className="course-review__question" data-testid="course-review-question">
            {readText(card.text)}
          </p>
          {flipped ? (
            <div className="course-review__back" data-testid="course-review-back">
              {card.aiAnswer && (
                <div className="course-review__ai">
                  <span className="course-review__label">{t('review.byAi')}</span>
                  <p>{readText(card.aiAnswer)}</p>
                </div>
              )}
              {card.at && (
                <button
                  type="button"
                  className="course-review__source"
                  onClick={() => {
                    keepAnswer();
                    props.onOpenSource(card.at!.workId, card.at!.page);
                  }}
                  data-testid="course-review-source"
                >
                  {card.at.page !== undefined ? t('board.card.atPage', { page: card.at.page }) : t('board.card.openSlides')}
                </button>
              )}
            </div>
          ) : null}
          <label className="course-review__answer">
            <span className="course-review__label">{t('review.recall')}</span>
            <textarea
              value={answer}
              maxLength={MAX_TEXT_LENGTH}
              onChange={(e) => setAnswer(e.target.value)}
              onBlur={keepAnswer}
              rows={4}
              data-testid="course-review-answer"
            />
          </label>
          {flipped && review.spaced && (
            <div className="course-review__recall" role="group" aria-label={t('courseReview.recallLabel')} data-testid="course-review-recall">
              {([1, 2, 3] as const).map((g) => (
                <button key={g} type="button" className="sk-btn sk-btn-md sk-btn-secondary" onClick={() => recall(g)} data-testid={`course-review-recall-${g}`}>
                  {t(`courseReview.recall.${g}`)}
                </button>
              ))}
            </div>
          )}
          <div className="course-review__actions">
            {!flipped && (
              <button type="button" className="sk-btn sk-btn-md sk-btn-primary" onClick={flip} data-testid="course-review-flip">
                {t('review.reveal')}
              </button>
            )}
            <button
              type="button"
              className={`sk-btn sk-btn-md sk-btn-secondary course-review__again${seeAgain ? ' is-on' : ''}`}
              aria-pressed={seeAgain}
              onClick={() => update(withSeeAgain(review, card.id, !seeAgain))}
              data-testid="course-review-see-again"
            >
              {t('review.later')}
            </button>
            <button type="button" className="sk-btn sk-btn-md sk-btn-ghost" onClick={next} data-testid="course-review-next">
              {t('review.next')}
            </button>
          </div>
        </article>
      )}
    </div>
  );
}

/**
 * Fitting the forgetting curve to the person's own ratings: offered once
 * there are enough of them, done only when they ask, undone in one click.
 */
function FitLine(props: { readonly review: ReviewState; readonly update: (next: ReviewState) => void }): React.ReactElement | null {
  const t = useT();
  const { review, update } = props;
  const [status, setStatus] = React.useState<'idle' | 'fitting' | 'no-better'>('idle');
  const data = React.useMemo(() => fitData(review.log ?? []), [review.log]);
  if (review.fitted) {
    return (
      <span className="course-review__fit" data-testid="course-review-fitted">
        {' '}
        {t('courseReview.fit.done', { count: review.fitted.reviews })}{' '}
        <button type="button" className="course-review__link" onClick={() => update(withFitted(review, null, new Date().toISOString()))} data-testid="course-review-fit-reset">
          {t('courseReview.fit.reset')}
        </button>
      </span>
    );
  }
  if (data.reviews < MIN_FIT_REVIEWS || data.cards < MIN_FIT_CARDS) return null;
  const fit = (): void => {
    setStatus('fitting');
    // Let "Adjusting…" show before the work (a second or so for thousands of ratings).
    window.setTimeout(() => {
      const fitted = fitWeights(review.log ?? []);
      if (fitted) {
        setStatus('idle');
        update(withFitted(review, fitted, new Date().toISOString()));
      } else {
        setStatus('no-better');
      }
    }, 30);
  };
  return (
    <span className="course-review__fit">
      {' '}
      {status === 'no-better' ? (
        <span data-testid="course-review-fit-no-better">{t('courseReview.fit.noBetter')}</span>
      ) : (
        <button type="button" className="course-review__link" onClick={fit} disabled={status === 'fitting'} data-testid="course-review-fit">
          {status === 'fitting' ? t('courseReview.fit.fitting') : t('courseReview.fit.offer', { count: data.reviews })}
        </button>
      )}
    </span>
  );
}
