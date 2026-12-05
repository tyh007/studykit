/**
 * v0.6 W7 — the local user's own shelf: personal memory and skills
 * (plan §5A.1, §7.7; ADR-005 §5).
 *
 * They live in the user's personal container, in the same board
 * repository as projects. Shared-project sync has no rule for personal
 * containers: other members, and a supervisor, never see them. When
 * signed in to an account they are also kept on the account's private
 * shelf, so they follow the user to other devices (`personalShelfSync`).
 * Whether the AI may use personal memory is a per-device switch, kept
 * with the user's id.
 */

import React from 'react';
import { personalContainer, userActor, type PersonalContainerRef } from '../../domain/entityMeta';
import type { MemoryItem, Skill } from '../../domain/conversation';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { useBoardState } from '../../features/board/useBoardState';
import { useCurrentUserId } from '../../lib/auth';
import { useBoardRepository } from './boardWiring';

const MEMORY_SWITCH_PREFIX = 'studykit.personalMemory.on.v1:';

export function personalContainerFor(userId: string): PersonalContainerRef {
  return personalContainer(null, userId);
}

const switchListeners = new Set<() => void>();

function readSwitch(userId: string): boolean {
  try {
    return localStorage.getItem(MEMORY_SWITCH_PREFIX + userId) !== 'off';
  } catch {
    return true;
  }
}

/** Personal memory on or off for the AI (on by default). */
export function usePersonalMemorySwitch(userId: string): readonly [boolean, (on: boolean) => void] {
  const on = React.useSyncExternalStore(
    (listener) => {
      switchListeners.add(listener);
      return () => switchListeners.delete(listener);
    },
    () => readSwitch(userId),
    () => true,
  );
  const set = React.useCallback(
    (next: boolean) => {
      try {
        if (next) localStorage.removeItem(MEMORY_SWITCH_PREFIX + userId);
        else localStorage.setItem(MEMORY_SWITCH_PREFIX + userId, 'off');
      } catch {
        // Private mode: the switch lasts for this page only.
      }
      for (const listener of switchListeners) listener();
    },
    [userId],
  );
  return [on, set] as const;
}

export interface PersonalShelf {
  readonly container: PersonalContainerRef;
  readonly loaded: boolean;
  readonly memories: readonly MemoryItem[];
  readonly skills: readonly Skill[];
  readonly memoryOn: boolean;
  readonly setMemoryOn: (on: boolean) => void;
}

const NONE: readonly never[] = [];

/** The shelf of the user `deps` acts for. */
export function usePersonalShelf(deps: BoardDeps): PersonalShelf {
  const userId = deps.actor.userId;
  const container = React.useMemo(() => personalContainerFor(userId), [userId]);
  const load = useBoardState(deps, container);
  const [memoryOn, setMemoryOn] = usePersonalMemorySwitch(userId);
  const state = load.status === 'ready' ? load.state : null;
  return React.useMemo(
    () => ({
      container,
      loaded: load.status !== 'loading',
      memories: state?.memories ?? NONE,
      skills: state?.skills ?? NONE,
      memoryOn,
      setMemoryOn,
    }),
    [container, load.status, state?.memories, state?.skills, memoryOn, setMemoryOn],
  );
}

/** Board deps for the signed-in user, or null while the board repository is not ready. */
export function useUserBoardDeps(): BoardDeps | null {
  const repository = useBoardRepository();
  const userId = useCurrentUserId();
  return React.useMemo<BoardDeps | null>(() => (repository ? { repository, actor: userActor(userId) } : null), [repository, userId]);
}

