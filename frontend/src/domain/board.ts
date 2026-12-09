/**
 * StudyKit v0.6 — `domain/board` (ADR-005 §4, plan §3, §7.5)
 *
 * The board is a view over the container's objects. Nothing on it is a
 * second copy of research data:
 *
 *   board      one per container: viewport, lens, named regions
 *   item       one per card on the board: which object, where, how big
 *   free_card  text typed straight onto the board that is not yet a
 *              point, excerpt or question
 *   group      a labelled area; visual only, owns nothing
 *   link       a line between two cards; visual unless `semanticRef`
 *              points at a real research link or disagreement
 *   snapshot   positions saved at a meeting, for "what changed since"
 *
 * v0.6 W5: a group can be a "writing alone" area (plan §5): cards
 * written in it are shown only to their author, with how many the
 * others wrote, until the person who started it reveals them all.
 *
 * Position is never meaning: moving a card changes nothing about what
 * it is or what it supports.
 *
 * Every record carries the common envelope (`EntityMeta`). Records are
 * small and separate (one per card) so a large board never becomes one
 * large record, and two people moving different cards never collide.
 */

import {
  COGNITIVE_ROLES,
  isCanvasObjectRef,
  type CanvasObjectRef,
  type CognitiveRole,
} from './canvas';
import {
  CONVERSATION_VALIDATORS,
  type Conversation,
  type ConversationMessage,
  type Decision,
  type DraftOutcome,
  type MemoryItem,
  type TidyRun,
  type CourseSetting,
  type MessageMark,
  type Skill,
  type StatusVerdict,
  conversationIdFor,
} from './conversation';
import { checkEntityMeta, containerKey, type EntityContainer, type EntityMeta } from './entityMeta';
import { isTextValue, readText, type TextValue } from './text';

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface BoardViewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export const BOARD_LENSES = ['board', 'outline', 'gaps'] as const;
export type BoardLens = (typeof BOARD_LENSES)[number];

export interface BoardRegion {
  readonly id: string;
  readonly name: string;
  readonly bounds: Bounds;
}

export interface Board extends EntityMeta {
  readonly viewport: BoardViewport;
  readonly lens: BoardLens;
  readonly regions: readonly BoardRegion[];
  /**
   * Old canvases and brainstorms already brought onto this board
   * (`canvas:<viewId>`, `brainstorm:<id>`), so removing what came over
   * does not bring it back on the next open.
   */
  readonly imported?: readonly string[];
}

export interface BoardItem extends EntityMeta {
  readonly ref: CanvasObjectRef;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Stacking order; higher draws on top. */
  readonly z: number;
  readonly collapsed: boolean;
  /** Excerpts shown tucked inside their source card (plan §3.1). */
  readonly excerptsDocked: boolean;
}

export interface FreeCard extends EntityMeta {
  readonly text: TextValue;
  /** What the author thinks it will become; a hint, not a type. */
  readonly hintRole: CognitiveRole;
  /**
   * The conversation messages it came from (dragged, marked or tidied
   * onto the board, plan §4.1). Clicking the card leads back to them.
   */
  readonly fromMessages?: readonly string[];
  /** For a card that came from marking a message: question or to-do. */
  readonly mark?: FreeCardMark;
  /** v0.6 W3: for a to-do, the member it is given to (a user id). */
  readonly assignee?: string;
  /**
   * v0.6 W5: written in a "writing alone" area (the group's id). Until
   * the area is revealed only its author sees it. Fixed when written.
   */
  readonly aloneIn?: string;
  /**
   * v0.6 S2: this card is the notes taken beside a source (a course's
   * slides): its id. One notes card per source.
   */
  readonly notesFor?: string;
  /** v0.6 S2: on a notes card, the questions in it already made into cards (their text). */
  readonly asked?: readonly string[];
  /** v0.6 S2: where in a source this came from (a question asked in the notes, at a page). */
  readonly at?: FreeCardSource;
  /** v0.6 S3: the back of a question card: the answer its author wrote. */
  readonly answer?: TextValue;
  /** v0.6 S4: an AI answer kept with the question (shown as the AI's). */
  readonly aiAnswer?: TextValue;
}

export interface FreeCardSource {
  readonly workId: string;
  /** 1-based. */
  readonly page?: number;
}

