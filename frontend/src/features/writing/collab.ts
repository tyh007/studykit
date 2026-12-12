/**
 * v0.6 W4 (plan §7.6): what the writer needs to know about the other
 * people writing the same text, supplied by the app (the socket and the
 * sync engine live there). Without it the writer works alone.
 *
 *   mode  'off'      nobody else can be writing it (not shared, or no
 *                    real-time channel): every paragraph is free; a save
 *                    made from an old version is still kept aside
 *         'live'     one person per paragraph: a paragraph is taken when
 *                    someone starts changing it and freed when they leave
 *                    it, stop typing for 30 s, or lose their connection
 *         'offline'  the channel dropped: the paragraphs this person
 *                    already held, and the ones they add, stay theirs to
 *                    change; the rest wait for the connection
 */

import React from 'react';
import type { KeptAside } from '../../application/sync/keptAside';

export type WritingMode = 'off' | 'live' | 'offline';

export interface WritingPerson {
  readonly userId: string;
  readonly name: string;
}

export interface WritingCollab {
  readonly me: string;
  readonly mode: WritingMode;
  /** May change the text (owner, editor; or the only person). */
  readonly canWrite: boolean;
  /** Paragraphs someone else is changing now: statement id → who. */
  readonly holders: ReadonlyMap<string, WritingPerson>;
  /** Paragraphs someone else is typing in now: statement id → who. */
  readonly typing: ReadonlyMap<string, WritingPerson>;
  /** userId → display name. */
  readonly names: Readonly<Record<string, string>>;
  /** The project's members, for who looks after a section. */
  readonly members: readonly WritingPerson[];
  /** Paragraphs this device changed while someone else did too, waiting for a choice. */
  readonly kept: readonly KeptAside[];
  acquire(statementId: string): void;
  renew(statementId: string): void;
  release(statementId: string): void;
  typed(statementId: string): void;
  /** The choice is made (theirs, mine, or a mix written afterwards). */
  resolveKept(statementId: string): void;
  /** A section was given to someone: the app adds the task card (plan §5). */
  ownerSet?(input: { readonly sectionId: string; readonly outputTitle: string; readonly sectionTitle: string; readonly sectionNumber: number; readonly owner: string | null }): void;
}

export const SOLO_WRITING: WritingCollab = {
  me: 'local',
  mode: 'off',
  canWrite: true,
  holders: new Map(),
  typing: new Map(),
  names: {},
  members: [],
  kept: [],
  acquire: () => undefined,
  renew: () => undefined,
  release: () => undefined,
  typed: () => undefined,
  resolveKept: () => undefined,
};

/** For editors deeper in a tree (the full document editor): the same, from the app. */
export const WritingCollabContext = React.createContext<WritingCollab>(SOLO_WRITING);

/** How long a lock lives without a renew on the server; the writer renews well before. */
export const LOCK_RENEW_MS = 10_000;
/** No typing for this long: the paragraph is left (plan §7.6). */
export const IDLE_RELEASE_MS = 30_000;
/** A pause in typing this long saves, so others see it within about 2 s. */
export const SAVE_DELAY_MS = 700;
/** A paragraph someone else changed stays marked this long. */
export const CHANGED_SHOWN_MS = 6000;
