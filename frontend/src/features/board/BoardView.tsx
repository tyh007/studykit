/**
 * StudyKit v0.6 — the board (plan §3, §7.5).
 *
 * A DOM + CSS-transform viewport: cards are ordinary React components
 * placed in board units, lines are one SVG layer, and one transform on
 * the layer pans and zooms everything. Only cards near the visible area
 * are rendered (a grid spatial index finds them).
 *
 * The board holds no data of its own. It reads `BoardState` from the
 * repository and writes through the board use cases; what it keeps in
 * React state is only the gesture in progress (a drag's offset, a
 * selection rectangle) and the view (selection, zoom), so a commit from
 * anywhere simply re-renders it.
 *
 * Gestures (pointer):
 *   double-click background   new card, ready to type
 *   double-click a card       edit its text
 *   drag a card               move it (and the rest of the selection)
 *   drag the background       select with a rectangle (Shift adds)
 *   Space + drag, middle drag, touch drag, scroll   move around
 *   Ctrl/⌘ + scroll, pinch    zoom at the pointer
 *   drag a card's link handle onto another card   link them
 *   drag a group's name tab   move the group with the cards in it
 *
 * Keyboard: see `board.help`; everything a pointer can do has a key.
 */

import React from 'react';
import {
  addFreeCard,
  addGroup,
  bringToFront,
  itemsInside,
  moveGroup,
  removeGroup,
  renameGroup,
  setGroupBounds,
  placeObject,
  connect,
  disconnect,
  editFreeCardText,
  moveItems,
  removeItems,
  replaceFreeCard,
  resizeItem,
  setViewport,
  setLens,
  DEFAULT_CARD_SIZE,
  type BoardDeps,
  setFreeCardMark,
  PERSON_MARKS,
} from '../../application/board/boardUseCases';
import { boardHistoryFor } from '../../application/board/boardHistory';
import { itemIdFor, type BoardGroup, type BoardItem, type BoardLens, type BoardLink, type BoardViewport, type Bounds, type FreeCard } from '../../domain/board';
import { readText } from '../../domain/text';
import type { MessageKey } from '../../shared/i18n';
import { containerKey, type EntityContainer } from '../../domain/entityMeta';
import { quoteToBoard } from '../../application/conversation/conversationUseCases';
import {
  boardSuggestions,
  conversationTarget,
  MESSAGE_DRAG_TYPE,
  readMessageDrag,
  registerBoardTarget,
  subscribeBoardSuggestions,
} from './boardBridge';
import type { BoardState } from '../../repositories/board';
import { useT, errorDetail } from '../../shared/i18n';
import { PaneSeparator, usePaneLayout, type PaneLayout, type PaneSpec } from '../../shared/layout';
import { Icon } from '../../components/ui/Icons';
import { BoardCard, type KeptChoice } from './BoardCard';
import { BoardContextMenu, SelectionBar, type BoardAction } from './BoardActionsMenu';
import { BoardShortcuts, MOD } from './BoardShortcuts';
import { OthersPointers } from './OthersPointers';
import { BoardGroupFrame } from './BoardGroupFrame';
import { SourcesDrawer } from './SourcesDrawer';
import { authorLine, objectLabel, type ObjectView } from './ObjectCardBody';
import { CommandPalette, type PaletteItem } from './CommandPalette';
import { BoardOutline, type OutlineOther } from './BoardOutline';
import {
  BOARD_REF_MIME,
  EMPTY_BOARD_CONTENT,
  EXCERPT_CARD_SIZE,
  OUTPUT_CARD_SIZE,
  WRITING_CARD_SIZE,
  DISAGREEMENT_CARD_SIZE,
  DISAGREEMENT_OPEN_SIZE,
  readingCardSize,
  READING_MARGIN,
  uncoveredSize,
  READING_BOTTOM_RESERVE,
  SOURCE_CARD_SIZE,
  READING_CARD_SIZE,
  sourceRef,
  decodeDraggedRef,
  LIBRARY_EXCERPT_MIME,
  type BoardActions,
  type ImportedFiles,
  type BoardContent,
  type BoardGap,
  type CardWriterProps,
  type BoardRelateProblem,
  type BoardRelation,
  type BoardRelationKind,
  type KeptCardText,
} from './content';
import { pairKey, relationIdOfLine, relationLineId, relationPair, relationsByPair, type RelationPair } from './relations';
import { RELATION_LABEL, RelationChooser, RelationNotice } from './RelationChooser';
import { BoardGapsPanel, GAP_LABEL } from './BoardGapsPanel';
import { boardGaps, isQuestionText } from './gaps';
import { decisionRef, disagreementRef, freeRef, knowledgeRef, type CanvasObjectRef } from '../../domain/canvas';
import { aloneZoneAt, ALONE_ZONE_SIZE, hideUnrevealed, isUnrevealed, revealZone, startAloneZone, type ZoneTallies } from '../../application/board/aloneZones';
import { describeBoardCards, lastSnapshot, momentNow, takeSnapshot, type DescribeCard } from '../../application/board/snapshots';
import { addAgendaCard, agendaCardHeight, agendaText, AGENDA_CARD_SIZE, buildMeetingAgenda, type AgendaSectionKind } from '../../application/board/meetingAgenda';
import { discussionStatus } from '../conversation/status';
import { readStatusJudgement } from '../conversation/useStatusJudgement';
import { DisagreementReader } from './DisagreementReader';
import { SnapshotCompare } from './SnapshotCompare';
import { createSpatialIndex } from './spatialIndex';
import { useBoardState } from './useBoardState';
import {
  boardToScreen,
  center,
  clampZoom,
  edgePoint,
  fitBounds,
  grow,
  intersects,
  openSpot,
  panBy,
  rectFromPoints,
  revealBounds,
  revealBoundsBeside,
  screenToBoard,
  unionBounds,
  visibleBounds,
  zoomAt,
  ZOOM_STEP,
  type Point,
  type Size,
} from './viewport';
import './board.css';

const NO_RELATIONS: readonly BoardRelation[] = [];
/** Width the gaps list covers on the left of the board, with its margin. */
const GAPS_PANEL_ROOM = 324;

const RELATE_PROBLEM: Record<BoardRelateProblem, 'board.relation.problem.notFound' | 'board.relation.problem.rejected' | 'board.relation.problem.locator' | 'board.relation.problem.failed'> = {
  'not-found': 'board.relation.problem.notFound',
  'other-project': 'board.relation.problem.notFound',
  rejected: 'board.relation.problem.rejected',
  'locator-incomplete': 'board.relation.problem.locator',
  failed: 'board.relation.problem.failed',
};

export interface BoardViewProps {
  readonly deps: BoardDeps;
  readonly container: EntityContainer;
  /** The project's sources, excerpts and points, for cards that show them. */
  readonly content?: BoardContent;
  readonly actions?: BoardActions;
}

/** The sources drawer's width and whether it is open, per device (plan §3.5). */
export const BOARD_DRAWER_PANE: PaneSpec = {
  id: 'board.drawer',
  defaultWidth: 280,
  min: 160,
  max: 460,
  collapsible: true,
  collapsedAtOrBelow: 960,
};

/** Before the drawer could be resized, only open / closed was kept, under this key. */
const LEGACY_DRAWER_KEY = 'studykit.board.drawer';

function legacyDrawerLayout(): PaneLayout | null {
  try {
    const open = globalThis.localStorage?.getItem(LEGACY_DRAWER_KEY);
    return open == null ? null : { width: BOARD_DRAWER_PANE.defaultWidth, collapsed: open === '0' };
  } catch {
    return null;
  }
}

function sizeFor(ref: CanvasObjectRef): { w: number; h: number } {
  if (ref.kind === 'knowledge' && ref.objectKind === 'source') return { ...SOURCE_CARD_SIZE };
  if (ref.kind === 'knowledge' && ref.objectKind === 'output') return { ...OUTPUT_CARD_SIZE };
  if (ref.kind === 'knowledge' && ref.objectKind === 'evidence') return { ...EXCERPT_CARD_SIZE };
  if (ref.kind === 'disagreement') return { ...DISAGREEMENT_CARD_SIZE };
  return { ...DEFAULT_CARD_SIZE };
}

function objectViewFor(ref: CanvasObjectRef, content: BoardContent): ObjectView | null {
  if (ref.kind === 'disagreement') return { kind: 'disagreement', disagreement: content.disagreementsById?.get(ref.id) ?? null };
  if (ref.kind !== 'knowledge') return null;
  switch (ref.objectKind) {
    case 'source':
      return { kind: 'source', source: content.sourcesById.get(ref.id) ?? null, excerpts: content.excerptsByWork.get(ref.id) ?? [] };
    case 'evidence': {
      const excerpt = content.excerptsById.get(ref.id) ?? null;
      return { kind: 'excerpt', excerpt, source: excerpt ? content.sourcesById.get(excerpt.workId) ?? null : null };
    }
    case 'claim':
      return { kind: 'point', point: content.pointsById.get(ref.id) ?? null };
    case 'output':
      return { kind: 'output', output: content.outputsById?.get(ref.id) ?? null };
    default:
      return { kind: 'other' };
  }
}

/** Below this zoom cards show their text only, without handles or editing. */
const COMPACT_ZOOM = 0.45;
/** Screen pixels a press must travel before it counts as a drag. */
/** How long cards the AI changed stay lit (and each replay step shows). */
export const FLASH_MS = 2400;
const DRAG_THRESHOLD = 4;
const MIN_CARD = { w: 120, h: 60 } as const;
const MIN_GROUP = { w: 160, h: 100 } as const;
/** Room around the cards a new group is drawn around; a little more on top, under its name. */
const GROUP_PAD = 24;
const GROUP_TAB = 36;
const NEW_GROUP_SIZE = { w: 480, h: 320 } as const;
const NUDGE = 10;
const NUDGE_FAR = 50;
const TEXT_SAVE_DELAY = 400;
const VIEWPORT_SAVE_DELAY = 500;
const FALLBACK_SIZE: Size = { width: 1000, height: 700 };
// Key combinations, not words: the same in every language.
const SHORTCUT_FIT = '⇧1';
const SHORTCUT_ZOOM_RESET = '⌘0';
const SHORTCUT_GROUP = 'G';
const SHORTCUT_DELETE = '⌫';
const SHORTCUT_UNDO = `${MOD} Z`;
const SHORTCUT_PALETTE = `${MOD} K`;
/** Pixels between the selection bar and the selection's top edge. */
const SELECTION_BAR_GAP = 44;
/** How many steps ⌘Z can take back. */
const UNDO_LIMIT = 50;

/** A relation being chosen. With `freeCardId`, the point is still a written card, made a point when the relation is picked. */
type Choosing = RelationPair & { readonly freeCardId?: string };

type Gesture =
  | { kind: 'pan'; pointerId: number; last: Point }
  | { kind: 'marquee'; pointerId: number; origin: Point; base: ReadonlySet<string> }
  | { kind: 'move'; pointerId: number; startScreen: Point; start: Point; ids: readonly string[]; pressed: string; active: boolean }
  | { kind: 'resize'; pointerId: number; start: Point; id: string; w: number; h: number }
  | { kind: 'link'; pointerId: number; from: string }
  | { kind: 'group-move'; pointerId: number; startScreen: Point; start: Point; id: string; ids: readonly string[]; active: boolean }
  | { kind: 'group-resize'; pointerId: number; start: Point; id: string; w: number; h: number };

interface Preview {
  readonly offset?: { readonly ids: ReadonlySet<string>; readonly dx: number; readonly dy: number };
  readonly size?: { readonly id: string; readonly w: number; readonly h: number };
  readonly marquee?: Bounds;
  readonly link?: { readonly from: string; readonly to: Point };
  readonly group?: { readonly id: string; readonly bounds: Bounds };
}

const NO_TALLIES: ZoneTallies = new Map();

const AGENDA_HEADING: Record<AgendaSectionKind, MessageKey> = {
  disagreements: 'board.meeting.section.disagreements',
  questions: 'board.meeting.section.questions',
  decided: 'board.meeting.section.decided',
  overturned: 'board.meeting.section.overturned',
  todos: 'board.meeting.section.todos',
  gaps: 'board.meeting.section.gaps',
};

/**
 * What the research still lacks, for the agenda: one line a card with
 * every kind of gap it has. Open questions and disagreements have
 * sections of their own.
 */
function agendaGaps(gaps: readonly BoardGap[], t: ReturnType<typeof useT>): string[] {
  const byTitle = new Map<string, BoardGap['kind'][]>();
  for (const g of gaps) {
    if (g.kind === 'open-question' || g.kind === 'open-disagreement') continue;
    const kinds = byTitle.get(g.title) ?? [];
    if (!kinds.includes(g.kind)) kinds.push(g.kind);
    byTitle.set(g.title, kinds);
  }
  return [...byTitle].map(([title, kinds]) => t('board.meeting.gapLine', { title, kinds: kinds.map((k) => t(GAP_LABEL[k])).join(t('board.meeting.gapJoin')) }));
}

export function BoardView({ deps, container, content, actions }: BoardViewProps): React.ReactElement {
  const t = useT();
  const load = useBoardState(deps, container);
  const me = deps.actor.userId;
  // W5: others' cards in an unrevealed "writing alone" area are not shown, only counted.
  const seen = React.useMemo(() => (load.status === 'ready' ? hideUnrevealed(load.state, me) : null), [load, me]);
  if (load.status === 'loading') {
    return (
      <p className="board-status sk-delayed-fallback" role="status">
        {t('board.loading')}
      </p>
    );
  }
  if (load.status === 'failed') {
    return (
      <p className="board-status" role="alert">
        {t('board.loadFailed', { message: errorDetail(load.message) })}
      </p>
    );
  }
  return <BoardSurface deps={deps} container={container} state={seen?.state ?? load.state} tallies={seen?.tallies ?? NO_TALLIES} content={content} actions={actions} />;
}


function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

