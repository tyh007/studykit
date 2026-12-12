/**
 * The conversation beside the board (plan §4): "me and AI" when alone,
 * the group's chat in a shared project. Replaces the v0.5 AI aside.
 *
 *   - The AI speaks only when asked: @AI, a `/` skill, or "Ask AI".
 *     Its answer says what it looked at and which skill and memories it
 *     used; its suggestions are draft cards that change nothing until a
 *     person puts them on the board.
 *   - Any message can be marked as a decision, question or to-do,
 *     which puts a card on the board that links back here; or dragged
 *     onto the board as a quote card.
 *   - Cards can be brought in (dropped here, or ⌘↵ on the board) and
 *     are the AI's context; "discuss" on a card shows only its messages.
 */

import React from 'react';
import { asksAi, asksToTidy, memoriesShown, type AskContextCard } from '../../application/conversation/askAi';
import { markNotRelevant, readMemoryUse, recordMemoryUse, subscribeMemoryUse } from '../../application/memory/memoryUse';
import { nextArm, readSkillUse, recordSkillUse, subscribeSkillUse, type SkillArm } from '../../application/memory/skillUse';
import { isSeldomUsed } from '../../application/memory/skillEvolution';
import { answerStyleFor, myAnswerStyle, setCourseAnswerStyle, setMyAnswerStyle, subscribeAnswerStyle } from '../../application/study/answerStyle';
import { AnswerStyleChoice } from './AnswerStyle';
import { mayImproveByItself } from '../../domain/conversation';
import { notRelevantFeedback } from '../../application/memory/feedbackGate';
import { roleCan } from '../../application/sync/registry';
import { standingOf } from '../../domain/conversation';
import { runAiTask, WHOLE_BOARD, type AiTaskDeps } from '../../application/conversation/aiTask';
import { boardHistoryFor } from '../../application/board/boardHistory';
import { removeItems } from '../../application/board/boardUseCases';
import { relateExcerptToPoint } from '../../application/research/relateExcerpt';
import type { ResearchRepository } from '../../application/research/researchRepository';
import { itemIdFor } from '../../domain/board';
import type { AiSuggestion } from '../../domain/conversation';
import { AiActionsLine, AiSuggestions } from './AiActions';
import {
  dismissDraft,
  markMessage,
  placeDraft,
  postMessage,
  undoDraftOutcome,
  unmark,
  confirmMemory,
  rememberDraftForMe,
  saveDraftAsMySkill,
  settleSuggestion,
  type ConversationDeps,
  type InboxColumn,
} from '../../application/conversation/conversationUseCases';
import type { CanvasObjectRef } from '../../domain/canvas';
import type {
  ConversationMessage,
  DraftCard,
  DraftKind,
  DraftOutcome,
  MarkKind,
  MemoryItem,
  MessageMark,
  Skill,
} from '../../domain/conversation';
import { containerKey, type EntityContainer } from '../../domain/entityMeta';
import { skillChoices, type SkillChoice } from '../../domain/skills';
import { readText } from '../../domain/text';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import type { BoardState } from '../../repositories/board';
import { useI18n, type MessageKey, errorDetail } from '../../shared/i18n';
import { CloseIcon, Icon } from '../../components/ui/Icons';
import {
  boardTarget,
  MESSAGE_DRAG_TYPE,
  registerConversationTarget,
  setBoardSuggestions,
  type BoardSuggestionMark,
  type MessageDragData,
} from '../board/boardBridge';
import { DiscussionStatus } from './DiscussionStatus';
import { ConversationSettings } from './ConversationSettings';
import { readTidyMarker, readTidyNudgeSwitch, subscribeTidyNudgeSwitch, tidyNudge, tidyRequestTest, writeTidyMarker } from './tidyNudge';
import type { Clash, OpenDisagreement } from './status';
import { SkillMenu, skillName, TIDY_CHOICE, type SkillMenuChoice } from './SkillMenu';
import { markRead, useNotices } from './unread';
import { mentions } from './notifications';
import './conversation.css';

export type AiAvailability = 'checking' | 'available' | 'off';

export interface CardDescription {
  readonly label: string;
  readonly text: string;
}

export interface ConversationPanelProps {
  readonly deps: ConversationDeps;
  readonly container: EntityContainer;
  /** The container's records (shared with the board). */
  readonly state: BoardState | null;
  readonly failed?: string | null;
  /** What a card is called and says; null when it is gone. */
  readonly describe: (ref: CanvasObjectRef) => CardDescription | null;
  readonly router: ProviderRouter | null;
  readonly ai: AiAvailability;
  /** v0.6: the project's sources, excerpts and points, for the AI to look up and for confirming relations. */
  readonly research?: AiTaskDeps['research'];
  /** userId → name, for other members. */
  readonly names?: Readonly<Record<string, string>>;
  /** True when no one else is in the project: "me and AI". */
  readonly solo: boolean;
  readonly projectQuestion?: string;
  readonly onClose?: () => void;
  /** Open the board (when a card is shown while the board is not open). */
  readonly onOpenBoard?: () => void;
  /** W3: other members here now (from the real-time channel). */
  readonly people?: readonly { readonly userId: string; readonly displayName: string; readonly state: 'active' | 'idle' | 'gone' }[];
  /** W3: names of members typing in this conversation now. */
  readonly typing?: readonly string[];
  /** W3: the local user is typing (told to the others, throttled by the app). */
  readonly onTyping?: () => void;
  /** W3: the local user's role in the shared project; null when not shared. */
  readonly role?: string | null;
  /** v0.6 S5: this is a course: study skills, the answer style, course rules for the AI. */
  readonly course?: boolean;
  /** W5: the project's disagreements, for the status. */
  readonly disagreements?: readonly OpenDisagreement[];
  /** W5: raise a disagreement guessed from the conversation as a card. */
  readonly onRaiseClash?: (clash: Clash) => Promise<CanvasObjectRef>;
  /**
   * W7: the local user's own memory and skills (the personal container):
   * used in every project, never shared. `memoryOn` false leaves personal
   * memory out of what the AI is given.
   */
  readonly personal?: {
    readonly container: EntityContainer;
    readonly memories: readonly MemoryItem[];
    readonly skills: readonly Skill[];
    readonly memoryOn: boolean;
  };
  /** W7: open what the AI remembers (at one memory, if given). */
  readonly onOpenMemory?: (memoryId?: string) => void;
  /** Open the skills page. */
  readonly onOpenSkills?: () => void;
  /** W7: start a skill from this exchange (the question and its answer). */
  readonly onSaveSkill?: (from: { readonly question: string; readonly messageIds: readonly string[] }) => void;
  /** W7: open a message when asked to (e.g. from a memory's source). */
  readonly focusMessageId?: string | null;
}

