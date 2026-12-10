/**
 * Whiteboard plan §4.1 "整理": when a stretch of discussion has gone on
 * for a while and then gone quiet, the bottom of the conversation offers
 * a plain "Tidy this onto the board" button. Not a question, not an AI
 * message, nothing in the conversation itself.
 *
 * Once per stretch: tidying (by anyone) or dismissing it starts a new
 * stretch, so the same discussion is never offered twice. Where the
 * person last used or dismissed it is kept on this device; whether to
 * show it at all is a switch in the conversation's settings.
 */

import type { ConversationMessage } from '../../domain/conversation';
import type { EntityContainer } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { asksToTidy } from '../../application/conversation/askAi';

/** Messages in a stretch before it is offered. */
export const TIDY_NUDGE_MESSAGES = 20;
/** Quiet time after the last message before it is offered. */
export const TIDY_NUDGE_QUIET_MS = 10 * 60_000;

export interface TidyNudge {
  /** The stretch's last message: dismissing or tidying marks up to here. */
  readonly upTo: string;
  /** When it may show (the stretch has been quiet long enough). */
  readonly at: number;
}

/**
 * The stretch that could be offered, if any: messages after the last
 * tidy request and after `marker` (where this device last used or
 * dismissed it).
 */
export function tidyNudge(
  messages: readonly ConversationMessage[],
  marker: string | null,
  isTidyRequest: (m: ConversationMessage) => boolean,
): TidyNudge | null {
  const sorted = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  let start = 0;
  sorted.forEach((m, i) => {
    if (m.id === marker || isTidyRequest(m)) start = i + 1;
  });
  const stretch = sorted.slice(start);
  if (stretch.length < TIDY_NUDGE_MESSAGES) return null;
  const last = stretch[stretch.length - 1]!;
  return { upTo: last.id, at: new Date(last.createdAt).getTime() + TIDY_NUDGE_QUIET_MS };
}

/** A tidy request: `/tidy`, "@AI 整理…", or the tidy choice from the `/` menu (posted under its name). */
export function tidyRequestTest(tidyName: string): (m: ConversationMessage) => boolean {
  return (m) => {
    if (m.ai) return false;
    const body = readText(m.body).trim();
    return asksToTidy(body) || body === tidyName;
  };
}

// ---------------------------------------------------------------------------
// On this device
// ---------------------------------------------------------------------------

const SWITCH_KEY = 'studykit.tidyNudge.on';
const markerKey = (c: EntityContainer): string => `studykit.tidyNudge.${c.kind}.${c.id}`;

function store(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** On unless switched off. */
export function readTidyNudgeSwitch(): boolean {
  return store()?.getItem(SWITCH_KEY) !== 'off';
}

const listeners = new Set<() => void>();

export function writeTidyNudgeSwitch(on: boolean): void {
  try {
    store()?.setItem(SWITCH_KEY, on ? 'on' : 'off');
  } catch {
    // Kept for this session only.
  }
  for (const l of listeners) l();
}

export function subscribeTidyNudgeSwitch(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readTidyMarker(c: EntityContainer): string | null {
  return store()?.getItem(markerKey(c)) ?? null;
}

export function writeTidyMarker(c: EntityContainer, messageId: string): void {
  try {
    store()?.setItem(markerKey(c), messageId);
  } catch {
    // Offered again next time.
  }
}