function BoardSurface({
  deps: plainDeps,
  container,
  state,
  content = EMPTY_BOARD_CONTENT,
  actions = {},
  tallies,
}: BoardViewProps & { state: BoardState; tallies: ZoneTallies }): React.ReactElement {
  const t = useT();
  // Every board write goes through the board's history, so ⌘Z (and later the AI's
  // "undo this task") can take it back (AI agent plan §7). `plainDeps` writes without
  // recording: undo itself, and steps that must not be taken back from here.
  const history = React.useMemo(() => boardHistoryFor(plainDeps.repository, container), [plainDeps.repository, container]);
  const deps = React.useMemo(() => history.wrap(plainDeps), [history, plainDeps]);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState<Size>(FALLBACK_SIZE);
  const [viewport, setLocalViewport] = React.useState<BoardViewport>(() => state.board?.viewport ?? { x: 0, y: 0, zoom: 1 });
  const [selection, setSelection] = React.useState<ReadonlySet<string>>(() => new Set());
  /** Cards the AI just changed, lit for a moment (AI agent plan §4), with a line saying which step. */
  const [flash, setFlash] = React.useState<{ ids: ReadonlySet<string>; caption: string | null } | null>(null);
  React.useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flash]);
  const [selectedLink, setSelectedLink] = React.useState<string | null>(null);
  /** A selected group; never together with selected cards or a link. */
  const [selectedGroup, setSelectedGroup] = React.useState<string | null>(null);
  const [renamingGroup, setRenamingGroup] = React.useState<string | null>(null);
  /** A new group's name typed before its name field appeared. */
  const [groupDraft, setGroupDraft] = React.useState<string | undefined>(undefined);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<Preview>({});
  const [announcement, setAnnouncement] = React.useState('');
  const [failure, setFailure] = React.useState<string | null>(null);
  const gesture = React.useRef<Gesture | null>(null);
  const spaceHeld = React.useRef(false);
  const [panReady, setPanReady] = React.useState(false);
  const lastPointer = React.useRef<Point | null>(null);
  /** Cards made in this session that are still empty: removed if left empty. */
  const freshCards = React.useRef(new Set<string>());

  const viewportRef = React.useRef(viewport);
  viewportRef.current = viewport;
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const sizeRef = React.useRef(size);
  sizeRef.current = size;
  const waitingSuggestions = React.useSyncExternalStore(subscribeBoardSuggestions, () => boardSuggestions(containerKey(container)));
  // The part of the view not covered on the right (the conversation floating over a narrow window).
  const coveredRightRef = React.useRef(0);
  coveredRightRef.current = actions.coveredRight ?? 0;
  const room = React.useCallback(() => uncoveredSize(sizeRef.current, coveredRightRef.current), []);

  // ---- Derived from the stored state ------------------------------------

  const itemsById = React.useMemo(() => new Map(state.items.map((i) => [i.id, i])), [state.items]);
  const freeById = React.useMemo(() => new Map(state.freeCards.map((c) => [c.id, c])), [state.freeCards]);
  const groupsById = React.useMemo(() => new Map(state.groups.map((g) => [g.id, g])), [state.groups]);
  const index = React.useMemo(
    () => createSpatialIndex(state.items.map((i) => ({ id: i.id, bounds: { x: i.x, y: i.y, w: i.w, h: i.h } }))),
    [state.items],
  );
  const decisionsById = React.useMemo(() => new Map(state.decisions.map((d) => [d.id, d])), [state.decisions]);
  const objectViews = React.useMemo(() => {
    const views = new Map<string, ObjectView>();
    for (const item of state.items) {
      if (item.ref.kind === 'decision') {
        const d = decisionsById.get(item.ref.id);
        views.set(item.id, {
          kind: 'decision',
          decision: d
            ? {
                statement: readText(d.statement),
                overturned: d.status === 'overturned',
                reasons: d.reasons.length,
                messageId: d.reasons.find((r) => r.type === 'message')?.id ?? null,
              }
            : null,
        });
        continue;
      }
      const view = objectViewFor(item.ref, content);
      if (view) views.set(item.id, view);
    }
    return views;
  }, [state.items, content, decisionsById]);
  /** Messages about each card (plan §4.2: the card shows how much it is discussed). */
  const discussed = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of state.messages) {
      const refs = [...(m.about ? [m.about] : []), ...m.embeds.flatMap((e) => (e.type === 'card' ? [e.ref] : []))];
      for (const id of new Set(refs.map((r) => itemIdFor(container, r)))) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [state.messages, container]);
  const relations = content.relations ?? NO_RELATIONS;
  const relationsById = React.useMemo(() => new Map(relations.map((r) => [r.id, r])), [relations]);
  const relationsPerPair = React.useMemo(() => relationsByPair(relations), [relations]);
  /** An excerpt and a point just linked, waiting for "supports / contradicts / qualifies". */
  const [choosing, setChoosing] = React.useState<Choosing | null>(null);
  const [relating, setRelating] = React.useState(false);
  /** "Linked as support · Undo". */
  const [notice, setNotice] = React.useState<{ readonly text: string; readonly undo?: () => void } | null>(null);
  const sourcesOnBoard = React.useMemo(
    () => new Set(state.items.flatMap((i) => (i.ref.kind === 'knowledge' && i.ref.objectKind === 'source' ? [i.ref.id] : []))),
    [state.items],
  );
  const [drawerLayout, setDrawerLayout] = usePaneLayout(BOARD_DRAWER_PANE, legacyDrawerLayout);
  const drawerOpen = !drawerLayout.collapsed;
  const drawerLayoutRef = React.useRef(drawerLayout);
  drawerLayoutRef.current = drawerLayout;
  const toggleDrawer = React.useCallback((open: boolean) => {
    if (drawerLayoutRef.current.collapsed === !open) return;
    setDrawerLayout({ ...drawerLayoutRef.current, collapsed: !open });
  }, [setDrawerLayout]);
  const openSource = actions.openSource;
  const renderReader = actions.renderReader;
  const readingMax = actions.readingSize ?? READING_CARD_SIZE;
  const renderWriter = actions.renderWriter;
  /**
   * The card open in place: a source being read (and where), or a piece of
   * writing shown as text or as its source report (W4). Not saved: reading
   * and writing are a moment, not a layout.
   */
  const [reading, setReading] = React.useState<{ readonly itemId: string; readonly page: number; readonly count: number; readonly mode?: 'read' | CardWriterProps['view'] | 'dispute' } | null>(null);
  const writingMode = reading?.mode === 'write' || reading?.mode === 'report' ? reading.mode : null;
  /** W5: a disagreement open in its card. */
  const disputeOpen = reading?.mode === 'dispute';

  /** Reading order for Tab: top to bottom, then left to right. */
  const readingOrder = React.useMemo(
    () => [...state.items].sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id)).map((i) => i.id),
    [state.items],
  );

  // Drop selection and editing for cards that are gone (removed here or elsewhere).
  React.useEffect(() => {
    setSelection((prev) => {
      const kept = [...prev].filter((id) => itemsById.has(id));
      return kept.length === prev.size ? prev : new Set(kept);
    });
    if (editingId && !itemsById.has(editingId)) setEditingId(null);
    if (reading && !itemsById.has(reading.itemId)) setReading(null);
    const selectedRelation = relationIdOfLine(selectedLink);
    if (selectedLink && (selectedRelation ? !relationsById.has(selectedRelation) : !state.links.some((l) => l.id === selectedLink))) {
      setSelectedLink(null);
    }
    if (
      choosing &&
      (!itemsById.has(itemIdFor(container, knowledgeRef(choosing.excerptId, 'evidence'))) ||
        !itemsById.has(itemIdFor(container, choosing.freeCardId ? freeRef(choosing.freeCardId) : knowledgeRef(choosing.pointId, 'claim'))))
    ) {
      setChoosing(null);
    }
    if (selectedGroup && !groupsById.has(selectedGroup)) setSelectedGroup(null);
    if (renamingGroup && !groupsById.has(renamingGroup)) setRenamingGroup(null);
  }, [itemsById, editingId, selectedLink, state.links, reading, groupsById, selectedGroup, renamingGroup, relationsById, choosing, container]);

  // ---- Writes ----------------------------------------------------------------

  // W7: bumped after an excerpt is dragged in from the evidence library.
  const [libraryVersion, setLibraryVersion] = React.useState(0);
  const run = React.useCallback(<R,>(work: Promise<R>): Promise<R | undefined> => {
    return work.then(
      (result) => {
        setFailure(null);
        return result;
      },
      (error: unknown) => {
        setFailure(t('board.writeFailed', { message: errorDetail(error) }));
        return undefined;
      },
    );
  }, [t]);

  // Text: saved a moment after typing stops, and at once when editing ends.
  const pendingText = React.useRef(new Map<string, string>());
  const textTimer = React.useRef<number | null>(null);
  const flushText = React.useCallback(() => {
    if (textTimer.current !== null) window.clearTimeout(textTimer.current);
    textTimer.current = null;
    const writes = [...pendingText.current];
    pendingText.current.clear();
    return Promise.all(writes.map(([cardId, text]) => run(editFreeCardText(deps, container, cardId, text))));
  }, [deps, container, run]);
  const onTextChange = React.useCallback((cardId: string, text: string) => {
    pendingText.current.set(cardId, text);
    if (text.trim()) freshCards.current.delete(cardId);
    if (textTimer.current !== null) window.clearTimeout(textTimer.current);
    textTimer.current = window.setTimeout(() => void flushText(), TEXT_SAVE_DELAY);
  }, [flushText]);

  const editingRef = React.useRef(editingId);
  editingRef.current = editingId;
  const onEditEnd = React.useCallback((itemId: string) => {
    if (editingRef.current !== itemId) return;
    editingRef.current = null;
    setEditingId(null);
    const item = itemsById.get(itemId);
    void flushText().then(() => {
      if (item?.ref.kind === 'free' && freshCards.current.has(item.ref.id)) {
        freshCards.current.delete(item.ref.id);
        void run(removeItems(deps, container, [itemId]));
      }
    });
    rootRef.current?.focus({ preventScroll: true });
  }, [itemsById, flushText, run, deps, container]);

  // Save pending text when the board closes.
  React.useEffect(() => () => void flushText(), [flushText]);

  // Viewport: saved after the view settles, so reopening returns here;
  // saved at once when the board closes or the page is hidden.
  const viewportTimer = React.useRef<number | null>(null);
  const savedViewport = React.useRef(viewport);
  const saveViewport = React.useCallback(() => {
    if (viewportTimer.current !== null) window.clearTimeout(viewportTimer.current);
    viewportTimer.current = null;
    const v = viewportRef.current;
    if (v === savedViewport.current) return;
    savedViewport.current = v;
    const round = (n: number) => Math.round(n * 100) / 100;
    void setViewport(deps, container, { x: round(v.x), y: round(v.y), zoom: round(v.zoom) }).catch(() => {
      // Losing a view position is harmless; the next change saves again.
    });
  }, [deps, container]);
  React.useEffect(() => {
    if (viewport === savedViewport.current) return;
    if (viewportTimer.current !== null) window.clearTimeout(viewportTimer.current);
    viewportTimer.current = window.setTimeout(saveViewport, VIEWPORT_SAVE_DELAY);
  }, [viewport, saveViewport]);
  React.useEffect(() => {
    const saveAll = () => {
      saveViewport();
      void flushText();
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') saveAll();
    };
    window.addEventListener('pagehide', saveAll);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', saveAll);
      document.removeEventListener('visibilitychange', onHide);
      saveViewport();
    };
  }, [saveViewport, flushText]);

  // ---- Size and scrolling ------------------------------------------------------

  React.useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setSize({ width: r.width, height: r.height });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const localPoint = React.useCallback((clientX: number, clientY: number): Point => {
    const r = rootRef.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  }, []);

  React.useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (isTyping(e.target) && !(e.ctrlKey || e.metaKey)) return;
      // The page inside a card reader scrolls by itself.
      if (e.target instanceof Element && e.target.closest('[data-card-reader]') && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? sizeRef.current.height : 1;
      if (e.ctrlKey || e.metaKey) {
        const at = localPoint(e.clientX, e.clientY);
        setLocalViewport((v) => zoomAt(v, at, v.zoom * Math.exp(-e.deltaY * unit * 0.01)));
      } else {
        const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY;
        setLocalViewport((v) => panBy(v, -dx * unit, -dy * unit));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [localPoint]);

  // ---- View helpers ----------------------------------------------------------------

  const zoomBy = React.useCallback((factor: number) => {
    const s = sizeRef.current;
    setLocalViewport((v) => zoomAt(v, { x: s.width / 2, y: s.height / 2 }, v.zoom * factor));
  }, []);
  const resetZoom = React.useCallback(() => {
    const s = sizeRef.current;
    setLocalViewport((v) => zoomAt(v, { x: s.width / 2, y: s.height / 2 }, 1));
  }, []);
  const fitAll = React.useCallback(() => {
    const all = unionBounds([...state.items.map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h })), ...state.groups.map((g) => g.bounds)]);
    if (all) setLocalViewport(fitBounds(all, sizeRef.current));
  }, [state.items, state.groups]);
  /** Pixels on the left of the view covered by the gaps list, when it is open. */
  const coveredLeft = React.useCallback(
    () => (lensRef.current === 'gaps' && sizeRef.current.width > 2 * GAPS_PANEL_ROOM ? GAPS_PANEL_ROOM : 0),
    [],
  );

  const reveal = React.useCallback((item: BoardItem) => {
    // Room below for the zoom bar, so a revealed card never ends up under it.
    setLocalViewport((v) =>
      revealBoundsBeside(v, room(), { x: item.x, y: item.y, w: item.w, h: item.h + READING_BOTTOM_RESERVE / v.zoom }, coveredLeft()),
    );
  }, []);

  /** Bring several cards into view at once. */
  const revealAll = React.useCallback((items: readonly BoardItem[]) => {
    const x = Math.min(...items.map((i) => i.x));
    const y = Math.min(...items.map((i) => i.y));
    const w = Math.max(...items.map((i) => i.x + i.w)) - x;
    const h = Math.max(...items.map((i) => i.y + i.h)) - y;
    setLocalViewport((v) => revealBoundsBeside(v, room(), { x, y, w, h: h + READING_BOTTOM_RESERVE / v.zoom }, coveredLeft()));
  }, []);

  const select = React.useCallback((ids: Iterable<string>, announce = true) => {
    const next = new Set(ids);
    setSelection(next);
    setSelectedLink(null);
    setSelectedGroup(null);
    if (announce && next.size > 0) setAnnouncement(t('board.announce.selected', { count: next.size }));
  }, [t]);

  // ---- Undo (⌘Z): your own steps on this board, latest first (plan risk table, "撤销与数据") ----

  /** A step whose undo is outside the board (a research relation). */
  const remember = React.useCallback(
    (undo: () => Promise<unknown>) => history.pushExtra(container, plainDeps.actor, undo),
    [history, container, plainDeps.actor],
  );
  const undoLast = React.useCallback(() => {
    if (history.size === 0) {
      setNotice({ text: t('board.undo.nothing') });
      return;
    }
    setNotice(null);
    void run(history.undoLast(plainDeps)).then((out) => {
      if (!out) return;
      if (out.skipped > 0) setNotice({ text: t('board.undo.skipped', { count: out.skipped }) });
      setAnnouncement(t('board.undo.done'));
    });
  }, [history, plainDeps, run, t]);
  const removeRemembered = React.useCallback(
    (ids: readonly string[]) => run(removeItems(deps, container, ids)),
    [run, deps, container],
  );
  const moveRemembered = React.useCallback(
    (moves: readonly { itemId: string; x: number; y: number }[]) => run(moveItems(deps, container, moves)),
    [run, deps, container],
  );

  // ---- Commands (shared by pointer, keyboard and buttons) ----------------------------

  // Text typed between asking for a card and its editor appearing goes
  // into the card instead of being lost.
  const typedAhead = React.useRef<string | null>(null);
  const createCardAt = React.useCallback(async (at: Point) => {
    typedAhead.current = '';
    const zone = aloneZoneAt(stateRef.current.groups, at);
    const created = await run(
      addFreeCard(deps, container, {
        x: Math.round(at.x - DEFAULT_CARD_SIZE.w / 2),
        y: Math.round(at.y - DEFAULT_CARD_SIZE.h / 2),
        // W5: written in a writing-alone area, it stays the author's until the reveal.
        ...(zone ? { aloneIn: zone.id } : {}),
      }),
    );
    const early = typedAhead.current ?? '';
    typedAhead.current = null;
    if (!created) return;
    freshCards.current.add(created.card.id);
    if (early) onTextChange(created.card.id, early);
    select([created.item.id], false);
    setEditingId(created.item.id);
    setAnnouncement(t('board.announce.added'));
  }, [deps, container, run, select, t, onTextChange]);

  const createCardInView = React.useCallback(() => {
    const s = sizeRef.current;
    void createCardAt(screenToBoard(viewportRef.current, { x: s.width / 2, y: s.height / 2 }));
  }, [createCardAt]);

  /** Select a card already on the board and bring it into view. */
  const showRef = React.useCallback((ref: CanvasObjectRef) => {
    const item = itemsById.get(itemIdFor(container, ref));
    if (!item) return false;
    select([item.id], false);
    reveal(item);
    setAnnouncement(cardLabel(item, freeById, objectViews, t));
    return true;
  }, [itemsById, container, select, reveal, freeById, objectViews, t]);

  /** Put an object on the board centred on `at` (default: the middle of the view), or show it if it is there. */
  const placeRef = React.useCallback(async (ref: CanvasObjectRef, at?: Point) => {
    if (showRef(ref)) return;
    const size = sizeFor(ref);
    const s = sizeRef.current;
    // The middle of what can be seen: in the gaps lens its list covers the left.
    const covered = coveredLeft();
    const centre = at ?? screenToBoard(viewportRef.current, { x: covered + (s.width - covered) / 2, y: s.height / 2 });
    let x = Math.round(centre.x - size.w / 2);
    let y = Math.round(centre.y - size.h / 2);
    // Placed from the drawer, palette or gaps list: step aside from cards already there.
    if (!at) {
      for (let i = 0; i < 20 && index.query({ x, y, w: size.w, h: size.h }).length > 0; i++) {
        x += 40;
        y += 40;
      }
    }
    // The card and its line back to its source are one step.
    const step = history.begin(plainDeps, container);
    const item = await run(placeObject(step.deps, container, ref, { x, y, ...size }));
    if (!item) {
      step.end();
      return;
    }
    // An excerpt placed beside its source card gets a line back to it.
    if (ref.kind === 'knowledge' && ref.objectKind === 'evidence') {
      const workId = content.excerptsById.get(ref.id)?.workId;
      if (workId && itemsById.has(itemIdFor(container, sourceRef(workId)))) {
        await run(connect(step.deps, container, { from: sourceRef(workId), to: ref }));
      }
    }
    step.end();
    select([item.id], false);
    // Stepping aside can take it out of view (or under the toolbar): bring it back.
    reveal(item);
    setAnnouncement(t('board.announce.placed'));
  }, [showRef, index, run, history, plainDeps, container, select, reveal, t, content.excerptsById, itemsById, coveredLeft]);

  /** Open a source card for reading, at `page`, at 100% and in view. */
  const startReading = React.useCallback((itemId: string, page = 1) => {
    const item = itemsById.get(itemId);
    if (!item || !renderReader) return false;
    setEditingId(null);
    select([itemId], false);
    setReading((prev) => ({ itemId, page: Math.max(1, page), count: prev?.itemId === itemId ? prev.count : 0 }));
    const s = room();
    setLocalViewport((v) => {
      const atFull = zoomAt(v, { x: s.width / 2, y: s.height / 2 }, 1);
      const card = { x: item.x, y: item.y, ...readingCardSize(s, READING_MARGIN, readingMax) };
      const shown = revealBounds(atFull, s, card, READING_MARGIN);
      // Its top at the top of the view, so the footer clears the zoom bar; and when the
      // view is too narrow for it, its bar (title, pages, close) stays in view rather than centring it.
      return {
        ...shown,
        y: card.y - READING_MARGIN,
        ...(card.w + 2 * READING_MARGIN > s.width ? { x: card.x - READING_MARGIN } : {}),
      };
    });
    return true;
  }, [itemsById, renderReader, select, readingMax]);

  /** Open a writing card in place (W4): wide, at 100%, its top in view. */
  const startWriting = React.useCallback((itemId: string, view: CardWriterProps['view'] = 'write') => {
    const item = itemsById.get(itemId);
    if (!item || !renderWriter) return false;
    setEditingId(null);
    select([itemId], false);
    setReading({ itemId, page: 1, count: 0, mode: view });
    const s = room();
    setLocalViewport((v) => {
      const atFull = zoomAt(v, { x: s.width / 2, y: s.height / 2 }, 1);
      const card = { x: item.x, y: item.y, ...readingCardSize(s, READING_MARGIN, WRITING_CARD_SIZE) };
      const shown = revealBounds(atFull, s, card, READING_MARGIN);
      return {
        ...shown,
        y: card.y - READING_MARGIN,
        ...(card.w + 2 * READING_MARGIN > s.width ? { x: card.x - READING_MARGIN } : {}),
      };
    });
    return true;
  }, [itemsById, renderWriter, select]);

  // Card text someone else changed at the same time (kept aside by sync): the person chooses.
  const keptCards = actions?.keptCards;
  const resolveKeptCard = actions?.resolveKeptCard;
  const keptView = (k: KeptCardText) => ({ mine: k.mine, who: (k.theirsBy && actions?.names?.[k.theirsBy]) || null });
  const chooseKept = React.useCallback((itemId: string, cardId: string, choice: KeptChoice) => {
    const kept = keptCards?.get(cardId);
    if (!kept) return;
    if (choice === 'theirs') {
      resolveKeptCard?.(cardId);
    } else if (choice === 'mine') {
      void run(editFreeCardText(deps, container, cardId, kept.mine)).then(() => resolveKeptCard?.(cardId));
    } else {
      // Both texts in the card's editor, to make one of them.
      const card = freeById.get(cardId);
      pendingText.current.set(cardId, `${card ? readText(card.text) : ''}\n\n${kept.mine}`);
      select([itemId], false);
      setEditingId(itemId);
      resolveKeptCard?.(cardId);
    }
  }, [keptCards, resolveKeptCard, run, deps, container, freeById, select]);

  /** Open a disagreement in its card (W5), at 100%, its top in view. */
  const startDispute = React.useCallback((itemId: string) => {
    const item = itemsById.get(itemId);
    if (!item) return false;
    setEditingId(null);
    select([itemId], false);
    setReading({ itemId, page: 1, count: 0, mode: 'dispute' });
    const s = room();
    setLocalViewport((v) => {
      const atFull = zoomAt(v, { x: s.width / 2, y: s.height / 2 }, 1);
      const card = { x: item.x, y: item.y, ...readingCardSize(s, READING_MARGIN, DISAGREEMENT_OPEN_SIZE) };
      return { ...revealBounds(atFull, s, card, READING_MARGIN), y: card.y - READING_MARGIN };
    });
    return true;
  }, [itemsById, select]);

  const setWritingView = React.useCallback((view: CardWriterProps['view']) => {
    setReading((prev) => (prev && prev.mode && prev.mode !== 'read' ? { ...prev, mode: view } : prev));
  }, []);

  const openWriting = React.useCallback((itemId: string, view: CardWriterProps['view']) => {
    startWriting(itemId, view);
  }, [startWriting]);

  /** A new piece of writing waits for its card to arrive before it opens. */
  const openWhenPlaced = React.useRef<string | null>(null);
  React.useEffect(() => {
    const id = openWhenPlaced.current;
    if (id && itemsById.has(id)) {
      openWhenPlaced.current = null;
      startWriting(id, 'write');
    }
  }, [itemsById, startWriting]);

  const stopReading = React.useCallback(() => {
    setReading(null);
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  const turnPage = React.useCallback((page: number) => {
    setReading((prev) => (prev ? { ...prev, page: Math.max(1, prev.count > 0 ? Math.min(prev.count, page) : page) } : prev));
  }, []);
  const setPageCount = React.useCallback((count: number) => {
    setReading((prev) => (prev && prev.count !== count ? { ...prev, count, page: Math.min(prev.page, Math.max(1, count)) } : prev));
  }, []);

  /**
   * Read a source: in its card when it is on the board and cards can
   * read, otherwise in the full reader.
   */
  const readSource = React.useCallback((workId: string, page?: number) => {
    if (startReading(itemIdFor(container, sourceRef(workId)), page)) return;
    openSource?.(workId, page);
  }, [startReading, container, openSource]);

  const relate = actions.relate;
  const makePoint = actions.makePoint;
  /** A written card that can become a point (not a question, a marked card or one still written alone): its free card id. */
  const pointable = React.useCallback((item: BoardItem | undefined): string | null => {
    if (!makePoint || item?.ref.kind !== 'free') return null;
    const card = freeById.get(item.ref.id);
    if (!card || card.mark || card.aloneIn) return null;
    const text = readText(card.text).trim();
    return text && !isQuestionText(text) ? card.id : null;
  }, [makePoint, freeById]);
  const unrelateAction = actions.unrelate;
  const linkCards = React.useCallback((fromId: string, toId: string) => {
    const from = itemsById.get(fromId);
    const to = itemsById.get(toId);
    if (!from || !to || fromId === toId) return;
    // Between an excerpt and a point a line is a relation: ask which (plan §6).
    const pair = relate ? relationPair(from.ref, to.ref) : null;
    if (pair) {
      setSelection(new Set());
      setSelectedGroup(null);
      const existing = relationsPerPair.get(pairKey(pair));
      if (existing?.[0]) {
        setSelectedLink(relationLineId(existing[0].id));
        setAnnouncement(t('board.relation.already', { relation: t(RELATION_LABEL[existing[0].relation]) }));
        return;
      }
      setSelectedLink(null);
      setChoosing(pair);
      setAnnouncement(t('board.relation.ask'));
      return;
    }
    // An excerpt and a written card: the card becomes a point once the relation is picked (plan §3.1).
    const excerpt = [from, to].find((i) => i.ref.kind === 'knowledge' && i.ref.objectKind === 'evidence');
    const written = excerpt && pointable([from, to].find((i) => i !== excerpt)!);
    if (relate && excerpt && written) {
      setSelection(new Set());
      setSelectedGroup(null);
      setSelectedLink(null);
      setChoosing({ excerptId: excerpt.ref.id, pointId: '', freeCardId: written });
      setAnnouncement(t('board.relation.askCard'));
      return;
    }
    void run(connect(deps, container, { from: from.ref, to: to.ref })).then((link) => {
      if (!link) return;
      setAnnouncement(t('board.announce.linked'));
    });
  }, [itemsById, deps, container, run, t, relate, relationsPerPair, pointable]);

  /** Turn a written card into a point in its place; returns the point's id. */
  const makePointOf = React.useCallback(async (freeCardId: string): Promise<string> => {
    const card = freeById.get(freeCardId);
    if (!makePoint || !card) throw new Error('This card cannot become a point');
    const pointId = await makePoint(readText(card.text).trim());
    // Not a board step: the point it makes lives outside the board and is kept.
    await replaceFreeCard(plainDeps, container, { freeCardId, ref: knowledgeRef(pointId, 'claim') });
    return pointId;
  }, [makePoint, freeById, plainDeps, container]);

  const upgradeToPoint = React.useCallback(async () => {
    const only = selection.size === 1 ? itemsById.get([...selection][0]!) : undefined;
    const freeCardId = only && pointable(only);
    if (!freeCardId) return;
    const pointId = await run(makePointOf(freeCardId));
    if (!pointId) return;
    setSelection(new Set([itemIdFor(container, knowledgeRef(pointId, 'claim'))]));
    setAnnouncement(t('board.point.made'));
  }, [selection, itemsById, pointable, run, makePointOf, container, t]);

  const selectedRelation = React.useMemo(() => {
    const id = relationIdOfLine(selectedLink);
    return id ? relationsById.get(id) ?? null : null;
  }, [selectedLink, relationsById]);

  const closeChooser = React.useCallback(() => {
    setChoosing(null);
    // A "cannot relate" message belongs to the chooser; it goes with it.
    setFailure(null);
    if (relationIdOfLine(selectedLink)) setSelectedLink(null);
    rootRef.current?.focus({ preventScroll: true });
  }, [selectedLink]);

  /** Make (or change) the relation the chooser is open for. */
  const pickRelation = React.useCallback(async (kind: BoardRelationKind) => {
    if (!relate) return;
    const before = selectedRelation;
    let pair: RelationPair | null = choosing ?? (before ? { excerptId: before.excerptId, pointId: before.pointId } : null);
    if (!pair) return;
    if (before && before.relation === kind) {
      closeChooser();
      return;
    }
    const fromCard = choosing?.freeCardId;
    setRelating(true);
    try {
      if (fromCard) pair = { excerptId: pair.excerptId, pointId: await makePointOf(fromCard) };
      const made = pair;
      if (before) await unrelateAction?.(before.id);
      const out = await relate(made.excerptId, made.pointId, kind);
      if (!out.ok) {
        // A change that could not be made leaves the old relation in place.
        if (before) await relate(made.excerptId, made.pointId, before.relation);
        setFailure(t(RELATE_PROBLEM[out.problem]));
        return;
      }
      setFailure(null);
      const text = t(before ? 'board.relation.changed' : fromCard ? 'board.relation.madePoint' : 'board.relation.made', { relation: t(RELATION_LABEL[kind]) });
      setAnnouncement(text);
      const takeBack = () =>
        out.undo().then(async () => {
          if (before) await relate(made.excerptId, made.pointId, before.relation);
        });
      const stepId = remember(takeBack);
      setNotice({
        text,
        undo: () => {
          setNotice(null);
          // Taken back here: ⌘Z should not take it back a second time.
          history.remove(stepId);
          void run(takeBack()).then(() => setAnnouncement(t('board.relation.undone')));
        },
      });
      setChoosing(null);
      setSelectedLink(null);
      rootRef.current?.focus({ preventScroll: true });
    } catch (error) {
      setFailure(t('board.writeFailed', { message: errorDetail(error) }));
    } finally {
      setRelating(false);
    }
  }, [relate, unrelateAction, selectedRelation, choosing, closeChooser, run, t, makePointOf, remember, history]);

  const dismissNotice = React.useCallback(() => setNotice(null), []);

  const removeRelation = React.useCallback((rel: BoardRelation) => {
    if (!unrelateAction) return;
    setSelectedLink(null);
    void run(unrelateAction(rel.id)).then(() => {
      const text = t('board.relation.removed', { relation: t(RELATION_LABEL[rel.relation]) });
      setAnnouncement(text);
      if (!relate) return setNotice({ text });
      const takeBack = () => relate(rel.excerptId, rel.pointId, rel.relation);
      const stepId = remember(takeBack);
      setNotice({
        text,
        undo: () => {
          setNotice(null);
          history.remove(stepId);
          void run(takeBack()).then(() => setAnnouncement(t('board.relation.undone')));
        },
      });
    });
    rootRef.current?.focus({ preventScroll: true });
  }, [unrelateAction, relate, run, t, remember, history]);

  const removeSelected = React.useCallback(() => {
    if (selectedGroup) {
      const zone = groupsById.get(selectedGroup);
      // Removing an unrevealed area would show its cards: only whoever started it may.
      if (zone && isUnrevealed(zone) && zone.aloneBy !== deps.actor.userId) {
        setNotice({ text: t('board.alone.cannotRemove') });
        return;
      }
      void run(removeGroup(deps, container, selectedGroup)).then(() => setAnnouncement(t('board.announce.groupRemoved')));
      setSelectedGroup(null);
      return;
    }
    if (selectedRelation) {
      removeRelation(selectedRelation);
      return;
    }
    if (selectedLink) {
      void run(disconnect(deps, container, selectedLink)).then(() => {
        setAnnouncement(t('board.announce.unlinked'));
      });
      setSelectedLink(null);
      return;
    }
    if (selection.size === 0) return;
    const ids = [...selection];
    for (const id of ids) {
      const item = itemsById.get(id);
      if (item?.ref.kind === 'free') pendingText.current.delete(item.ref.id);
    }
    void removeRemembered(ids).then(() => setAnnouncement(t('board.announce.removed', { count: ids.length })));
    setSelection(new Set());
  }, [selectedGroup, selectedLink, selectedRelation, removeRelation, selection, itemsById, deps, container, run, t, removeRemembered]);

  // Key presses can come faster than moves land: each nudge starts from
  // where the previous one put the card, not from the last stored state.
  const nudged = React.useRef(new Map<string, Point>());
  const nudgesInFlight = React.useRef(0);
  const nudge = React.useCallback((dx: number, dy: number) => {
    const moves = [...selection].flatMap((id) => {
      const item = itemsById.get(id);
      if (!item) return [];
      const from = nudged.current.get(id) ?? item;
      return [{ itemId: id, x: from.x + dx, y: from.y + dy }];
    });
    if (moves.length === 0) return;
    for (const m of moves) nudged.current.set(m.itemId, { x: m.x, y: m.y });
    nudgesInFlight.current += 1;
    void run(moveItems(deps, container, moves)).finally(() => {
      nudgesInFlight.current -= 1;
      if (nudgesInFlight.current === 0) nudged.current.clear();
    });
    const first = itemsById.get(moves[0]!.itemId)!;
    reveal({ ...first, x: moves[0]!.x, y: moves[0]!.y });
  }, [selection, itemsById, deps, container, run, reveal]);


  // ---- Groups ----------------------------------------------------------------------------

  const groupName = React.useCallback((group: BoardGroup) => group.name || t('board.group.untitled'), [t]);

  const selectGroup = React.useCallback((id: string, announce = true) => {
    setSelection(new Set());
    setSelectedLink(null);
    setSelectedGroup(id);
    const group = groupsById.get(id);
    if (announce && group) setAnnouncement(t('board.announce.groupSelected', { name: groupName(group) }));
  }, [groupsById, groupName, t]);

  /** Draw a group around the selected cards, or an empty one in the middle of the view; then name it. */
  const createGroup = React.useCallback(async () => {
    const around = unionBounds([...selection].flatMap((id) => {
      const i = itemsById.get(id);
      return i ? [{ x: i.x, y: i.y, w: i.w, h: i.h }] : [];
    }));
    let bounds: Bounds;
    if (around) {
      bounds = { x: around.x - GROUP_PAD, y: around.y - GROUP_TAB, w: around.w + 2 * GROUP_PAD, h: around.h + GROUP_TAB + GROUP_PAD };
    } else {
      const s = sizeRef.current;
      const c = screenToBoard(viewportRef.current, { x: s.width / 2, y: s.height / 2 });
      bounds = { x: Math.round(c.x - NEW_GROUP_SIZE.w / 2), y: Math.round(c.y - NEW_GROUP_SIZE.h / 2), ...NEW_GROUP_SIZE };
    }
    const round = { x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) };
    // Typing the name straight after G: keys that come before the field appears go into it.
    typedAhead.current = '';
    const group = await run(addGroup(deps, container, { bounds: round }));
    const early = typedAhead.current ?? '';
    typedAhead.current = null;
    if (!group) return;
    setSelection(new Set());
    setSelectedLink(null);
    setSelectedGroup(group.id);
    setGroupDraft(early || undefined);
    setRenamingGroup(group.id);
    setAnnouncement(t('board.announce.grouped'));
  }, [selection, itemsById, run, deps, container, t]);

  /** The points among the selected cards, for "write it up" (plan §3.1). */
  const selectedPoints = React.useMemo(
    () =>
      [...selection].flatMap((id) => {
        const ref = itemsById.get(id)?.ref;
        return ref?.kind === 'knowledge' && ref.objectKind === 'claim' ? [ref.id] : [];
      }),
    [selection, itemsById],
  );
  const writeFromPoints = actions.writeFromPoints;
  const [writingUp, setWritingUp] = React.useState(false);
  /** Turn the selected points into a draft, place its card beside them and open it. */
  const writeUp = React.useCallback(async () => {
    if (!writeFromPoints || selectedPoints.length === 0 || writingUp) return;
    const around = unionBounds([...selection].flatMap((id) => {
      const i = itemsById.get(id);
      return i ? [{ x: i.x, y: i.y, w: i.w, h: i.h }] : [];
    }));
    setWritingUp(true);
    try {
      const outputId = await run(writeFromPoints(selectedPoints));
      if (!outputId) return;
      const ref = knowledgeRef(outputId, 'output');
      openWhenPlaced.current = itemIdFor(container, ref);
      const at = around ? { x: around.x + around.w + 48 + OUTPUT_CARD_SIZE.w / 2, y: around.y + OUTPUT_CARD_SIZE.h / 2 } : undefined;
      await placeRef(ref, at);
      setAnnouncement(t('board.output.written'));
    } finally {
      setWritingUp(false);
    }
  }, [writeFromPoints, selectedPoints, writingUp, selection, itemsById, run, container, placeRef, t]);

  // ---- W5: writing alone, disagreements, meetings ------------------------------------

  const viewCentre = React.useCallback((): Point => {
    const s = sizeRef.current;
    return screenToBoard(viewportRef.current, { x: s.width / 2, y: s.height / 2 });
  }, []);

  const startZone = React.useCallback(async () => {
    const c = viewCentre();
    // Fit the area in what is on screen (with room for its label), so it
    // never starts under the sources drawer or off the edge.
    const s = sizeRef.current;
    const zoom = viewportRef.current.zoom || 1;
    const w = Math.round(Math.max(320, Math.min(ALONE_ZONE_SIZE.w, (s.width - 96) / zoom)));
    const h = Math.round(Math.max(240, Math.min(ALONE_ZONE_SIZE.h, (s.height - 128) / zoom)));
    const group = await run(
      startAloneZone(plainDeps, container, {
        name: t('board.alone.name'),
        bounds: { x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2), w, h },
      }),
    );
    if (group) setAnnouncement(t('board.alone.started'));
  }, [deps, container, run, t, viewCentre]);

  const onReveal = React.useCallback((groupId: string) => {
    void run(revealZone(plainDeps, container, groupId)).then((g) => g && setAnnouncement(t('board.alone.revealedNow')));
  }, [deps, container, run, t]);

  /** What each card says, for snapshots and comparisons. */
  const describeCard = React.useMemo<DescribeCard>(
    () =>
      describeBoardCards(state, (ref) => {
        if (ref.kind === 'disagreement') {
          const d = content.disagreementsById?.get(ref.id);
          return d ? { title: d.question, state: d.status } : null;
        }
        if (ref.kind !== 'knowledge') return null;
        switch (ref.objectKind) {
          case 'claim': {
            const p = content.pointsById.get(ref.id);
            return p ? { title: p.title } : null;
          }
          case 'evidence': {
            const e = content.excerptsById.get(ref.id);
            return e ? { title: e.quote || e.note } : null;
          }
          case 'source': {
            const src = content.sourcesById.get(ref.id);
            return src ? { title: src.title } : null;
          }
          case 'output': {
            const o = content.outputsById?.get(ref.id);
            return o ? { title: o.title } : null;
          }
          default:
            return null;
        }
      }),
    [state, content],
  );

  const disagreementOps = actions.disagreements;
  const raiseDispute = React.useCallback(async () => {
    if (!disagreementOps || selection.size !== 1) return;
    const item = itemsById.get([...selection][0]!);
    if (!item) return;
    const free = item.ref.kind === 'free' ? freeById.get(item.ref.id) : undefined;
    const point = item.ref.kind === 'knowledge' && item.ref.objectKind === 'claim' ? content.pointsById.get(item.ref.id) : undefined;
    const question = point ? t('board.dispute.aboutQuestion', { point: point.title }) : free ? readText(free.text).trim() : '';
    if (!question) return;
    const ref = await run(
      disagreementOps.raise({ question, ...(point ? { claimId: point.id } : {}), at: { x: item.x + item.w + 48, y: item.y } }),
    );
    if (ref) {
      openWhenPlacedDispute.current = itemIdFor(container, ref);
      setAnnouncement(t('board.dispute.raised'));
    }
  }, [disagreementOps, selection, itemsById, freeById, content.pointsById, run, container, t]);
  /** A disagreement just raised opens once its card arrives. */
  const openWhenPlacedDispute = React.useRef<string | null>(null);
  React.useEffect(() => {
    const id = openWhenPlacedDispute.current;
    if (id && itemsById.has(id)) {
      openWhenPlacedDispute.current = null;
      startDispute(id);
    }
  }, [itemsById, startDispute]);

  const makeAgenda = React.useCallback(async () => {
    const open = [...(content.disagreementsById?.values() ?? [])].filter((d) => d.status === 'open');
    const status = discussionStatus(state, {
      group: Boolean(actions.group),
      // The same guesses the status shows on this device.
      judgement: readStatusJudgement(container),
      disagreements: open.map((d) => ({ id: d.id, question: d.question, status: d.status, ...(d.fromMessages ? { fromMessages: d.fromMessages } : {}) })),
    });
    const last = lastSnapshot(state);
    const agenda = buildMeetingAgenda({
      status,
      openDisagreements: open,
      decisions: state.decisions,
      lastMeeting: last,
      gaps: agendaGaps(content.gaps ?? [], t),
    });
    const text = agendaText(agenda, {
      title: t('board.meeting.title', { date: new Date().toLocaleDateString() }),
      since: (label) => (label ? t('board.meeting.since', { label }) : t('board.meeting.first')),
      heading: (kind) => t(AGENDA_HEADING[kind]),
      more: (count) => t('board.meeting.more', { count }),
      nothing: t('board.meeting.nothing'),
    });
    // In the middle of the view, unless that covers other cards: then the nearest clear spot.
    const c = viewCentre();
    const h = agendaCardHeight(text);
    const taken = [...state.items.map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h })), ...state.groups.map((g) => g.bounds)];
    const spot = openSpot(taken, { w: AGENDA_CARD_SIZE.w, h }, { x: Math.round(c.x - AGENDA_CARD_SIZE.w / 2), y: Math.round(c.y - h / 2) });
    const created = await run(addAgendaCard(deps, container, { text, at: spot }));
    if (!created) return;
    select([created.item.id], false);
    setAnnouncement(t('board.meeting.agendaMade'));
  }, [content, state, actions.group, t, viewCentre, run, deps, container, select]);

  const meetingDone = React.useCallback(() => {
    const label = t('board.meeting.snapshotLabel', { date: new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) });
    void run(takeSnapshot(deps, container, { label, describe: describeCard })).then((snap) => snap && setNotice({ text: t('board.meeting.saved', { label }) }));
  }, [t, run, deps, container, describeCard]);

  const [comparing, setComparing] = React.useState(false);

  const onRenameGroup = React.useCallback((groupId: string, name: string) => {
    void run(renameGroup(deps, container, groupId, name));
  }, [run, deps, container]);
  const onRenameGroupEnd = React.useCallback((groupId: string) => {
    setGroupDraft(undefined);
    setRenamingGroup((current) => (current === groupId ? null : current));
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  /** Go to a group: select it and bring all of it into view. */
  const goToGroup = React.useCallback((group: BoardGroup) => {
    setReading(null);
    selectGroup(group.id);
    const s = sizeRef.current;
    setLocalViewport((v) => {
      const b = group.bounds;
      const fits = b.w * v.zoom <= s.width - 2 * READING_MARGIN && (b.h * v.zoom) + READING_BOTTOM_RESERVE <= s.height - 2 * READING_MARGIN;
      return fits ? revealBounds(v, s, { ...b, h: b.h + READING_BOTTOM_RESERVE / v.zoom }) : fitBounds(b, s);
    });
  }, [selectGroup]);

  const nudgeGroup = React.useCallback((groupId: string, dx: number, dy: number) => {
    const group = groupsById.get(groupId);
    if (!group) return;
    void run(moveGroup(deps, container, groupId, { dx, dy }, itemsInside(group.bounds, state.items)));
  }, [groupsById, run, deps, container, state.items]);

  // ---- Pointer -------------------------------------------------------------------------

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (isTyping(target) || target.closest('[data-board-ui]')) return;
    // Inside a card reader the page is for reading and selecting; only its bar moves the card.
    if (target.closest('[data-card-reader]') && !target.closest('[data-board-grip]')) return;
    const screen = localPoint(e.clientX, e.clientY);
    const at = screenToBoard(viewport, screen);
    const surface = e.currentTarget;
    const capture = () => {
      try {
        surface.setPointerCapture?.(e.pointerId);
      } catch {
        // Not every environment can capture (e.g. a synthetic pointer); dragging still works inside the board.
      }
    };
    rootRef.current?.focus({ preventScroll: true });

    const panning = e.button === 1 || (e.button === 0 && spaceHeld.current) || e.pointerType === 'touch';
    if (panning) {
      e.preventDefault();
      gesture.current = { kind: 'pan', pointerId: e.pointerId, last: screen };
      capture();
      return;
    }
    if (e.button !== 0) return;

    const cardEl = target.closest<HTMLElement>('[data-item-id]');
    const itemId = cardEl?.dataset.itemId;
    // Buttons inside a card (open the source, an excerpt) are pressed, not dragged.
    if (itemId && target.closest('button')) return;
    if (itemId && itemsById.has(itemId)) {
      e.preventDefault();
      if (target.closest('[data-resize-handle]')) {
        const item = itemsById.get(itemId)!;
        gesture.current = { kind: 'resize', pointerId: e.pointerId, start: at, id: itemId, w: item.w, h: item.h };
        capture();
        return;
      }
      if (target.closest('[data-link-handle]')) {
        gesture.current = { kind: 'link', pointerId: e.pointerId, from: itemId };
        setPreview({ link: { from: itemId, to: at } });
        capture();
        return;
      }
      let ids: string[];
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        const next = new Set(selection);
        if (next.has(itemId)) next.delete(itemId);
        else next.add(itemId);
        select(next);
        ids = next.has(itemId) ? [...next] : [];
      } else if (selection.has(itemId)) {
        ids = [...selection];
      } else {
        select([itemId], false);
        ids = [itemId];
      }
      if (ids.length > 0) {
        gesture.current = { kind: 'move', pointerId: e.pointerId, startScreen: screen, start: at, ids, pressed: itemId, active: false };
        capture();
      }
      return;
    }

    const linkEl = target.closest<SVGElement>('[data-link-id]');
    if (linkEl) {
      setSelection(new Set());
      setSelectedGroup(null);
      setSelectedLink(linkEl.dataset.linkId ?? null);
      return;
    }

    const groupId = target.closest<HTMLElement>('[data-group-id]')?.dataset.groupId;
    const group = groupId ? groupsById.get(groupId) : undefined;
    if (group && target.closest('[data-group-resize]')) {
      e.preventDefault();
      gesture.current = { kind: 'group-resize', pointerId: e.pointerId, start: at, id: group.id, w: group.bounds.w, h: group.bounds.h };
      capture();
      return;
    }
    if (group && target.closest('[data-group-grip]')) {
      e.preventDefault();
      selectGroup(group.id, selectedGroup !== group.id);
      gesture.current = {
        kind: 'group-move',
        pointerId: e.pointerId,
        startScreen: screen,
        start: at,
        id: group.id,
        ids: itemsInside(group.bounds, state.items),
        active: false,
      };
      capture();
      return;
    }

    // Background: select with a rectangle.
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    setSelectedGroup(null);
    if (!additive) {
      setSelection(new Set());
      setSelectedLink(null);
    }
    gesture.current = { kind: 'marquee', pointerId: e.pointerId, origin: at, base: additive ? new Set(selection) : new Set() };
    capture();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const screen = localPoint(e.clientX, e.clientY);
    lastPointer.current = screen;
    if (actions.pointers) {
      const on = screenToBoard(viewport, screen);
      actions.pointers.send(container.id, on.x, on.y);
    }
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const at = screenToBoard(viewport, screen);
    switch (g.kind) {
      case 'pan':
        setLocalViewport((v) => panBy(v, screen.x - g.last.x, screen.y - g.last.y));
        g.last = screen;
        break;
      case 'marquee': {
        const rect = rectFromPoints(g.origin, at);
        setPreview({ marquee: rect });
        setSelection(new Set([...g.base, ...index.query(rect)]));
        break;
      }
      case 'move':
        if (!g.active && Math.hypot(screen.x - g.startScreen.x, screen.y - g.startScreen.y) < DRAG_THRESHOLD) return;
        g.active = true;
        setPreview({ offset: { ids: new Set(g.ids), dx: Math.round(at.x - g.start.x), dy: Math.round(at.y - g.start.y) } });
        break;
      case 'resize':
        setPreview({
          size: {
            id: g.id,
            w: Math.max(MIN_CARD.w, Math.round(g.w + at.x - g.start.x)),
            h: Math.max(MIN_CARD.h, Math.round(g.h + at.y - g.start.y)),
          },
        });
        break;
      case 'link':
        setPreview({ link: { from: g.from, to: at } });
        break;
      case 'group-move': {
        if (!g.active && Math.hypot(screen.x - g.startScreen.x, screen.y - g.startScreen.y) < DRAG_THRESHOLD) return;
        g.active = true;
        const group = groupsById.get(g.id);
        if (!group) return;
        const dx = Math.round(at.x - g.start.x);
        const dy = Math.round(at.y - g.start.y);
        setPreview({
          offset: { ids: new Set(g.ids), dx, dy },
          group: { id: g.id, bounds: { ...group.bounds, x: group.bounds.x + dx, y: group.bounds.y + dy } },
        });
        break;
      }
      case 'group-resize': {
        const group = groupsById.get(g.id);
        if (!group) return;
        setPreview({
          group: {
            id: g.id,
            bounds: {
              ...group.bounds,
              w: Math.max(MIN_GROUP.w, Math.round(g.w + at.x - g.start.x)),
              h: Math.max(MIN_GROUP.h, Math.round(g.h + at.y - g.start.y)),
            },
          },
        });
        break;
      }
    }
  };

  const endGesture = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gesture.current = null;
    const done = () => setPreview({});
    if (cancelled) return done();
    switch (g.kind) {
      case 'pan':
        return done();
      case 'marquee':
        done();
        setSelection((current) => {
          if (current.size > 0) setAnnouncement(t('board.announce.selected', { count: current.size }));
          return current;
        });
        return;
      case 'move': {
        const offset = preview.offset;
        if (!g.active || !offset || (offset.dx === 0 && offset.dy === 0)) return done();
        // Dropped on the conversation: discuss these cards there; they stay where they were.
        const conversation = conversationTarget(containerKey(container));
        if (conversation && document.elementFromPoint?.(e.clientX, e.clientY)?.closest('[data-conversation-drop]')) {
          conversation.attach(g.ids.flatMap((id) => (itemsById.get(id) ? [itemsById.get(id)!.ref] : [])));
          return done();
        }
        const moves = g.ids.flatMap((id) => {
          const item = itemsById.get(id);
          return item ? [{ itemId: id, x: item.x + offset.dx, y: item.y + offset.dy }] : [];
        });
        void (async () => {
          await moveRemembered(moves);
          await run(bringToFront(deps, container, g.pressed));
          done();
        })();
        return;
      }
      case 'resize': {
        const s = preview.size;
        if (!s) return done();
        void run(resizeItem(deps, container, s.id, { w: s.w, h: s.h })).then(() => done());
        return;
      }
      case 'link': {
        done();
        const under = document.elementFromPoint?.(e.clientX, e.clientY)?.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
        const at = screenToBoard(viewport, localPoint(e.clientX, e.clientY));
        const target = under ?? index.hit(at.x, at.y);
        if (target && target !== g.from) linkCards(g.from, target);
        return;
      }
      case 'group-move': {
        const offset = preview.offset;
        if (!g.active || !offset || (offset.dx === 0 && offset.dy === 0)) return done();
        void run(moveGroup(deps, container, g.id, { dx: offset.dx, dy: offset.dy }, g.ids)).then(done);
        return;
      }
      case 'group-resize': {
        const shown = preview.group;
        if (!shown) return done();
        void run(setGroupBounds(deps, container, g.id, shown.bounds)).then(done);
        return;
      }
    }
  };

  /** Double-click or Enter on a source or excerpt card: read it. */
  const openObject = (item: BoardItem) => {
    const view = objectViews.get(item.id);
    if (!view) return;
    // A source card opens for reading even without a file: the reader offers to add one.
    if (view.kind === 'source' && view.source) {
      if (!startReading(item.id)) openSource?.(view.source.id);
    }
    if (view.kind === 'excerpt' && view.excerpt && view.source?.readable) readSource(view.source.id, view.excerpt.page);
    if (view.kind === 'output' && view.output) startWriting(item.id, 'write');
    if (view.kind === 'disagreement' && view.disagreement) startDispute(item.id);
    // A point opens to its full argument (plan §8): why it holds, what is against it, its limits.
    if (view.kind === 'point' && view.point) actions.openArgument?.(view.point.id);
  };

  /** v0.6 S1: new sources from the computer, placed side by side from `at` (or the middle of the view). */
  const placeImported = async (imported: ImportedFiles | undefined, at?: Point) => {
    if (!imported) return;
    // One file: placed like anything else. Several: in a row from where dropped (or the middle of the view).
    const many = imported.sourceIds.length > 1;
    const s = sizeRef.current;
    const covered = coveredLeft();
    const start = at ?? (many ? screenToBoard(viewportRef.current, { x: covered + (s.width - covered) / 2, y: s.height / 2 }) : undefined);
    for (const [i, id] of imported.sourceIds.entries()) {
      await placeRef(knowledgeRef(id, 'source'), start ? { x: start.x + i * (SOURCE_CARD_SIZE.w + 24), y: start.y } : undefined);
    }
    if (imported.failed > 0) setNotice({ text: t('board.import.failed', { count: imported.failed }) });
  };
  const chooseFiles = actions.chooseFiles;
  const chooseAndPlace = React.useCallback(() => {
    if (!chooseFiles) return;
    void run(chooseFiles()).then((imported) => placeImported(imported));
    // placeImported reads the latest placeRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chooseFiles, run, placeRef]);
  const addSources = chooseFiles ? chooseAndPlace : actions.addSources;

  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const types = Array.from(e.dataTransfer?.types ?? []);
    const fromLibrary = types.includes(LIBRARY_EXCERPT_MIME) && actions.evidenceLibrary !== undefined;
    const files = types.includes('Files') && actions.importFiles !== undefined;
    if (!types.includes(BOARD_REF_MIME) && !types.includes(MESSAGE_DRAG_TYPE) && !fromLibrary && !files) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    // A message dragged from the conversation becomes a quote card (plan §4.1).
    const message = readMessageDrag(e.dataTransfer ?? null);
    if (message) {
      e.preventDefault();
      rootRef.current?.focus({ preventScroll: true });
      const at = screenToBoard(viewport, localPoint(e.clientX, e.clientY));
      void run(quoteToBoard(deps, container, { messageId: message.messageId, excerpt: message.excerpt, at: { x: at.x - DEFAULT_CARD_SIZE.w / 2, y: at.y - 20 } }));
      return;
    }
    // W7: an excerpt from the evidence library is brought into this project, then placed where dropped.
    const libraryId = actions.evidenceLibrary ? (e.dataTransfer?.getData(LIBRARY_EXCERPT_MIME) ?? '') : '';
    if (libraryId) {
      e.preventDefault();
      rootRef.current?.focus({ preventScroll: true });
      const at = Number.isFinite(e.clientX) && Number.isFinite(e.clientY) ? screenToBoard(viewport, localPoint(e.clientX, e.clientY)) : undefined;
      void run(actions.evidenceLibrary!.reuse(libraryId))
        .then((here) => (here ? placeRef(knowledgeRef(here, 'evidence'), at) : undefined))
        .finally(() => setLibraryVersion((v) => v + 1));
      return;
    }
    // v0.6 S1: files from the computer become sources, placed where they were dropped.
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length > 0 && actions.importFiles) {
      e.preventDefault();
      rootRef.current?.focus({ preventScroll: true });
      const at = Number.isFinite(e.clientX) && Number.isFinite(e.clientY) ? screenToBoard(viewport, localPoint(e.clientX, e.clientY)) : undefined;
      void run(actions.importFiles(files)).then((imported) => placeImported(imported, at));
      return;
    }
    const ref = decodeDraggedRef(e.dataTransfer?.getData(BOARD_REF_MIME) ?? '');
    if (!ref) return;
    e.preventDefault();
    rootRef.current?.focus({ preventScroll: true });
    const hasPoint = Number.isFinite(e.clientX) && Number.isFinite(e.clientY);
    void placeRef(ref, hasPoint ? screenToBoard(viewport, localPoint(e.clientX, e.clientY)) : undefined);
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // Pressing a card captures the pointer on the board (for dragging), so
    // the browser sends the double-click to the board itself. What is under
    // the pointer is what was double-clicked.
    const under = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(e.clientX, e.clientY) : null;
    const target = (under instanceof HTMLElement && e.currentTarget.contains(under) ? under : e.target) as HTMLElement;
    if (isTyping(target) || target.closest('[data-board-ui]') || target.closest('[data-link-id]')) return;
    if (target.closest('[data-card-reader]')) return;
    const gripGroup = target.closest('[data-group-grip]') ? target.closest<HTMLElement>('[data-group-id]')?.dataset.groupId : undefined;
    if (gripGroup) {
      selectGroup(gripGroup, false);
      setRenamingGroup(gripGroup);
      return;
    }
    const itemId = target.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
    if (itemId) {
      const item = itemsById.get(itemId);
      if (item?.ref.kind === 'free' && viewport.zoom >= COMPACT_ZOOM) {
        select([itemId], false);
        setEditingId(itemId);
      } else if (item) {
        openObject(item);
      }
      return;
    }
    void createCardAt(screenToBoard(viewport, localPoint(e.clientX, e.clientY)));
  };

  // ---- Lenses (plan §3.4) ----------------------------------------------------------------

  /** The board, or the argument as an outline. Saved with the board. */
  const [lens, setLensLocal] = React.useState<BoardLens>(() => state.board?.lens ?? 'board');
  const lensRef = React.useRef(lens);
  lensRef.current = lens;
  /** True once the user switched lens here: only then does the new lens take focus. */
  const lensSwitched = React.useRef(false);
  const mainRef = React.useRef<HTMLDivElement>(null);
  const switchLens = React.useCallback((next: BoardLens) => {
    if (next === lensRef.current) return;
    lensRef.current = next;
    lensSwitched.current = true;
    setLensLocal(next);
    if (next === 'outline') setReading(null);
    void run(setLens(deps, container, next));
  }, [run, deps, container]);
  React.useEffect(() => {
    if (lens !== 'outline' && lensSwitched.current) rootRef.current?.focus({ preventScroll: true });
  }, [lens]);

  /** Where focus goes back to: the board, or the outline's current row. */
  const focusLens = React.useCallback(() => {
    if (lensRef.current === 'outline') {
      mainRef.current?.querySelector<HTMLElement>('[role="tree"] [tabindex="0"]')?.focus({ preventScroll: true });
    } else {
      rootRef.current?.focus({ preventScroll: true });
    }
  }, []);

  // ---- ⌘K palette ------------------------------------------------------------------------

  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const paletteOpenRef = React.useRef(paletteOpen);
  paletteOpenRef.current = paletteOpen;
  const closePalette = React.useCallback(() => {
    setPaletteOpen(false);
    focusLens();
  }, [focusLens]);

  // ⌘K / Ctrl+K anywhere while the board is on screen, even in a card's text. Taken in the
  // capture phase so the app-wide ⌘K (the AI capsule) does not also fire; the palette
  // offers "Ask AI" instead.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      const root = mainRef.current;
      // Not while something is open over the board (it is hidden or inert then).
      if (!root || root.closest('[hidden], [inert]')) return;
      // Another dialog (the AI capsule, a menu) keeps its own keys.
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('[role="dialog"]') && !target.closest('[data-testid="board-palette"]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (paletteOpenRef.current) closePalette();
      else setPaletteOpen(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [closePalette]);

  /** Go to a card from the palette: out of any reading, select it, bring it into view. */
  const goTo = React.useCallback((item: BoardItem) => {
    if (reading && reading.itemId !== item.id) setReading(null);
    select([item.id], false);
    reveal(item);
    setAnnouncement(cardLabel(item, freeById, objectViews, t));
  }, [reading, select, reveal, freeById, objectViews, t]);

  // ---- The conversation beside the board (plan §4) ------------------------------

  const bridge = React.useRef({ itemsById, goTo, index, switchLens, placeRef, revealAll });
  bridge.current = { itemsById, goTo, index, switchLens, placeRef, revealAll };
  React.useEffect(
    () =>
      registerBoardTarget(containerKey(container), {
        show: (ref) => {
          const item = bridge.current.itemsById.get(itemIdFor(container, ref));
          if (!item) return false;
          if (lensRef.current === 'outline') bridge.current.switchLens('board');
          bridge.current.goTo(item);
          rootRef.current?.focus({ preventScroll: true });
          return true;
        },
        highlight: (refs, caption) => {
          const items = refs.flatMap((ref) => {
            const item = bridge.current.itemsById.get(itemIdFor(container, ref));
            return item ? [item] : [];
          });
          if (items.length === 0 && !caption) return false;
          if (lensRef.current === 'outline') bridge.current.switchLens('board');
          if (items.length > 0) bridge.current.revealAll(items);
          setFlash({ ids: new Set(items.map((i) => i.id)), caption: caption ?? null });
          if (caption) setAnnouncement(caption);
          return items.length > 0;
        },
        bring: (ref) => {
          if (lensRef.current === 'outline') bridge.current.switchLens('board');
          void bridge.current.placeRef(ref);
        },
        visible: () => {
          const v = viewportRef.current;
          const { width, height } = sizeRef.current;
          const view = { x: -v.x / v.zoom, y: -v.y / v.zoom, w: width / v.zoom, h: height / v.zoom };
          return bridge.current.index
            .query(view)
            .flatMap((id) => (bridge.current.itemsById.get(id) ? [bridge.current.itemsById.get(id)!] : []))
            .sort((a, b) => b.z - a.z)
            .map((i) => i.ref);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [container],
  );
  const discuss = React.useCallback(
    (itemId: string) => {
      const item = bridge.current.itemsById.get(itemId);
      if (item) conversationTarget(containerKey(container))?.discuss(item.ref);
    },
    [container],
  );
  const showMessage = React.useCallback(
    (messageId: string) => conversationTarget(containerKey(container))?.showMessage(messageId),
    [container],
  );

  const paletteItems = React.useMemo((): PaletteItem[] => {
    if (!paletteOpen) return [];
    const onBoard = t('board.palette.onBoard');
    const place = t('board.palette.place');
    const items: PaletteItem[] = [];
    // Show it if it is on the board, place it if not.
    const showOrPlace = (ref: CanvasObjectRef) => {
      const there = itemsById.get(itemIdFor(container, ref));
      return { hint: there ? onBoard : place, run: () => (there ? goTo(there) : void placeRef(ref)) };
    };

    for (const id of readingOrder) {
      const item = itemsById.get(id)!;
      if (item.ref.kind !== 'free') continue;
      const card = freeById.get(item.ref.id);
      const text = card ? readText(card.text).trim() : '';
      if (!text) continue;
      items.push({ id: item.id, group: 'cards', icon: 'idea', label: text.split('\n')[0]!, ...(text.includes('\n') ? { detail: text.slice(text.indexOf('\n') + 1) } : {}), hint: onBoard, run: () => goTo(item) });
    }
    for (const source of content.sources) {
      const count = content.excerptsByWork.get(source.id)?.length ?? 0;
      items.push({
        id: source.id,
        group: 'sources',
        icon: 'source',
        label: source.title || t('board.source.untitled'),
        detail: [authorLine(t, source), count > 0 ? t('board.source.excerptCount', { count }) : ''].filter(Boolean).join(' · '),
        keywords: source.authors.join(' '),
        ...showOrPlace(sourceRef(source.id)),
      });
    }
    for (const excerpt of content.excerptsById.values()) {
      const source = content.sourcesById.get(excerpt.workId);
      const who = source ? authorLine(t, source) || source.title : '';
      items.push({
        id: excerpt.id,
        group: 'excerpts',
        icon: 'excerpt',
        label: excerpt.quote || excerpt.note,
        detail: excerpt.page !== undefined && who ? t('board.excerpt.citation', { source: who, page: excerpt.page }) : who,
        keywords: [excerpt.quote ? excerpt.note : '', source?.title ?? ''].join(' '),
        ...showOrPlace(knowledgeRef(excerpt.id, 'evidence')),
      });
    }
    for (const point of content.pointsById.values()) {
      items.push({
        id: point.id,
        group: 'points',
        icon: 'point',
        label: point.title || point.body,
        ...(point.body && point.body !== point.title ? { detail: point.body } : {}),
        ...showOrPlace(knowledgeRef(point.id, 'claim')),
      });
    }
    // W4: the project's writing, to place on the board or go to.
    for (const output of content.outputsById?.values() ?? []) {
      items.push({
        id: output.id,
        group: 'writing',
        icon: 'pen',
        label: output.title,
        detail: t('board.output.paragraphs', { count: output.paragraphs }),
        ...showOrPlace(knowledgeRef(output.id, 'output')),
      });
    }

    for (const group of state.groups) {
      items.push({ id: group.id, group: 'groups', icon: 'group', label: groupName(group), hint: onBoard, run: () => goToGroup(group) });
    }

    const command = (id: string, icon: PaletteItem['icon'], label: string, run: () => void, hint?: string): PaletteItem => ({
      id,
      group: 'commands',
      icon,
      label,
      run,
      ...(hint ? { hint } : {}),
    });
    items.push(command('new-card', 'add', t('board.add'), createCardInView, t('board.palette.keyEnter')));
    items.push(command('group', 'group', t(selection.size > 0 ? 'board.group.wrap' : 'board.group.new'), () => void createGroup(), SHORTCUT_GROUP));
    if (writeFromPoints && selectedPoints.length > 0) items.push(command('write-up', 'pen', t('board.output.writeUp', { count: selectedPoints.length }), () => void writeUp()));
    if (actions.group) items.push(command('alone-zone', 'pen', t('board.alone.start'), () => void startZone()));
    if (selection.size === 1 && pointable(itemsById.get([...selection][0]!))) {
      items.push(command('make-point', 'pen', t('board.point.make'), () => void upgradeToPoint()));
    }
    if (disagreementOps?.canManage && selection.size === 1) {
      const only = itemsById.get([...selection][0]!);
      if (only && (only.ref.kind === 'free' || (only.ref.kind === 'knowledge' && only.ref.objectKind === 'claim'))) {
        items.push(command('dispute', 'dispute', t('board.dispute.raise'), () => void raiseDispute()));
      }
    }
    if (state.items.length > 0) items.push(command('fit', 'fit', t('board.zoom.fit'), fitAll, SHORTCUT_FIT));
    items.push(command('zoom-reset', 'zoomIn', t('board.zoom.reset'), resetZoom, SHORTCUT_ZOOM_RESET));
    items.push(
      drawerOpen
        ? command('drawer', 'sources', t('board.palette.hideDrawer'), () => toggleDrawer(false))
        : command('drawer', 'sources', t('board.palette.showDrawer'), () => toggleDrawer(true)),
    );
    if (addSources) items.push(command('add-sources', 'upload', t('board.drawer.add'), addSources));
    if (actions.ask) items.push(command('ask', 'spark', t('board.palette.ask'), actions.ask));
    // W6: what used to be the workbench's explorer opens from here, over the board.
    for (const place of actions.places ?? []) items.push({ ...command(`place:${place.id}`, place.icon, place.label, place.run), group: 'places' });
    if (actions.exportProject) {
      const save = actions.exportProject;
      items.push(command('export', 'export', t('board.palette.export'), () => void save().catch(() => setNotice({ text: t('board.palette.exportFailed') }))));
    }
    if (lens !== 'board') items.push(command('lens-board', 'board', t('board.lens.toBoard'), () => switchLens('board')));
    if (lens !== 'outline') items.push(command('lens-outline', 'outline', t('board.lens.toOutline'), () => switchLens('outline')));
    if (lens !== 'gaps') items.push(command('lens-gaps', 'gap', t('board.lens.toGaps'), () => switchLens('gaps')));
    // Meetings: the agenda, a snapshot at the end, and what changed since one.
    items.push(command('agenda', 'task', t('board.meeting.agenda'), () => void makeAgenda()));
    items.push(command('snapshot', 'save', t('board.meeting.snapshot'), meetingDone));
    if (state.snapshots.length > 0) items.push(command('compare', 'restore', t('board.compare.open'), () => setComparing(true)));
    // Going to a card, placing one or a view command happens on the surface: leave the outline first.
    const stays = new Set(['lens-board', 'lens-outline', 'lens-gaps', 'drawer', 'add-sources', 'ask', 'export', ...(actions.places ?? []).map((p) => `place:${p.id}`)]);
    return items.map((item) =>
      stays.has(item.id) && (item.group === 'commands' || item.group === 'places')
        ? item
        : {
            ...item,
            run: () => {
              if (lensRef.current === 'outline') switchLens('board');
              item.run();
            },
          },
    );
  }, [paletteOpen, t, itemsById, container, goTo, placeRef, readingOrder, freeById, content, createCardInView, state.items.length, state.groups, groupName, goToGroup, selection.size, createGroup, fitAll, resetZoom, drawerOpen, toggleDrawer, addSources, actions.ask, actions.exportProject, actions.places, lens, switchLens, writeFromPoints, selectedPoints.length, writeUp, actions.group, startZone, disagreementOps, raiseDispute, makeAgenda, meetingDone, state.snapshots.length, selection, pointable, upgradeToPoint]);

  // ---- Outline lens ------------------------------------------------------------------------

  /** Cards on the board that are not part of the argument, in reading order. */
  const outlineOthers = React.useMemo((): OutlineOther[] => {
    if (lens !== 'outline') return [];
    const cited = new Set((content.argument ?? []).flatMap((p) => [...p.evidence, ...p.counter, ...p.limits].map((c) => c.excerptId)));
    const out: OutlineOther[] = [];
    for (const id of readingOrder) {
      const item = itemsById.get(id)!;
      const ref = item.ref;
      if (ref.kind === 'knowledge' && (ref.objectKind === 'claim' || (ref.objectKind === 'evidence' && cited.has(ref.id)))) continue;
      const icon: OutlineOther['icon'] =
        ref.kind !== 'knowledge' ? 'idea' : ref.objectKind === 'source' ? 'source' : ref.objectKind === 'evidence' ? 'excerpt' : 'link';
      const view = objectViews.get(id);
      let detail: string | undefined;
      if (view?.kind === 'source' && view.source) detail = authorLine(t, view.source) || undefined;
      if (view?.kind === 'excerpt' && view.excerpt && view.source) {
        const who = authorLine(t, view.source) || view.source.title;
        detail = view.excerpt.page !== undefined ? t('board.excerpt.citation', { source: who, page: view.excerpt.page }) : who;
      }
      out.push({ itemId: id, icon, label: cardLabel(item, freeById, objectViews, t), ...(detail ? { detail } : {}) });
    }
    return out;
  }, [lens, content.argument, readingOrder, itemsById, objectViews, freeById, t]);

  // ---- Gaps lens ---------------------------------------------------------------------------

  const gaps = React.useMemo(
    () =>
      boardGaps({
        container,
        researchGaps: content.gaps ?? [],
        items: state.items,
        freeCards: state.freeCards,
        links: state.links,
        relations,
      }),
    [container, content.gaps, state.items, state.freeCards, state.links, relations],
  );

  /** From the gaps list: show the card, or place it; the lens stays. */
  const showGap = React.useCallback((ref: CanvasObjectRef) => {
    const item = itemsById.get(itemIdFor(container, ref));
    if (item) goTo(item);
    else void placeRef(ref);
    // On to the board, so the card can be moved, linked or opened straight away.
    rootRef.current?.focus({ preventScroll: true });
  }, [itemsById, container, goTo, placeRef]);

  /** From the outline to the board: show the object's card, or place it if it is not there yet. */
  const showOnBoard = React.useCallback((ref: CanvasObjectRef) => {
    switchLens('board');
    const item = itemsById.get(itemIdFor(container, ref));
    if (item) goTo(item);
    else void placeRef(ref);
  }, [switchLens, itemsById, container, goTo, placeRef]);


  // ---- What can be done with the selection, where it can be seen (discoverability plan P1) ----

  const discussSelection = React.useCallback(() => {
    const conversation = conversationTarget(containerKey(container));
    if (conversation) conversation.attach([...selection].flatMap((id) => (itemsById.get(id) ? [itemsById.get(id)!.ref] : [])));
  }, [container, selection, itemsById]);
  const markCards = React.useCallback(
    (cardIds: readonly string[], mark: (typeof PERSON_MARKS)[number] | null) =>
      void run(setFreeCardMark(deps, container, cardIds, mark)).then(() => setAnnouncement(t(mark ? 'board.announce.marked' : 'board.announce.unmarked'))),
    [run, deps, container, t],
  );

  const selectionActions = React.useMemo((): BoardAction[] => {
    const remove: BoardAction = { id: 'delete', icon: 'trash', label: t('board.actions.delete'), shortcut: SHORTCUT_DELETE, danger: true, run: removeSelected };
    if (selectedGroup) {
      return [
        { id: 'rename', icon: 'rename', label: t('board.actions.rename'), shortcut: 'F2', run: () => setRenamingGroup(selectedGroup) },
        remove,
      ];
    }
    if (selectedLink) return [remove];
    if (selection.size === 0) return [];
    const items = [...selection].flatMap((id) => (itemsById.get(id) ? [itemsById.get(id)!] : []));
    if (items.length === 0) return [];
    const cards = items.flatMap((i) => (i.ref.kind === 'free' && freeById.get(i.ref.id) ? [freeById.get(i.ref.id)!] : []));
    const list: BoardAction[] = [];
    const only = items.length === 1 ? items[0]! : null;
    if (only?.ref.kind === 'free') {
      list.push({
        id: 'edit',
        icon: 'pen',
        label: t('board.actions.edit'),
        shortcut: '↵',
        run: () => {
          if (viewport.zoom < COMPACT_ZOOM) resetZoom();
          reveal(only);
          setEditingId(only.id);
        },
      });
    }
    // Marks only on the person's own kind of cards: not a message quote, an agenda or a card in a write-alone area.
    if (cards.length > 0 && cards.length === items.length && cards.every((c) => !c.aloneIn && (!c.mark || (PERSON_MARKS as readonly string[]).includes(c.mark)))) {
      const current = cards.every((c) => c.mark === cards[0]!.mark) ? cards[0]!.mark ?? null : undefined;
      const ids = cards.map((c) => c.id);
      list.push({
        id: 'mark',
        icon: 'question',
        label: t('board.actions.mark'),
        choices: [
          ...PERSON_MARKS.map((m) => ({ id: m, label: t(`board.card.mark.${m}`), current: current === m, run: () => markCards(ids, m) })),
          { id: 'none', label: t('board.actions.mark.none'), current: current === null, run: () => markCards(ids, null) },
        ],
      });
    }
    if (only && pointable(only)) list.push({ id: 'make-point', icon: 'point', label: t('board.point.make'), run: () => void upgradeToPoint() });
    if (only && disagreementOps?.canManage && (only.ref.kind === 'free' || (only.ref.kind === 'knowledge' && only.ref.objectKind === 'claim'))) {
      list.push({ id: 'dispute', icon: 'dispute', label: t('board.dispute.raise'), run: () => void raiseDispute() });
    }
    if (items.length === 2) list.push({ id: 'link', icon: 'link', label: t('board.actions.link'), shortcut: 'L', run: () => linkCards(items[0]!.id, items[1]!.id) });
    list.push({ id: 'group', icon: 'group', label: t('board.group.wrap'), shortcut: SHORTCUT_GROUP, run: () => void createGroup() });
    if (writeFromPoints && selectedPoints.length > 0) list.push({ id: 'write-up', icon: 'notes', label: t('board.output.writeUp', { count: selectedPoints.length }), run: () => void writeUp() });
    if (conversationTarget(containerKey(container))) list.push({ id: 'discuss', icon: 'chat', label: t('board.actions.discuss'), shortcut: `${MOD} ↵`, run: discussSelection });
    list.push(remove);
    return list;
  }, [t, removeSelected, selectedGroup, selectedLink, selection, itemsById, freeById, viewport.zoom, resetZoom, reveal, markCards, pointable, upgradeToPoint, disagreementOps, raiseDispute, linkCards, createGroup, writeFromPoints, selectedPoints.length, writeUp, container, discussSelection]);

  /** Right-click on the board itself, at `at` (board coordinates). */
  const surfaceActions = React.useCallback(
    (at: Point): BoardAction[] => [
      { id: 'new-card', icon: 'add', label: t('board.add'), shortcut: t('board.actions.doubleClick'), run: () => void createCardAt(at) },
      { id: 'new-group', icon: 'group', label: t('board.group.new'), shortcut: SHORTCUT_GROUP, run: () => void createGroup() },
      ...(state.items.length > 0 ? [{ id: 'fit', icon: 'fit' as const, label: t('board.zoom.fit'), shortcut: SHORTCUT_FIT, run: fitAll }] : []),
      { id: 'palette', icon: 'search', label: t('board.palette.label'), shortcut: SHORTCUT_PALETTE, run: () => setPaletteOpen(true) },
    ],
    [t, createCardAt, createGroup, state.items.length, fitAll],
  );

  const historySize = React.useSyncExternalStore(
    React.useCallback((fn: () => void) => history.subscribe(fn), [history]),
    () => history.size,
  );
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  /** The board's own commands that had no button (they were only in ⌘K). */
  const moreActions = React.useMemo((): BoardAction[] => {
    const list: BoardAction[] = [];
    if (actions.group) list.push({ id: 'alone-zone', icon: 'people', label: t('board.alone.start'), run: () => void startZone() });
    list.push({ id: 'agenda', icon: 'task', label: t('board.meeting.agenda'), run: () => void makeAgenda() });
    list.push({ id: 'snapshot', icon: 'save', label: t('board.meeting.snapshot'), run: meetingDone });
    if (state.snapshots.length > 0) list.push({ id: 'compare', icon: 'restore', label: t('board.compare.open'), run: () => setComparing(true) });
    if (actions.exportProject) {
      const save = actions.exportProject;
      list.push({ id: 'export', icon: 'export', label: t('board.palette.export'), run: () => void save().catch(() => setNotice({ text: t('board.palette.exportFailed') })) });
    }
    return list;
  }, [actions.group, actions.exportProject, t, startZone, makeAgenda, meetingDone, state.snapshots.length]);
  const [menu, setMenu] = React.useState<{ at: Point; actions: BoardAction[] } | null>(null);
  const closeMenu = React.useCallback(() => {
    setMenu(null);
    rootRef.current?.focus({ preventScroll: true });
  }, []);
  const onContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    // Text being typed or read keeps the system's own menu (copy, paste, spelling).
    if (isTyping(target) || target.closest('[data-card-reader]') || target.closest('[data-board-ui]')) return;
    e.preventDefault();
    const at = localPoint(e.clientX, e.clientY);
    const lineId = target.closest<HTMLElement>('[data-link-id]')?.dataset.linkId;
    if (lineId) {
      setSelection(new Set());
      setSelectedGroup(null);
      setSelectedLink(lineId);
      setMenu({ at, actions: [] });
      return;
    }
    const itemId = target.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
    if (itemId && itemsById.has(itemId)) {
      // The menu acts on what is selected: right-clicking outside it selects just this card.
      if (!selection.has(itemId)) select([itemId], false);
      setMenu({ at, actions: [] });
      return;
    }
    setSelection(new Set());
    setSelectedLink(null);
    setSelectedGroup(null);
    setMenu({ at, actions: surfaceActions(screenToBoard(viewport, at)) });
  };
  // A card's menu follows the selection it acts on (filled in once the right-click has selected it).
  const menuActions = menu && menu.actions.length === 0 ? selectionActions : menu?.actions ?? [];

  /** Where the bar goes: above the selection, or below it when there is no room above. */
  const selectionBarAt = React.useMemo((): Point | null => {
    if (menu || editingId || reading || preview.offset || preview.marquee || preview.link) return null;
    const ids = selectedGroup ? [] : [...selection];
    const bounds = selectedGroup
      ? groupsById.get(selectedGroup)?.bounds ?? null
      : unionBounds(ids.flatMap((id) => (itemsById.get(id) ? [itemsById.get(id)!] : [])).map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h })));
    if (!bounds) return null;
    const top = boardToScreen(viewport, { x: bounds.x + bounds.w / 2, y: bounds.y });
    const bottom = boardToScreen(viewport, { x: bounds.x, y: bounds.y + bounds.h }).y;
    const x = Math.min(Math.max(top.x, 120), Math.max(120, size.width - 120));
    if (top.y - SELECTION_BAR_GAP >= 8) return { x, y: top.y - SELECTION_BAR_GAP };
    if (bottom + SELECTION_BAR_GAP + 36 < size.height) return { x, y: bottom + 8 };
    return { x, y: 8 };
  }, [menu, editingId, reading, preview, selectedGroup, selection, groupsById, itemsById, viewport, size]);

  // ---- Keyboard ------------------------------------------------------------------------

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isTyping(e.target)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (reading) {
      // While reading, keys turn pages; the board's own shortcuts wait.
      if (e.key === 'Escape') {
        e.preventDefault();
        stopReading();
      } else if (writingMode || disputeOpen) {
        // A piece of writing or a disagreement has no pages: its own keys are its own.
      } else if (e.target === e.currentTarget && (e.key === 'ArrowLeft' || e.key === 'PageUp')) {
        e.preventDefault();
        turnPage(reading.page - 1);
      } else if (e.target === e.currentTarget && (e.key === 'ArrowRight' || e.key === 'PageDown')) {
        e.preventDefault();
        turnPage(reading.page + 1);
      }
      return;
    }
    // Keys on a button inside a card belong to that button.
    if (e.target !== e.currentTarget && e.target instanceof HTMLElement && e.target.closest('button, a, [data-card-reader]')) return;
    if (typedAhead.current !== null) {
      if (e.key.length === 1 && !mod) typedAhead.current += e.key;
      else if (e.key === 'Backspace') typedAhead.current = typedAhead.current.slice(0, -1);
      e.preventDefault();
      return;
    }
    if (e.key === '?') {
      e.preventDefault();
      setShortcutsOpen((v) => !v);
      return;
    }
    if (e.key === ' ') {
      spaceHeld.current = true;
      setPanReady(true);
      e.preventDefault();
      return;
    }
    if (mod && (e.key === '=' || e.key === '+')) return void (e.preventDefault(), zoomBy(ZOOM_STEP));
    if (mod && e.key === '-') return void (e.preventDefault(), zoomBy(1 / ZOOM_STEP));
    if (mod && e.key === '0') return void (e.preventDefault(), resetZoom());
    if (e.shiftKey && (e.key === '!' || e.code === 'Digit1')) return void (e.preventDefault(), fitAll());
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undoLast();
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      select(state.items.map((i) => i.id));
      return;
    }
    if (!mod && !e.altKey && (e.key === 'g' || e.key === 'G')) {
      e.preventDefault();
      void createGroup();
      return;
    }
    if (selectedGroup) {
      switch (e.key) {
        case 'Escape':
          e.preventDefault();
          setSelectedGroup(null);
          return;
        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          removeSelected();
          return;
        case 'Enter':
        case 'F2':
          e.preventDefault();
          setRenamingGroup(selectedGroup);
          return;
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight': {
          e.preventDefault();
          const step = e.shiftKey ? NUDGE_FAR : NUDGE;
          nudgeGroup(
            selectedGroup,
            e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
            e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0,
          );
          return;
        }
      }
    }
    switch (e.key) {
      case 'Escape':
        if (selection.size > 0 || selectedLink) {
          e.preventDefault();
          setSelection(new Set());
          setSelectedLink(null);
        }
        return;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        removeSelected();
        return;
      case 'Enter': {
        e.preventDefault();
        if ((e.metaKey || e.ctrlKey) && selection.size > 0) {
          // ⌘↵: discuss the selected cards in the conversation (plan §4.2).
          const conversation = conversationTarget(containerKey(container));
          if (conversation) conversation.attach([...selection].flatMap((id) => (itemsById.get(id) ? [itemsById.get(id)!.ref] : [])));
          return;
        }
        if (selection.size === 0) return createCardInView();
        if (selection.size === 1) {
          const id = [...selection][0]!;
          const item = itemsById.get(id);
          if (item?.ref.kind === 'free') {
            if (viewport.zoom < COMPACT_ZOOM) resetZoom();
            reveal(item);
            setEditingId(id);
          } else if (item) {
            openObject(item);
          }
        }
        return;
      }
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight': {
        e.preventDefault();
        const step = e.shiftKey ? NUDGE_FAR : NUDGE;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        if (selection.size > 0) nudge(dx, dy);
        else setLocalViewport((v) => panBy(v, -dx * 5 * v.zoom, -dy * 5 * v.zoom));
        return;
      }
      case 'Tab': {
        if (readingOrder.length === 0) return;
        const current = selection.size === 1 ? readingOrder.indexOf([...selection][0]!) : -1;
        const next = current === -1 ? (e.shiftKey ? readingOrder.length - 1 : 0) : current + (e.shiftKey ? -1 : 1);
        // Past either end, Tab leaves the board as usual.
        if (next < 0 || next >= readingOrder.length) return;
        e.preventDefault();
        const id = readingOrder[next]!;
        select([id], false);
        const item = itemsById.get(id)!;
        reveal(item);
        setAnnouncement(cardLabel(item, freeById, objectViews, t));
        return;
      }
      case 'l':
      case 'L':
        if (selection.size === 2 && !mod) {
          e.preventDefault();
          const [a, b] = [...selection] as [string, string];
          linkCards(a, b);
        }
        return;
    }
  };

  const onKeyUp = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === ' ') {
      spaceHeld.current = false;
      setPanReady(false);
    }
  };

  // ---- Render ----------------------------------------------------------------------------

  // Opened cards fit the part of the view not covered on the right.
  const roomNow = uncoveredSize(size, actions.coveredRight ?? 0);
  const readingSize = readingCardSize(roomNow, READING_MARGIN, readingMax);
  const writingSize = readingCardSize(roomNow, READING_MARGIN, WRITING_CARD_SIZE);
  const disputeSize = readingCardSize(roomNow, READING_MARGIN, DISAGREEMENT_OPEN_SIZE);
  const offsetOf = (id: string) => (preview.offset?.ids.has(id) ? preview.offset : null);
  const shownBounds = (item: BoardItem): Bounds => {
    const o = offsetOf(item.id);
    const s = reading?.itemId === item.id ? (writingMode ? writingSize : disputeOpen ? disputeSize : readingSize) : preview.size?.id === item.id ? preview.size : null;
    return { x: item.x + (o?.dx ?? 0), y: item.y + (o?.dy ?? 0), w: s?.w ?? item.w, h: s?.h ?? item.h };
  };

  const view = grow(visibleBounds(viewport, size), 200 / viewport.zoom);
  const nearby = new Set(index.query(view));
  const shownItems = state.items.filter((i) => nearby.has(i.id) || offsetOf(i.id) || i.id === editingId || i.id === reading?.itemId);
  const detail = viewport.zoom < COMPACT_ZOOM ? 'compact' : 'full';
  const single = selection.size === 1 ? [...selection][0]! : null;

  const zoneView = (group: BoardGroup) => {
    const counts = tallies.get(group.id);
    let others = 0;
    for (const [user, n] of counts ?? []) if (user !== deps.actor.userId) others += n;
    return {
      revealed: Boolean(group.revealedAt),
      mine: counts?.get(deps.actor.userId) ?? 0,
      others,
      starter: group.aloneBy === deps.actor.userId ? t('conversation.author.you') : actions.names?.[group.aloneBy!] ?? t('board.dispute.someone'),
      canReveal: group.aloneBy === deps.actor.userId,
    };
  };
  const openZones = new Set(state.groups.filter(isUnrevealed).map((g) => g.id));

  const shownGroups = state.groups.flatMap((group) => {
    const bounds = preview.group?.id === group.id ? preview.group.bounds : group.bounds;
    return intersects(bounds, view) || group.id === renamingGroup ? [{ group, bounds }] : [];
  });

  const pairEnds = (pair: Choosing) => {
    const a = itemsById.get(itemIdFor(container, knowledgeRef(pair.excerptId, 'evidence')));
    const b = itemsById.get(itemIdFor(container, pair.freeCardId ? freeRef(pair.freeCardId) : knowledgeRef(pair.pointId, 'claim')));
    if (!a || !b) return null;
    const ra = shownBounds(a);
    const rb = shownBounds(b);
    return { ra, rb, p1: edgePoint(ra, center(rb)), p2: edgePoint(rb, center(ra)) };
  };

  // Relations are drawn from the research data itself; one line per pair.
  const relationLines = [...relationsPerPair.values()].flatMap((list) => {
    const ends = pairEnds(list[0]!);
    if (!ends || !intersects(unionBounds([ends.ra, ends.rb])!, view)) return [];
    return [{ relations: list, p1: ends.p1, p2: ends.p2 }];
  });

  // The AI's suggestions no one has answered yet (from the open conversation), dashed.
  const removeSuggested = new Map<string, string>();
  for (const m of waitingSuggestions) {
    if (m.op === 'remove') for (const ref of m.refs) removeSuggested.set(itemIdFor(container, ref), m.messageId);
  }
  const suggestedLines = waitingSuggestions.flatMap((m) => {
    if (m.op !== 'relate') return [];
    const ends = pairEnds({ excerptId: m.evidenceId, pointId: m.claimId });
    if (!ends || !intersects(unionBounds([ends.ra, ends.rb])!, view)) return [];
    return [{ mark: m, p1: ends.p1, p2: ends.p2 }];
  });

  const linkLines = state.links.flatMap((link) => {
    const a = itemsById.get(itemIdFor(container, link.from));
    const b = itemsById.get(itemIdFor(container, link.to));
    if (!a || !b) return [];
    // A plain line drawn before it became a relation: the relation's line replaces it.
    const pair = relationPair(link.from, link.to);
    if (pair && relationsPerPair.has(pairKey(pair))) return [];
    const ra = shownBounds(a);
    const rb = shownBounds(b);
    if (!intersects(unionBounds([ra, rb])!, view)) return [];
    const p1 = edgePoint(ra, center(rb));
    const p2 = edgePoint(rb, center(ra));
    return [{ link, p1, p2 }];
  });

  const chooserPair: Choosing | null = choosing ?? (selectedRelation && lens !== 'outline' ? selectedRelation : null);
  const chooserEnds = chooserPair ? pairEnds(chooserPair) : null;
  const chooserAt = chooserEnds
    ? boardToScreen(viewport, { x: (chooserEnds.p1.x + chooserEnds.p2.x) / 2, y: (chooserEnds.p1.y + chooserEnds.p2.y) / 2 })
    : null;

  const linkPreview = (() => {
    if (choosing && chooserEnds) return { p1: chooserEnds.p1, p2: chooserEnds.p2 };
    if (!preview.link) return null;
    const from = itemsById.get(preview.link.from);
    if (!from) return null;
    const p1 = edgePoint(shownBounds(from), preview.link.to);
    return { p1, p2: preview.link.to };
  })();

  const gridSize = 24 * viewport.zoom;
  const origin = boardToScreen(viewport, { x: 0, y: 0 });

  return (
    <div className="board" data-testid="board" style={{ '--board-drawer-width': `${drawerLayout.width}px` } as React.CSSProperties}>
      {drawerOpen && (
        <SourcesDrawer
          content={content}
          onBoard={sourcesOnBoard}
          excerptCount={(workId) => content.excerptsByWork.get(workId)?.length ?? 0}
          onPlace={(ref) => void placeRef(ref)}
          {...(actions.evidenceLibrary
            ? {
                library: actions.evidenceLibrary,
                libraryVersion,
                onUseExcerpt: async (id: string) => {
                  const here = await actions.evidenceLibrary!.reuse(id);
                  await placeRef(knowledgeRef(here, 'evidence'));
                },
              }
            : {})}
          onShow={(ref) => {
            showRef(ref);
            rootRef.current?.focus({ preventScroll: true });
          }}
          onClose={() => {
            toggleDrawer(false);
            rootRef.current?.focus({ preventScroll: true });
          }}
          {...(addSources ? { onAddSources: addSources } : {})}
        />
      )}
      <PaneSeparator
        spec={BOARD_DRAWER_PANE}
        layout={drawerLayout}
        onLayout={setDrawerLayout}
        paneSide="left"
        name={t('board.drawer.title')}
        {...(drawerOpen ? { controls: 'board-drawer' } : {})}
        testId="board-drawer-separator"
      />
      <div className="board__main" ref={mainRef}>
      <div
        ref={rootRef}
        hidden={lens === 'outline'}
        className={`board__surface${panReady ? ' is-panning' : ''}${lens === 'gaps' ? ' is-gaps-lens' : ''}`}
        data-testid="board-surface"
        role="region"
        aria-roledescription={t('board.label')}
        aria-label={t('board.label')}
        aria-describedby="board-help"
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endGesture(e, false)}
        onPointerCancel={(e) => endGesture(e, true)}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        onDragOver={onDragOver}
        onDrop={onDrop}
        // Where `overflow: clip` is missing, undo any scroll (focus, text selection) the same way.
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollLeft !== 0 || el.scrollTop !== 0) el.scrollTo(0, 0);
        }}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={() => {
          spaceHeld.current = false;
          setPanReady(false);
        }}
        style={{
          backgroundSize: `${gridSize}px ${gridSize}px`,
          backgroundPosition: `${origin.x}px ${origin.y}px`,
        }}
      >
        <div
          className="board__layer"
          style={{ transform: `scale(${viewport.zoom}) translate(${-viewport.x}px, ${-viewport.y}px)` }}
        >
          {shownGroups.map(({ group, bounds }) => (
            <BoardGroupFrame
              key={group.id}
              group={group}
              x={bounds.x}
              y={bounds.y}
              w={bounds.w}
              h={bounds.h}
              selected={selectedGroup === group.id}
              renaming={renamingGroup === group.id}
              {...(renamingGroup === group.id && groupDraft !== undefined ? { draft: groupDraft } : {})}
              onRename={onRenameGroup}
              onRenameEnd={onRenameGroupEnd}
              {...(group.aloneBy ? { zone: zoneView(group), onReveal } : {})}
            />
          ))}
          <svg className="board__links" aria-hidden={linkLines.length + relationLines.length + suggestedLines.length === 0}>
            <defs>
              <marker id="board-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                <path d="M1 1L9 5L1 9" />
              </marker>
            </defs>
            {linkLines.map(({ link, p1, p2 }) => (
              <LinkLine key={link.id} link={link} p1={p1} p2={p2} selected={link.id === selectedLink} label={t('board.link.label')} />
            ))}
            {relationLines.map(({ relations: list, p1, p2 }) => {
              const lineId = relationLineId(list[0]!.id);
              return (
                <RelationLine
                  key={lineId}
                  lineId={lineId}
                  kind={list[0]!.relation}
                  p1={p1}
                  p2={p2}
                  selected={list.some((r) => relationLineId(r.id) === selectedLink)}
                  label={list.map((r) => t(RELATION_LABEL[r.relation])).join(' · ')}
                />
              );
            })}
            {suggestedLines.map(({ mark, p1, p2 }) => (
              <SuggestedLine
                key={`${mark.messageId}:${mark.suggestionId}`}
                p1={p1}
                p2={p2}
                label={t('board.suggest.relate', { relation: t(RELATION_LABEL[mark.relation]) })}
              />
            ))}
            {linkPreview && (
              <line
                className="board__link-preview"
                x1={linkPreview.p1.x}
                y1={linkPreview.p1.y}
                x2={linkPreview.p2.x}
                y2={linkPreview.p2.y}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          {shownItems.map((item) => {
            const b = shownBounds(item);
            return (
              <BoardCard
                key={item.id}
                item={item}
                x={b.x}
                y={b.y}
                w={b.w}
                h={b.h}
                freeCard={item.ref.kind === 'free' ? freeById.get(item.ref.id) ?? null : null}
                object={objectViews.get(item.id) ?? null}
                contentLoaded={content.loaded}
                {...(lens === 'gaps'
                  ? gaps.byItem.has(item.id)
                    ? { gaps: gaps.byItem.get(item.id)!.map((k) => t(GAP_LABEL[k])) }
                    : { faded: true }
                  : {})}
                {...(openSource || renderReader ? { onOpenSource: readSource } : {})}
                {...(renderWriter ? { onOpenWriting: openWriting } : {})}
                {...(actions.names ? { names: actions.names } : {})}
                onOpenDisagreement={startDispute}
                {...(item.ref.kind === 'free' && freeById.get(item.ref.id)?.mark === 'agenda' ? { onMeetingDone: meetingDone } : {})}
                {...(item.ref.kind === 'free' && openZones.has(freeById.get(item.ref.id)?.aloneIn ?? '') ? { alone: true } : {})}
                {...(flash?.ids.has(item.id) ? { flashed: true } : {})}
                {...(removeSuggested.has(item.id) ? { suggested: { label: t('board.suggest.remove'), onShow: () => showMessage(removeSuggested.get(item.id)!) } } : {})}
                {...(item.ref.kind === 'free' && keptCards?.has(item.ref.id) ? { kept: keptView(keptCards.get(item.ref.id)!), onKept: chooseKept } : {})}
                reader={
                  reading?.itemId === item.id && disputeOpen && item.ref.kind === 'disagreement'
                    ? (
                        <DisagreementReader
                          disagreement={content.disagreementsById?.get(item.ref.id) ?? null}
                          content={content}
                          names={actions.names ?? {}}
                          me={deps.actor.userId}
                          {...(disagreementOps ? { ops: disagreementOps } : {})}
                          decisionAt={{ x: item.x + disputeSize.w + 48, y: item.y }}
                          onClose={stopReading}
                          {...(openSource || renderReader ? { onOpenSource: readSource } : {})}
                          onShowMessage={showMessage}
                          onShowDecision={(id) => {
                            stopReading();
                            showRef(decisionRef(id));
                          }}
                        />
                      )
                    : reading?.itemId === item.id && writingMode && renderWriter && item.ref.kind === 'knowledge'
                    ? renderWriter({ outputId: item.ref.id, view: writingMode, onView: setWritingView, onClose: stopReading, ...(openSource || renderReader ? { onOpenSource: readSource } : {}) })
                    : reading?.itemId === item.id && renderReader && item.ref.kind === 'knowledge'
                    ? renderReader({
                        workId: item.ref.id,
                        itemId: item.id,
                        page: reading.page,
                        onPageChange: turnPage,
                        onPageCount: setPageCount,
                        onClose: stopReading,
                      })
                    : null
                }
                selected={selection.has(item.id)}
                handles={single === item.id}
                editing={editingId === item.id}
                draft={editingId === item.id && item.ref.kind === 'free' ? pendingText.current.get(item.ref.id) : undefined}
                detail={detail}
                onTextChange={onTextChange}
                onEditEnd={onEditEnd}
                discussed={discussed.get(item.id) ?? 0}
                onDiscuss={discuss}
                onShowMessage={showMessage}
              />
            );
          })}
          {preview.marquee && (
            <div
              className="board__marquee"
              style={{
                transform: `translate(${preview.marquee.x}px, ${preview.marquee.y}px)`,
                width: preview.marquee.w,
                height: preview.marquee.h,
              }}
            />
          )}
        </div>
        {actions.pointers && <OthersPointers pointers={actions.pointers} boardId={container.id} viewport={viewport} />}
        {selectionBarAt && (
          <SelectionBar actions={selectionActions} at={selectionBarAt} label={t('board.actions.label')} onDone={() => rootRef.current?.focus({ preventScroll: true })} />
        )}
        {menu && (
          <BoardContextMenu
            actions={menuActions}
            // Kept inside the board: a menu opened near the right or bottom edge opens towards the middle.
            at={{ x: Math.max(8, Math.min(menu.at.x, size.width - 230)), y: Math.max(8, Math.min(menu.at.y, size.height - 40 - 32 * menuActions.length)) }}
            label={t('board.actions.menu')}
            onClose={closeMenu}
          />
        )}
        {state.items.length === 0 &&
          (content.loaded && content.sources.length === 0 && addSources ? (
            // A new project: one sentence, two actions (plan §8).
            <div className="board__empty board__empty--start" data-testid="board-empty" data-board-ui="">
              <p>{t('board.start.lede')}</p>
              <div className="board__start-actions">
                <button type="button" className="board__start-action is-primary" onClick={addSources} data-testid="board-start-add">
                  <Icon name="upload" size="sm" />
                  <span>{t('board.start.addPdf')}</span>
                </button>
                <button type="button" className="board__start-action" onClick={() => void createCardInView()} data-testid="board-start-write">
                  <Icon name="question" size="sm" />
                  <span>{t('board.start.write')}</span>
                </button>
              </div>
              <p className="board__start-hint">{t('board.empty')}</p>
            </div>
          ) : (
            <p className="board__empty" data-testid="board-empty">
              {t('board.empty')}
            </p>
          ))}
      </div>
      {comparing && (
        <SnapshotCompare
          snapshots={state.snapshots}
          now={momentNow(state, describeCard)}
          decisions={state.decisions}
          onBoard={(ref) => itemsById.has(itemIdFor(container, ref))}
          onShowCard={(ref) => void showRef(ref)}
          onClose={() => setComparing(false)}
        />
      )}
      {lens === 'gaps' && (
        <BoardGapsPanel
          loaded={content.loaded}
          gaps={gaps.list}
          isOnBoard={(ref) => itemsById.has(itemIdFor(container, ref))}
          onShow={showGap}
        />
      )}
      {lens === 'outline' && (
        <BoardOutline
          loaded={content.loaded}
          argument={content.argument ?? []}
          others={outlineOthers}
          sourcesById={content.sourcesById}
          isPointOnBoard={(id) => itemsById.has(itemIdFor(container, knowledgeRef(id, 'claim')))}
          autoFocus={lensSwitched.current}
          onShowPoint={(id) => showOnBoard(knowledgeRef(id, 'claim'))}
          onShowExcerpt={(id) => showOnBoard(knowledgeRef(id, 'evidence'))}
          onReadCite={(workId, page) => {
            switchLens('board');
            readSource(workId, page);
          }}
          onShowItem={(itemId) => {
            const item = itemsById.get(itemId);
            if (!item) return;
            switchLens('board');
            goTo(item);
          }}
          {...(actions.movePoint ? { onMovePoint: actions.movePoint } : {})}
          {...(actions.openArgument ? { onOpenArgument: actions.openArgument } : {})}
        />
      )}

      <div className="board__toolbar" role="toolbar" aria-label={t('board.toolbar')} data-board-ui="">
        <div className="board__lenses" role="group" aria-label={t('board.lens.label')}>
          {(['board', 'outline', 'gaps'] as const).map((l) => (
            <button
              key={l}
              type="button"
              className={`board__tool board__tool--lens${lens === l ? ' is-current' : ''}`}
              onClick={() => switchLens(l)}
              aria-pressed={lens === l}
              data-testid={`board-lens-${l}`}
            >
              <Icon name={l === 'gaps' ? 'gap' : l} size="sm" />
              <span>{t(l === 'board' ? 'board.lens.board' : l === 'outline' ? 'board.lens.outline' : 'board.lens.gaps')}</span>
              {l === 'gaps' && content.loaded && gaps.list.length > 0 && (
                <span className="board__lens-count" aria-label={t('board.gaps.count', { count: gaps.list.length })}>
                  {gaps.list.length}
                </span>
              )}
            </button>
          ))}
        </div>
        <span className="board__tool-sep" aria-hidden />
        <button
          type="button"
          className="board__tool board__tool--label"
          onClick={() => setPaletteOpen(true)}
          title={`${t('board.palette.label')} (${SHORTCUT_PALETTE})`}
          aria-label={t('board.palette.label')}
          aria-haspopup="dialog"
          aria-keyshortcuts="Meta+K"
          data-testid="board-palette-open"
        >
          <Icon name="search" size="sm" />
          <span className="board__tool-text">{t('board.palette.short')}</span>
        </button>
        <button
          type="button"
          className="board__tool"
          onClick={() => toggleDrawer(!drawerOpen)}
          aria-pressed={drawerOpen}
          title={t('board.drawer.toggle')}
          aria-label={t('board.drawer.toggle')}
          data-testid="board-drawer-toggle"
        >
          <Icon name="sources" size="sm" />
        </button>
        {lens !== 'outline' && (
          <>
        <button type="button" className="board__tool" onClick={createCardInView} title={`${t('board.add')} (${t('board.actions.doubleClick')})`} aria-label={t('board.add')} data-testid="board-add">
          <Icon name="add" size="sm" />
        </button>
        <button
          type="button"
          className="board__tool"
          // Keep the selection: the group is drawn around it.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void createGroup()}
          title={`${t(selection.size > 0 ? 'board.group.wrap' : 'board.group.new')} (${SHORTCUT_GROUP})`}
          aria-label={t(selection.size > 0 ? 'board.group.wrap' : 'board.group.new')}
          aria-keyshortcuts="G"
          data-testid="board-group-add"
        >
          <Icon name="group" size="sm" />
        </button>
        {writeFromPoints && selectedPoints.length > 0 && (
          <button
            type="button"
            className="board__tool board__tool--label"
            // Keep the selection: these are the points written up.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void writeUp()}
            disabled={writingUp}
            title={t('board.output.writeUp', { count: selectedPoints.length })}
            data-testid="board-write-up"
          >
            <Icon name="pen" size="sm" />
            <span>{t('board.output.writeUpShort')}</span>
          </button>
        )}
        <button
          type="button"
          className="board__tool"
          onClick={undoLast}
          disabled={historySize === 0}
          title={`${t('board.undo.button')} (${SHORTCUT_UNDO})`}
          aria-label={t('board.undo.button')}
          aria-keyshortcuts="Meta+Z"
          data-testid="board-undo"
        >
          <Icon name="undo" size="sm" />
        </button>
        <span className="board__tool-sep" aria-hidden />
        <button type="button" className="board__tool" onClick={() => zoomBy(1 / ZOOM_STEP)} title={`${t('board.zoom.out')} (${MOD} −)`} aria-label={t('board.zoom.out')}>
          <Icon name="zoomOut" size="sm" />
        </button>
        <button type="button" className="board__tool board__tool--zoom" onClick={resetZoom} title={`${t('board.zoom.reset')} (${MOD} 0)`} data-testid="board-zoom">
          {t('board.zoom.level', { percent: Math.round(clampZoom(viewport.zoom) * 100) })}
        </button>
        <button type="button" className="board__tool" onClick={() => zoomBy(ZOOM_STEP)} title={`${t('board.zoom.in')} (${MOD} +)`} aria-label={t('board.zoom.in')}>
          <Icon name="zoomIn" size="sm" />
        </button>
        <button
          type="button"
          className="board__tool"
          onClick={fitAll}
          disabled={state.items.length === 0}
          title={`${t('board.zoom.fit')} (${SHORTCUT_FIT})`}
          aria-label={t('board.zoom.fit')}
        >
          <Icon name="fit" size="sm" />
        </button>
          </>
        )}
        <span className="board__tool-more">
          <button
            type="button"
            className={`board__tool${moreOpen ? ' is-current' : ''}`}
            onClick={() => setMoreOpen((v) => !v)}
            title={t('board.more')}
            aria-label={t('board.more')}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            data-testid="board-more"
          >
            <Icon name="more" size="sm" />
          </button>
          {moreOpen && <BoardContextMenu actions={moreActions} placement="above-end" label={t('board.more')} onClose={() => setMoreOpen(false)} />}
        </span>
        <button
          type="button"
          className={`board__tool${shortcutsOpen ? ' is-current' : ''}`}
          onClick={() => setShortcutsOpen((v) => !v)}
          title={`${t('board.keys.title')} (?)`}
          aria-label={t('board.keys.title')}
          aria-keyshortcuts="?"
          aria-expanded={shortcutsOpen}
          data-testid="board-keys"
        >
          <Icon name="keyboard" size="sm" />
        </button>
      </div>
      {shortcutsOpen && <BoardShortcuts onClose={() => { setShortcutsOpen(false); rootRef.current?.focus({ preventScroll: true }); }} />}

      {chooserPair && chooserAt && (
        <RelationChooser
          key={choosing ? `new:${pairKey(choosing)}:${choosing.freeCardId ?? ''}` : `rel:${selectedRelation?.id}`}
          x={chooserAt.x}
          y={chooserAt.y}
          above={chooserAt.y > size.height / 2}
          busy={relating}
          {...(!choosing && selectedRelation ? { current: selectedRelation.relation } : {})}
          {...(choosing?.freeCardId ? { question: t('board.relation.askCard'), note: t('board.relation.becomesPoint') } : {})}
          onPick={(kind) => void pickRelation(kind)}
          onCancel={closeChooser}
          {...(!choosing && selectedRelation && unrelateAction ? { onRemove: () => removeRelation(selectedRelation) } : {})}
        />
      )}
      {notice && <RelationNotice text={notice.text} {...(notice.undo ? { onUndo: notice.undo } : {})} onDismiss={dismissNotice} />}
      {paletteOpen && <CommandPalette items={paletteItems} onClose={closePalette} />}
      {flash?.caption && (
        <p className="board__flash-caption" data-board-ui="" data-testid="board-flash-caption">
          {flash.caption}
        </p>
      )}
      {failure && (
        <p className="board__failure" role="alert" data-board-ui="">
          <Icon name="warning" size="sm" />
          <span>{failure}</span>
        </p>
      )}
      <p id="board-help" className="sk-visually-hidden">
        {t('board.help')}
      </p>
      <p className="sk-visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>
      </div>
    </div>
  );
}

