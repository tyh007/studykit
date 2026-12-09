/**
 * StudyKit v0.6 memory P2 — when the tidy-up runs (D4, 2026-12-08: on by
 * default; after a quiet half hour, when the app is opened with something
 * new, when enough is new; or by hand on the memory page).
 *
 * Automatic runs stop when switched off on this device, when the day's
 * token budget is spent, or when the feedback gate has paused them. A run
 * by hand ignores all three. Each project runs only on the device of a
 * member who may change its memory; personal memory on the person's own.
 */

import { MEMORY_CAP, type TidyRun } from '../../domain/conversation';
import type { EntityContainer } from '../../domain/entityMeta';
import { tidyDue, tidyMemories, type TidyDeps } from './consolidate';
import { addTokensSpent, DAILY_TOKENS, takenBack, tidyOn, tidyPaused, tokensSpentToday } from './feedbackGate';

export async function maybeTidy(deps: TidyDeps, container: EntityContainer, options: { byHand?: boolean } = {}): Promise<TidyRun | null> {
  const userId = deps.actor.userId;
  const at = Date.parse(deps.now?.() ?? new Date().toISOString());
  let trigger: TidyRun['trigger'] | null = options.byHand ? 'by-hand' : null;
  if (!options.byHand) {
    if (!tidyOn(userId) || tokensSpentToday(userId, at) >= DAILY_TOKENS) return null;
    const state = await deps.repository.load(container);
    if (tidyPaused(state.tidyRuns, at)) return null;
    trigger = tidyDue(state, at);
    // Personal memory has no conversation of its own here: tidy it when it nears its limit.
    if (!trigger && container.kind === 'personal' && state.memories.filter((m) => m.status === 'active').length > MEMORY_CAP.personal * 0.9) trigger = 'enough';
    if (!trigger) return null;
  }
  const run = await tidyMemories(deps, container, { trigger: trigger!, avoid: takenBack(userId, container) });
  if (run) addTokensSpent(userId, at, run.usage.input + run.usage.output);
  return run;
}
