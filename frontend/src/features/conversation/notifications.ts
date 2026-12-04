/**
 * W3: what in a shared project's conversation is for this person:
 * messages that mention them (`@name`), and to-dos given to them by
 * someone else. Worked out from the shared records, so nothing extra is
 * stored or sent; "new" means after what this device last read.
 */

import { freeRef, type CanvasObjectRef } from '../../domain/canvas';
import type { ConversationMessage } from '../../domain/conversation';
import { readText } from '../../domain/text';
import type { BoardState } from '../../repositories/board';

export type Notice =
  | { readonly kind: 'mention'; readonly id: string; readonly messageId: string; readonly from: string; readonly at: string }
  | { readonly kind: 'assigned'; readonly id: string; readonly card: CanvasObjectRef; readonly from: string; readonly at: string };

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `@name` for this person, not inside a longer name. */
export function mentions(message: ConversationMessage, name: string): boolean {
  const n = name.trim();
  if (!n) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}_])@${escape(n)}(?![\\p{L}\\p{N}_])`, 'iu').test(readText(message.body));
}

export function noticesFor(state: BoardState, me: string, myName: string | null, since: string): Notice[] {
  const out: Notice[] = [];
  if (myName) {
    for (const m of state.messages) {
      if (m.createdAt <= since || m.createdBy.kind !== 'user' || m.createdBy.userId === me) continue;
      if (mentions(m, myName)) out.push({ kind: 'mention', id: `mention:${m.id}`, messageId: m.id, from: m.createdBy.userId, at: m.createdAt });
    }
  }
  for (const c of state.freeCards) {
    if (c.assignee !== me || c.updatedBy.userId === me || c.updatedAt <= since) continue;
    out.push({ kind: 'assigned', id: `assigned:${c.id}`, card: freeRef(c.id), from: c.updatedBy.userId, at: c.updatedAt });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
