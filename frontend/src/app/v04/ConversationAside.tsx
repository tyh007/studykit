/**
 * The project’s conversation beside the board
 * (plan §4, W2), replacing the v0.5 AI aside where the board is on.
 * Loaded on first open, like the board.
 *
 * The app side: it gives the panel the shared records (the same
 * repository as the board), names for the cards it mentions, and the
 * AI provider. The panel itself never reads research storage.
 */

import React from 'react';
import type { CanvasObjectRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { ConversationPanel, type AiAvailability, type CardDescription } from '../../features/conversation/ConversationPanel';
import { useBoardState } from '../../features/board/useBoardState';
import { useResearchDeps } from '../../features/research/researchContext';
import { useCurrentUserId } from '../../lib/auth';
import { useT } from '../../shared/i18n';
import { useBoardResearchContent } from './boardResearchContent';
import { useBoardRepository } from './boardWiring';
import { usePersonalShelf } from './personalShelf';
import { conversationIdFor } from '../../domain/conversation';
import { sendTyping, useProjectRoom } from './realtime';
import { hideUnrevealed } from '../../application/board/aloneZones';
import { raiseFromClash } from '../../application/board/disagreementCards';
import type { Clash } from '../../features/conversation/status';

export interface ConversationAsideProps {
  readonly projectId: string;
  readonly projectQuestion?: string;
  readonly names?: Readonly<Record<string, string>>;
  readonly hasMembers: boolean;
  /** The local user's role in the shared project (W3); null when not shared. */
  readonly role?: string | null;
  readonly onClose: () => void;
  readonly onOpenBoard: () => void;
  /** W7: what the AI remembers, at one memory if given. */
  readonly onOpenMemory?: (memoryId?: string) => void;
  /** W7: start a skill from a question and its answer. */
  readonly onSaveSkill?: (from: { readonly question: string; readonly messageIds: readonly string[] }) => void;
  /** W7: a message to open once loaded. */
  readonly focusMessageId?: string | null;
}

function useAiAvailability(): { router: ReturnType<typeof useResearchDeps>['providerRouter']; ai: AiAvailability } {
  const { providerRouter } = useResearchDeps();
  const [ai, setAi] = React.useState<AiAvailability>(providerRouter ? 'checking' : 'off');
  React.useEffect(() => {
    let live = true;
    if (!providerRouter) {
      setAi('off');
      return;
    }
    providerRouter
      .probe()
      .then((p) => live && setAi(p.aiAvailable ? 'available' : 'off'))
      .catch(() => live && setAi('off'));
    return () => {
      live = false;
    };
  }, [providerRouter]);
  return { router: providerRouter, ai };
}

export default function ConversationAside(props: ConversationAsideProps): React.ReactElement {
  const t = useT();
  const repository = useBoardRepository();
  const userId = useCurrentUserId();
  const container = React.useMemo(() => projectContainer(null, props.projectId), [props.projectId]);
  const deps = React.useMemo<BoardDeps | null>(() => (repository ? { repository, actor: userActor(userId) } : null), [repository, userId]);
  if (!deps) {
    return (
      <p className="project-loading" role="status">
        {t('conversation.loading')}
      </p>
    );
  }
  return <ConversationWithDeps {...props} deps={deps} container={container} />;
}

function ConversationWithDeps(props: ConversationAsideProps & { deps: BoardDeps; container: ReturnType<typeof projectContainer> }): React.ReactElement {
  const t = useT();
  const load = useBoardState(props.deps, props.container);
  const shelf = usePersonalShelf(props.deps);
  const personal = React.useMemo(
    () => ({ container: shelf.container, memories: shelf.memories, skills: shelf.skills, memoryOn: shelf.memoryOn }),
    [shelf.container, shelf.memories, shelf.skills, shelf.memoryOn],
  );
  const content = useBoardResearchContent(props.projectId);
  const { router, ai } = useAiAvailability();
  const { repository: research } = useResearchDeps();
  const me = props.deps.actor.userId;
  // W5: others' cards in an unrevealed "writing alone" area are not shown, nor given to the AI.
  const state = React.useMemo(() => (load.status === 'ready' ? hideUnrevealed(load.state, me).state : null), [load, me]);
  const disagreements = React.useMemo(
    () => [...(content.disagreementsById?.values() ?? [])].map((d) => ({ id: d.id, question: d.question, status: d.status, ...(d.fromMessages ? { fromMessages: d.fromMessages } : {}) })),
    [content.disagreementsById],
  );
  const researchForAi = React.useMemo(() => ({ repository: research, projectId: props.projectId }), [research, props.projectId]);
  const names = props.names;
  const projectIdForRaise = props.projectId;
  const onRaiseClash = React.useCallback(
    async (clash: Clash): Promise<CanvasObjectRef> =>
      (
        await raiseFromClash(
          { board: props.deps, container: props.container, research, projectId: projectIdForRaise },
          { clash, names: names ?? {}, at: { inbox: 'other', name: t('conversation.inbox') } },
        )
      ).card,
    [props.deps, props.container, research, projectIdForRaise, names, t],
  );
  // W3: who is here and who is typing, from the real-time channel.
  const room = useProjectRoom(props.projectId);
  const conversationId = conversationIdFor(props.container);
  const typing = React.useMemo(() => room.typing.filter((x) => x.conversationId === conversationId).map((x) => x.displayName), [room.typing, conversationId]);
  const projectId = props.projectId;
  const onTyping = React.useCallback(() => sendTyping(projectId, { conversationId }), [projectId, conversationId]);

  const describe = React.useCallback(
    (ref: CanvasObjectRef): CardDescription | null => {
      if (ref.kind === 'free') {
        const card = state?.freeCards.find((c) => c.id === ref.id);
        if (!card) return null;
        const text = readText(card.text);
        return { label: text.split('\n')[0]?.slice(0, 80) || t('conversation.card.free'), text: `Card: ${text}` };
      }
      if (ref.kind === 'disagreement') {
        const d = content.disagreementsById?.get(ref.id);
        if (!d) return null;
        const views = d.positions.map((p) => `- ${p.holder ? `${p.holder}: ` : ''}${p.stance}`).join('\n');
        return { label: d.question.slice(0, 80), text: `Disagreement (${d.status}): ${d.question}${views ? `\n${views}` : ''}${d.outcome ? `\nOutcome: ${d.outcome.summary}` : ''}` };
      }
      if (ref.kind === 'decision') {
        const decision = state?.decisions.find((d) => d.id === ref.id);
        if (!decision) return null;
        const text = readText(decision.statement);
        return { label: text.slice(0, 80), text: `Decision (${decision.status}): ${text}` };
      }
      switch (ref.objectKind) {
        case 'claim': {
          const point = content.pointsById.get(ref.id);
          return point ? { label: point.title, text: `Point: ${point.title}${point.body ? `\n${point.body}` : ''}` } : null;
        }
        case 'evidence': {
          const excerpt = content.excerptsById.get(ref.id);
          if (!excerpt) return null;
          const source = content.sourcesById.get(excerpt.workId);
          const where = [source?.title, excerpt.page ? `p. ${excerpt.page}` : null].filter(Boolean).join(', ');
          return {
            label: excerpt.quote.slice(0, 80),
            text: `Excerpt${where ? ` (${where})` : ''}: “${excerpt.quote}”${excerpt.note ? `\nReader's note: ${excerpt.note}` : ''}`,
          };
        }
        case 'source': {
          const source = content.sourcesById.get(ref.id);
          return source
            ? { label: source.title, text: `Source: ${source.title}${source.authors.length ? ` — ${source.authors.join(', ')}` : ''}${source.year ? ` (${source.year})` : ''}` }
            : null;
        }
        default:
          return null;
      }
    },
    [state, content, t],
  );

  return (
    <ConversationPanel
      deps={props.deps}
      container={props.container}
      state={state}
      failed={load.status === 'failed' ? load.message : null}
      describe={describe}
      router={router ?? null}
      ai={ai}
      research={researchForAi}
      names={props.names ?? {}}
      solo={!props.hasMembers}
      people={room.people}
      typing={typing}
      onTyping={onTyping}
      role={props.role ?? null}
      disagreements={disagreements}
      onRaiseClash={onRaiseClash}
      {...(props.projectQuestion ? { projectQuestion: props.projectQuestion } : {})}
      onClose={props.onClose}
      onOpenBoard={props.onOpenBoard}
      personal={personal}
      {...(props.onOpenMemory ? { onOpenMemory: props.onOpenMemory } : {})}
      {...(props.onSaveSkill ? { onSaveSkill: props.onSaveSkill } : {})}
      focusMessageId={props.focusMessageId ?? null}
    />
  );
}
