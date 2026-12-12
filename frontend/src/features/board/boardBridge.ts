/**
 * The board and the conversation beside it talk through this small
 * registry (plan §4.1–§4.2), keyed by container, so neither imports
 * the other and either can be absent:
 *
 *   board → conversation   attach cards to the message being written
 *                          (⌘↵ on a selection, or a card dropped on
 *                          the conversation); show messages about a card
 *   conversation → board   show a card; which cards are in view (the
 *                          AI's context when nothing is referred to)
 *
 *   conversation → board   the AI's suggestions still waiting for an
 *                          answer, drawn on the board (dashed)
 *
 * Nothing here holds data: both sides read the shared repository (the
 * waiting suggestions are only what the open conversation shows now).
 */

import type { CanvasObjectRef } from '../../domain/canvas';

export interface BoardTarget {
  /** Bring the card into view and select it. Returns false when it is not on the board. */
  show(ref: CanvasObjectRef): boolean;
  /**
   * Light cards up for a moment (what the AI just changed), with an
   * optional line saying what this is. Returns false when none is on the board.
   */
  highlight(refs: readonly CanvasObjectRef[], caption?: string | null): boolean;
  /** Show the card, placing it in view first if it is not on the board yet. */
  bring(ref: CanvasObjectRef): void;
  /** Cards currently in view, top-most first. */
  visible(): CanvasObjectRef[];
}

export interface ConversationTarget {
  /** Add cards to the message being written, and focus it. */
  attach(refs: readonly CanvasObjectRef[]): void;
  /** Show only the messages about this card. */
  discuss(ref: CanvasObjectRef): void;
  /** Scroll to a message and highlight it (a card that came from it was clicked). */
  showMessage(messageId: string): void;
}

const boards = new Map<string, BoardTarget>();
const conversations = new Map<string, ConversationTarget>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

function register<T>(map: Map<string, T>, key: string, target: T): () => void {
  map.set(key, target);
  changed();
  return () => {
    if (map.get(key) === target) {
      map.delete(key);
      changed();
    }
  };
}

export function registerBoardTarget(key: string, target: BoardTarget): () => void {
  return register(boards, key, target);
}

export function registerConversationTarget(key: string, target: ConversationTarget): () => void {
  return register(conversations, key, target);
}

export function boardTarget(key: string): BoardTarget | null {
  return boards.get(key) ?? null;
}

export function conversationTarget(key: string): ConversationTarget | null {
  return conversations.get(key) ?? null;
}

/** Re-render when either side appears or goes. */
export function subscribeBridge(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Drag data for a message dragged onto the board. */
export const MESSAGE_DRAG_TYPE = 'application/x-studykit-message';

export interface MessageDragData {
  readonly messageId: string;
  /** The part selected when the drag started; null for the whole message. */
  readonly excerpt: string | null;
}

export function readMessageDrag(data: DataTransfer | null): MessageDragData | null {
  const raw = data?.getData(MESSAGE_DRAG_TYPE);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (typeof v.messageId !== 'string' || !v.messageId) return null;
    return { messageId: v.messageId, excerpt: typeof v.excerpt === 'string' && v.excerpt.trim() ? v.excerpt : null };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The AI's suggestions still waiting (AI agent plan §2): drawn on the board
// ---------------------------------------------------------------------------

export type BoardSuggestionMark =
  | { readonly messageId: string; readonly suggestionId: string; readonly op: 'remove'; readonly refs: readonly CanvasObjectRef[] }
  | {
      readonly messageId: string;
      readonly suggestionId: string;
      readonly op: 'relate';
      readonly evidenceId: string;
      readonly claimId: string;
      readonly relation: 'supports' | 'contradicts' | 'qualifies';
    };

const NO_MARKS: readonly BoardSuggestionMark[] = [];
const suggestionMarks = new Map<string, { readonly marks: readonly BoardSuggestionMark[]; readonly sig: string }>();
const markListeners = new Set<() => void>();

/** The open conversation says which suggestions wait for an answer. */
export function setBoardSuggestions(key: string, marks: readonly BoardSuggestionMark[]): void {
  const sig = marks.map((m) => `${m.messageId}:${m.suggestionId}`).join('|');
  if ((suggestionMarks.get(key)?.sig ?? '') === sig) return;
  if (marks.length === 0) suggestionMarks.delete(key);
  else suggestionMarks.set(key, { marks, sig });
  for (const l of markListeners) l();
}

export function boardSuggestions(key: string): readonly BoardSuggestionMark[] {
  return suggestionMarks.get(key)?.marks ?? NO_MARKS;
}

export function subscribeBoardSuggestions(listener: () => void): () => void {
  markListeners.add(listener);
  return () => markListeners.delete(listener);
}
