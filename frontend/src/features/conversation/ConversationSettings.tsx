/**
 * The conversation's settings, behind the button at its top: whether to
 * point out talk that seems to leave the focus (for everyone in the
 * project), whether the AI may judge what seems settled, and whether a
 * long, quiet stretch of talk offers "tidy onto the board" (this device).
 * They used to sit under the to-dos, where they were easy to miss.
 */

import React from 'react';
import { setDriftReminder, type ConversationDeps } from '../../application/conversation/conversationUseCases';
import type { EntityContainer } from '../../domain/entityMeta';
import { Icon } from '../../components/ui/Icons';
import { errorDetail, useT } from '../../shared/i18n';
import { useJudgeSwitch } from './useStatusJudgement';
import { readTidyNudgeSwitch, subscribeTidyNudgeSwitch, writeTidyNudgeSwitch } from './tidyNudge';

export interface ConversationSettingsProps {
  readonly deps: ConversationDeps;
  readonly container: EntityContainer;
  /** Shared with others: the drift reminder applies. */
  readonly group: boolean;
  readonly driftReminder: boolean;
  /** The AI can be used here: it may judge the status. */
  readonly canJudge: boolean;
}

export function ConversationSettings(props: ConversationSettingsProps): React.ReactElement | null {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [judgeOn, setJudgeOn] = useJudgeSwitch();
  const [tidyOn, setTidyOn] = React.useState(readTidyNudgeSwitch);
  React.useEffect(() => subscribeTidyNudgeSwitch(() => setTidyOn(readTidyNudgeSwitch())), []);
  const [problem, setProblem] = React.useState<string | null>(null);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!open) return undefined;
    const closeOnOutside = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  if (!props.group && !props.canJudge) return null;
  return (
    <div className="conversation-settings" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="conversation__icon"
        aria-expanded={open}
        aria-controls="conversation-settings-panel"
        aria-label={t('conversation.settings')}
        title={t('conversation.settings')}
        onClick={() => setOpen((v) => !v)}
        data-testid="conversation-settings"
      >
        <Icon name="settings" size="sm" />
      </button>
      {open && (
        <div id="conversation-settings-panel" className="conversation-settings__panel" role="group" aria-label={t('conversation.settings')} data-testid="conversation-settings-panel">
          {props.group && (
            <div className="conversation-settings__item">
              <label>
                <input
                  type="checkbox"
                  checked={props.driftReminder}
                  onChange={(e) => {
                    setProblem(null);
                    setDriftReminder(props.deps, props.container, e.target.checked).catch((err: unknown) =>
                      setProblem(t('conversation.actionFailed', { message: errorDetail(err) })),
                    );
                  }}
                  data-testid="status-drift-switch"
                />
                {t('status.drift.switch')}
              </label>
              <p className="conversation-settings__hint">{t('status.drift.note')}</p>
            </div>
          )}
          {props.canJudge && (
            <div className="conversation-settings__item">
              <label>
                <input type="checkbox" checked={judgeOn} onChange={(e) => setJudgeOn(e.target.checked)} data-testid="status-ai-judge" />
                {t('status.aiJudge')}
              </label>
              <p className="conversation-settings__hint">{t('status.aiJudge.note')}</p>
            </div>
          )}
          {props.canJudge && (
            <div className="conversation-settings__item">
              <label>
                <input type="checkbox" checked={tidyOn} onChange={(e) => writeTidyNudgeSwitch(e.target.checked)} data-testid="conversation-tidy-switch" />
                {t('conversation.tidyNudge.switch')}
              </label>
              <p className="conversation-settings__hint">{t('conversation.tidyNudge.note')}</p>
            </div>
          )}
          {problem && (
            <p className="conversation__problem" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
