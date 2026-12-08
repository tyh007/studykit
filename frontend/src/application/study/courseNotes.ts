/**
 * StudyKit v0.6 S2 — notes beside a course's slides.
 *
 * Notes are one page of text per slides deck (plan §8 decision 1): a free
 * card on the course's board that names its source (`notesFor`). Opening
 * the slides opens the notes beside them; typing goes on without
 * interruption.
 *
 *   - **Where it was written**: a new paragraph written while a different
 *     page is shown starts with a page tag, `[p.3]`. It is plain text, so
 *     it survives editing, syncing and copying.
 *   - **Questions**: a sentence ending in "?" or "？" becomes a question
 *     card next to the notes, once (no dialog). The card remembers the
 *     slides and page it was asked at. Editing or removing the card later
 *     does not bring it back.
 */

import { itemIdFor, type BoardItem, type FreeCard } from '../../domain/board';
import { freeRef } from '../../domain/canvas';
import { newEntityMeta, touchMeta, type EntityContainer } from '../../domain/entityMeta';
import { plainText, readText, writeText } from '../../domain/text';
import { DEFAULT_CARD_SIZE, ensureBoardIn, newId, now, topZ, type BoardDeps } from '../board/boardUseCases';

/** `[p.3] ` at the start of a paragraph: the page shown when it was written. */
const PAGE_TAG = /^\[p\.(\d+)\]\s?/;

export function pageTag(page: number): string {
  return `[p.${page}] `;
}

/** The page a line was written at: its own tag, or the nearest one above. */
export function pageAtLine(lines: readonly string[], index: number): number | undefined {
  for (let i = Math.min(index, lines.length - 1); i >= 0; i--) {
    const m = PAGE_TAG.exec(lines[i]!);
    if (m) return Number(m[1]);
  }
  return undefined;
}

/**
 * After typing: if the line at `caret` has just stopped being empty and
 * the page shown differs from the page of the notes above, start it with
 * a page tag. Returns the new text and caret, or null to leave it as is.
 */
export function tagNewParagraph(
  before: string,
  after: string,
  caret: number,
  page: number,
): { readonly text: string; readonly caret: number } | null {
  const lineStart = after.lastIndexOf('\n', caret - 1) + 1;
  const lineEnd = after.indexOf('\n', caret) === -1 ? after.length : after.indexOf('\n', caret);
  const line = after.slice(lineStart, lineEnd);
  if (line.trim().length === 0 || PAGE_TAG.test(line)) return null;
  // The same line before this keystroke: it must have been empty (a new paragraph).
  const linesBefore = before.split('\n');
  const index = after.slice(0, lineStart).split('\n').length - 1;
  if (linesBefore.length !== after.split('\n').length || (linesBefore[index] ?? '').trim().length > 0) return null;
  if (pageAtLine(after.split('\n'), index - 1) === page) return null;
  const tag = pageTag(page);
  return { text: after.slice(0, lineStart) + tag + after.slice(lineStart), caret: caret + tag.length };
}

export interface NotesQuestion {
  readonly text: string;
  readonly page?: number;
  /** The line it is on (0-based). */
  readonly line: number;
}

const SENTENCE_END = /(?<=[。！？!?.])\s*/u;

/** The questions in notes: sentences ending in "?" or "？", with the page they were written at. */
export function questionsInNotes(text: string): NotesQuestion[] {
  const lines = text.split('\n');
  const out: NotesQuestion[] = [];
  const seen = new Set<string>();
  lines.forEach((raw, index) => {
    const line = raw.replace(PAGE_TAG, '');
    for (const part of line.split(SENTENCE_END)) {
      const sentence = part.trim().replace(/^[-*•]\s+/, '');
      if (sentence.length < 2 || !/[?？]$/.test(sentence) || seen.has(sentence)) continue;
      seen.add(sentence);
      const page = pageAtLine(lines, index);
      out.push({ text: sentence, ...(page !== undefined ? { page } : {}), line: index });
    }
  });
  return out;
}