function cardLabel(
  item: BoardItem,
  freeById: ReadonlyMap<string, FreeCard>,
  objectViews: ReadonlyMap<string, ObjectView>,
  t: ReturnType<typeof useT>,
): string {
  if (item.ref.kind !== 'free') return objectLabel(t, objectViews.get(item.id) ?? { kind: 'other' });
  const card = freeById.get(item.ref.id);
  const text = card ? readText(card.text).trim() : '';
  return text || t('board.card.empty');
}

const LinkLine = React.memo(function LinkLine(props: {
  link: BoardLink;
  p1: Point;
  p2: Point;
  selected: boolean;
  label: string;
}): React.ReactElement {
  const { link, p1, p2, selected } = props;
  return (
    <g className={`board__link board__link--${link.style}${selected ? ' is-selected' : ''}`} data-link-id={link.id} aria-label={props.label}>
      <line className="board__link-hit" x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} vectorEffect="non-scaling-stroke" />
      <line
        className="board__link-line"
        x1={p1.x}
        y1={p1.y}
        x2={p2.x}
        y2={p2.y}
        vectorEffect="non-scaling-stroke"
        markerEnd={link.style === 'arrow' ? 'url(#board-arrow)' : undefined}
      />
    </g>
  );
});

/** A relation the AI suggested and no one has answered yet: dashed, not selectable (answered in the conversation). */
function SuggestedLine(props: { p1: Point; p2: Point; label: string }): React.ReactElement {
  const { p1, p2 } = props;
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  return (
    <g className="board__link board__link--suggested" data-testid="board-suggested-line" aria-label={props.label}>
      <line className="board__link-line" x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} vectorEffect="non-scaling-stroke" markerEnd="url(#board-arrow)" />
      <text className="board__link-label" x={mid.x} y={mid.y} textAnchor="middle" dominantBaseline="central">
        {props.label}
      </text>
    </g>
  );
}

const RelationLine = React.memo(function RelationLine(props: {
  lineId: string;
  kind: BoardRelationKind;
  p1: Point;
  p2: Point;
  selected: boolean;
  label: string;
}): React.ReactElement {
  const { p1, p2 } = props;
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  return (
    <g
      className={`board__link board__link--relation board__link--${props.kind}${props.selected ? ' is-selected' : ''}`}
      data-link-id={props.lineId}
      data-testid="board-relation-line"
      aria-label={props.label}
    >
      <line className="board__link-hit" x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} vectorEffect="non-scaling-stroke" />
      <line className="board__link-line" x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} vectorEffect="non-scaling-stroke" markerEnd="url(#board-arrow)" />
      <text className="board__link-label" x={mid.x} y={mid.y} textAnchor="middle" dominantBaseline="central">
        {props.label}
      </text>
    </g>
  );
});
