/**
 * Settings, in one place (discoverability P3). Each switch here is the same
 * value as the one where it is used — in the conversation, on the memory
 * page — so changing it in either place changes both. Each says where it
 * applies: on this device only, or for everyone in a project.
 */

import React from 'react';
import { makeAppLocation } from '../../domain/workspace';
import { LanguageSwitcher } from '../LanguageSwitcher';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { AiSettingsButton } from './AiSettingsButton';
import { BackupButton } from './BackupButton';
import type { AiSettingsApi } from '../../application/ai/aiSettings';
import type { BackupSummary } from '../../platforms/desktop';
import { locationStore, useLocation } from './locationStore';
import { usePersonalShelf, useUserBoardDeps } from './personalShelf';
import { setTidyOn, subscribeTidyOn, tidyOn } from '../../application/memory/feedbackGate';
import { useJudgeSwitch } from '../../features/conversation/useStatusJudgement';
import { readTidyNudgeSwitch, subscribeTidyNudgeSwitch, writeTidyNudgeSwitch } from '../../features/conversation/tidyNudge';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { useT, type MessageKey } from '../../shared/i18n';
import './settingsView.css';

export interface SettingsHost {
  /** Where AI keys are set, if they can be set here at all. */
  readonly ai: { readonly api?: AiSettingsApi; readonly keyPlace?: 'server' | 'device' } | null;
  /** Desktop: back up, and open another workspace folder. */
  readonly data: { readonly createBackup: () => Promise<BackupSummary | null>; readonly switchWorkspace: () => void } | null;
}

function Section(props: { readonly id: string; readonly heading: MessageKey; readonly children: React.ReactNode }): React.ReactElement {
  const t = useT();
  return (
    <section className="settings-section" aria-labelledby={`settings-${props.id}`} data-testid={`settings-${props.id}`}>
      <h3 id={`settings-${props.id}`}>{t(props.heading)}</h3>
      {props.children}
    </section>
  );
}

function Switch(props: {
  readonly checked: boolean;
  readonly onChange: (on: boolean) => void;
  readonly textKey: MessageKey;
  readonly testId: string;
}): React.ReactElement {
  const t = useT();
  return (
    <div className="settings-row">
      <label>
        <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} data-testid={props.testId} />
        <span>{t(props.textKey)}</span>
      </label>
      <span className="settings-scope">{t('settings.scope.device')}</span>
    </div>
  );
}

export function SettingsView(props: SettingsHost): React.ReactElement {
  const t = useT();
  const location = useLocation();
  const deps = useUserBoardDeps();
  const [judgeOn, setJudgeOn] = useJudgeSwitch();
  const nudgeOn = React.useSyncExternalStore(subscribeTidyNudgeSwitch, readTidyNudgeSwitch);
  const go = (surface: 'memory' | 'skills') => locationStore.push(makeAppLocation({ mode: location.mode, surface }));

  return (
    <div className="settings-page" data-testid="settings-page">
      <h2>{t('settings.title')}</h2>

      <Section id="look" heading="settings.look">
        <div className="settings-row settings-row--inline">
          <LanguageSwitcher />
          <ThemeSwitcher />
        </div>
        <span className="settings-scope">{t('settings.scope.device')}</span>
      </Section>

      <Section id="ai" heading="settings.ai">
        {props.ai ? (
          <div className="settings-row">
            <AiSettingsButton {...props.ai} />
            <p className="settings-note">{t(props.ai.keyPlace === 'device' ? 'settings.ai.device' : 'settings.ai.server')}</p>
          </div>
        ) : (
          <p className="settings-note">{t('settings.ai.none')}</p>
        )}
      </Section>

      <Section id="conversation" heading="settings.conversation">
        <Switch checked={judgeOn} onChange={setJudgeOn} textKey="status.aiJudge" testId="settings-ai-judge" />
        <Switch checked={nudgeOn} onChange={writeTidyNudgeSwitch} textKey="conversation.tidyNudge.switch" testId="settings-tidy-nudge" />
        <p className="settings-note">{t('settings.conversation.drift')}</p>
      </Section>

      <Section id="memory" heading="settings.memory">
        {deps ? <MemorySwitches deps={deps} /> : null}
        <p className="settings-links">
          <button type="button" className="settings-link" onClick={() => go('memory')} data-testid="settings-open-memory">
            {t('sidebar.memory')}
          </button>
          <button type="button" className="settings-link" onClick={() => go('skills')} data-testid="settings-open-skills">
            {t('sidebar.skills')}
          </button>
        </p>
      </Section>

      <Section id="review" heading="settings.review">
        <p className="settings-note">{t('settings.review.note')}</p>
      </Section>

      {props.data && (
        <Section id="data" heading="settings.data">
          <div className="settings-row settings-row--inline">
            <BackupButton createBackup={props.data.createBackup} />
            <button type="button" className="btn btn-ghost btn-sm" onClick={props.data.switchWorkspace} data-testid="settings-switch-workspace">
              {t('shell.switchWorkspace')}
            </button>
          </div>
        </Section>
      )}
    </div>
  );
}

function MemorySwitches(props: { readonly deps: BoardDeps }): React.ReactElement {
  const shelf = usePersonalShelf(props.deps);
  const me = props.deps.actor.userId;
  const tidy = React.useSyncExternalStore(subscribeTidyOn, () => tidyOn(me));
  return (
    <>
      <Switch checked={shelf.memoryOn} onChange={shelf.setMemoryOn} textKey="memory.mine.switch" testId="settings-memory-on" />
      <Switch checked={tidy} onChange={(on) => setTidyOn(me, on)} textKey="memory.tidy.switch" testId="settings-memory-tidy" />
    </>
  );
}