/** What a free card was made as: from a message, or a meeting agenda (W5). */
export const FREE_CARD_MARKS = ['question', 'todo', 'quote', 'parked', 'agenda'] as const;
export type FreeCardMark = (typeof FREE_CARD_MARKS)[number];

export interface BoardGroup extends EntityMeta {
  readonly name: string;
  readonly bounds: Bounds;
  /**
   * v0.6 W5: a "writing alone" area, started by this member, who alone
   * reveals it. Set when the group is made; never changed.
   */
  readonly aloneBy?: string;
  /** When the area was revealed. One-way. */
  readonly revealedAt?: string;
}

export const BOARD_LINK_STYLES = ['line', 'arrow', 'dashed'] as const;
export type BoardLinkStyle = (typeof BOARD_LINK_STYLES)[number];

/**
 * A real relation the line stands for. Supports / contradicts / qualifies
 * live in `research/link`, disagreements in `research/disagreement`;
 * the board only points at them (ADR-005 §4).
 */
export interface BoardSemanticRef {
  readonly type: 'link' | 'disagreement';
  readonly id: string;
}

export interface BoardLink extends EntityMeta {
  readonly from: CanvasObjectRef;
  readonly to: CanvasObjectRef;
  readonly style: BoardLinkStyle;
  readonly semanticRef?: BoardSemanticRef;
}

export interface SnapshotPosition {
  readonly ref: CanvasObjectRef;
  readonly x: number;
  readonly y: number;
  /** v0.6 W5: what the card said then, so a comparison reads in words. */
  readonly title?: string;
  /** v0.6 W5: e.g. a disagreement's 'open' / 'settled', a decision's status. */
  readonly state?: string;
}

/**
 * Positions at a moment, e.g. the end of a group meeting. Content is not
 * copied: it is read from the shared log at `headSeq` (null for a board
 * that has never synced). A snapshot is a record of the past and is
 * never edited.
 */
export interface BoardSnapshot extends EntityMeta {
  readonly takenAt: string;
  readonly label: string;
  readonly items: readonly SnapshotPosition[];
  readonly decisionIds: readonly string[];
  readonly headSeq: number | null;
}

export interface BoardEntities {
  board: Board;
  item: BoardItem;
  free_card: FreeCard;
  group: BoardGroup;
  link: BoardLink;
  snapshot: BoardSnapshot;
  // The conversation and what grows out of it (`domain/conversation`):
  // stored with the board so one transaction can write both.
  conversation: Conversation;
  message: ConversationMessage;
  mark: MessageMark;
  draft_outcome: DraftOutcome;
  verdict: StatusVerdict;
  decision: Decision;
  skill: Skill;
  memory: MemoryItem;
  tidy_run: TidyRun;
  course_setting: CourseSetting;
}

export type BoardEntityType = keyof BoardEntities;
export type BoardEntity = BoardEntities[BoardEntityType];

/** Storage order: also the order records are applied when loading. */
export const BOARD_ENTITY_TYPES: readonly BoardEntityType[] = [
  'board',
  'free_card',
  'item',
  'group',
  'link',
  'snapshot',
  'conversation',
  'message',
  'mark',
  'draft_outcome',
  'verdict',
  'decision',
  'skill',
  'memory',
  'tidy_run',
  'course_setting',
] as const;