const MARK_KINDS: readonly MarkKind[] = ['decision', 'question', 'todo'];
const MARK_ICON = { decision: 'check', question: 'question', todo: 'task' } as const satisfies Record<MarkKind, string>;

const DRAFT_COLUMN: Record<DraftKind, InboxColumn> = {
  decision: 'decision',
  question: 'question',
  todo: 'todo',
  idea: 'other',
  point: 'other',
  critique: 'other',
  excerpt: 'other',
  paragraph: 'other',
  disagreement: 'other',
  memory: 'other',
  skill: 'other',
};

const refKey = (ref: CanvasObjectRef): string => (ref.kind === 'knowledge' ? `${ref.objectKind}:${ref.id}` : `${ref.kind}:${ref.id}`);

function sameRef(a: CanvasObjectRef | null, b: CanvasObjectRef | null): boolean {
  return Boolean(a && b && refKey(a) === refKey(b));
}

export function ConversationPanel(props: ConversationPanelProps): React.ReactElement {
  const { t, format } = useI18n();
  const { deps, container, state } = props;
  /** v0.6: the board's history, shared with the board, so an AI task is one undo step. */
  const boardHistory = React.useMemo(() => boardHistoryFor(deps.repository, container), [deps.repository, container]);
  const key = containerKey(container);
  const me = deps.actor.userId;
  const names = props.names ?? {};
  const myName = names[me] ?? null;

  const [text, setText] = React.useState('');
  const [attached, setAttached] = React.useState<CanvasObjectRef[]>([]);
  const [skill, setSkill] = React.useState<SkillMenuChoice | null>(null);
  const [replyTo, setReplyTo] = React.useState<ConversationMessage | null>(null);
  const [filter, setFilter] = React.useState<CanvasObjectRef | null>(null);
  const [sending, setSending] = React.useState(false);
  const [thinking, setThinking] = React.useState(false);
  /** v0.6: which model call of an AI task is under way, and "stop". */
  const [round, setRound] = React.useState(0);
  const stopRef = React.useRef<AbortController | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [dropping, setDropping] = React.useState(false);
  /** Memory P0: "don't use memory this time", for the next question only. */
  const [withoutMemory, setWithoutMemory] = React.useState(false);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const listRef = React.useRef<HTMLOListElement>(null);

  const messages = React.useMemo(() => state?.messages ?? [], [state?.messages]);
  const byId = React.useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const marksByMessage = React.useMemo(() => {
    const map = new Map<string, MessageMark[]>();
    for (const m of state?.marks ?? []) map.set(m.messageId, [...(map.get(m.messageId) ?? []), m]);
    return map;
  }, [state?.marks]);
  const outcomes = React.useMemo(() => {
    const map = new Map<string, DraftOutcome>();
    for (const o of state?.draftOutcomes ?? []) map.set(`${o.messageId}:${o.draftId}`, o);
    return map;
  }, [state?.draftOutcomes]);
  // The AI's suggestions no one has answered yet are drawn on the board too.
  const waitingSuggestions = React.useMemo(
    () =>
      messages.flatMap((m) =>
        m.embeds.flatMap((e): BoardSuggestionMark[] => {
          if (e.type !== 'suggestion' || outcomes.has(`${m.id}:${e.suggestion.suggestionId}`)) return [];
          const x = e.suggestion;
          return x.op === 'remove'
            ? [{ messageId: m.id, suggestionId: x.suggestionId, op: 'remove', refs: x.refs }]
            : [{ messageId: m.id, suggestionId: x.suggestionId, op: 'relate', evidenceId: x.evidenceId, claimId: x.claimId, relation: x.relation }];
        }),
      ),
    [messages, outcomes],
  );
  React.useEffect(() => setBoardSuggestions(key, waitingSuggestions), [key, waitingSuggestions]);
  React.useEffect(() => () => setBoardSuggestions(key, []), [key]);
  const personal = props.personal;
  const skillUse = React.useSyncExternalStore(subscribeSkillUse, () => readSkillUse(me));
  const skills = React.useMemo(() => {
    const mine = personal?.skills ?? [];
    const mineIds = new Set(mine.map((x) => x.id));
    // A skill I shared appears once: as mine.
    const shared = (state?.skills ?? []).filter((x) => !(x.sharedFrom && mineIds.has(x.sharedFrom.skillId)));
    const at = Date.now();
    return skillChoices([...mine, ...shared], (x) => isSeldomUsed(x, skillUse[x.id], at), { course: Boolean(props.course) });
  }, [state?.skills, personal?.skills, skillUse, props.course]);
  // S5 (D1, D2): how the AI answers in a course.
  const teacher = props.role === 'owner';
  const myStyle = React.useSyncExternalStore(subscribeAnswerStyle, () => (props.course ? myAnswerStyle(me, container.id) : null));
  const answerStyle = answerStyleFor(state?.courseSetting ?? null, myStyle, teacher || !props.role);
  /** What the AI may rely on: the project's memory, and mine unless I turned it off. */
  const activeMemories = React.useMemo(
    () => [...(state?.memories ?? []), ...(personal?.memoryOn ? personal.memories : [])].filter((m) => m.status === 'active'),
    [state?.memories, personal?.memoryOn, personal?.memories],
  );
  const memoryById = React.useMemo(
    () => new Map([...(state?.memories ?? []), ...(personal?.memories ?? [])].map((m) => [m.id, m])),
    [state?.memories, personal?.memories],
  );
  const skillById = React.useMemo(() => new Map(skills.map((s) => [s.id, s])), [skills]);
  /** Memory P1: how memories were used on this device (ranking only; never synced). */
  const memoryUse = React.useSyncExternalStore(subscribeMemoryUse, () => readMemoryUse(me));
  const [notRelevant, setNotRelevant] = React.useState<ReadonlySet<string>>(new Set());
  const memoryChip = (id: string, key?: string): React.ReactElement => {
    const memory = memoryById.get(id);
    const label = memory ? readText(memory.content) : t('conversation.memory.gone');
    const short = label.length > 40 ? `${label.slice(0, 40)}…` : label;
    const organized = memory ? standingOf(memory) === 'organized' : false;
    const marked = notRelevant.has(key ?? id);
    return props.onOpenMemory && memory ? (
      <span key={key ?? id} className="conversation-memory">
        <button
          type="button"
          className="conversation-chip conversation-chip--memory"
          title={label}
          onClick={() => props.onOpenMemory?.(id)}
          data-testid="conversation-memory-ref"
        >
          {organized && <span className="conversation-chip__tag">{t('conversation.memory.organized')}</span>}
          {short}
        </button>
        {marked ? (
          <span className="conversation-memory__noted" role="status">
            {t('conversation.memory.notedNotRelevant')}
          </span>
        ) : (
          <button
            type="button"
            className="conversation-link conversation-memory__not"
            onClick={() => {
              markNotRelevant(me, id);
              setNotRelevant((prev) => new Set(prev).add(key ?? id));
              // Memory P2: on a memory the tidy-up made lately, this takes its change back.
              const mine = memory.layer === 'personal';
              const where = mine ? props.personal?.container : container;
              const may = mine || props.role == null || roleCan(props.role, 'memory.team.confirm');
              if (organized && where && may) void notRelevantFeedback(deps, where, id).catch(() => false);
            }}
            title={t('conversation.memory.notRelevantHint')}
            data-testid="conversation-memory-not-relevant"
          >
            {t('conversation.memory.notRelevant')}
          </button>
        )}
      </span>
    ) : (
      <span key={id} className="conversation-chip conversation-chip--memory is-gone">
        {short}
      </span>
    );
  };
  /** What the AI would be shown now: in a group, not my personal memories (D6). */
  const memoriesForAsk = React.useMemo(() => memoriesShown({ memories: activeMemories, group: !props.solo, memoryUse }), [activeMemories, props.solo, memoryUse]);

  const shown = React.useMemo(() => {
    if (!filter) return messages;
    // The messages a card was made from count as being about it.
    const resultRef = (r: MessageMark['result']): CanvasObjectRef | null => (r ? ('type' in r ? { kind: 'decision', id: r.id } : r) : null);
    const origins = new Set([
      ...(state?.marks ?? []).filter((mk) => sameRef(resultRef(mk.result), filter)).map((mk) => mk.messageId),
      ...(state?.draftOutcomes ?? []).filter((o) => sameRef(resultRef(o.result), filter)).map((o) => o.messageId),
    ]);
    return messages.filter(
      (m) =>
        origins.has(m.id) ||
        sameRef(m.about, filter) ||
        m.embeds.some((e) => e.type === 'card' && sameRef(e.ref, filter)) ||
        (m.replyTo !== null && sameRef(byId.get(m.replyTo)?.about ?? null, filter)),
    );
  }, [messages, filter, byId, state?.marks, state?.draftOutcomes]);

  // Read up to here while open (to-dos given to me included).
  const notices = useNotices(key, state, me, myName);
  React.useEffect(() => {
    const last = [messages.at(-1)?.createdAt ?? '', ...notices.map((n) => n.at)].sort().at(-1);
    if (last) markRead(key, last);
  }, [messages, notices, key]);

  // Keep the newest message in view.
  const count = shown.length;
  React.useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [count, thinking]);

  /** Scroll to a message and highlight it briefly. */
  const showMessage = React.useCallback((id: string): void => {
    setFilter(null);
    window.setTimeout(() => {
      const el = document.getElementById(`conversation-message-${id}`);
      el?.scrollIntoView?.({ block: 'center' });
      el?.classList.add('is-flash');
      window.setTimeout(() => el?.classList.remove('is-flash'), 1600);
      el?.focus({ preventScroll: true });
    }, 0);
  }, []);

  // W7: asked to open a message (a memory's source): once it has loaded.
  const shownFocus = React.useRef<string | null>(null);
  const focusId = props.focusMessageId ?? null;
  const focusLoaded = focusId ? byId.has(focusId) : false;
  React.useEffect(() => {
    if (!focusId || !focusLoaded || shownFocus.current === focusId) return;
    shownFocus.current = focusId;
    showMessage(focusId);
  }, [focusId, focusLoaded, showMessage]);

  // The board can hand us cards and ask us to show a card's messages.
  React.useEffect(
    () =>
      registerConversationTarget(key, {
        showMessage,
        attach: (refs) => {
          setAttached((prev) => [...prev, ...refs.filter((r) => !prev.some((p) => sameRef(p, r)))]);
          window.setTimeout(() => inputRef.current?.focus(), 0);
        },
        discuss: (ref) => {
          setFilter(ref);
          setAttached((prev) => (prev.some((p) => sameRef(p, ref)) ? prev : [...prev, ref]));
          window.setTimeout(() => inputRef.current?.focus(), 0);
        },
      }),
    [key, showMessage],
  );

  const nameOf = (message: ConversationMessage): string => {
    if (message.ai?.agent) return t('conversation.author.agent', { agent: message.ai.agent });
    if (message.createdBy.kind === 'ai') return t('conversation.author.ai');
    if (message.createdBy.userId === me) return t('conversation.author.you');
    return names[message.createdBy.userId] ?? t('conversation.author.member');
  };
  const personName = (userId: string): string =>
    userId === me ? t('conversation.author.you') : names[userId] ?? t('conversation.author.member');
  const cardLabel = (ref: CanvasObjectRef): string => props.describe(ref)?.label ?? t('conversation.card.gone');

  const showCard = (ref: CanvasObjectRef): void => {
    // Something may be open over the board (a reader, the details): back to the board first.
    props.onOpenBoard?.();
    const target = boardTarget(key);
    if (target) {
      // A card made a moment ago reaches the board with its next update.
      if (!target.show(ref)) window.setTimeout(() => boardTarget(key)?.show(ref), 150);
      return;
    }
    // The board registers once it is open; try again then.
    window.setTimeout(() => boardTarget(key)?.show(ref), 300);
  };

  /** Light up cards the AI changed (and bring them into view), with a line saying which step. */
  const highlightCards = (refs: readonly CanvasObjectRef[], caption?: string, openBoard = true): void => {
    // Right after a task the board stays as it is; "Show" and "Replay" go back to it.
    if (openBoard) props.onOpenBoard?.();
    const target = boardTarget(key);
    // Cards made a moment ago reach the board with its next update.
    if (target?.highlight(refs, caption ?? null)) return;
    window.setTimeout(() => boardTarget(key)?.highlight(refs, caption ?? null), target ? 150 : 300);
  };

  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    try {
      await work();
      return true;
    } catch (e) {
      setError(t('conversation.actionFailed', { message: errorDetail(e) }));
      return false;
    }
  };

  const contextCards = (refs: readonly CanvasObjectRef[]): AskContextCard[] =>
    refs.flatMap((ref) => {
      const d = props.describe(ref);
      return d ? [{ kind: 'card' as const, id: ref.id, label: d.label, text: d.text }] : [];
    });

  const ask = async (
    question: ConversationMessage,
    chosen: SkillChoice | null,
    tidy: boolean,
    refs: readonly CanvasObjectRef[],
    skipMemory = false,
  ): Promise<void> => {
    if (!props.router || props.ai === 'off') return;
    const fromBoard = refs.length === 0 && !tidy;
    const cards = contextCards(fromBoard ? (boardTarget(key)?.visible() ?? []).slice(0, 12) : refs);
    const history = messages.filter((m) => m.createdAt <= question.createdAt && m.id !== question.id);
    // Memory P3: a skill with an addition being tried uses it every other time.
    const chosenId = chosen?.id;
    const stored = chosenId ? personal?.skills.find((x) => x.id === chosenId) ?? null : null;
    let arm: SkillArm = 'current';
    if (stored?.challenger && stored.challenger.fromVersion === stored.version && mayImproveByItself(stored)) {
      arm = nextArm(readSkillUse(me)[stored.id] ?? [], stored.challenger.startedAt);
      if (arm === 'trying') chosen = { ...chosen!, instructions: readText(stored.challenger.instructions) };
    }
    setThinking(true);
    setRound(0);
    const stop = new AbortController();
    stopRef.current = stop;
    try {
      const answer = await runAiTask(
        { conversation: deps, board: deps, history: boardHistory, router: props.router, describe: props.describe, research: props.research ?? null },
        container,
        {
        question,
        history,
        cards,
        cardsFromBoard: fromBoard && cards.length > 0,
        skill: chosen,
        tidy,
        memories: activeMemories,
        group: !props.solo,
        withoutMemory: skipMemory,
        memoryUse,
        ...(props.course ? { course: true, answerStyle: answerStyle.style } : {}),
        ...(container.kind === 'project' ? { projectId: container.id } : {}),
        names,
        ...(props.projectQuestion ? { projectQuestion: props.projectQuestion } : {}),
        },
        { signal: stop.signal, onRound: setRound },
      );
      if (answer.ai) recordMemoryUse(me, answer.ai.memoryIds, answer.ai.citedMemoryIds ?? []);
      if (answer.ai?.actions?.refs.length) highlightCards(answer.ai.actions.refs, undefined, false);
      if (chosen && !chosen.id.startsWith('builtin:') && answer.ai?.status === 'complete') {
        recordSkillUse(me, chosen.id, {
          at: Date.now(),
          arm,
          conversation: container.id,
          words: readText(question.body),
          messageId: question.id,
          ...(container.kind === 'project' ? { projectId: container.id } : {}),
        });
      }
    } finally {
      stopRef.current = null;
      setThinking(false);
    }
  };

  /** v0.6 two-tier rules: a person confirms what the AI only suggested. */
  const confirmSuggestion = (message: ConversationMessage, s: AiSuggestion): void => {
    void run(async () => {
      if (s.op === 'remove') {
        const step = boardHistory.begin(deps, container);
        try {
          await removeItems(step.deps, container, s.refs.map((ref) => itemIdFor(container, ref)));
        } finally {
          step.end();
        }
      } else {
        if (!props.research) throw new Error(t('conversation.suggest.cannot'));
        await relateExcerptToPoint(props.research.repository, {
          projectId: props.research.projectId,
          evidenceId: s.evidenceId,
          claimId: s.claimId,
          relation: s.relation,
        });
      }
      await settleSuggestion(deps, container, { messageId: message.id, suggestionId: s.suggestionId, outcome: 'placed' });
    });
  };

  // Plan §4.1: a long stretch of talk that has gone quiet offers "tidy onto the board", once.
  const tidyName = t('conversation.skill.tidy.name');
  const [tidyOn, setTidyOn] = React.useState(readTidyNudgeSwitch);
  React.useEffect(() => subscribeTidyNudgeSwitch(() => setTidyOn(readTidyNudgeSwitch())), []);
  const [tidyMarker, setTidyMarker] = React.useState(() => readTidyMarker(container));
  React.useEffect(() => setTidyMarker(readTidyMarker(container)), [container]);
  const canTidy = tidyOn && props.ai === 'available' && Boolean(props.router);
  const nudge = React.useMemo(
    () => (canTidy ? tidyNudge(messages, tidyMarker, tidyRequestTest(tidyName)) : null),
    [canTidy, messages, tidyMarker, tidyName],
  );
  const [clock, setClock] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!nudge || nudge.at <= clock) return undefined;
    const timer = window.setTimeout(() => setClock(Date.now()), Math.min(nudge.at - clock + 50, 2 ** 31 - 1));
    return () => window.clearTimeout(timer);
  }, [nudge, clock]);
  const showNudge = nudge !== null && nudge.at <= clock && !thinking && !sending;
  const settleNudge = (upTo: string): void => {
    writeTidyMarker(container, upTo);
    setTidyMarker(upTo);
  };
  const tidyNow = (upTo: string): void => {
    settleNudge(upTo);
    void run(async () => {
      const message = await postMessage(deps, container, { body: tidyName, replyTo: null, about: null, embeds: [], skillId: null });
      await ask(message, null, true, []);
    });
  };

  const send = async (forceAsk: boolean): Promise<void> => {
    const body = text.trim();
    if ((!body && !skill) || sending) return;
    const tidy = skill === TIDY_CHOICE || asksToTidy(body);
    const chosen = skill && skill !== TIDY_CHOICE ? skill : null;
    const asking = forceAsk || tidy || Boolean(chosen) || asksAi(body);
    const refs = attached;
    const skipMemory = withoutMemory;
    setSending(true);
    setError(null);
    try {
      const message = await postMessage(deps, container, {
        body: body || skillName(t, skill!),
        replyTo: replyTo?.id ?? null,
        about: filter,
        embeds: refs.map((ref) => ({ type: 'card', ref, label: cardLabel(ref) })),
        skillId: chosen?.id ?? null,
      });
      setText('');
      setAttached(filter ? [filter] : []);
      setSkill(null);
      setReplyTo(null);
      setSending(false);
      if (asking) {
        setWithoutMemory(false);
        await ask(message, chosen, tidy, refs, skipMemory);
      }
    } catch (e) {
      setError(t('conversation.sendFailed', { message: errorDetail(e) }));
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const retry = (answer: ConversationMessage): void => {
    const question = answer.ai ? byId.get(answer.ai.answers) : undefined;
    if (!question) return;
    const chosen = answer.ai?.skillId ? skillById.get(answer.ai.skillId) ?? null : null;
    const refs = question.embeds.flatMap((e) => (e.type === 'card' ? [e.ref] : []));
    void run(() => ask(question, chosen, asksToTidy(readText(question.body)), refs));
  };

  const inbox = (column: InboxColumn) => ({ inbox: column, name: t('conversation.inbox') });

  const mark = (message: ConversationMessage, kind: MarkKind): void => {
    const selection = window.getSelection()?.toString().trim() ?? '';
    const inside = selection && readText(message.body).includes(selection) ? selection : null;
    void run(async () => {
      const result = await markMessage(deps, container, { messageId: message.id, kind, excerpt: inside, at: inbox(kind) });
      showCard(result.card);
    });
  };

  const place = (message: ConversationMessage, draft: DraftCard): void => {
    void run(async () => {
      const result = await placeDraft(deps, container, { messageId: message.id, draftId: draft.draftId, at: inbox(DRAFT_COLUMN[draft.kind]) });
      // "Remember" is the person confirming it.
      if (result.memory) await confirmMemory(deps, container, result.memory.id);
      if (result.card) showCard(result.card);
    });
  };

  const rememberForMe = (message: ConversationMessage, draft: DraftCard): void => {
    if (!personal) return;
    void run(async () => {
      await rememberDraftForMe(deps, container, personal.container, { messageId: message.id, draftId: draft.draftId });
    });
  };

  const saveAsMySkill = (message: ConversationMessage, draft: DraftCard): void => {
    if (!personal) return;
    void run(async () => {
      await saveDraftAsMySkill(deps, container, personal.container, { messageId: message.id, draftId: draft.draftId });
    });
  };

  const placeAll = (message: ConversationMessage, drafts: readonly DraftCard[]): void => {
    void run(async () => {
      for (const draft of drafts) {
        if (draft.kind === 'memory' || draft.kind === 'skill') continue;
        await placeDraft(deps, container, { messageId: message.id, draftId: draft.draftId, at: inbox(DRAFT_COLUMN[draft.kind]) });
      }
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(e.metaKey || e.ctrlKey);
    } else if (e.key === 'Escape' && replyTo) {
      e.preventDefault();
      setReplyTo(null);
    } else if (e.key === 'Backspace' && text === '' && skill) {
      setSkill(null);
    }
  };

  const slash = /^\/(\S*)$/.exec(text);
  const solo = props.solo;
  const asking = Boolean(skill) || asksAi(text);

  return (
    <section
      className={`conversation${dropping ? ' is-dropping' : ''}`}
      aria-label={t(solo ? 'conversation.titleSolo' : 'conversation.title')}
      data-testid="conversation"
      data-conversation-drop=""
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-studykit-card')) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        const raw = e.dataTransfer.getData('application/x-studykit-card');
        if (!raw) return;
        e.preventDefault();
        try {
          const refs = JSON.parse(raw) as CanvasObjectRef[];
          setAttached((prev) => [...prev, ...refs.filter((r) => !prev.some((p) => sameRef(p, r)))]);
        } catch {
          /* not a card */
        }
      }}
    >
      <header className="conversation__header">
        <h2 className="conversation__title">{t(solo ? 'conversation.titleSolo' : 'conversation.title')}</h2>
        {!solo && props.people && props.people.length > 0 && (
          <ul className="conversation__people" aria-label={t('conversation.people', { names: props.people.map((p) => p.displayName).join(t('conversation.listSeparator')) })} data-testid="conversation-people">
            {props.people.map((p) => (
              <li
                key={p.userId}
                className={`conversation__person${p.state === 'idle' ? ' is-idle' : ''}`}
                title={p.state === 'idle' ? t('conversation.person.idle', { name: p.displayName }) : p.displayName}
                aria-hidden="true"
              >
                {Array.from(p.displayName.trim())[0]?.toUpperCase() ?? '?'}
              </li>
            ))}
          </ul>
        )}
        {state && (
          <ConversationSettings
            deps={deps}
            container={container}
            group={!solo}
            driftReminder={state.conversation?.driftReminder === true}
            canJudge={props.ai === 'available' && Boolean(props.router)}
          />
        )}
        {props.onClose && (
          <button type="button" className="conversation__icon" onClick={props.onClose} aria-label={t('conversation.close')} data-testid="conversation-close">
            <CloseIcon size="sm" />
          </button>
        )}
      </header>

      {state && (
        <DiscussionStatus
          deps={deps}
          container={container}
          state={state}
          names={names}
          projectQuestion={props.projectQuestion ?? ''}
          onShowMessage={showMessage}
          onShowCard={showCard}
          group={!solo}
          role={props.role ?? null}
          {...(props.disagreements ? { disagreements: props.disagreements } : {})}
          {...(props.onRaiseClash ? { onRaiseClash: props.onRaiseClash } : {})}
          router={props.router}
          aiAvailable={props.ai === 'available'}
        />
      )}

      {filter && (
        <div className="conversation__filter" data-testid="conversation-filter">
          <span>{t('conversation.filter', { card: cardLabel(filter) })}</span>
          <button type="button" onClick={() => setFilter(null)} data-testid="conversation-filter-clear">
            {t('conversation.filter.clear')}
          </button>
        </div>
      )}

      {props.failed ? (
        <p className="conversation__problem" role="alert">
          {t('conversation.failed', { message: errorDetail(props.failed) })}
        </p>
      ) : !state ? (
        <p className="conversation__empty" role="status">
          {t('conversation.loading')}
        </p>
      ) : (
        <ol className="conversation__list" ref={listRef} role="log" aria-live="polite" data-testid="conversation-list">
          {shown.length === 0 && (
            <li className="conversation__empty" data-testid="conversation-empty">
              {t(props.solo ? 'conversation.emptySolo' : 'conversation.empty')}
            </li>
          )}
          {shown.map((message) => {
            const isAi = message.createdBy.kind === 'ai';
            const replied = message.replyTo ? byId.get(message.replyTo) : undefined;
            const drafts = message.embeds.flatMap((e) => (e.type === 'draft' ? [e.draft] : []));
            const openDrafts = drafts.filter((d) => !outcomes.has(`${message.id}:${d.draftId}`) && d.kind !== 'memory' && d.kind !== 'skill');
            const marks = marksByMessage.get(message.id) ?? [];
            const usedSkill = message.ai?.skillId ? skillById.get(message.ai.skillId) : message.skillId ? skillById.get(message.skillId) : undefined;
            return (
              <li
                key={message.id}
                id={`conversation-message-${message.id}`}
                tabIndex={-1}
                className={`conversation-message${isAi ? ' is-ai' : ''}${message.createdBy.userId === me && !isAi ? ' is-mine' : ''}${message.ai?.status === 'failed' ? ' is-failed' : ''}${!isAi && message.createdBy.userId !== me && myName && mentions(message, myName) ? ' is-mention' : ''}`}
                data-testid="conversation-message"
                draggable
                title={t('conversation.drag')}
                onDragStart={(e) => {
                  const selection = window.getSelection()?.toString().trim() ?? '';
                  const data: MessageDragData = { messageId: message.id, excerpt: selection && readText(message.body).includes(selection) ? selection : null };
                  e.dataTransfer.setData(MESSAGE_DRAG_TYPE, JSON.stringify(data));
                  e.dataTransfer.setData('text/plain', data.excerpt ?? readText(message.body));
                  e.dataTransfer.effectAllowed = 'copy';
                }}
              >
                <div className="conversation-message__meta">
                  <span className="conversation-message__author">
                    {message.ai?.agent
                      ? solo
                        ? t('conversation.author.agent', { agent: message.ai.agent })
                        : t('conversation.author.agentFor', { agent: message.ai.agent, name: personName(message.createdBy.userId) })
                      : isAi && !solo
                        ? t('conversation.author.aiFor', { name: personName(message.createdBy.userId) })
                        : nameOf(message)}
                  </span>
                  <time dateTime={message.createdAt} title={format.dateTime(message.createdAt)}>
                    {format.relative(message.createdAt)}
                  </time>
                </div>
                {replied && !isAi && (
                  <button type="button" className="conversation-message__reply-to" onClick={() => document.getElementById(`conversation-message-${replied.id}`)?.scrollIntoView({ block: 'center' })}>
                    {t('conversation.replyTo', { name: nameOf(replied) })}: {readText(replied.body).slice(0, 80)}
                  </button>
                )}
                {message.about && !filter && (
                  <button type="button" className="conversation-chip conversation-chip--about" onClick={() => showCard(message.about!)}>
                    {t('conversation.about', { card: cardLabel(message.about) })}
                  </button>
                )}
                {isAi && message.ai && !message.ai.agent && (
                  <div className="conversation-message__context" data-testid="conversation-context">
                    {t('conversation.context', {
                      items: [
                        ...message.ai.context
                          .filter((c) => c.kind !== 'message')
                          .map((c) => (c.kind === 'board' && c.id === WHOLE_BOARD ? t('conversation.context.wholeBoard', { count: Number(c.label) || 0 }) : c.label)),
                        ...(message.ai.context.some((c) => c.kind === 'board' && c.id !== WHOLE_BOARD) ? [t('conversation.context.board')] : []),
                        t('conversation.context.messages', { count: Number(message.ai.context.find((c) => c.kind === 'message')?.label ?? 1) }),
                      ].join(' · '),
                    })}
                    {usedSkill && (
                      <span className="conversation-message__skill" data-testid="conversation-used-skill">
                        {t('conversation.usedSkill', { name: skillName(t, usedSkill) })}
                      </span>
                    )}
                    {(() => {
                      // Memory P0: what the AI says it relied on, apart from everything it was shown.
                      const cited = message.ai.citedMemoryIds ?? [];
                      const alsoShown = message.ai.memoryIds.filter((id) => !cited.includes(id));
                      return (
                        <>
                          {cited.length > 0 && (
                            <span className="conversation-message__memories" data-testid="conversation-used-memory">
                              {t('conversation.usedMemory', { count: cited.length })}
                              {cited.map((id) => memoryChip(id, `${message.id}:${id}`))}
                            </span>
                          )}
                          {alsoShown.length > 0 && (
                            <details className="conversation-message__memories conversation-message__memories--shown" data-testid="conversation-shown-memory">
                              <summary>{t('conversation.shownMemory', { count: alsoShown.length })}</summary>
                              {alsoShown.map((id) => memoryChip(id, `${message.id}:${id}`))}
                            </details>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
                {!isAi && usedSkill && (
                  <span className="conversation-chip conversation-chip--skill">{t('conversation.skill.chosen', { name: skillName(t, usedSkill) })}</span>
                )}
                <p className="conversation-message__body">
                  {message.ai?.status === 'failed' ? `${t('conversation.failedAnswer')} ${readText(message.body)}` : readText(message.body)}
                </p>
                {message.ai?.status === 'failed' && (
                  <button type="button" className="conversation-link" onClick={() => retry(message)} disabled={thinking}>
                    {t('conversation.retry')}
                  </button>
                )}
                {message.embeds.some((e) => e.type === 'card' || e.type === 'quote') && (
                  <div className="conversation-message__embeds">
                    {message.embeds.map((embed, i) =>
                      embed.type === 'card' ? (
                        <button key={i} type="button" className="conversation-chip" onClick={() => showCard(embed.ref)} data-testid="conversation-card-ref">
                          {props.describe(embed.ref)?.label ?? embed.label}
                        </button>
                      ) : embed.type === 'quote' ? (
                        <blockquote key={i} className="conversation-message__quote">
                          {embed.quote}
                        </blockquote>
                      ) : null,
                    )}
                  </div>
                )}
                {isAi && message.ai?.withoutTools && (
                  <p className="conversation-ai-actions__meta" data-testid="conversation-ai-without-tools">
                    {t('conversation.ai.withoutTools')}
                  </p>
                )}
                {isAi && message.ai?.actions && (
                  <AiActionsLine message={message} history={boardHistory} deps={deps} onShow={highlightCards} onError={(m) => setError(t('conversation.actionFailed', { message: m }))} />
                )}
                <AiSuggestions
                  message={message}
                  outcomes={outcomes}
                  nameOf={personName}
                  canConfirm={(x) => x.op === 'remove' || Boolean(props.research)}
                  onConfirm={(x) => confirmSuggestion(message, x)}
                  onDismiss={(x) => void run(() => settleSuggestion(deps, container, { messageId: message.id, suggestionId: x.suggestionId, outcome: 'dismissed' }))}
                />
                {drafts.length > 0 && (
                  <ul className="conversation-drafts" aria-label={t('conversation.draft.label')}>
                    {drafts.map((draft) => {
                      const outcome = outcomes.get(`${message.id}:${draft.draftId}`);
                      const memory = draft.kind === 'memory';
                      const skill = draft.kind === 'skill';
                      return (
                        <li key={draft.draftId} className={`conversation-draft conversation-draft--${draft.kind}${outcome ? ` is-${outcome.outcome}` : ''}`} data-testid="conversation-draft">
                          <span className="conversation-draft__kind">{t(`conversation.draft.kind.${draft.kind}` as MessageKey)}</span>
                          {skill && draft.name && <p className="conversation-draft__name" data-testid="conversation-draft-skill-name">{draft.name}</p>}
                          <p className="conversation-draft__text">{draft.text}</p>
                          <p className="conversation-draft__meta">
                            {t('conversation.draft.from', { count: draft.sourceMessageIds.length })}
                            {draft.owner ? ` · ${t('conversation.draft.owner', { name: draft.owner })}` : ''}
                          </p>
                          {outcome ? (
                            <p className="conversation-draft__done">
                              <span>
                                {t(
                                  outcome.outcome === 'dismissed'
                                    ? 'conversation.draft.dismissed'
                                    : memory
                                      ? 'conversation.draft.remembered'
                                      : skill
                                        ? 'conversation.draft.skillSaved'
                                        : 'conversation.draft.placed',
                                )}
                              </span>
                              {outcome.result && (
                                <button type="button" className="conversation-link" onClick={() => showCard('type' in outcome.result! ? { kind: 'decision', id: outcome.result.id } : outcome.result!)}>
                                  {t('conversation.marked.show')}
                                </button>
                              )}
                              {outcome.createdBy.userId === me && (
                                <button type="button" className="conversation-link" onClick={() => void run(() => undoDraftOutcome(deps, container, outcome.id))} data-testid="conversation-draft-undo">
                                  {t('conversation.draft.undo')}
                                </button>
                              )}
                            </p>
                          ) : (
                            <div className="conversation-draft__actions">
                              {skill ? (
                                personal && (
                                  <button type="button" className="conversation-button conversation-button--primary" onClick={() => saveAsMySkill(message, draft)} data-testid="conversation-draft-save-skill">
                                    {t('conversation.draft.saveSkill')}
                                  </button>
                                )
                              ) : (
                              <button type="button" className="conversation-button conversation-button--primary" onClick={() => place(message, draft)} data-testid="conversation-draft-place">
                                {t(memory ? (personal ? 'conversation.draft.rememberProject' : 'conversation.draft.remember') : 'conversation.draft.place')}
                              </button>
                              )}
                              {memory && personal && (
                                <button type="button" className="conversation-button" onClick={() => rememberForMe(message, draft)} data-testid="conversation-draft-remember-mine">
                                  {t('conversation.draft.rememberMine')}
                                </button>
                              )}
                              <button type="button" className="conversation-button" onClick={() => void run(() => dismissDraft(deps, container, { messageId: message.id, draftId: draft.draftId }))} data-testid="conversation-draft-dismiss">
                                {t('conversation.draft.dismiss')}
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                    {openDrafts.length > 1 && (
                      <li>
                        <button type="button" className="conversation-link" onClick={() => placeAll(message, openDrafts)} data-testid="conversation-draft-place-all">
                          {t('conversation.draft.placeAll')}
                        </button>
                      </li>
                    )}
                  </ul>
                )}
                {marks.map((m) => (
                  <p key={m.id} className={`conversation-message__mark conversation-message__mark--${m.kind}`} data-testid="conversation-mark">
                    <Icon name={MARK_ICON[m.kind]} size="sm" />
                    {t(`conversation.marked.${m.kind}` as MessageKey, { name: personName(m.createdBy.userId) })}
                    {m.result && (
                      <button type="button" className="conversation-link" onClick={() => showCard('type' in m.result! ? { kind: 'decision', id: m.result.id } : m.result!)}>
                        {t('conversation.marked.show')}
                      </button>
                    )}
                    {m.createdBy.userId === me && (
                      <button type="button" className="conversation-link" onClick={() => void run(() => unmark(deps, container, m.id))} data-testid="conversation-mark-undo">
                        {t('conversation.marked.undo')}
                      </button>
                    )}
                  </p>
                ))}
                {message.ai?.status !== 'failed' && (
                  <div className="conversation-message__tools" role="group" aria-label={t('conversation.tools')}>
                    {MARK_KINDS.map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        className={`conversation-tool conversation-tool--${kind}`}
                        aria-label={t('conversation.mark.as', { kind: t(`conversation.mark.${kind}` as MessageKey) })}
                        title={t('conversation.mark.as', { kind: t(`conversation.mark.${kind}` as MessageKey) })}
                        onClick={() => mark(message, kind)}
                        data-testid={`conversation-mark-${kind}`}
                      >
                        <Icon name={MARK_ICON[kind]} size="sm" />
                        {t(`conversation.mark.${kind}` as MessageKey)}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="conversation-tool"
                      onClick={() => {
                        setReplyTo(message);
                        inputRef.current?.focus();
                      }}
                      data-testid="conversation-reply"
                    >
                      {t('conversation.reply')}
                    </button>
                    {isAi && message.ai && props.onSaveSkill && byId.get(message.ai.answers) && (
                      <button
                        type="button"
                        className="conversation-tool"
                        onClick={() => {
                          const question = byId.get(message.ai!.answers)!;
                          props.onSaveSkill?.({ question: readText(question.body), messageIds: [question.id, message.id] });
                        }}
                        data-testid="conversation-save-skill"
                      >
                        {t('conversation.saveSkill')}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
          {thinking && (
            <li className="conversation-message is-ai is-thinking" role="status" data-testid="conversation-thinking">
              <span>{round > 1 ? t('conversation.ai.working', { n: round }) : t('conversation.thinking')}</span>
              {stopRef.current && (
                <button type="button" className="conversation-link" onClick={() => stopRef.current?.abort()} data-testid="conversation-ai-stop">
                  {t('conversation.ai.stop')}
                </button>
              )}
            </li>
          )}
        </ol>
      )}

      {showNudge && nudge && (
        <p className="conversation__nudge" data-testid="conversation-tidy-nudge">
          <button type="button" className="conversation-link" onClick={() => tidyNow(nudge.upTo)} data-testid="conversation-tidy-now">
            {t('conversation.tidyNudge.tidy')}
          </button>
          <button
            type="button"
            className="conversation__icon"
            onClick={() => settleNudge(nudge.upTo)}
            aria-label={t('conversation.tidyNudge.dismiss')}
            title={t('conversation.tidyNudge.dismiss')}
            data-testid="conversation-tidy-dismiss"
          >
            <CloseIcon size="sm" />
          </button>
        </p>
      )}

      {error && (
        <p className="conversation__problem" role="alert">
          {error}
        </p>
      )}

      <form
        className="conversation__composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(false);
        }}
      >
        {replyTo && (
          <p className="conversation__replying">
            {t('conversation.replying', { name: nameOf(replyTo) })}
            <button type="button" className="conversation__icon" onClick={() => setReplyTo(null)} aria-label={t('conversation.cancelReply')}>
              <CloseIcon size="sm" />
            </button>
          </p>
        )}
        {(attached.length > 0 || skill) && (
          <div className="conversation__attached">
            {skill && (
              <span className="conversation-chip conversation-chip--skill" data-testid="conversation-skill-chip">
                {t('conversation.skill.chosen', { name: skillName(t, skill) })}
                <button type="button" onClick={() => setSkill(null)} aria-label={t('conversation.skill.remove', { name: skillName(t, skill) })}>
                  <CloseIcon size="sm" />
                </button>
              </span>
            )}
            {attached.map((ref) => (
              <span key={refKey(ref)} className="conversation-chip" data-testid="conversation-attached">
                {cardLabel(ref)}
                <button type="button" onClick={() => setAttached((prev) => prev.filter((p) => !sameRef(p, ref)))} aria-label={t('conversation.attach.remove', { card: cardLabel(ref) })}>
                  <CloseIcon size="sm" />
                </button>
              </span>
            ))}
          </div>
        )}
        {slash && (
          <SkillMenu
            query={slash[1] ?? ''}
            skills={skills}
            onPick={(choice) => {
              setSkill(choice);
              setText('');
              inputRef.current?.focus();
            }}
            onClose={() => setText('')}
            inputRef={inputRef}
            {...(props.onOpenSkills
              ? {
                  onManage: () => {
                    setText('');
                    props.onOpenSkills?.();
                  },
                }
              : {})}
          />
        )}
        <label className="sk-visually-hidden" htmlFor="conversation-input">
          {t('conversation.input.label')}
        </label>
        <textarea
          id="conversation-input"
          ref={inputRef}
          className="conversation__input"
          rows={2}
          value={text}
          placeholder={t('conversation.input.placeholder')}
          onChange={(e) => {
            setText(e.target.value);
            if (!solo && e.target.value.trim()) props.onTyping?.();
          }}
          onKeyDown={onKeyDown}
          aria-autocomplete={slash ? 'list' : undefined}
          aria-controls={slash ? 'conversation-skill-menu' : undefined}
          aria-expanded={slash ? true : undefined}
          data-testid="conversation-input"
        />
        {!solo && props.typing && props.typing.length > 0 && (
          <p className="conversation__typing" role="status" data-testid="conversation-typing">
            {t('conversation.typing', { names: props.typing.join(t('conversation.listSeparator')), count: props.typing.length })}
          </p>
        )}
        {asking && !solo && props.ai !== 'off' && <p className="conversation__notice">{t('conversation.aiNotice')}</p>}
        {props.ai === 'off' && asking && <p className="conversation__notice">{t('conversation.aiOff')}</p>}
        {props.ai === 'available' && asking && props.router && !props.router.supportsTools?.() && (
          <p className="conversation__notice" data-testid="conversation-no-tools">{t('conversation.ai.noTools')}</p>
        )}
        {props.course && props.ai !== 'off' && (
          <AnswerStyleChoice
            style={answerStyle.style}
            fixed={answerStyle.fixed}
            onChange={(next) => setMyAnswerStyle(me, container.id, next)}
            {...(teacher
              ? {
                  course: {
                    setting: state?.courseSetting ?? null,
                    onSave: async (input) => {
                      await setCourseAnswerStyle(deps, container, input);
                    },
                  },
                }
              : {})}
          />
        )}
        <div className="conversation__send">
          {memoriesForAsk.length > 0 && props.ai !== 'off' && (
            <button
              type="button"
              className={`conversation-button conversation-button--toggle${withoutMemory ? ' is-on' : ''}`}
              aria-pressed={withoutMemory}
              onClick={() => setWithoutMemory((v) => !v)}
              title={t('conversation.withoutMemory.hint')}
              data-testid="conversation-without-memory"
            >
              {t('conversation.withoutMemory')}
            </button>
          )}
          <button
            type="button"
            className="conversation-button"
            onClick={() => void send(true)}
            disabled={sending || thinking || props.ai === 'off' || (!text.trim() && !skill)}
            data-testid="conversation-ask"
            aria-keyshortcuts="Meta+Enter Control+Enter"
          >
            {t('conversation.askAi')}
          </button>
          <button type="submit" className="conversation-button conversation-button--primary" disabled={sending || (!text.trim() && !skill)} data-testid="conversation-send">
            {t('conversation.send')}
          </button>
        </div>
      </form>
    </section>
  );
}
