/**
 * v0.6 W3: what the socket says about each open project, as the UI
 * reads it: who else is here, who is typing where, who is editing which
 * text. Nothing here is stored; it is rebuilt from the socket after a
 * reload or reconnect.
 */

import type { LockState, PresenceEntry, ServerMessage } from '../../lib/collabSocket';

/** How long "is typing" shows after the last keystroke message. */
export const TYPING_SHOWN_MS = 5000;

export interface TypingEntry {
  readonly userId: string;
  readonly displayName: string;
  readonly conversationId?: string;
  readonly statementId?: string;
  readonly until: number;
}

export interface RoomView {
  readonly live: boolean;
  /** Others here now, without the local user; oldest arrival first. */
  readonly people: readonly PresenceEntry[];
  readonly typing: readonly TypingEntry[];
  readonly locks: readonly LockState[];
  readonly role: string | null;
}

/** Where someone's pointer is on a board (board coordinates). */
export interface CursorEntry {
  readonly userId: string;
  readonly displayName: string;
  readonly boardId: string;
  readonly x: number;
  readonly y: number;
  readonly at: number;
}

/** A pointer that has not moved for this long is no longer shown. */
export const CURSOR_SHOWN_MS = 10_000;
const NO_CURSORS: readonly CursorEntry[] = Object.freeze([]);

const EMPTY: RoomView = Object.freeze({ live: false, people: [], typing: [], locks: [], role: null });

interface Room {
  live: boolean;
  role: string | null;
  people: Map<string, PresenceEntry>;
  typing: Map<string, TypingEntry>;
  locks: Map<string, LockState>;
  view: RoomView;
}

const lockKey = (l: { resource: { type: string; id: string } }) => `${l.resource.type}|${l.resource.id}`;

export class RealtimeStore {
  private readonly rooms = new Map<string, Room>();
  private readonly listeners = new Set<() => void>();
  private selfId: string | null = null;
  /**
   * Pointers move many times a second: kept apart, with listeners of
   * their own, so they do not redraw everything that reads the room.
   */
  private readonly cursorRooms = new Map<string, { map: Map<string, CursorEntry>; list: readonly CursorEntry[] }>();
  private readonly cursorListeners = new Set<() => void>();

  subscribeCursors(listener: () => void): () => void {
    this.cursorListeners.add(listener);
    return () => this.cursorListeners.delete(listener);
  }

  /** Others' pointers in a project, newest move last. */
  cursors(containerId: string): readonly CursorEntry[] {
    return this.cursorRooms.get(containerId)?.list ?? NO_CURSORS;
  }

  private setCursors(containerId: string, change: (map: Map<string, CursorEntry>) => boolean): void {
    let room = this.cursorRooms.get(containerId);
    if (!room) {
      room = { map: new Map(), list: NO_CURSORS };
      this.cursorRooms.set(containerId, room);
    }
    if (!change(room.map)) return;
    room.list = Object.freeze([...room.map.values()]);
    for (const l of this.cursorListeners) l();
  }

  private clearCursors(containerId?: string): void {
    const ids = containerId ? [containerId] : [...this.cursorRooms.keys()];
    for (const id of ids) this.setCursors(id, (map) => map.size > 0 && (map.clear(), true));
  }

  constructor(private readonly now: () => number = Date.now) {}

  setSelf(userId: string | null): void {
    this.selfId = userId;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  room(containerId: string): RoomView {
    const r = this.rooms.get(containerId);
    if (!r) return EMPTY;
    // Typing fades by itself; drop what has run out when read.
    const t = this.now();
    if ([...r.typing.values()].some((e) => e.until <= t)) {
      for (const [k, e] of r.typing) if (e.until <= t) r.typing.delete(k);
      r.view = this.build(r);
    }
    return r.view;
  }

  /** The socket went down: everything here is unknown until it is back. */
  offline(): void {
    for (const r of this.rooms.values()) {
      r.live = false;
      r.people.clear();
      r.typing.clear();
      r.locks.clear();
      r.view = this.build(r);
    }
    this.clearCursors();
    this.emit();
  }

  forget(containerId: string): void {
    this.clearCursors(containerId);
    if (this.rooms.delete(containerId)) this.emit();
  }

  apply(msg: ServerMessage): void {
    switch (msg.type) {
      case 'subscribed': {
        const r = this.ensure(msg.containerId);
        r.live = true;
        r.role = msg.role;
        r.people = new Map(msg.presence.filter((p) => p.userId !== this.selfId).map((p) => [p.userId, p]));
        r.locks = new Map(msg.locks.filter((l) => l.holder).map((l) => [lockKey(l), l]));
        r.typing.clear();
        return this.changed(r);
      }
      case 'unsubscribed':
        return this.forget(msg.containerId);
      case 'presence': {
        if (msg.userId === this.selfId) return;
        const r = this.ensure(msg.containerId);
        if (msg.state === 'gone') {
          r.people.delete(msg.userId);
          r.typing.delete(msg.userId);
          this.setCursors(msg.containerId, (map) => map.delete(msg.userId));
        } else {
          r.people.set(msg.userId, { userId: msg.userId, displayName: msg.displayName, state: msg.state, ...(msg.viewing ? { viewing: msg.viewing } : {}) });
        }
        return this.changed(r);
      }
      case 'typing': {
        if (msg.userId === this.selfId) return;
        const r = this.ensure(msg.containerId);
        r.typing.set(msg.userId, {
          userId: msg.userId,
          displayName: msg.displayName,
          ...(msg.conversationId ? { conversationId: msg.conversationId } : {}),
          ...(msg.statementId ? { statementId: msg.statementId } : {}),
          until: this.now() + TYPING_SHOWN_MS,
        });
        return this.changed(r);
      }
      case 'cursor': {
        if (msg.userId === this.selfId) return;
        const name = this.rooms.get(msg.containerId)?.people.get(msg.userId)?.displayName ?? '';
        const entry: CursorEntry = { userId: msg.userId, displayName: name, boardId: msg.boardId, x: msg.x, y: msg.y, at: this.now() };
        this.setCursors(msg.containerId, (map) => (map.set(msg.userId, entry), true));
        return;
      }
      case 'lock-state': {
        const r = this.ensure(msg.containerId);
        if (msg.holder) r.locks.set(lockKey(msg), msg);
        else r.locks.delete(lockKey(msg));
        return this.changed(r);
      }
      default:
        return;
    }
  }

  private ensure(containerId: string): Room {
    let r = this.rooms.get(containerId);
    if (!r) {
      r = { live: false, role: null, people: new Map(), typing: new Map(), locks: new Map(), view: EMPTY };
      this.rooms.set(containerId, r);
    }
    return r;
  }

  private build(r: Room): RoomView {
    return Object.freeze({ live: r.live, role: r.role, people: [...r.people.values()], typing: [...r.typing.values()], locks: [...r.locks.values()] });
  }

  private changed(r: Room): void {
    r.view = this.build(r);
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
