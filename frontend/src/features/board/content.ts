/**
 * What the board shows inside cards that point at research objects
 * (plan §3.1, §3.2). The board never reads research storage itself:
 * the app layer turns the project's sources, excerpts and points into
 * this read-only shape, and keeps it current.
 *
 * Content is looked up by id at render time, so a card always shows the
 * object as it is now — editing an excerpt in the reader changes its
 * card on the board, and a deleted object shows as gone.
 */

import type React from 'react';
import { knowledgeRef, type CanvasObjectRef } from '../../domain/canvas';
import type { IconName } from '../../components/ui/Icons';

export interface BoardSource {
  readonly id: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly year?: number;
  readonly venue?: string;
  /** Has a file that can be opened in the reader. */
  readonly readable: boolean;
}

export interface BoardExcerpt {
  readonly id: string;
  readonly workId: string;
  readonly quote: string;
  /** The reader's own words about it; may be empty. */
  readonly note: string;
  /** 1-based page, when the excerpt has one. */
  readonly page?: number;
  /** Checked against the source (only checked excerpts can back a view in a disagreement). */
  readonly verified?: boolean;
  /** W7: taken from the user's evidence library (the project it was verified in). */
  readonly reusedFrom?: string;
}

export interface BoardPoint {
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

/**
 * A piece of writing (plan §3.1 文稿卡, W4): what its card shows. The
 * text itself is opened in place (`renderWriter`).
 */
export interface BoardOutput {
  readonly id: string;
  readonly title: string;
  readonly sections: readonly { readonly id: string; readonly title: string; readonly owner?: string }[];
  readonly paragraphs: number;
  /** Paragraphs with at least one source behind them. */
  readonly backed: number;
  readonly words: number;
  readonly updatedAt: string;
  /** Who changed it last (user id), when recorded. */
  readonly updatedBy?: string;
}

/** What an excerpt does for a point (ADR-003): the meaning of a line between them. */
export type BoardRelationKind = 'supports' | 'contradicts' | 'qualifies';
export const BOARD_RELATION_KINDS: readonly BoardRelationKind[] = ['supports', 'contradicts', 'qualifies'];

/**
 * A real relation between an excerpt and a point. On the board it is
 * drawn as a line between their cards whenever both are there; the
 * board keeps no copy of it (plan §7.3: the meaningful line *is* the
 * relation).
 */
export interface BoardRelation {
  readonly id: string;
  readonly pointId: string;
  readonly excerptId: string;
  readonly relation: BoardRelationKind;
}

/**
 * Something still missing (plan §3.4, the gaps lens). The app finds
 * the gaps in the research (points, excerpts, disagreements); the board
 * adds its own (questions written on it that nothing answers yet).
 */
export type BoardGapKind =
  | 'no-support'
  | 'single-source'
  | 'contested'
  | 'no-reasoning'
  | 'unconnected-excerpt'
  | 'open-disagreement'
  | 'open-question';

/** Most pressing first: this is the order of the gap list. */
export const BOARD_GAP_ORDER: readonly BoardGapKind[] = [
  'no-support',
  'contested',
  'open-disagreement',
  'single-source',
  'no-reasoning',
  'open-question',
  'unconnected-excerpt',
];

export interface BoardGap {
  readonly kind: BoardGapKind;
  /** The card it is about (a point, an excerpt, a question card); null when there is none. */
  readonly ref: CanvasObjectRef | null;
  /** What it is about, for the list. */
  readonly title: string;
}

/** A disagreement as its card shows it (plan §4.3, W5). */
export interface BoardDisagreement {
  readonly id: string;
  readonly question: string;
  /** The point it is about, if any. */
  readonly pointTitle?: string;
  readonly claimId: string | null;
  readonly status: 'open' | 'settled';
  readonly createdBy: string;
  readonly createdAt: string;
  readonly fromMessages?: readonly string[];
  readonly positions: readonly BoardDisagreementPosition[];
  readonly outcome?: { readonly summary: string; readonly positionId: string | null; readonly settledBy: string; readonly settledAt: string };
  readonly decisionId?: string;
}

export interface BoardDisagreementPosition {
  readonly id: string;
  readonly stance: string;
  /** Who holds it: a member's id when known, else the name written down. */
  readonly holderId?: string;
  readonly holder: string;
  readonly authorId: string;
  readonly fromMessages?: readonly string[];
  /** The checked excerpts behind it, as copied when attached (kept even if the excerpt goes). */
  readonly evidence: readonly { readonly evidenceId: string; readonly quote: string; readonly source: string; readonly page?: number }[];
}

export interface BoardContent {
  /** False until the first read finishes; cards show nothing rather than "gone". */
  readonly loaded: boolean;
  /** In the order the drawer lists them. */
  readonly sources: readonly BoardSource[];
  readonly sourcesById: ReadonlyMap<string, BoardSource>;
  /** Per source, in reading order (page, then position). */
  readonly excerptsByWork: ReadonlyMap<string, readonly BoardExcerpt[]>;
  readonly excerptsById: ReadonlyMap<string, BoardExcerpt>;
  readonly pointsById: ReadonlyMap<string, BoardPoint>;
  /** The project's writing (W4); absent where there is none to show. */
  readonly outputsById?: ReadonlyMap<string, BoardOutput>;
  /** The project's disagreements (W5), for disagreement cards and the status. */
  readonly disagreementsById?: ReadonlyMap<string, BoardDisagreement>;
  /**
   * The argument, for the outline lens (plan §3.4): every point of the
   * project in argument order, with its four slots. Its order is the
   * argument's, not the board's. Absent where there is no argument.
   */
  readonly argument?: readonly BoardArgumentPoint[];
  /** Every excerpt–point relation of the project. */
  readonly relations?: readonly BoardRelation[];
  /** What the research still lacks (the board adds unanswered questions itself). */
  readonly gaps?: readonly BoardGap[];
}

/** One part of a point (ADR-003): what supports it, why it holds, what is against it, its limits. */
export type BoardArgumentSlot = 'evidence' | 'reasoning' | 'counter' | 'limits';

/** An excerpt cited in a point. */
export interface BoardArgumentCite {
  /** The link between point and excerpt. */
  readonly id: string;
  readonly excerptId: string;
  readonly workId: string;
  readonly quote: string;
  readonly note: string;
  readonly page?: number;
}

export interface BoardArgumentPoint {
  readonly id: string;
  readonly title: string;
  /** "Why it holds"; empty when not written yet. */
  readonly reasoning: string;
  readonly evidence: readonly BoardArgumentCite[];
  readonly counter: readonly BoardArgumentCite[];
  readonly limits: readonly BoardArgumentCite[];
  /** Looked for counter-evidence and found none. */
  readonly noCounter: boolean;
  /** Considered the limits and found none worth stating. */
  readonly noLimits: boolean;
  /** Slots still empty, in reading order. */
  readonly gaps: readonly BoardArgumentSlot[];
}

export const EMPTY_BOARD_CONTENT: BoardContent = {
  loaded: false,
  sources: [],
  sourcesById: new Map(),
  excerptsByWork: new Map(),
  excerptsById: new Map(),
  pointsById: new Map(),
};

/**
 * A source read inside its card (plan §3.1). The board owns which card
 * is open and on which page; the reader (supplied by the app, so the
 * board never loads PDFs or writes excerpts itself) draws the page,
 * saves excerpts, and reports how many pages there are.
 */
export interface CardReaderProps {
  readonly workId: string;
  /** The card it is read in (v0.6 S2: notes open beside it). */
  readonly itemId?: string;
  /** 1-based. */
  readonly page: number;
  readonly onPageChange: (page: number) => void;
  readonly onPageCount: (count: number) => void;
  readonly onClose: () => void;
}

/**
 * A piece of writing opened in its card (W4): the board keeps which card
 * is open and whether it shows the text or its source report; the app
 * supplies the editor, so the board never writes text itself.
 */
export interface CardWriterProps {
  readonly outputId: string;
  readonly view: 'write' | 'report';
  readonly onView: (view: 'write' | 'report') => void;
  readonly onClose: () => void;
  /** Follow a citation back to its source, at its page (in its card when it is on the board). */
  readonly onOpenSource?: (workId: string, page?: number) => void;
}

/** Card size while writing: a wide page, so a paragraph and its sources fit side by side. */
export const WRITING_CARD_SIZE = { w: 920, h: 880 } as const;
export const OUTPUT_CARD_SIZE = { w: 300, h: 190 } as const;
/** W5: a disagreement card, and opened in place. */
export const DISAGREEMENT_CARD_SIZE = { w: 300, h: 200 } as const;
export const DISAGREEMENT_OPEN_SIZE = { w: 720, h: 760 } as const;

/** Card size while reading, in board units: a page at 100% plus the reader's bars. */
export const READING_CARD_SIZE = { w: 700, h: 860 } as const;
/** Space kept around the reading card, in pixels. */
export const READING_MARGIN = 32;
/** Extra room under it for the board's zoom bar. */
export const READING_BOTTOM_RESERVE = 48;
/** Never smaller than this, however small the view. */
export const MIN_READING_CARD_SIZE = { w: 360, h: 320 } as const;

/**
 * The reading card for a view of `view` pixels (read at 100%, so pixels
 * are board units): as large as {@link READING_CARD_SIZE}, but small
 * enough that its bars stay in view with a margin around it.
 */
/**
 * The part of the view not covered on the right (by the conversation
 * floating over a narrow window). When too little would be left for an
 * opened card, the whole view: better partly covered than unusable.
 */
export function uncoveredSize(view: { readonly width: number; readonly height: number }, coveredRight: number): { width: number; height: number } {
  const left = view.width - Math.max(0, coveredRight);
  return left < view.width && left >= MIN_READING_CARD_SIZE.w + 2 * READING_MARGIN ? { width: left, height: view.height } : { width: view.width, height: view.height };
}

export function readingCardSize(
  view: { readonly width: number; readonly height: number },
  margin = READING_MARGIN,
  max: { readonly w: number; readonly h: number } = READING_CARD_SIZE,
): { w: number; h: number } {
  const fit = (room: number, most: number, min: number) => Math.round(Math.max(min, Math.min(most, room)));
  return {
    w: fit(view.width - 2 * margin, max.w, MIN_READING_CARD_SIZE.w),
    // Below it sits the board's zoom bar; the reader's footer (with "Excerpt this") must clear it.
    h: fit(view.height - 2 * margin - READING_BOTTOM_RESERVE, max.h, MIN_READING_CARD_SIZE.h),
  };
}

/** Why a relation could not be made. */
export type BoardRelateProblem = 'not-found' | 'other-project' | 'rejected' | 'locator-incomplete' | 'failed';

export type BoardRelateOutcome =
  | { readonly ok: true; readonly relationId: string; readonly undo: () => Promise<void> }
  | { readonly ok: false; readonly problem: BoardRelateProblem };

/** What the board can ask the rest of the app to do. */
/** Somewhere the board's ⌘K can open over the board (W6). */
export interface BoardPlace {
  readonly id: string;
  readonly icon: IconName;
  readonly label: string;
  readonly run: () => void;
}

/** W7: one excerpt in the user's evidence library, as the drawer lists it. */
export interface BoardLibraryExcerpt {
  readonly id: string;
  readonly quote: string;
  readonly reading: string;
  readonly workTitle: string;
  readonly projectName: string;
  readonly page: number | null;
  /** Already in this project. */
  readonly here: boolean;
}

export interface EvidenceLibraryOps {
  load(): Promise<readonly BoardLibraryExcerpt[]>;
  /** Use it in this project; resolves to the excerpt's id here. */
  reuse(id: string): Promise<string>;
}

export interface ImportedFiles {
  readonly sourceIds: readonly string[];
  readonly failed: number;
}

export interface BoardPointer {
  readonly userId: string;
  readonly displayName: string;
  readonly boardId: string;
  readonly x: number;
  readonly y: number;
  /** When it last moved (ms). */
  readonly at: number;
}

export interface BoardPointers {
  readonly subscribe: (listener: () => void) => () => void;
  readonly get: () => readonly BoardPointer[];
  readonly send: (boardId: string, x: number, y: number) => void;
}

export interface BoardActions {
  /** Read a source inside its card. Without it, sources open with `openSource`. */
  readonly renderReader?: (props: CardReaderProps) => React.ReactNode;
  /** v0.6 S2: the largest reading card (a course reads with its notes beside the slides). */
  readonly readingSize?: { readonly w: number; readonly h: number };
  /** Pixels on the right of the board covered by something floating over it (the conversation in a narrow window). Cards opened in place stay left of it. */
  readonly coveredRight?: number;
  /**
   * W3, a shared project: the others' pointers on this board, and this
   * person's for them (board coordinates). Read by a small overlay of its
   * own, so pointers moving do not redraw the board.
   */
  readonly pointers?: BoardPointers;
  /** Open a source in the reader, at a page if given. */
  readonly openSource?: (workId: string, page?: number) => void;
  /** Start adding sources to the project (upload or search). */
  readonly addSources?: () => void;
  /**
   * v0.6 S1: bring files dropped from the computer in as sources; resolves
   * to the new sources' ids (in order) and how many could not be read.
   */
  readonly importFiles?: (files: readonly File[]) => Promise<ImportedFiles>;
  /** v0.6 S1: pick files from the computer and bring them in (a course's "Choose files"). */
  readonly chooseFiles?: () => Promise<ImportedFiles>;
  /** Open the AI assistant (⌘K opens the board's palette instead, so it is offered there). */
  readonly ask?: () => void;
  /** W6: places opened over the board from ⌘K (project details, finding papers, the research design…). */
  readonly places?: readonly BoardPlace[];
  /** W7: the user's evidence library (verified excerpts from their other projects). */
  readonly evidenceLibrary?: EvidenceLibraryOps;
  /** Move a point one place earlier or later in the argument. */
  readonly movePoint?: (pointId: string, offset: -1 | 1) => Promise<void>;
  /** Open the argument editor, at a point if given, to fill its slots. */
  readonly openArgument?: (pointId?: string) => void;
  /**
   * Say what an excerpt does for a point (drawing a line between their
   * cards). This verifies the excerpt; `undo` takes the step back.
   * Without it, lines between excerpts and points stay visual.
   */
  readonly relate?: (excerptId: string, pointId: string, relation: BoardRelationKind) => Promise<BoardRelateOutcome>;
  /**
   * Make a point from a card's words (plan §3.1 "升级为观点"); returns its id.
   * Without it, written cards stay cards.
   */
  readonly makePoint?: (title: string) => Promise<string>;
  /** Remove a relation (the excerpt stays verified). */
  readonly unrelate?: (relationId: string) => Promise<void>;
  /** Save everything in the project as one JSON file (plan §7.0). */
  readonly exportProject?: () => Promise<void>;
  /** Write or read a piece of writing inside its card (W4). Without it, writing cards only show a summary. */
  readonly renderWriter?: (props: CardWriterProps) => React.ReactNode;
  /**
   * Turn the chosen points into a draft (plan §3.1 "写成文字"). Returns the
   * new writing's id; the board places its card beside the points and opens it.
   */
  readonly writeFromPoints?: (pointIds: readonly string[]) => Promise<string>;
  /** Members' names by user id, for who looks after what (W4). */
  readonly names?: Readonly<Record<string, string>>;
  /** W5: other members share the project (writing-alone areas, disagreements from the conversation). */
  readonly group?: boolean;
  /** W5: disagreement cards: open, add views, back them, settle. Absent: cards are read only. */
  readonly disagreements?: DisagreementOps;
  /**
   * Card text this device saved while someone else changed the same card
   * (kept aside by sync, by card id). The card shows theirs; the person chooses.
   */
  readonly keptCards?: ReadonlyMap<string, KeptCardText>;
  /** Chosen: forget the kept-aside text of this card. */
  readonly resolveKeptCard?: (cardId: string) => void;
}

/** This device's text for a card someone else changed at the same time. */
export interface KeptCardText {
  readonly mine: string;
  /** Who wrote the version shown, when known. */
  readonly theirsBy: string | null;
}

/** W5: what the board may do with disagreements (kept in the research store, plan §4.3). */
export interface DisagreementOps {
  /** May open and settle disagreements (owner, editor). */
  readonly canManage: boolean;
  /** May add views and back them (owner, editor, commenter). */
  readonly canContribute: boolean;
  raise(input: { readonly question: string; readonly claimId?: string | null; readonly at: { readonly x: number; readonly y: number } }): Promise<CanvasObjectRef>;
  addPosition(input: { readonly disagreementId: string; readonly stance: string; readonly holderId: string | null }): Promise<void>;
  attach(input: { readonly disagreementId: string; readonly positionId: string; readonly evidenceId: string }): Promise<void>;
  detach(input: { readonly disagreementId: string; readonly positionId: string; readonly evidenceId: string }): Promise<void>;
  settle(input: {
    readonly disagreementId: string;
    readonly summary: string;
    readonly positionId: string | null;
    /** Also make a decision card from it. */
    readonly decide: boolean;
    readonly at: { readonly x: number; readonly y: number };
  }): Promise<void>;
}

export function sourceRef(workId: string): CanvasObjectRef {
  return knowledgeRef(workId, 'source');
}

/** A source card is taller than a free card so a few excerpts fit inside. */
export const SOURCE_CARD_SIZE = { w: 300, h: 220 } as const;
export const EXCERPT_CARD_SIZE = { w: 280, h: 150 } as const;

/** Family names from "Family, Given" style author names. */
export function familyNames(authors: readonly string[]): string[] {
  return authors.map((name) => name.split(',')[0]!.trim()).filter(Boolean);
}

/** Drag-and-drop payload from the drawer onto the board. */
export const BOARD_REF_MIME = 'application/x-studykit-board-ref';
/** W7: an excerpt dragged from the evidence library (its id in the project it came from). */
export const LIBRARY_EXCERPT_MIME = 'application/x-studykit-library-excerpt';

export function encodeDraggedRef(ref: CanvasObjectRef): string {
  return JSON.stringify(ref);
}

export function decodeDraggedRef(raw: string): CanvasObjectRef | null {
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== 'object' || value === null) return null;
    const v = value as Record<string, unknown>;
    if (v.kind === 'knowledge' && typeof v.id === 'string' && v.id && (v.objectKind === 'source' || v.objectKind === 'evidence' || v.objectKind === 'claim')) {
      return knowledgeRef(v.id, v.objectKind);
    }
    return null;
  } catch {
    return null;
  }
}
