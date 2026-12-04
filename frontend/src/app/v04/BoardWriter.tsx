/**
 * v0.6 W4: a piece of writing opened in its board card, with the people
 * writing it (plan §7.6). Loaded when the first writing card opens.
 *
 * Joins the writer (`features/writing`) to what only the app knows: the
 * socket (who holds which paragraph, who is typing), the caller's role,
 * the members' names, the paragraphs kept aside by sync, and the board
 * (a section given to someone becomes their to-do card).
 */

import React from 'react';
import { DraftWriter } from '../../features/writing/DraftWriter';
import type { WritingCollab, WritingMode, WritingPerson } from '../../features/writing/collab';
import type { CardWriterProps } from '../../features/board/content';
import { ProvenanceReportView } from '../../features/research/ProvenanceReportView';
import { keptAside } from '../../application/sync/keptAside';
import { roleCan } from '../../application/sync/registry';
import { sendLock, sendTyping, useProjectRoom, useRealtimeStatus } from './realtime';

const PARAGRAPH = 'research/output_statement';

export interface BoardWriterProps extends CardWriterProps {
  readonly projectId: string;
  readonly userId: string;
  /** The caller's role when the project is shared; null or absent when it is not. */
  readonly role?: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly onOpenFull?: () => void;
  readonly onOwnerSet?: WritingCollab['ownerSet'];
}

function useKeptAside(projectId: string) {
  const version = React.useSyncExternalStore(
    (fn) => keptAside.subscribe(fn),
    () => keptAside.snapshotVersion(),
    () => keptAside.snapshotVersion(),
  );
  return React.useMemo(() => keptAside.list(projectId).filter((k) => k.type === PARAGRAPH), [projectId, version]);
}

export function useWritingCollab(input: {
  readonly projectId: string;
  readonly userId: string;
  readonly role?: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly onOwnerSet?: WritingCollab['ownerSet'];
}): WritingCollab {
  const { projectId, userId, role, names, onOwnerSet } = input;
  const room = useProjectRoom(projectId);
  const status = useRealtimeStatus();
  const kept = useKeptAside(projectId);
  const shared = Boolean(role);
  const mode: WritingMode = !shared || status === 'off' ? 'off' : room.live ? 'live' : 'offline';
  const canWrite = !shared || roleCan(role!, 'output.create');

  const holders = React.useMemo(() => {
    const out = new Map<string, WritingPerson>();
    for (const l of room.locks) {
      if (l.resource.type !== PARAGRAPH || !l.holder || l.holder === userId) continue;
      out.set(l.resource.id, { userId: l.holder, name: l.holderName ?? names[l.holder] ?? '' });
    }
    return out;
  }, [room.locks, userId, names]);
  const typing = React.useMemo(() => {
    const out = new Map<string, WritingPerson>();
    for (const e of room.typing) if (e.statementId) out.set(e.statementId, { userId: e.userId, name: e.displayName });
    return out;
  }, [room.typing]);
  const members = React.useMemo(
    () => Object.entries(names).map(([id, name]) => ({ userId: id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    [names],
  );

  return React.useMemo<WritingCollab>(
    () => ({
      me: userId,
      mode,
      canWrite,
      holders,
      typing,
      names,
      members,
      kept,
      acquire: (id) => sendLock(projectId, 'lock-acquire', { type: PARAGRAPH, id }),
      renew: (id) => sendLock(projectId, 'lock-renew', { type: PARAGRAPH, id }),
      release: (id) => sendLock(projectId, 'lock-release', { type: PARAGRAPH, id }),
      typed: (id) => sendTyping(projectId, { statementId: id }),
      resolveKept: (id) => keptAside.resolve(projectId, PARAGRAPH, id),
      ...(onOwnerSet ? { ownerSet: onOwnerSet } : {}),
    }),
    [userId, mode, canWrite, holders, typing, names, members, kept, projectId, onOwnerSet],
  );
}

export default function BoardWriter(props: BoardWriterProps): React.ReactElement {
  const collab = useWritingCollab({
    projectId: props.projectId,
    userId: props.userId,
    names: props.names,
    ...(props.role !== undefined ? { role: props.role } : {}),
    ...(props.onOwnerSet ? { onOwnerSet: props.onOwnerSet } : {}),
  });
  const openSource = props.onOpenSource;
  return (
    <DraftWriter
      projectId={props.projectId}
      outputId={props.outputId}
      view={props.view}
      onView={props.onView}
      onClose={props.onClose}
      collab={collab}
      {...(openSource ? { onOpenSource: openSource } : {})}
      {...(props.onOpenFull ? { onOpenFull: props.onOpenFull } : {})}
      report={
        <ProvenanceReportView
          outputId={props.outputId}
          names={props.names}
          onOpenOutput={() => props.onView('write')}
          onOpenSource={({ workId, pageNumber }) => openSource?.(workId, pageNumber)}
        />
      }
    />
  );
}
