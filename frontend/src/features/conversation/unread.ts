/**
 * What counts as unread in the conversation: messages written by
 * someone else (another member, or the AI) after the newest one seen
 * while the conversation was open on this device. Kept per device in
 * local storage: being "read" is not project data.
 */

import React from 'react';
import type { ConversationMessage } from '../../domain/conversation';
import type { BoardState } from '../../repositories/board';
import { noticesFor, type Notice } from './notifications';

const PREFIX = 'studykit.conversation.read.';
const listeners = new Set<() => void>();

function read(key: string): string {
  try {
    return localStorage.getItem(PREFIX + key) ?? '';
  } catch {
    return '';
  }
}

/** Seen up to `at` (ISO time). Never moves backwards. */
export function markRead(key: string, at: string): void {
  if (read(key) >= at) return;
  try {
    localStorage.setItem(PREFIX + key, at);
  } catch {
    /* storage unavailable: everything stays read for this session */
  }
  for (const listener of listeners) listener();
}

export function unreadCount(key: string, messages: readonly ConversationMessage[], me: string): number {
  const since = read(key);
  return messages.filter((m) => m.createdAt > since && (m.createdBy.kind === 'ai' || m.createdBy.userId !== me)).length;
}

export function useUnreadCount(key: string, messages: readonly ConversationMessage[], me: string): number {
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    listeners.add(bump);
    return () => {
      listeners.delete(bump);
    };
  }, []);
  return unreadCount(key, messages, me);
}

/** W3: mentions of this person and to-dos given to them, since last read here. */
export function useNotices(key: string, state: BoardState | null, me: string, myName: string | null): readonly Notice[] {
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    listeners.add(bump);
    return () => {
      listeners.delete(bump);
    };
  }, []);
  return state ? noticesFor(state, me, myName, read(key)) : [];
}