export function isBoardEntityType(value: unknown): value is BoardEntityType {
  return typeof value === 'string' && (BOARD_ENTITY_TYPES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

function refKey(ref: CanvasObjectRef): string {
  return ref.kind === 'knowledge' ? `${ref.objectKind}:${ref.id}` : `${ref.kind}:${ref.id}`;
}

export function sameRef(a: CanvasObjectRef, b: CanvasObjectRef): boolean {
  return refKey(a) === refKey(b);
}

/**
 * The board's id is derived from its container, so two devices that
 * each open an empty project offline end up with the same board rather
 * than two competing ones.
 */
export function boardIdFor(container: EntityContainer): string {
  return `board:${containerKey(container)}`;
}

/**
 * An object appears at most once per board; its card's id is derived
 * from the container and the object, for the same reason as above.
 */
export function itemIdFor(container: EntityContainer, ref: CanvasObjectRef): string {
  return `item:${containerKey(container)}:${refKey(ref)}`;
}

// ---------------------------------------------------------------------------
// Validation (trust boundary: storage, sync, use-case input)
// ---------------------------------------------------------------------------

/** Board coordinates stay within ±10 million units; sizes are positive. */
export const MAX_COORDINATE = 10_000_000;
export const MAX_NAME_LENGTH = 200;
export const MAX_REGIONS = 200;
export const MAX_SNAPSHOT_ITEMS = 5_000;

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
}

function positive(value: unknown): value is number {
  return finite(value) && value > 0;
}

function boundsProblems(value: unknown, field: string): string[] {
  if (typeof value !== 'object' || value === null) return [`${field} must be an object`];
  const b = value as Record<string, unknown>;
  return finite(b.x) && finite(b.y) && positive(b.w) && positive(b.h)
    ? []
    : [`${field} needs finite x, y and a positive w, h`];
}

function name(value: unknown): boolean {
  return typeof value === 'string' && value.length <= MAX_NAME_LENGTH;
}

const VALIDATORS: { [T in BoardEntityType]: (v: Record<string, unknown>) => string[] } = {
  board(v) {
    const problems: string[] = [];
    const vp = v.viewport as Record<string, unknown> | undefined;
    if (!vp || !finite(vp.x) || !finite(vp.y) || !(typeof vp.zoom === 'number' && vp.zoom >= 0.05 && vp.zoom <= 8)) {
      problems.push('viewport needs finite x, y and a zoom between 0.05 and 8');
    }
    if (!(BOARD_LENSES as readonly unknown[]).includes(v.lens)) problems.push('lens is not a known lens');
    if (!Array.isArray(v.regions) || v.regions.length > MAX_REGIONS) {
      problems.push(`regions must be a list of at most ${MAX_REGIONS}`);
    } else {
      const ids = new Set<string>();
      v.regions.forEach((r: unknown, i: number) => {
        const region = (r ?? {}) as Record<string, unknown>;
        if (typeof region.id !== 'string' || region.id.length === 0 || ids.has(region.id)) {
          problems.push(`regions[${i}] needs a unique id`);
        } else {
          ids.add(region.id);
        }
        if (!name(region.name)) problems.push(`regions[${i}].name is too long or missing`);
        problems.push(...boundsProblems(region.bounds, `regions[${i}].bounds`));
      });
    }
    if (v.imported !== undefined && !(Array.isArray(v.imported) && v.imported.length <= 1000 && v.imported.every((x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= 200))) {
      problems.push('imported must be a list of ids');
    }
    return problems;
  },
  item(v) {
    const problems: string[] = [];
    if (!isCanvasObjectRef(v.ref)) problems.push('ref is not a valid object reference');
    if (!finite(v.x) || !finite(v.y) || !finite(v.z)) problems.push('x, y and z must be finite');
    if (!positive(v.w) || !positive(v.h)) problems.push('w and h must be positive');
    if (typeof v.collapsed !== 'boolean') problems.push('collapsed must be true or false');
    if (typeof v.excerptsDocked !== 'boolean') problems.push('excerptsDocked must be true or false');
    return problems;
  },
  free_card(v) {
    const problems: string[] = [];
    if (!isTextValue(v.text)) problems.push('text is not a valid text value');
    if (!(COGNITIVE_ROLES as readonly unknown[]).includes(v.hintRole)) problems.push('hintRole is not a known role');
    if (
      v.fromMessages !== undefined &&
      !(Array.isArray(v.fromMessages) && v.fromMessages.length <= 200 && v.fromMessages.every((id) => typeof id === 'string' && id.length > 0))
    ) {
      problems.push('fromMessages must be a list of message ids');
    }
    if (v.mark !== undefined && !(FREE_CARD_MARKS as readonly unknown[]).includes(v.mark)) problems.push('mark is not known');
    if (v.aloneIn !== undefined && !(typeof v.aloneIn === 'string' && v.aloneIn.length > 0 && v.aloneIn.length <= 200)) problems.push('aloneIn must be a group id');
    if (v.assignee !== undefined && !(typeof v.assignee === 'string' && v.assignee.length > 0 && v.assignee.length <= 200)) problems.push('assignee must be a user id');
    if (v.notesFor !== undefined && !(typeof v.notesFor === 'string' && v.notesFor.length > 0 && v.notesFor.length <= 200)) problems.push('notesFor must be a source id');
    if (
      v.asked !== undefined &&
      !(Array.isArray(v.asked) && v.asked.length <= 500 && v.asked.every((q) => typeof q === 'string' && q.length > 0 && q.length <= 2000))
    ) {
      problems.push('asked must be a list of questions');
    }
    if (v.at !== undefined) {
      const at = v.at as { workId?: unknown; page?: unknown } | null;
      const ok =
        typeof at === 'object' &&
        at !== null &&
        typeof at.workId === 'string' &&
        at.workId.length > 0 &&
        (at.page === undefined || (Number.isInteger(at.page) && (at.page as number) >= 1));
      if (!ok) problems.push('at must name a source and, if given, a page from 1');
    }
    if (v.answer !== undefined && !isTextValue(v.answer)) problems.push('answer is not a valid text value');
    if (v.aiAnswer !== undefined && !isTextValue(v.aiAnswer)) problems.push('aiAnswer is not a valid text value');
    return problems;
  },
  group(v) {
    const problems: string[] = [];
    if (!name(v.name)) problems.push('name is too long or missing');
    problems.push(...boundsProblems(v.bounds, 'bounds'));
    if (v.aloneBy !== undefined && !(typeof v.aloneBy === 'string' && v.aloneBy.length > 0 && v.aloneBy.length <= 200)) problems.push('aloneBy must be a user id');
    if (v.revealedAt !== undefined && !(typeof v.revealedAt === 'string' && !Number.isNaN(Date.parse(v.revealedAt)))) problems.push('revealedAt is not a date');
    if (v.revealedAt !== undefined && v.aloneBy === undefined) problems.push('only a writing-alone area is revealed');
    return problems;
  },
  link(v) {
    const problems: string[] = [];
    if (!isCanvasObjectRef(v.from) || !isCanvasObjectRef(v.to)) problems.push('from and to must be valid object references');
    else if (sameRef(v.from, v.to)) problems.push('a link needs two different cards');
    if (!(BOARD_LINK_STYLES as readonly unknown[]).includes(v.style)) problems.push('style is not a known style');
    if (v.semanticRef !== undefined) {
      const s = v.semanticRef as Record<string, unknown> | null;
      if (!s || (s.type !== 'link' && s.type !== 'disagreement') || typeof s.id !== 'string' || s.id.length === 0) {
        problems.push('semanticRef must name a research link or disagreement');
      }
    }
    return problems;
  },
  snapshot(v) {
    const problems: string[] = [];
    if (typeof v.takenAt !== 'string' || Number.isNaN(Date.parse(v.takenAt))) problems.push('takenAt is not a date');
    if (!name(v.label)) problems.push('label is too long or missing');
    if (!Array.isArray(v.items) || v.items.length > MAX_SNAPSHOT_ITEMS) {
      problems.push(`items must be a list of at most ${MAX_SNAPSHOT_ITEMS}`);
    } else if (!v.items.every((p: unknown) => {
      const pos = (p ?? {}) as Record<string, unknown>;
      return (
        isCanvasObjectRef(pos.ref) &&
        finite(pos.x) &&
        finite(pos.y) &&
        (pos.title === undefined || (typeof pos.title === 'string' && pos.title.length <= 300)) &&
        (pos.state === undefined || (typeof pos.state === 'string' && pos.state.length <= 40))
      );
    })) {
      problems.push('every snapshot position needs a ref and finite x, y');
    }
    if (!Array.isArray(v.decisionIds) || !v.decisionIds.every((id: unknown) => typeof id === 'string')) {
      problems.push('decisionIds must be a list of ids');
    }
    if (v.headSeq !== null && !(Number.isInteger(v.headSeq) && (v.headSeq as number) >= 0)) {
      problems.push('headSeq must be null or a non-negative integer');
    }
    return problems;
  },
  ...CONVERSATION_VALIDATORS,
};

/** Problems with a record of `type`, as readable sentences; empty when valid. */
export function checkBoardEntity(type: BoardEntityType, value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['record must be an object'];
  const record = value as Record<string, unknown>;
  return [...checkEntityMeta(record), ...VALIDATORS[type](record)];
}

export function isBoardEntity<T extends BoardEntityType>(type: T, value: unknown): value is BoardEntities[T] {
  return checkBoardEntity(type, value).length === 0;
}

// ---------------------------------------------------------------------------
// Whole-board rules
// ---------------------------------------------------------------------------

/** Everything on one container's board, as stored. */
export interface BoardRecords {
  readonly board: Board | null;
  readonly items: ReadonlyMap<string, BoardItem>;
  readonly freeCards: ReadonlyMap<string, FreeCard>;
  readonly groups: ReadonlyMap<string, BoardGroup>;
  readonly links: ReadonlyMap<string, BoardLink>;
  readonly snapshots: ReadonlyMap<string, BoardSnapshot>;
  readonly conversation?: Conversation | null;
  readonly messages?: ReadonlyMap<string, ConversationMessage>;
  readonly marks?: ReadonlyMap<string, MessageMark>;
  readonly draftOutcomes?: ReadonlyMap<string, DraftOutcome>;
  readonly decisions?: ReadonlyMap<string, Decision>;
}

/**
 * Rules that span records, checked on the state a write would produce:
 *   - the board record has the container's board id;
 *   - an object has at most one card, and that card has the derived id;
 *   - a free card and its card on the board exist together;
 *   - both ends of every link are cards on the board.
 * Returns readable problems; empty when consistent.
 */
export function checkBoardConsistency(container: EntityContainer, records: BoardRecords): string[] {
  const problems: string[] = [];
  if (records.board && records.board.id !== boardIdFor(container)) {
    problems.push(`the board for this container must have id ${boardIdFor(container)}`);
  }
  const refsOnBoard = new Set<string>();
  for (const item of records.items.values()) {
    const key = refKey(item.ref);
    if (refsOnBoard.has(key)) problems.push(`${key} is on the board twice`);
    refsOnBoard.add(key);
    if (item.id !== itemIdFor(container, item.ref)) problems.push(`card ${item.id} must have id ${itemIdFor(container, item.ref)}`);
    if (item.ref.kind === 'free' && !records.freeCards.has(item.ref.id)) {
      problems.push(`card ${item.id} shows free card ${item.ref.id}, which does not exist`);
    }
  }
  for (const card of records.freeCards.values()) {
    if (!refsOnBoard.has(`free:${card.id}`)) problems.push(`free card ${card.id} is not on the board`);
  }
  for (const link of records.links.values()) {
    for (const end of [link.from, link.to]) {
      if (!refsOnBoard.has(refKey(end))) problems.push(`link ${link.id} points at ${refKey(end)}, which is not on the board`);
    }
  }
  if (records.conversation && records.conversation.id !== conversationIdFor(container)) {
    problems.push(`the conversation for this container must have id ${conversationIdFor(container)}`);
  }
  const messages = records.messages ?? new Map<string, ConversationMessage>();
  for (const mark of records.marks?.values() ?? []) {
    if (!messages.has(mark.messageId)) problems.push(`mark ${mark.id} is on message ${mark.messageId}, which does not exist`);
  }
  for (const outcome of records.draftOutcomes?.values() ?? []) {
    const message = messages.get(outcome.messageId);
    // A draft card, or (v0.6) a suggestion answered the same way.
    const hasDraft = message?.embeds.some(
      (e) => (e.type === 'draft' && e.draft.draftId === outcome.draftId) || (e.type === 'suggestion' && e.suggestion.suggestionId === outcome.draftId),
    );
    if (!hasDraft) problems.push(`draft outcome ${outcome.id} is for a draft that does not exist`);
  }
  const decisions = records.decisions ?? new Map<string, Decision>();
  for (const decision of decisions.values()) {
    for (const other of [decision.supersedes, decision.supersededBy]) {
      if (other !== null && !decisions.has(other)) problems.push(`decision ${decision.id} links decision ${other}, which does not exist`);
    }
  }
  return problems;
}

const QUESTION_END = /[?？]\s*$/;

/** Text written as a question: it ends in a question mark. */
export function isQuestionText(text: string): boolean {
  return QUESTION_END.test(text.trim());
}

/**
 * A question card: made as one (a question in the notes beside the
 * slides, an old course's question), or a plain card written on the
 * board that ends in a question mark. A card marked as something else
 * (a to-do, a quote…) is not one.
 */
export function isQuestionCard(card: FreeCard): boolean {
  if (card.mark === 'question' || card.hintRole === 'question') return true;
  if (card.mark || card.notesFor) return false;
  return isQuestionText(readText(card.text));
}
