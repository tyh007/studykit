/**
 * v0.6 W3 (ADR-005 §8): the client end of `GET /api/collab/ws`.
 *
 * The socket never carries data. It says when there is something new
 * (`head`, then the client pulls over HTTP) and carries what nobody
 * stores: who is here, who is typing, who is editing which text.
 *
 * - The token goes in the first message, never in the URL.
 * - Dropped connections come back by themselves (1 s, doubling, up to
 *   30 s, with jitter) and subscribe again; `onReconnect` lets the app
 *   pull what it missed.
 * - Messages sent while the socket is down are dropped: presence, typing
 *   and cursors are only worth sending now. Locks are re-taken by the
 *   editor that still wants them.
 */

export type SocketStatus = 'off' | 'connecting' | 'open' | 'closed';

export type ServerMessage =
  | { type: 'auth-ok'; userId: string }
  | { type: 'subscribed'; containerId: string; role: string; head: { seq: number; hash: string } | null; presence: PresenceEntry[]; locks: LockState[] }
  | { type: 'unsubscribed'; containerId: string; reason?: string }
  | { type: 'head'; containerId: string; seq: number; hash: string }
  | ({ type: 'presence'; containerId: string } & PresenceEntry)
  | { type: 'typing'; containerId: string; userId: string; displayName: string; conversationId?: string; statementId?: string }
  | ({ type: 'lock-state' } & LockState)
  | { type: 'cursor'; containerId: string; userId: string; boardId: string; x: number; y: number }
  | { type: 'pong' }
  | { type: 'error'; code: string; message: string; ref?: string };

export interface PresenceEntry {
  readonly userId: string;
  readonly displayName: string;
  readonly state: 'active' | 'idle' | 'gone';
  readonly viewing?: { readonly type: string; readonly id: string };
}

export interface LockState {
  readonly containerId: string;
  readonly resource: { readonly type: string; readonly id: string };
  readonly holder?: string;
  readonly holderName?: string;
  readonly expiresAt?: string;
}

interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface CollabSocketOptions {
  readonly url: string;
  readonly token: () => string | null;
  readonly createSocket?: (url: string) => SocketLike;
  readonly onMessage?: (msg: ServerMessage) => void;
  readonly onStatus?: (status: SocketStatus) => void;
  /** After every successful (re)connection, once subscribed again. */
  readonly onReconnect?: () => void;
  readonly heartbeatMs?: number;
  readonly random?: () => number;
}

const OPEN = 1;

/** `/api` (same origin) or `https://host/api` → the socket URL. */
export function collabSocketUrl(apiBase: string, location: { protocol: string; host: string }): string {
  if (/^https?:\/\//i.test(apiBase)) return `${apiBase.replace(/^http/i, 'ws').replace(/\/$/, '')}/collab/ws`;
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}${apiBase.replace(/\/$/, '')}/collab/ws`;
}

export class CollabSocket {
  private socket: SocketLike | null = null;
  private status: SocketStatus = 'off';
  private authed = false;
  private stopped = true;
  private attempt = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private readonly subs = new Set<string>();

  constructor(private readonly options: CollabSocketOptions) {}

  get state(): SocketStatus {
    return this.status;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.stopBeat();
    const s = this.socket;
    this.socket = null;
    this.authed = false;
    if (s) {
      s.onclose = null;
      s.close(1000, 'stopped');
    }
    this.setStatus('off');
  }

  subscribe(containerId: string): void {
    if (this.subs.has(containerId)) return;
    this.subs.add(containerId);
    this.sendNow({ type: 'subscribe', containerId });
  }

  unsubscribe(containerId: string): void {
    if (!this.subs.delete(containerId)) return;
    this.sendNow({ type: 'unsubscribe', containerId });
  }

  subscriptions(): string[] {
    return [...this.subs];
  }

  presence(containerId: string, state: 'active' | 'idle', viewing?: { type: string; id: string }): void {
    this.sendNow({ type: 'presence', containerId, state, ...(viewing ? { viewing } : {}) });
  }

  typing(containerId: string, where: { conversationId: string } | { statementId: string }): void {
    this.sendNow({ type: 'typing', containerId, ...where });
  }

  lock(kind: 'lock-acquire' | 'lock-renew' | 'lock-release', containerId: string, resource: { type: string; id: string }): void {
    this.sendNow({ type: kind, containerId, resource });
  }

  cursor(containerId: string, boardId: string, x: number, y: number): void {
    this.sendNow({ type: 'cursor', containerId, boardId, x, y });
  }

  // -------------------------------------------------------------------------

  private setStatus(next: SocketStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.options.onStatus?.(next);
  }

  private sendNow(msg: Record<string, unknown>): void {
    if (!this.authed || !this.socket || this.socket.readyState !== OPEN) return;
    this.socket.send(JSON.stringify(msg));
  }

  private open(): void {
    const token = this.options.token();
    if (!token) {
      // Not signed in (yet): try again later, the token may arrive.
      this.schedule();
      return;
    }
    this.setStatus('connecting');
    let s: SocketLike;
    try {
      s = this.options.createSocket ? this.options.createSocket(this.options.url) : (new WebSocket(this.options.url) as unknown as SocketLike);
    } catch {
      this.schedule();
      return;
    }
    this.socket = s;
    s.onopen = () => s.send(JSON.stringify({ type: 'auth', token }));
    s.onmessage = (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      if (msg.type === 'auth-ok') {
        this.authed = true;
        this.attempt = 0;
        this.setStatus('open');
        for (const id of this.subs) s.send(JSON.stringify({ type: 'subscribe', containerId: id }));
        this.startBeat();
        this.options.onReconnect?.();
      }
      if (msg.type === 'unsubscribed') this.subs.delete(msg.containerId);
      this.options.onMessage?.(msg);
    };
    s.onerror = () => {
      // onclose follows and schedules the retry.
    };
    s.onclose = (ev) => {
      if (this.socket !== s) return;
      this.socket = null;
      this.authed = false;
      this.stopBeat();
      this.setStatus('closed');
      // A refused token is not retried until the app starts the socket again.
      if (ev.code === 4401) {
        this.stopped = true;
        return;
      }
      this.schedule();
    };
  }

  private schedule(): void {
    if (this.stopped || this.retry) return;
    const base = Math.min(30_000, 1000 * 2 ** this.attempt);
    const delay = Math.round(base * (0.75 + (this.options.random ?? Math.random)() * 0.5));
    this.attempt = Math.min(this.attempt + 1, 6);
    this.retry = setTimeout(() => {
      this.retry = null;
      if (!this.stopped) this.open();
    }, delay);
  }

  private startBeat(): void {
    this.stopBeat();
    this.beat = setInterval(() => this.sendNow({ type: 'ping' }), this.options.heartbeatMs ?? 25_000);
  }

  private stopBeat(): void {
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
  }
}
