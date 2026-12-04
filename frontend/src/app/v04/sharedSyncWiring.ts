/**
 * v0.6 W3: shared-project sync, started by the collaboration wiring once
 * a server is configured. Loaded on demand, so the sync engine, the board
 * repository and the socket stay out of the first screen.
 *
 *   out   the repositories' writes (via `writeHub`) → `entitySync` → outbox
 *   in    each tick pulls and applies (`syncService.tick` with `entities`)
 *   when  `sharedSync` (after writes, while open, on `head`, on reconnect)
 *   roles from the server, every minute: they decide what is sent
 */

import { enqueueOp } from '../../application/collaboration/syncService';
import { entitySync } from '../../application/sync/entitySync';
import { setWriteSink } from '../../application/sync/writeHub';
import type { ResearchRepository } from '../../application/research/researchRepository';
import type { CollabGateway } from '../../lib/collab-api';
import { boardRepositoryFor } from './boardWiring';
import type { DesktopWorkspaceState } from './desktopWorkspaceContext';
import { followOpenProjects, startRealtime } from './realtime';
import { requestSync } from './sharedSync';

export { entitySync };

export interface SharedSyncInput {
  readonly gateway: CollabGateway;
  readonly userId: string;
  readonly workspace: DesktopWorkspaceState;
  readonly research: ResearchRepository | null;
  /** A signed-in account's token, for the real-time channel; absent: polling only. */
  readonly socketToken?: () => string | null;
}

export function startSharedSync(input: SharedSyncInput): () => void {
  entitySync.setTargets({ board: boardRepositoryFor(input.workspace), research: input.research });
  const disconnect = entitySync.connect((op) => {
    void enqueueOp({
      projectId: op.projectId,
      kind: op.kind,
      payload: op.payload as never,
      ...(op.baseVersion !== undefined ? { baseVersion: op.baseVersion } : {}),
    })
      .then(() => requestSync(op.projectId))
      .catch(() => {
        // Stored here; sent with the next change or a later seed.
      });
  }, input.userId);
  setWriteSink({
    board: (w) => entitySync.recordBoardWrite(w),
    research: (w) => entitySync.recordResearchWrites(w),
  });

  let cancelled = false;
  const loadRoles = async (): Promise<void> => {
    try {
      const { projects } = await input.gateway.listProjects();
      if (cancelled) return;
      entitySync.setRoles(projects.map((p) => ({ projectId: p.id, role: p.role })));
      // Roles decide which open projects the socket follows.
      followOpenProjects();
    } catch {
      // Offline: roles already known stay; the next load updates them.
    }
  };
  void loadRoles();
  const every = setInterval(() => void loadRoles(), 60_000);
  const stopSocket = input.socketToken ? startRealtime({ token: input.socketToken, userId: input.userId }) : () => undefined;

  return () => {
    cancelled = true;
    clearInterval(every);
    stopSocket();
    setWriteSink(null);
    disconnect();
  };
}