/** The notes card for a source, if there is one. */
export function findNotes(cards: readonly FreeCard[], workId: string): FreeCard | null {
  return cards.find((c) => c.notesFor === workId) ?? null;
}

/** Notes and questions sit at the right of the slides card. */
const GAP = 40;
export const NOTES_CARD_SIZE = { w: 320, h: 260 } as const;

/**
 * The notes card for `workId`, made (beside the slides card, if it is on
 * the board) the first time something is written.
 */
export async function ensureNotes(deps: BoardDeps, container: EntityContainer, workId: string, slidesItemId?: string): Promise<FreeCard> {
  return deps.repository.transact(container, (tx) => {
    const existing = tx.list('free_card').find((c) => c.notesFor === workId);
    if (existing) return existing;
    ensureBoardIn(tx, deps, container);
    const at = now(deps);
    const slides = slidesItemId ? tx.get('item', slidesItemId) : null;
    const card: FreeCard = {
      ...newEntityMeta({ id: newId(deps, 'fc'), container, actor: deps.actor, now: at }),
      text: plainText(''),
      hintRole: 'free',
      notesFor: workId,
    };
    const ref = freeRef(card.id);
    const item: BoardItem = {
      ...newEntityMeta({ id: itemIdFor(container, ref), container, actor: deps.actor, now: at }),
      ref,
      x: slides ? slides.x + slides.w + GAP : 0,
      y: slides ? slides.y : 0,
      ...NOTES_CARD_SIZE,
      z: topZ(tx) + 1,
      collapsed: false,
      excerptsDocked: true,
    };
    tx.save('free_card', card);
    tx.save('item', item);
    return card;
  });
}

/**
 * Save the notes, and make a question card for each question in them
 * not yet made into one. Returns the new question cards.
 */
export async function saveNotes(
  deps: BoardDeps,
  container: EntityContainer,
  cardId: string,
  text: string,
  options: {
    /** The line still being typed: its questions wait until it is left (they may still change). */
    readonly writingLine?: number;
  } = {},
): Promise<FreeCard[]> {
  return deps.repository.transact(container, (tx) => {
    const card = tx.get('free_card', cardId);
    if (!card) throw new Error(`Notes card ${cardId} is not on this board`);
    const asked = new Set(card.asked ?? []);
    const fresh = card.notesFor
      ? questionsInNotes(text).filter((q) => !asked.has(q.text) && q.line !== options.writingLine)
      : [];
    if (readText(card.text) === text && fresh.length === 0) return [];
    const at = now(deps);
    tx.save('free_card', {
      ...touchMeta(card, deps.actor, at),
      text: writeText(card.text, text, deps.actor),
      ...(fresh.length > 0 ? { asked: [...(card.asked ?? []), ...fresh.map((q) => q.text)] } : {}),
    });
    if (fresh.length === 0) return [];
    const notesItem = tx.get('item', itemIdFor(container, freeRef(card.id)));
    const made: FreeCard[] = [];
    fresh.forEach((q, i) => {
      const question: FreeCard = {
        ...newEntityMeta({ id: newId(deps, 'fc'), container, actor: deps.actor, now: at }),
        text: plainText(q.text),
        hintRole: 'question',
        mark: 'question',
        at: { workId: card.notesFor!, ...(q.page !== undefined ? { page: q.page } : {}) },
      };
      const ref = freeRef(question.id);
      const row = (card.asked?.length ?? 0) + i;
      tx.save('free_card', question);
      tx.save('item', {
        ...newEntityMeta({ id: itemIdFor(container, ref), container, actor: deps.actor, now: at }),
        ref,
        x: notesItem ? notesItem.x + notesItem.w + GAP : 0,
        y: (notesItem ? notesItem.y : 0) + row * (DEFAULT_CARD_SIZE.h + 16),
        ...DEFAULT_CARD_SIZE,
        z: topZ(tx) + 1,
        collapsed: false,
        excerptsDocked: true,
      });
      made.push(question);
    });
    return made;
  });
}
