/**
 * StudyKit v0.5 P6b — answers local AI agents while the app is open
 * (desktop only). Mounted once inside the Research provider so agents
 * can reach shared projects whichever page is showing.
 */

import React from 'react';
import { useResearchDeps } from '../../features/research/researchContext';
import { isDesktopRuntime } from '../../platforms/runtime';
import { useCurrentUserId } from '../../lib/auth';
import { boardHistoryFor } from '../../application/board/boardHistory';
import { useBoardRepository } from './boardWiring';

export function McpHostBridge(): null {
  const { repository, sourceAssets } = useResearchDeps();
  // v0.6: agents also work on project boards, with the built-in AI's rules.
  const boards = useBoardRepository();
  const userId = useCurrentUserId();
  const userRef = React.useRef(userId);
  userRef.current = userId;

  React.useEffect(() => {
    if (!isDesktopRuntime()) return;
    let off: (() => void) | null = null;
    let cancelled = false;
    // Loaded only on desktop, so the web bundle doesn't carry it.
    void Promise.all([
      import('../../platforms/desktop/mcpClient'),
      import('../../application/research/mcp/mcpServer'),
      import('../../application/research/mcp/agentAccess'),
      import('../../application/research/sourceText'),
    ]).then(([{ mcpClient }, { McpHost }, { recordActivity, sharedProjectIds }, { readSourcePages }]) => {
      const readSource = (workId: string, from: number, count: number) =>
        readSourcePages({ repository, ...(sourceAssets ? { sourceAssets } : {}) }, workId, from, count);
      const host = new McpHost({
        repository,
        sharedProjectIds,
        userId: () => userRef.current,
        onActivity: recordActivity,
        ...(boards ? { board: { repository: boards, historyFor: (container) => boardHistoryFor(boards, container), readSource } } : {}),
      });
      return mcpClient
        .onRequest((event) => {
          void host
            .handle(event.body, event.sessionId)
            .then((reply) =>
              mcpClient.respond(event.id, {
                body: reply.body,
                ...(reply.sessionId ? { sessionId: reply.sessionId } : {}),
                ...(reply.status ? { status: reply.status } : {}),
              }),
            )
            .catch(() => undefined);
        })
        .then((unlisten) => {
          if (cancelled) unlisten();
          else off = unlisten;
        });
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      off?.();
    };
  }, [repository, sourceAssets, boards]);
  return null;
}
