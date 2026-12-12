/**
 * v0.6 W3: the app's one collab socket, and what the UI reads from it.
 *
 * The socket subscribes to the shared projects someone has open
 * (`sharedSync.openSharedProject`). A `head` from the server, or a
 * reconnect after being offline, pulls at once; otherwise the 30 s poll
 * in `sharedSync` keeps things current when the socket cannot connect.
 */

import React from 'react';
import { CollabSocket, collabSocketUrl, type SocketStatus } from '../../lib/collabSocket';
import { RealtimeStore, type CursorEntry, type RoomView } from '../../application/sync/realtimeStore';
import { API_BASE } from '../../lib/api';
import { entitySync } from '../../application/sync/entitySync';
import { onOpenProjectsChange, openProjects, requestSync } from './sharedSync';

export const realtimeStore = new RealtimeStore();

let socket: CollabSocket | null = null;
let stopFollowing: (() => void) | null = null;
let stopVisibility: (() => void) | null = null;
let status: SocketStatus = 'off';
const statusListeners = new Set<() => void>();
const typingSentAt = new Map<string, number>();
const TYPING_EVERY_MS = 2000;

/** Subscribe to the open projects that are shared; leave the rest. */
export function followOpenProjects(): void {
  if (!socket) return;
  const want = new Set(openProjects().filter((p) => entitySync.isShared(p)));
  for (const p of socket.subscriptions()) {
    if (!want.has(p)) {
      socket.unsubscribe(p);
      realtimeStore.forget(p);
    }
  }
  for (const p of want) socket.subscribe(p);
}

export function startRealtime(input: { readonly token: () => string | null; readonly userId: string }): () => void {
  stopRealtime();
  realtimeStore.setSelf(input.userId);
  const location = typeof window !== 'undefined' ? window.location : { protocol: 'http:', host: 'localhost' };
  socket = new CollabSocket({
    url: collabSocketUrl(API_BASE, location),
    token: input.token,
    onMessage: (msg) => {
      realtimeStore.apply(msg);
      // New ops on the server: pull them now.
      if (msg.type === 'head') requestSync(msg.containerId, 0);
      // Membership changed while open: the next role load decides what is sent.
      if (msg.type === 'unsubscribed') entitySync.setRole(msg.containerId, null);
    },
    onStatus: (next) => {
      status = next;
      if (next !== 'open') realtimeStore.offline();
      for (const l of statusListeners) l();
    },
    // Back after a drop: catch up on what was missed.
    onReconnect: () => {
      for (const p of socket?.subscriptions() ?? []) requestSync(p, 0);
    },
  });
  socket.start();
  stopFollowing = onOpenProjectsChange(followOpenProjects);
  followOpenProjects();
  if (typeof document !== 'undefined') {
    const onVisibility = () => {
      const state = document.visibilityState === 'hidden' ? 'idle' : 'active';
      for (const p of socket?.subscriptions() ?? []) socket?.presence(p, state);
    };
    document.addEventListener('visibilitychange', onVisibility);
    stopVisibility = () => document.removeEventListener('visibilitychange', onVisibility);
  }
  return stopRealtime;
}

export function stopRealtime(): void {
  stopFollowing?.();
  stopFollowing = null;
  stopVisibility?.();
  stopVisibility = null;
  socket?.stop();
  socket = null;
  realtimeStore.offline();
}

/** Tell the others this user is writing (at most every 2 s per place). */
export function sendTyping(projectId: string, where: { conversationId: string } | { statementId: string }): void {
  if (!socket) return;
  const key = `${projectId}|${'conversationId' in where ? where.conversationId : where.statementId}`;
  const now = Date.now();
  if (now - (typingSentAt.get(key) ?? 0) < TYPING_EVERY_MS) return;
  typingSentAt.set(key, now);
  socket.typing(projectId, where);
}

const CURSOR_EVERY_MS = 100;
let cursorSentAt = 0;

/**
 * v0.6 W3: this user's pointer on a shared project's board, for the
 * others (at most ten a second; the server drops more).
 */
export function sendCursor(projectId: string, boardId: string, x: number, y: number): void {
  if (!socket || status !== 'open' || !socket.subscriptions().includes(projectId)) return;
  const now = Date.now();
  if (now - cursorSentAt < CURSOR_EVERY_MS) return;
  cursorSentAt = now;
  socket.cursor(projectId, boardId, x, y);
}

/** Others' pointers in a project, for the board. */
export function boardCursors(projectId: string): { subscribe: (fn: () => void) => () => void; get: () => readonly CursorEntry[] } {
  return { subscribe: (fn) => realtimeStore.subscribeCursors(fn), get: () => realtimeStore.cursors(projectId) };
}

/** What the UI shows about a project: who is here, typing, editing. */
export function useProjectRoom(projectId: string): RoomView {
  const subscribe = React.useCallback((fn: () => void) => realtimeStore.subscribe(fn), []);
  const get = React.useCallback(() => realtimeStore.room(projectId), [projectId]);
  const view = React.useSyncExternalStore(subscribe, get, get);
  // "Is typing" fades without a message: look again when it runs out.
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (view.typing.length === 0) return;
    const next = Math.min(...view.typing.map((t) => t.until)) - Date.now();
    const timer = setTimeout(tick, Math.max(50, next + 10));
    return () => clearTimeout(timer);
  }, [view]);
  return view;
}

export function useRealtimeStatus(): SocketStatus {
  return React.useSyncExternalStore(
    (fn) => {
      statusListeners.add(fn);
      return () => statusListeners.delete(fn);
    },
    () => status,
    () => status,
  );
}

/**
 * v0.6 W4: take, keep or let go of the lock on something being changed
 * (a paragraph). The server answers to everyone with `lock-state`; if
 * someone else holds it, only this user hears who.
 */
export function sendLock(projectId: string, kind: 'lock-acquire' | 'lock-renew' | 'lock-release', resource: { readonly type: string; readonly id: string }): void {
  if (!socket || status !== 'open') return;
  socket.lock(kind, projectId, resource);
}
