/**
 * StudyKit — `features/study/UnderstandDrawer`
 *
 * From a selection in the lecture, ask about it. One screen, no steps:
 *
 *   - **Question** (optional: empty asks what the passage means) and
 *     **your understanding** (optional).
 *   - **Ask AI** or **Save**, in any order. Nothing has to be written
 *     before the AI can be asked (2026-12-08: a free tool, not a tutor).
 *   - The AI answers the question; it does not grade. Its answer is a
 *     draft: Keep or Discard. Discard returns to the same screen.
 *   - A failure keeps everything typed; Retry or Save.
 *
 * The question is created the first time the person asks or saves; a
 * non-empty understanding becomes an attempt (a new one only when the
 * text changed). All writes go through `useStudyDeps()`; the AI call
 * goes through the kernel's `ProviderRouter` + `DraftLayer`.
 */

import React from 'react';
import { Button } from '../../shared/ui/Button';
import { Surface } from '../../shared/ui/Surface';
import { Pill } from '../../shared/ui/Pill';
import { useT } from '../../shared/i18n';
import { useStudyDeps } from './studyContext';
import {
  createQuestion,
  saveAttempt,
  requestFeedback,
  acceptFeedback,
  rejectFeedback,
} from '../../application/study/studyUseCases';
import { draftLayer } from '../../features/ai/kernel/draftLayer';
import type { ContainerRef } from '../../domain/workspace';
import type { SourceLocator, StudyQuestion } from '../../domain/study';
import { isCompleteSourceLocator } from '../../domain/study';

export interface UnderstandDrawerProps {
  readonly courseId: string;
  /** The lecture the user is reading. */
  readonly lectureId: string;
  /** The source the user picked — a pointer back to a passage. */
  readonly locator: SourceLocator | null;
  /** The text the user selected. */
  readonly selectionText: string;
  /** Container ref to stamp on the question (the course). */
  readonly container: ContainerRef;
  /** The person kept an answer or saved; the host may close the drawer. */
  readonly onCompleted: (input: { questionId: string; feedbackId?: string }) => void;
  /** The user closed the drawer (Esc / Close). */
  readonly onClose: () => void;
  /**
   * The question typed before a reload or an AI failure, restored
   * from the most recent "draft-input" recovery entry.
   */
  readonly initialPrompt?: string;
}

type Phase =
  | { readonly kind: 'composing' }
  | { readonly kind: 'requesting' }
  | { readonly kind: 'reviewing'; readonly draftId: string }
  | { readonly kind: 'failed'; readonly error: string };

interface Saved {
  readonly question: StudyQuestion;
  /** The latest attempt and the text it was saved with. */
  readonly attempt: { readonly id: string; readonly body: string } | null;
}

