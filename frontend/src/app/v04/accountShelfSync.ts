/**
 * v0.6 W7: signed in to an account, the personal shelf (memory and
 * skills) is kept on the account too. Kept apart from `personalShelf`
 * and free of board code: it is mounted on the first screen, and the
 * sync with the board repository loads only when signed in.
 */

import React from 'react';
import { useCurrentUserId } from '../../lib/auth';
import { API_BASE, getAuthToken } from '../../lib/api';
import { useWorkspaceFlavour } from '../../application/workspaceFlavour';
import { useDesktopWorkspace } from './desktopWorkspaceContext';

export function useAccountShelfSync(): void {
  const userId = useCurrentUserId();
  const flavour = useWorkspaceFlavour();
  const workspace = useDesktopWorkspace().state;
  const on = flavour === 'sync' && userId !== 'local';
  React.useEffect(() => {
    if (!on) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void Promise.all([import('./personalShelfSync'), import('./boardWiring')]).then(([m, wiring]) => {
      const repository = wiring.boardRepositoryFor(workspace);
      if (cancelled || !repository) return;
      stop = m.startPersonalShelfSync({
        repository,
        container: { workspaceId: null, kind: 'personal', id: userId },
        api: m.httpShelfApi(API_BASE, getAuthToken),
        store: m.localShelfStateStore(userId),
      });
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [on, userId, workspace]);
}
