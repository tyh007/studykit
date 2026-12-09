/**
 * StudyKit v0.6 — the app side of the board status (AI agent plan §3):
 * reads the board with the person's own AI after the board has been quiet
 * a while (or on "Refresh"), keeps the last reading on this device, and
 * shows it in the box on the board. Off on this device: no calls at all.
 */

import { subscribeAiSettings } from '../../application/ai/aiSettings';
import React from 'react';
import type { CanvasObjectRef } from '../../domain/canvas';
import type { EntityContainer } from '../../domain/entityMeta';
import { containerKey } from '../../domain/entityMeta';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { readBoardStatus, type BoardStatusReading } from '../../application/board/boardStatus';
import { hideUnrevealed } from '../../application/board/aloneZones';
import { tidyReadout } from '../../application/memory/feedbackGate';
import { useBoardState } from '../../features/board/useBoardState';
import { BoardStatus } from '../../features/board/BoardStatus';
import { boardTarget } from '../../features/board/boardBridge';
import { useResearchDeps } from '../../features/research/researchContext';
import { useI18n } from '../../shared/i18n';
import { useBoardResearchContent } from './boardResearchContent';
import { useCardDescribe } from './cardDescribe';

/** Read again once the board has been still this long. */
export const QUIET_MS = 2 * 60 * 1000;
/** On opening a board whose reading is out of date. */
const OPEN_DELAY_MS = 10_000;

const readingKey = (c: EntityContainer) => `studykit.boardStatus.v1:${containerKey(c)}`;
const offKey = (userId: string) => `studykit.boardStatus.off.v1:${userId}`;
const rulesKey = (userId: string, c: EntityContainer) => `studykit.boardStatus.rules.v1:${userId}:${containerKey(c)}`;

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function keep(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not kept: read again next time.
  }
}

/** The conversation drawn over the board's right side, while it is open: its width. */
function useConversationWidth(): number {
  const [width, setWidth] = React.useState(0);
  React.useEffect(() => {
    const measure = () => {
      const aside = document.querySelector('.project-view__conversation');
      setWidth(aside ? Math.round(aside.getBoundingClientRect().width) : 0);
    };
    measure();
    const view = document.querySelector('.project-view');
    const watch = new MutationObserver(measure);
    if (view) watch.observe(view, { childList: true });
    window.addEventListener('resize', measure);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return width;
}

export default function BoardStatusWiring(props: { readonly deps: BoardDeps; readonly container: EntityContainer; readonly projectId: string }): React.ReactElement | null {
  const { t, format, locale } = useI18n();
  const me = props.deps.actor.userId;
  const loadState = useBoardState(props.deps, props.container);
  // Others' cards in an unrevealed "writing alone" area are not read.
  const state = React.useMemo(() => (loadState.status === 'ready' ? hideUnrevealed(loadState.state, me).state : null), [loadState, me]);
  const content = useBoardResearchContent(props.projectId);
  const describe = useCardDescribe(state, content);
  const { providerRouter: router } = useResearchDeps();
  const [ai, setAi] = React.useState(false);
  // Checked again when the AI setting is saved or removed.
  const [checks, setChecks] = React.useState(0);
  React.useEffect(() => subscribeAiSettings(() => setChecks((n) => n + 1)), []);
  React.useEffect(() => {
    let live = true;
    if (!router) return;
    router
      .probe()
      .then((p) => live && setAi(p.aiAvailable))
      .catch(() => live && setAi(false));
    return () => {
      live = false;
    };
  }, [router, checks]);

  const [on, setOn] = React.useState(() => load<string | null>(offKey(me), null) !== 'off');
  const [reading, setReading] = React.useState<BoardStatusReading | null>(() => load(readingKey(props.container), null));
  const [rules, setRules] = React.useState<string[]>(() => load(rulesKey(me, props.container), []));
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const latest = React.useRef({ state, describe, rules });
  latest.current = { state, describe, rules };

  const read = React.useCallback(async () => {
    const now = latest.current;
    if (!router || !now.state) return;
    setBusy(true);
    setFailed(null);
    try {
      const next = await readBoardStatus(router, now.state, now.describe, me, { rules: now.rules, language: locale.startsWith('zh') ? 'Simplified Chinese' : 'English' });
      setReading(next);
      keep(readingKey(props.container), next);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [router, me, locale, props.container]);

  // Quiet for a while and changed since the last reading: read again.
  const revision = state?.revision ?? null;
  const first = React.useRef(true);
  React.useEffect(() => {
    if (!on || !ai || revision === null) return;
    if (reading && reading.revision === revision) return;
    const delay = first.current ? OPEN_DELAY_MS : QUIET_MS;
    first.current = false;
    const timer = setTimeout(() => void read(), delay);
    return () => clearTimeout(timer);
  }, [on, ai, revision, reading, read]);

  const rightInset = useConversationWidth();
  const memory = state ? tidyReadout(state.memories, state.tidyRuns).last : null;
  if (!ai) return null;
  return (
    <BoardStatus
      on={on}
      onSwitch={(next) => {
        setOn(next);
        keep(offKey(me), next ? null : 'off');
      }}
      items={reading?.items ?? null}
      at={reading?.at ?? null}
      tokens={reading?.tokens ?? 0}
      busy={busy}
      failed={failed}
      stale={Boolean(reading && revision !== null && reading.revision !== revision)}
      onRefresh={() => void read()}
      onShow={(ref: CanvasObjectRef) => boardTarget(containerKey(props.container))?.show(ref)}
      memoryLine={memory ? t('board.status.memory', { date: format.date(memory.updatedAt) }) : null}
      rules={rules}
      rightInset={rightInset}
      onRules={(next) => {
        setRules(next);
        keep(rulesKey(me, props.container), next.length ? next : null);
      }}
    />
  );
}
