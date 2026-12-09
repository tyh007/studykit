/**
 * StudyKit v0.6 memory P2 — the app side of the tidy-up: while a page
 * of a project (or the person's own memory) is open, look now and then
 * whether a run is due (`application/memory/tidySchedule.ts`).
 */

import React from 'react';
import type { EntityContainer } from '../../domain/entityMeta';
import type { TidyDeps } from '../../application/memory/consolidate';
import { maybeTidy } from '../../application/memory/tidySchedule';
import { evolveSkills } from '../../application/memory/skillEvolution';
import type { BoardState } from '../../repositories/board';

/** How often an open page looks whether a run is due. */
export const CHECK_EVERY_MS = 5 * 60 * 1000;

/**
 * Keep a container's memory tidy while a page of it is open: once on
 * opening, then every few minutes. Nothing happens without a model.
 */
export function useMemoryTidy(deps: TidyDeps | null, container: EntityContainer | null, enabled: boolean): void {
  const running = React.useRef(false);
  React.useEffect(() => {
    if (!deps || !container || !enabled) return;
    let live = true;
    const tick = () => {
      if (!live || running.current) return;
      running.current = true;
      void maybeTidy(deps, container)
        .catch(() => null)
        .finally(() => {
          running.current = false;
        });
    };
    const first = setTimeout(tick, 3_000);
    const every = setInterval(tick, CHECK_EVERY_MS);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(every);
    };
  }, [deps, container, enabled]);
}

/**
 * Memory P3: while a conversation is open, now and then let my skills
 * settle (trial skills kept or put away, additions decided, look-alikes
 * merged) and look for a request I keep making. At most every half hour.
 */
export function useSkillEvolution(deps: (TidyDeps & { router: TidyDeps['router'] | null }) | null, personal: EntityContainer | null, conversation: BoardState | null): void {
  const latest = React.useRef(conversation);
  latest.current = conversation;
  const running = React.useRef(false);
  React.useEffect(() => {
    if (!deps || !personal) return;
    let live = true;
    const tick = () => {
      if (!live || running.current) return;
      running.current = true;
      void evolveSkills(deps, personal, latest.current)
        .catch(() => null)
        .finally(() => {
          running.current = false;
        });
    };
    const first = setTimeout(tick, 20_000);
    const every = setInterval(tick, CHECK_EVERY_MS);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(every);
    };
  }, [deps, personal]);
}
