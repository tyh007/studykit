/**
 * StudyKit v0.4 — `features/research/task-detail/TaskSourceRefCard`
 *
 * Source card. Renders the source kind + label
 * (resolved against the parent-supplied lookups for
 * question / decision / risk / evidence-gap) and a
 * deep-link button when the source can be opened.
 *
 * Pure presentation. Lookups are owned by the parent
 * (TaskDetail) and passed in as already-resolved
 * labels so this card stays a thin shell.
 */

import React from 'react';
import { Button } from '../../../shared/ui/Button';
import { Surface } from '../../../shared/ui/Surface';
import { useT, type Translate } from '../../../shared/i18n';
import type { TaskSourceKind } from '../../../domain/researchDesign';

export interface TaskSourceRefCardProps {
  readonly sourceKind: TaskSourceKind;
  readonly sourceLabel: string;
  readonly sourceNote: string | undefined;
  readonly canOpenQuestion: boolean;
  readonly canOpenDecision: boolean;
  readonly onOpenQuestion: (() => void) | undefined;
  readonly onOpenDecision: (() => void) | undefined;
}

/** Notes written by the AI task suggestions are stored in English; show them in the interface language. */
export function sourceNoteText(note: string, t: Translate): string {
  const suggested = /^AI-suggested for ([\s\S]+)$/.exec(note);
  if (suggested) return t('task.note.aiSuggested', { label: suggested[1]! });
  if (note === 'AI-off fallback; manually review the source.') return t('task.note.aiOff');
  return note;
}

export function TaskSourceRefCard(
  props: TaskSourceRefCardProps,
): React.ReactElement {
  const t = useT();
  return (
    <Surface data-testid="task-source" style={{ padding: '0.75rem', borderRadius: '0.5rem' }}>
      <h2 style={{ margin: 0, fontSize: '0.95rem' }}>{t('task.source')}</h2>
      <p style={{ margin: '0.5rem 0 0 0' }}>
        <span data-testid="task-source-kind">{t(`enum.taskSource.${props.sourceKind}`)}</span>{t('task.colon')}
        <span data-testid="task-source-label">{props.sourceLabel}</span>
        {props.sourceNote && (
          <span style={{ color: 'var(--color-text-secondary, #666)' }}> — {sourceNoteText(props.sourceNote, t)}</span>
        )}
      </p>
      {props.canOpenQuestion && props.onOpenQuestion && (
        <Button
          variant="ghost"
          size="sm"
          onClick={props.onOpenQuestion}
          data-testid="task-source-open-question"
        >
          {t('task.openQuestion')}
        </Button>
      )}
      {props.canOpenDecision && props.onOpenDecision && (
        <Button
          variant="ghost"
          size="sm"
          onClick={props.onOpenDecision}
          data-testid="task-source-open-decision"
        >
          {t('task.openDecision')}
        </Button>
      )}
    </Surface>
  );
}
