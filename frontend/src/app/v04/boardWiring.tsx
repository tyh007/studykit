/**
 * StudyKit v0.6 — where the board's repository comes from (plan §7.5).
 *
 *   desktop  the open workspace's SQLite store
 *   web      IndexedDB (Dexie)
 *
 * One repository per store: it keeps the loaded boards in memory and
 * tells subscribers about every commit, so everything that shows a
 * board must share it. Tests pass their own with
 * `<BoardRepositoryOverride>`.
 */

import React from 'react';
import { createDexieBoardRepository } from '../../platforms/web';
import { createSqliteBoardRepository, type DesktopDomainRecordStore } from '../../platforms/desktop';
import type { BoardRepository } from '../../repositories/board';
import { useDesktopWorkspace, type DesktopWorkspaceState } from './desktopWorkspaceContext';
import { isFeatureEnabled } from '../feature-flags';
import { boardWriteRecorder } from '../../application/sync/writeHub';

// Built on first use, not when the workspace opens, so the board's code
// stays out of the first screen.
let webRepository: BoardRepository | null = null;
const desktopRepositories = new WeakMap<DesktopDomainRecordStore, BoardRepository>();

function desktopRepository(store: DesktopDomainRecordStore): BoardRepository {
  let repository = desktopRepositories.get(store);
  if (!repository) {
    repository = createSqliteBoardRepository(store, { recorder: boardWriteRecorder });
    desktopRepositories.set(store, repository);
  }
  return repository;
}

const OverrideContext = React.createContext<BoardRepository | null>(null);

export function BoardRepositoryOverride(props: { repository: BoardRepository; children: React.ReactNode }): React.ReactElement {
  return <OverrideContext.Provider value={props.repository}>{props.children}</OverrideContext.Provider>;
}

export function isBoardEnabled(): boolean {
  return isFeatureEnabled('v06Board');
}

/** The board repository for a workspace state; null while a desktop workspace is not open. */
export function boardRepositoryFor(state: DesktopWorkspaceState): BoardRepository | null {
  if (state.kind === 'ready') return desktopRepository(state.domainStore);
  // Every committed write is reported to shared-project sync (W3).
  if (state.kind === 'web') return (webRepository ??= createDexieBoardRepository({ recorder: boardWriteRecorder }));
  return null;
}

/** The board repository for the current workspace; null while a desktop workspace is not open. */
export function useBoardRepository(): BoardRepository | null {
  const override = React.useContext(OverrideContext);
  const desktop = useDesktopWorkspace();
  if (override) return override;
  return boardRepositoryFor(desktop.state);
}
