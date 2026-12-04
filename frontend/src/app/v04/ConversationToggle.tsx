/**
 * The conversation's button in the tab bar, shown while the
 * conversation is closed, with the number of unread messages. Below
 * 960 px wide the conversation starts closed and lives behind this
 * button (plan §3.5, §6).
 */

import React from 'react';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { containerKey, userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { useBoardState } from '../../features/board/useBoardState';
import { useNotices, useUnreadCount } from '../../features/conversation/unread';
import { useCurrentUserId } from '../../lib/auth';
import { useT } from '../../shared/i18n';
import { useBoardRepository } from './boardWiring';
import '../../features/conversation/conversation.css';

export const CONVERSATION_NARROW_QUERY = '(max-width: 959px)';

export function ConversationToggle(props: { projectId: string; onOpen: () => void; myName?: string | null }): React.ReactElement | null {
  const repository = useBoardRepository();
  const userId = useCurrentUserId();
  const deps = React.useMemo<BoardDeps | null>(() => (repository ? { repository, actor: userActor(userId) } : null), [repository, userId]);
  if (!deps) return null;
  return <Toggle deps={deps} projectId={props.projectId} onOpen={props.onOpen} myName={props.myName ?? null} />;
}

function Toggle(props: { deps: BoardDeps; projectId: string; onOpen: () => void; myName: string | null }): React.ReactElement {
  const t = useT();
  const container = React.useMemo(() => projectContainer(null, props.projectId), [props.projectId]);
  const load = useBoardState(props.deps, container);
  const messages = load.status === 'ready' ? load.state.messages : [];
  const unread = useUnreadCount(containerKey(container), messages, props.deps.actor.userId);
  // W3: mentions and to-dos given to this person stand out.
  const notices = useNotices(containerKey(container), load.status === 'ready' ? load.state : null, props.deps.actor.userId, props.myName);
  return (
    <button
      type="button"
      className="conversation-toggle"
      onClick={props.onOpen}
      aria-label={
        notices.length > 0
          ? t('conversation.openNotices', { count: notices.length })
          : unread > 0
            ? t('conversation.openUnread', { count: unread })
            : t('conversation.open')
      }
      data-testid="conversation-toggle"
    >
      {t('conversation.open')}
      {notices.length > 0 ? (
        <span className="conversation-toggle__count conversation-toggle__count--notice" aria-hidden="true" data-testid="conversation-notices">
          @{notices.length}
        </span>
      ) : (
        unread > 0 && (
          <span className="conversation-toggle__count" aria-hidden="true" data-testid="conversation-unread">
            {unread}
          </span>
        )
      )}
    </button>
  );
}
