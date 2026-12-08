/**
 * v0.6 W5 (plan §5, §4.6): the group meeting agenda, drawn from the
 * discussion status — open disagreements first, then open questions,
 * what was decided (and overturned) since the last meeting, the to-dos
 * and what the research still lacks — and put on the board as a card.
 *
 * The card is ordinary text afterwards, so the group can add to it and
 * cross things off. At the end of the meeting a snapshot is taken
 * (`snapshots.ts`), so the next agenda, and the comparison, start there.
 */

import { itemIdFor, type BoardItem, type BoardSnapshot, type FreeCard } from '../../domain/board';
import { freeRef, type CanvasObjectRef } from '../../domain/canvas';
import type { Decision } from '../../domain/conversation';
import { newEntityMeta, type EntityContainer } from '../../domain/entityMeta';
import { plainText, readText } from '../../domain/text';
import type { DiscussionStatusData } from '../../features/conversation/status';
import { ensureBoardIn, newId, now, topZ, type BoardDeps } from './boardUseCases';

export const AGENDA_SECTIONS = ['disagreements', 'questions', 'decided', 'overturned', 'todos', 'gaps'] as const;
export type AgendaSectionKind = (typeof AGENDA_SECTIONS)[number];

export interface AgendaLine {
  readonly text: string;
  readonly ref?: CanvasObjectRef;
  readonly messageIds?: readonly string[];
}

export interface MeetingAgenda {
  /** The last meeting's snapshot it starts from; null for a first meeting. */
  readonly since: { readonly label: string; readonly takenAt: string } | null;
  /** Only sections with something in them, in AGENDA_SECTIONS order. */
  readonly sections: readonly { readonly kind: AgendaSectionKind; readonly lines: readonly AgendaLine[] }[];
}

/** At most this many lines a section; the rest are counted. */
export const AGENDA_SECTION_LIMIT = 8;

export interface AgendaInput {
  readonly status: DiscussionStatusData;
  /** Open disagreements in the project (on the board or not), with their questions. */
  readonly openDisagreements: readonly { readonly id: string; readonly question: string; readonly fromMessages?: readonly string[] }[];
  readonly decisions: readonly Decision[];
  readonly lastMeeting: BoardSnapshot | null;
  /** What the research still lacks, in words. */
  readonly gaps: readonly string[];
}

export function buildMeetingAgenda(input: AgendaInput): MeetingAgenda {
  const { status, lastMeeting } = input;
  const before = new Set(lastMeeting?.decisionIds ?? []);
  const decided: AgendaLine[] = input.decisions
    .filter((d) => d.status === 'active' && !before.has(d.id))
    .map((d) => ({ text: readText(d.statement), ref: { kind: 'decision', id: d.id } }));
  const overturned: AgendaLine[] = input.decisions
    .filter((d) => d.status === 'overturned' && before.has(d.id))
    .map((d) => ({ text: readText(d.statement), ref: { kind: 'decision', id: d.id } }));
  const disagreements: AgendaLine[] = [
    ...input.openDisagreements.map((d) => ({ text: d.question, ref: { kind: 'disagreement' as const, id: d.id }, messageIds: d.fromMessages ?? [] })),
    // Not yet raised as a disagreement, but the conversation suggests one.
    ...status.clashes.map((c) => ({ text: c.text, messageIds: c.messageIds })),
  ];
  const sections: Record<AgendaSectionKind, AgendaLine[]> = {
    disagreements,
    questions: status.openQuestions.map((q) => ({ text: q.text, messageIds: q.messageIds, ...(q.card ? { ref: q.card } : {}) })),
    decided,
    overturned,
    todos: status.todos.map((x) => ({ text: x.text, messageIds: x.messageIds, ...(x.card ? { ref: x.card } : {}) })),
    gaps: input.gaps.map((text) => ({ text })),
  };
  return {
    since: lastMeeting ? { label: lastMeeting.label, takenAt: lastMeeting.takenAt } : null,
    sections: AGENDA_SECTIONS.filter((k) => sections[k].length > 0).map((kind) => ({ kind, lines: sections[kind] })),
  };
}

export interface AgendaPhrases {
  readonly title: string;
  /** "Since {label}" / "First meeting". */
  readonly since: (label: string | null) => string;
  readonly heading: (kind: AgendaSectionKind) => string;
  readonly more: (count: number) => string;
  /** When there is nothing to discuss. */
  readonly nothing: string;
}

const one = (text: string, limit = 140): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
};

/** The agenda as the card's text: a title, then each section and its lines. */
export function agendaText(agenda: MeetingAgenda, phrases: AgendaPhrases): string {
  const out = [phrases.title, phrases.since(agenda.since?.label ?? null)];
  if (agenda.sections.length === 0) out.push('', phrases.nothing);
  for (const s of agenda.sections) {
    out.push('', phrases.heading(s.kind));
    for (const line of s.lines.slice(0, AGENDA_SECTION_LIMIT)) out.push(`· ${one(line.text)}`);
    if (s.lines.length > AGENDA_SECTION_LIMIT) out.push(phrases.more(s.lines.length - AGENDA_SECTION_LIMIT));
  }
  return out.join('\n');
}

export const AGENDA_CARD_SIZE = { w: 360, h: 420 } as const;

/** How tall the agenda card is for this text: room for its lines, within limits. */
export function agendaCardHeight(text: string): number {
  const lines = text.split('\n').length;
  return Math.max(200, Math.min(AGENDA_CARD_SIZE.h * 2, 72 + lines * 22));
}

/** Put the agenda on the board as a card of its own (an ordinary card, marked as an agenda). */
export async function addAgendaCard(
  deps: BoardDeps,
  container: EntityContainer,
  input: { readonly text: string; readonly at: { readonly x: number; readonly y: number } },
): Promise<{ readonly card: FreeCard; readonly item: BoardItem }> {
  return deps.repository.transact(container, (tx) => {
    ensureBoardIn(tx, deps, container);
    const at = now(deps);
    const card: FreeCard = {
      ...newEntityMeta({ id: newId(deps, 'fc'), container, actor: deps.actor, now: at }),
      text: plainText(input.text),
      hintRole: 'task',
      mark: 'agenda',
    };
    const ref = freeRef(card.id);
    const item: BoardItem = {
      ...newEntityMeta({ id: itemIdFor(container, ref), container, actor: deps.actor, now: at }),
      ref,
      x: input.at.x,
      y: input.at.y,
      w: AGENDA_CARD_SIZE.w,
      h: agendaCardHeight(input.text),
      z: topZ(tx) + 1,
      collapsed: false,
      excerptsDocked: true,
    };
    tx.save('free_card', card);
    tx.save('item', item);
    return { card, item };
  });
}
