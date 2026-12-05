/**
 * StudyKit v0.4 — `features/research/task-detail/TaskStatusActions`
 *
 * Bottom row: "Cancel task" for open/in-progress/blocked
 * tasks, "Reopen" for done/cancelled tasks. The host
 * picks which one to render based on `task.status`.
 */

import React from 'react';
import { Button } from '../../../shared/ui/Button';
import { useT } from '../../../shared/i18n';

export interface TaskStatusActionsProps {
  readonly mode: 'cancel' | 'reopen';
  readonly onCancel: (() => void) | undefined;
  readonly onReopen: (() => void) | undefined;
}

export function TaskStatusActions(
  props: TaskStatusActionsProps,
): React.ReactElement {
  const t = useT();
  return (
    <div style={{ display: 'flex', gap: '0.5rem' }}>
      {props.mode === 'cancel' && props.onCancel && (
        <Button
          variant="ghost"
          size="sm"
          onClick={props.onCancel}
          data-testid="task-cancel"
        >
          {t('task.cancel')}
        </Button>
      )}
      {props.mode === 'reopen' && props.onReopen && (
        <Button
          variant="ghost"
          size="sm"
          onClick={props.onReopen}
          data-testid="task-reopen"
        >
          {t('task.reopen')}
        </Button>
      )}
    </div>
  );
}
