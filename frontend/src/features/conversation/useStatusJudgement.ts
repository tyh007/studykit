/**
 * Keep the model's judgement of the discussion status up to date, when
 * the person has switched it on (on this device). It runs a few seconds
 * after the last member message, once per new message, and is kept on
 * the device so the status does not flicker on reload. If the model
 * cannot be reached, the status keeps going by the rules.
 */

import React from 'react';
import { judgeStatus, judgeWindow, type StatusJudgement } from '../../application/conversation/judgeStatus';
import type { ConversationMessage } from '../../domain/conversation';
import { containerKey, type EntityContainer } from '../../domain/entityMeta';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';

const SWITCH_KEY = 'studykit.conversation.aiJudge';
const cacheKey = (container: EntityContainer) => `studykit.statusJudgement.v1:${containerKey(container)}`;

export function readJudgeSwitch(): boolean {
  try {
    return localStorage.getItem(SWITCH_KEY) === '1';
  } catch {
    return false;
  }
}

const switchListeners = new Set<() => void>();

export function writeJudgeSwitch(on: boolean): void {
  try {
    localStorage.setItem(SWITCH_KEY, on ? '1' : '0');
  } catch {
    // Not remembered: off again next time.
  }
  for (const listener of switchListeners) listener();
}

/** The switch, shared by the status (which runs the judging) and the conversation's settings (where it is turned on). */
export function useJudgeSwitch(): readonly [boolean, (on: boolean) => void] {
  const [on, setOn] = React.useState(readJudgeSwitch);
  React.useEffect(() => {
    const listener = () => setOn(readJudgeSwitch());
    switchListeners.add(listener);
    return () => {
      switchListeners.delete(listener);
    };
  }, []);
  return [on, writeJudgeSwitch] as const;
}

/** The last judgement kept on this device for a conversation, if any. */
export function readStatusJudgement(container: EntityContainer): StatusJudgement | null {
  if (!readJudgeSwitch()) return null;
  try {
    const raw = localStorage.getItem(cacheKey(container));
    const parsed = raw ? (JSON.parse(raw) as StatusJudgement) : null;
    return parsed && typeof parsed.upTo === 'string' && Array.isArray(parsed.agreements) && Array.isArray(parsed.clashes) ? parsed : null;
  } catch {
    return null;
  }
}

function keep(container: EntityContainer, judgement: StatusJudgement): void {
  try {
    localStorage.setItem(cacheKey(container), JSON.stringify(judgement));
  } catch {
    // Judged again next time.
  }
}

export function useStatusJudgement(input: {
  readonly on: boolean;
  readonly router: ProviderRouter | null;
  readonly container: EntityContainer;
  readonly messages: readonly ConversationMessage[];
  readonly delayMs?: number;
}): { readonly judgement: StatusJudgement | null; readonly failed: boolean } {
  const { on, router, container, messages } = input;
  const delayMs = input.delayMs ?? 4_000;
  const key = containerKey(container);
  const [judgement, setJudgement] = React.useState<StatusJudgement | null>(() => (on ? readStatusJudgement(container) : null));
  const [failed, setFailed] = React.useState(false);
  const window = judgeWindow(messages);
  const last = window[window.length - 1]?.id ?? null;
  const latest = React.useRef(messages);
  latest.current = messages;

  React.useEffect(() => {
    setJudgement(on ? readStatusJudgement(container) : null);
    // `container` is identified by its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, key]);

  React.useEffect(() => {
    if (!on || !router || !last) return;
    if (readStatusJudgement(container)?.upTo === last) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      judgeStatus(router, latest.current)
        .then((result) => {
          if (cancelled || !result) return;
          keep(container, result);
          setJudgement(result);
          setFailed(false);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, router, last, key, delayMs]);

  return { judgement: on ? judgement : null, failed: on && failed };
}
