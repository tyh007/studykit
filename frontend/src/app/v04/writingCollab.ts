/**
 * v0.6 W4: the writing collaboration a shared project's writer needs —
 * who holds which paragraph, who is typing, the caller's role, and the
 * paragraphs kept aside by sync. Used by the writing card on the board and
 * by the full document editor opened over it.
 */

import React from 'react';
import type { WritingCollab, WritingMode, WritingPerson } from '../../features/writing/collab';
import { keptAside } from '../../application/sync/keptAside';
import { roleCan } from '../../application/sync/registry';
import { sendLock, sendTyping, useProjectRoom, useRealtimeStatus } from './realtime';

const PARAGRAPH = 'research/output_statement';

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