export function UnderstandDrawer(props: UnderstandDrawerProps): React.ReactElement {
  const t = useT();
  const deps = useStudyDeps();
  const [phase, setPhase] = React.useState<Phase>({ kind: 'composing' });
  const [questionText, setQuestionText] = React.useState(props.initialPrompt ?? '');
  const [attemptText, setAttemptText] = React.useState('');
  const [saved, setSaved] = React.useState<Saved | null>(null);

  React.useEffect(() => {
    if (props.initialPrompt !== undefined) setQuestionText((q) => (q.length === 0 ? props.initialPrompt ?? '' : q));
  }, [props.initialPrompt]);

  const sourceComplete = isCompleteSourceLocator(props.locator);
  const busy = phase.kind === 'requesting';

  // ----- handlers ---------------------------------------------------------

  /** Create the question the first time; add an attempt when the understanding changed. */
  const ensureSaved = async (): Promise<Saved> => {
    const question =
      saved?.question ??
      (await createQuestion(deps, {
        body: questionText.trim().length > 0 ? questionText : t('understand.defaultQuestion'),
        locator: props.locator,
        container: props.container,
      }));
    let attempt = saved?.attempt ?? null;
    const body = attemptText.trim();
    if (body.length > 0 && body !== attempt?.body) {
      const a = await saveAttempt(deps, {
        questionId: question.id,
        body,
        locator: props.locator,
        containerId: props.container.id,
      });
      attempt = { id: a.id, body };
    }
    const next: Saved = { question, attempt };
    setSaved(next);
    setQuestionText(question.body);
    return next;
  };

  const handleAsk = async (): Promise<void> => {
    if (busy) return;
    setPhase({ kind: 'requesting' });
    let current: Saved;
    try {
      current = await ensureSaved();
    } catch (err) {
      setPhase({ kind: 'failed', error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const { question, attempt } = current;
    const out = await requestFeedback(deps, {
      questionId: question.id,
      ...(attempt ? { attemptId: attempt.id } : {}),
      prompt: question.body,
      contextText: props.selectionText,
      locator: props.locator,
      containerId: props.container.id,
    });
    if (out.failed) {
      setPhase({ kind: 'failed', error: out.error ?? 'AI request failed.' });
      return;
    }
    setPhase({ kind: 'reviewing', draftId: out.draftId });
  };

  const handleSave = async (): Promise<void> => {
    if (busy) return;
    const { question } = await ensureSaved();
    props.onCompleted({ questionId: question.id });
  };

  const handleKeep = async (): Promise<void> => {
    if (phase.kind !== 'reviewing' || !saved) return;
    const draft = draftLayer.get(phase.draftId);
    const draftText = draft?.body.kind === 'explanation' ? draft.body.text : '';
    const fb = await acceptFeedback(deps, {
      draftId: phase.draftId,
      questionId: saved.question.id,
      ...(saved.attempt ? { attemptId: saved.attempt.id } : {}),
      body: draftText,
      locator: props.locator,
      containerId: props.container.id,
      lectureId: props.lectureId,
    });
    props.onCompleted({ questionId: saved.question.id, feedbackId: fb.id });
  };

  const handleDiscard = async (): Promise<void> => {
    if (phase.kind !== 'reviewing') return;
    await rejectFeedback(deps, { draftId: phase.draftId });
    setPhase({ kind: 'composing' });
  };

  // ----- render -----------------------------------------------------------

  return (
    <Surface
      level="floating"
      glass
      className="v04-understand-drawer"
      data-testid="v04-understand-drawer"
    >
      <header className="v04-understand-drawer-header">
        <h3>{t('understand.title')}</h3>
        <Pill tone={sourceComplete ? 'primary' : 'neutral'}>
          {sourceComplete ? t('understand.sourceAvailable') : t('understand.noSource')}
        </Pill>
      </header>

      <label className="v04-understand-drawer-label">
        {t('understand.question')}
        <textarea
          className="v04-understand-drawer-textarea"
          value={questionText}
          onChange={(e) => setQuestionText(e.target.value)}
          placeholder={t('understand.questionPlaceholder')}
          rows={2}
          data-testid="v04-understand-question"
          disabled={saved !== null}
        />
      </label>
      <label className="v04-understand-drawer-label">
        {t('understand.attempt')}
        <textarea
          className="v04-understand-drawer-textarea"
          value={attemptText}
          onChange={(e) => setAttemptText(e.target.value)}
          placeholder={t('understand.attemptPlaceholder')}
          rows={4}
          data-testid="v04-understand-attempt"
          disabled={busy}
        />
      </label>

      {phase.kind === 'composing' && (
        <div className="v04-understand-drawer-actions">
          <Button type="button" onClick={() => void handleAsk()} data-testid="v04-understand-ask">
            {t('understand.ask')}
          </Button>
          <Button type="button" variant="ghost" onClick={() => void handleSave()} data-testid="v04-understand-save">
            {t('understand.save')}
          </Button>
          <Button type="button" variant="ghost" onClick={props.onClose} data-testid="v04-understand-close">
            {t('understand.close')}
          </Button>
        </div>
      )}

      {phase.kind === 'requesting' && (
        <p className="v04-understand-drawer-status" data-testid="v04-understand-requesting">
          {t('understand.asking')}
        </p>
      )}

      {phase.kind === 'failed' && (
        <div className="v04-understand-drawer-failed" data-testid="v04-understand-failed">
          <p role="alert" className="v04-understand-drawer-error">
            {t('understand.unreachable', { error: phase.error })}
          </p>
          <p className="v04-understand-drawer-status">{t('understand.preserved')}</p>
          <div className="v04-understand-drawer-actions">
            <Button type="button" onClick={() => void handleAsk()} data-testid="v04-understand-retry">
              {t('understand.retry')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => void handleSave()} data-testid="v04-understand-failed-save">
              {t('understand.save')}
            </Button>
          </div>
        </div>
      )}

      {phase.kind === 'reviewing' && (
        <div className="v04-understand-drawer-review" data-testid="v04-understand-review">
          <p className="v04-understand-drawer-status">{t('understand.draft')}</p>
          <pre className="v04-understand-drawer-draft" data-testid="v04-understand-draft">
            {(() => {
              const d = draftLayer.get(phase.draftId);
              return d?.body.kind === 'explanation' ? d.body.text : '';
            })()}
          </pre>
          <div className="v04-understand-drawer-actions">
            <Button type="button" onClick={() => void handleKeep()} data-testid="v04-understand-accept">
              {t('understand.accept')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => void handleDiscard()} data-testid="v04-understand-reject">
              {t('understand.reject')}
            </Button>
          </div>
        </div>
      )}
    </Surface>
  );
}
