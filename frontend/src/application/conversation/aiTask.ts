/**
 * StudyKit v0.6 — the AI acting on the board when asked (AI agent plan
 * §2, §4, §7 "模型工具调用").
 *
 * When the model can call tools, asking the AI in the conversation runs
 * a short loop: it sees the whole board, acts (look → do → look again),
 * and answers. Two tiers:
 *
 *   - **Done directly**: make cards, rewrite cards it made itself, move
 *     and arrange any card, group and name areas, draw plain lines, put
 *     sources / excerpts / points from the project on the board. Every
 *     change is written as the AI acting for the person who asked, and
 *     the whole task is one undo step in the board's history.
 *   - **Only suggested**: removing cards, and relating an excerpt to a
 *     point (support / contradiction / qualification, i.e. verifying).
 *     They come back with the answer; nothing happens until a person
 *     confirms. Decisions and memories stay draft cards, as before.
 *
 * Others' cards may be moved, never rewritten. Cards hidden in someone
 * else's "writing alone" area are not shown or touched. A model that
 * cannot call tools (or fails at the first call) gets the plain answer
 * with draft cards (`askAi`).
 */

import { itemIdFor, type BoardItem, type FreeCard } from '../../domain/board';
import { knowledgeRef, type CanvasObjectRef } from '../../domain/canvas';
import { MAX_STEP_REFS, MAX_STEPS, type AiActions, type AiStep, type AnswerContextItem, type NewSuggestion, type ConversationMessage, type DraftKind } from '../../domain/conversation';
import type { Actor, EntityContainer } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import type { ProviderChatMessage, ProviderRouter, ProviderTool, ProviderToolCall } from '../../features/ai/kernel/providerRouter';
import { normaliseProviderError } from '../../features/ai/kernel/providerRouter';
import type { BoardState } from '../../repositories/board';
import { hideUnrevealed } from '../board/aloneZones';
import type { BoardHistory, BoardRun } from '../board/boardHistory';
import { runBoardCommand } from '../board/boardCommands';
import { DEFAULT_CARD_SIZE, type BoardDeps } from '../board/boardUseCases';
import type { ResearchRepository } from '../research/researchRepository';
import { createClaim } from '../research/researchUseCases';
import { MAX_PAGES_PER_READ, SourceTextError, type SourcePages } from '../research/sourceText';
import { askAi, buildAskMessages, citedMemories, HISTORY_LIMIT, memoryTags, parseAnswer, type AskAiInput } from './askAi';
import { postAnswer, type ConversationDeps } from './conversationUseCases';

export const MAX_ROUNDS = 8;
/** The context item for "read the whole board". */
export const WHOLE_BOARD = 'whole-board';
const BOARD_LIMIT = 120;
const TEXT_LIMIT = 200;
const LIBRARY_LIMIT = 30;
const GAP = 32;
/** Room above a card for a group's name, so a group drawn later does not cover the card above. */
const COLUMN_GAP = 64;

/** The answer without board tags the model left in (people cannot read them). */
export function withoutTags(text: string, labels: ReadonlyMap<string, string> = new Map()): string {
  const tight = /[\u3000-\u303f\uff00-\uffef\u4e00-\u9fff,.;:!?)(]/;
  const bracketed = text.replace(/[ \t]*\[[cgsep]\d+\][ \t]*/g, (_m, at: number, whole: string) => {
    const before = whole[at - 1] ?? '';
    const after = whole[at + _m.length] ?? '';
    // Between two words a space stays; next to CJK text, punctuation or a line's edge, nothing.
    return !before || !after || before === '\n' || after === '\n' || tight.test(before) || tight.test(after) ? '' : ' ';
  });
  // A bare tag the model wrote anyway: the words it gave in brackets, or the card's own words.
  return bracketed.replace(/(?<![A-Za-z0-9_])([cgsep]\d+)(?![A-Za-z0-9_])(\s*[（(]([^）)]{1,60})[）)])?/g, (whole, tag: string, _p, given?: string) => {
    if (!labels.has(tag)) return whole;
    return given ? given : `“${labels.get(tag)}”`;
  });
}

/** What a board card is called, for the model and for suggestions. */
export type Describe = (ref: CanvasObjectRef) => { readonly label: string; readonly text: string } | null;

export interface AiTaskDeps {
  readonly conversation: ConversationDeps;
  /** The person's board deps; the AI's writes go through a run of `history`. */
  readonly board: BoardDeps;
  readonly history: BoardHistory;
  readonly router: ProviderRouter;
  readonly describe: Describe;
  /** The project's sources, excerpts and points, to look up and put on the board. */
  readonly research?: {
    readonly repository: ResearchRepository;
    readonly projectId: string;
    /** A source's pages as text (absent: the AI cannot read sources here). */
    readonly readSource?: (workId: string, from: number, count: number) => Promise<SourcePages>;
  } | null;
}

export interface AiTaskOptions {
  /** "Stop": what is done stays (and can be taken back together). */
  readonly signal?: AbortSignal;
  /** Called as each model call starts (1, 2, …). */
  readonly onRound?: (round: number) => void;
}

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

const ALIAS = { type: 'string', description: 'A tag from the board or a search, like c3, g1, e2.' } as const;
const ALIASES = { type: 'array', items: ALIAS } as const;

export const AI_TOOLS: readonly ProviderTool[] = [
  {
    name: 'read_board',
    description: 'Read the whole board again: every card with its tag, kind, author and position, the groups and the lines.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'search_project',
    description: "Search the project's sources, excerpts and points (also ones not on the board). Empty query lists the first ones. Returns tags to use with place.",
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'read_source',
    description: `Read the text of a source's pages: a source or excerpt from search_project or on the board. Give page (1-based; for an excerpt, its page is the default) and pages (how many, at most ${MAX_PAGES_PER_READ}). Use it when the person asks about what a source says.`,
    parameters: { type: 'object', properties: { source: ALIAS, page: { type: 'number' }, pages: { type: 'number' } }, required: ['source'] },
  },
  {
    name: 'add_cards',
    description: 'Make new cards on the board. kind: idea (default), question or todo. Put them next to a card with near, or at x/y; otherwise in a free column to the right.',
    parameters: {
      type: 'object',
      properties: {
        cards: {
          type: 'array',
          items: {
            type: 'object',
            properties: { text: { type: 'string' }, kind: { type: 'string', enum: ['idea', 'question', 'todo'] }, near: ALIAS, x: { type: 'number' }, y: { type: 'number' } },
            required: ['text'],
          },
        },
      },
      required: ['cards'],
    },
  },
  {
    name: 'edit_card',
    description: "Rewrite a card's text. Only cards you (the AI) made; people's cards keep their words.",
    parameters: { type: 'object', properties: { card: ALIAS, text: { type: 'string' } }, required: ['card', 'text'] },
  },
  {
    name: 'move_cards',
    description: 'Move cards to positions (top-left corner, in board pixels).',
    parameters: {
      type: 'object',
      properties: { moves: { type: 'array', items: { type: 'object', properties: { card: ALIAS, x: { type: 'number' }, y: { type: 'number' } }, required: ['card', 'x', 'y'] } } },
      required: ['moves'],
    },
  },
  {
    name: 'arrange',
    description: 'Lay cards out in a tidy grid starting at x/y (default: a free area to the right), with the given number of columns (default 3).',
    parameters: { type: 'object', properties: { cards: ALIASES, x: { type: 'number' }, y: { type: 'number' }, columns: { type: 'number' } }, required: ['cards'] },
  },
  {
    name: 'group',
    description: 'Draw a named group around cards (arrange them close together first).',
    parameters: { type: 'object', properties: { cards: ALIASES, name: { type: 'string' } }, required: ['cards', 'name'] },
  },
  {
    name: 'rename_group',
    description: 'Name or rename a group (groups you made, or ones without a name).',
    parameters: { type: 'object', properties: { group: ALIAS, name: { type: 'string' } }, required: ['group', 'name'] },
  },
  {
    name: 'connect',
    description: 'Draw a plain line between two cards. It says nothing about support or contradiction (use suggest_relate for that).',
    parameters: { type: 'object', properties: { from: ALIAS, to: ALIAS }, required: ['from', 'to'] },
  },
  {
    name: 'add_point',
    description: "Make a new point (a claim, one sentence) in the project and put it on the board, next to a card with near, or at x/y. It is the AI's point until someone backs it with evidence; relating excerpts to it is only suggested (suggest_relate).",
    parameters: { type: 'object', properties: { text: { type: 'string' }, near: ALIAS, x: { type: 'number' }, y: { type: 'number' } }, required: ['text'] },
  },
  {
    name: 'place',
    description: 'Put a source, excerpt or point from search_project on the board, next to a card with near, or at x/y.',
    parameters: { type: 'object', properties: { item: ALIAS, near: ALIAS, x: { type: 'number' }, y: { type: 'number' } }, required: ['item'] },
  },
  {
    name: 'suggest_remove',
    description: 'Suggest removing cards. Nothing is removed until a person confirms.',
    parameters: { type: 'object', properties: { cards: ALIASES, reason: { type: 'string' } }, required: ['cards'] },
  },
  {
    name: 'suggest_relate',
    description: 'Suggest that an excerpt supports, contradicts or qualifies a point. Only a person can confirm it (it becomes verified evidence).',
    parameters: {
      type: 'object',
      properties: { excerpt: ALIAS, point: ALIAS, relation: { type: 'string', enum: ['supports', 'contradicts', 'qualifies'] }, reason: { type: 'string' } },
      required: ['excerpt', 'point', 'relation'],
    },
  },
];

const AGENT_SYSTEM = [
  'You can act on the board with the tools. Do what the person asked, in as few steps as you can, then answer in one or two short sentences saying what you did.',
  'Do only what was asked: do not tidy, rewrite or rearrange anything nobody asked about.',
  'You act directly: making cards, rewriting cards you made, moving and arranging cards, grouping and naming, plain lines, putting the project’s sources, excerpts and points on the board, making a new point (add_point) when asked for points or claims, reading a source’s pages (read_source).',
  'You may only suggest: removing cards (suggest_remove), and relating an excerpt to a point (suggest_relate). People confirm those.',
  'People’s cards keep their words: you may move them, never rewrite them.',
  'Decisions, memories and skills are still offered as a cards block at the end of your answer (kind decision, memory or skill), never made with tools.',
  'If the person only asks a question, just answer; you need no tools.',
  'Cards are about 240 by 120 pixels; leave about 32 pixels between them.',
  'The tags (c1, g2, e3 …) are only for the tools. Never write a tag in your answer, with or without brackets: name each card by a few of its words.',
].join('\n');

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

type Target =
  | { readonly t: 'item'; readonly itemId: string; readonly ref: CanvasObjectRef }
  | { readonly t: 'object'; readonly ref: CanvasObjectRef; readonly label: string }
  | { readonly t: 'group'; readonly groupId: string };

export class Tags {
  private readonly byTag = new Map<string, Target>();
  private readonly byKey = new Map<string, string>();
  /** A few words for each tag, to put back where the model wrote a tag anyway. */
  readonly labels = new Map<string, string>();
  private n = { c: 0, g: 0, s: 0, e: 0, p: 0 };

  private key(target: Target): string {
    return target.t === 'group' ? `g:${target.groupId}` : `${target.ref.kind}:${target.ref.id}`;
  }

  label(tag: string, words: string): void {
    const short = words.replace(/\s+/g, ' ').trim();
    if (short) this.labels.set(tag, short.length > 24 ? `${short.slice(0, 23)}…` : short);
  }

  tag(target: Target, letter: keyof Tags['n']): string {
    const key = this.key(target);
    const had = this.byKey.get(key);
    // An object found by search and then placed keeps its tag, now as a card.
    if (had) {
      if (target.t === 'item') this.byTag.set(had, target);
      return had;
    }
    this.n[letter] += 1;
    const tag = `${letter}${this.n[letter]}`;
    this.byTag.set(tag, target);
    this.byKey.set(key, tag);
    return tag;
  }

  get(tag: unknown): Target | null {
    return typeof tag === 'string' ? this.byTag.get(tag.trim().replace(/^\[|\]$/g, '')) ?? null : null;
  }
}

// ---------------------------------------------------------------------------
// Reading the board
// ---------------------------------------------------------------------------

function clamp(text: string, limit: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > limit ? `${one.slice(0, limit - 1)}…` : one;
}

function byWhom(actor: Actor, me: string): string {
  if (actor.kind === 'ai') return 'the AI';
  return actor.userId === me ? 'the person asking' : 'another member';
}

function kindOf(item: BoardItem, card: FreeCard | undefined): string {
  const ref = item.ref;
  if (ref.kind === 'free') {
    if (card?.notesFor) return 'notes';
    if (card?.mark === 'question') return 'question';
    if (card?.mark === 'todo') return 'to-do';
    return 'card';
  }
  if (ref.kind === 'decision') return 'decision';
  if (ref.kind === 'disagreement') return 'disagreement';
  return ref.objectKind === 'claim' ? 'point' : ref.objectKind === 'evidence' ? 'excerpt' : ref.objectKind;
}

/** The board as the model reads it, tagging every card and group. Pure, for tests. */
export function describeBoard(state: BoardState, tags: Tags, describe: Describe, me: string): string {
  const cards = new Map(state.freeCards.map((c) => [c.id, c]));
  const items = [...state.items].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: string[] = [];
  for (const item of items.slice(0, BOARD_LIMIT)) {
    const tag = tags.tag({ t: 'item', itemId: item.id, ref: item.ref }, 'c');
    const card = item.ref.kind === 'free' ? cards.get(item.ref.id) : undefined;
    const text = card ? readText(card.text) : describe(item.ref)?.text ?? describe(item.ref)?.label ?? '';
    tags.label(tag, card ? readText(card.text) : describe(item.ref)?.label ?? text);
    const who = card ? ` by ${byWhom(card.createdBy, me)}` : '';
    lines.push(`[${tag}] ${kindOf(item, card)}${who} at (${Math.round(item.x)}, ${Math.round(item.y)}): ${clamp(text, TEXT_LIMIT) || '(empty)'}`);
  }
  if (items.length > BOARD_LIMIT) lines.push(`… and ${items.length - BOARD_LIMIT} more cards not listed.`);
  const tagOfRef = (ref: CanvasObjectRef): string | null => {
    const item = state.items.find((i) => i.ref.kind === ref.kind && i.ref.id === ref.id);
    return item ? tags.tag({ t: 'item', itemId: item.id, ref: item.ref }, 'c') : null;
  };
  const groups = state.groups.filter((g) => !g.aloneBy || g.revealedAt);
  const groupLines = groups.map((g) => {
    const tag = tags.tag({ t: 'group', groupId: g.id }, 'g');
    if (g.name) tags.label(tag, g.name);
    const b = g.bounds;
    const inside = state.items
      .filter((i) => i.x >= b.x && i.y >= b.y && i.x + i.w <= b.x + b.w && i.y + i.h <= b.y + b.h)
      .map((i) => tagOfRef(i.ref))
      .filter(Boolean);
    return `[${tag}] "${g.name || '(no name)'}" by ${byWhom(g.createdBy, me)} at (${Math.round(b.x)}, ${Math.round(b.y)}, ${Math.round(b.w)}×${Math.round(b.h)})${inside.length ? `: ${inside.join(', ')}` : ''}`;
  });
  const linkLines = state.links
    .map((l) => {
      const a = tagOfRef(l.from);
      const b = tagOfRef(l.to);
      return a && b ? `${a} – ${b}` : null;
    })
    .filter(Boolean);
  return [
    lines.length ? `Cards (x to the right, y down):\n${lines.join('\n')}` : 'The board is empty.',
    groupLines.length ? `Groups:\n${groupLines.join('\n')}` : '',
    linkLines.length ? `Lines: ${linkLines.join('; ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Running the tools
// ---------------------------------------------------------------------------

interface Tally {
  made: number;
  edited: number;
  moved: number;
  grouped: number;
  linked: number;
  placed: number;
  refs: CanvasObjectRef[];
}

class ToolError extends Error {}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

interface TaskContext {
  readonly deps: AiTaskDeps;
  readonly container: EntityContainer;
  readonly me: string;
  readonly tags: Tags;
  readonly tally: Tally;
  readonly suggestions: NewSuggestion[];
  /** Opened at the first write, once the model's name is known. */
  run: () => BoardRun;
  /** Where the next card without a place goes. */
  column: { x: number; y: number } | null;
  /** The cards the tool call being run touched, and the steps so far (for the replay). */
  step: CanvasObjectRef[];
  readonly steps: AiStep[];
}

async function boardNow(ctx: TaskContext): Promise<BoardState> {
  return hideUnrevealed(await ctx.deps.board.repository.load(ctx.container), ctx.me).state;
}

function itemOf(ctx: TaskContext, state: BoardState, tag: unknown): BoardItem {
  const target = ctx.tags.get(tag);
  if (!target || target.t === 'group') throw new ToolError(`${String(tag)} is not a card on the board`);
  const ref = target.ref;
  const item = state.items.find((i) => i.ref.kind === ref.kind && i.ref.id === ref.id);
  if (!item) throw new ToolError(`${String(tag)} is not on the board`);
  return item;
}

function freeColumn(ctx: TaskContext, state: BoardState): { x: number; y: number } {
  if (!ctx.column) {
    const right = state.items.reduce((most, i) => Math.max(most, i.x + i.w), 0);
    const top = state.items.length ? Math.min(...state.items.map((i) => i.y)) : 0;
    ctx.column = { x: state.items.length ? right + 80 : 0, y: top };
  }
  const spot = { ...ctx.column };
  ctx.column.y += DEFAULT_CARD_SIZE.h + COLUMN_GAP;
  return spot;
}

function spotFor(ctx: TaskContext, state: BoardState, input: Record<string, unknown>, nth: number): { x: number; y: number } {
  const x = num(input.x);
  const y = num(input.y);
  if (x !== undefined && y !== undefined) return { x, y };
  if (input.near !== undefined) {
    const near = itemOf(ctx, state, input.near);
    return { x: near.x + near.w + 40, y: near.y + nth * (DEFAULT_CARD_SIZE.h + GAP) };
  }
  return freeColumn(ctx, state);
}

const sameRef = (a: CanvasObjectRef, b: CanvasObjectRef) => a.kind === b.kind && a.id === b.id;

/** A card shown in this step's replay only (a group or a line drawn around it). */
function inStep(ctx: TaskContext, ref: CanvasObjectRef): void {
  if (!ctx.step.some((r) => sameRef(r, ref)) && ctx.step.length < MAX_STEP_REFS) ctx.step.push(ref);
}

function touched(ctx: TaskContext, ref: CanvasObjectRef): void {
  if (!ctx.tally.refs.some((r) => sameRef(r, ref)) && ctx.tally.refs.length < 50) ctx.tally.refs.push(ref);
  inStep(ctx, ref);
}

const changes = (t: Tally) => t.made + t.edited + t.moved + t.grouped + t.linked + t.placed;

/** Run one call, keeping it as a replay step when it changed the board. */
async function runStep(ctx: TaskContext, call: ProviderToolCall): Promise<string> {
  const before = changes(ctx.tally);
  ctx.step = [];
  try {
    return await runTool(ctx, call);
  } finally {
    if (changes(ctx.tally) > before && ctx.steps.length < MAX_STEPS) ctx.steps.push({ tool: call.name, refs: ctx.step });
    ctx.step = [];
  }
}

async function searchProject(ctx: TaskContext, query: string): Promise<string> {
  const research = ctx.deps.research;
  if (!research) return 'This board has no project library.';
  const q = query.toLowerCase();
  const hit = (text: string) => !q || text.toLowerCase().includes(q);
  const [works, excerpts, points] = await Promise.all([
    research.repository.listWorks({ projectId: research.projectId }),
    research.repository.listEvidence({ projectId: research.projectId }),
    research.repository.listClaims({ projectId: research.projectId }),
  ]);
  const titles = new Map(works.map((w) => [w.id, w.title]));
  const state = await boardNow(ctx);
  const onBoard = (ref: CanvasObjectRef) => state.items.some((i) => i.ref.kind === ref.kind && i.ref.id === ref.id);
  const out: string[] = [];
  const add = (ref: CanvasObjectRef, letter: 's' | 'e' | 'p', kind: string, text: string) => {
    if (out.length >= LIBRARY_LIMIT) return;
    const label = clamp(text, TEXT_LIMIT);
    const tag = ctx.tags.tag({ t: 'object', ref, label }, letter);
    ctx.tags.label(tag, label);
    out.push(`[${tag}] ${kind}${onBoard(ref) ? ' (on the board)' : ''}: ${label}`);
  };
  for (const w of works) if (hit(w.title)) add(knowledgeRef(w.id, 'source'), 's', 'source', w.title);
  for (const e of excerpts) {
    const where = [titles.get(e.workId), e.locator?.pageNumber ? `p. ${e.locator.pageNumber}` : null].filter(Boolean).join(', ');
    if (hit(`${e.exactQuote} ${e.note ?? ''} ${titles.get(e.workId) ?? ''}`)) add(knowledgeRef(e.id, 'evidence'), 'e', `excerpt${where ? ` (${where})` : ''}`, e.exactQuote);
  }
  for (const p of points) if (hit(`${p.title} ${p.body ?? ''}`)) add(knowledgeRef(p.id, 'claim'), 'p', 'point', p.title);
  return out.length ? out.join('\n') : 'Nothing found.';
}

/** Text per read, so a few pages fit in the model's context. */
const READ_LIMIT = 9000;

async function readSource(ctx: TaskContext, a: Record<string, unknown>): Promise<string> {
  const research = ctx.deps.research;
  if (!research?.readSource) throw new ToolError('Sources cannot be read here.');
  const target = ctx.tags.get(a.source);
  const ref = target && target.t !== 'group' ? target.ref : null;
  if (!ref || ref.kind !== 'knowledge' || (ref.objectKind !== 'source' && ref.objectKind !== 'evidence')) {
    throw new ToolError(`${String(a.source)} is not a source or an excerpt`);
  }
  let workId = ref.id;
  let page = num(a.page);
  if (ref.objectKind === 'evidence') {
    const excerpt = await research.repository.getEvidence(ref.id);
    if (!excerpt) throw new ToolError('That excerpt is gone.');
    workId = excerpt.workId;
    page ??= excerpt.locator?.pageNumber ?? undefined;
  }
  try {
    const read = await research.readSource(workId, page ?? 1, num(a.pages) ?? 1);
    const body = read.pages.map((p) => `--- page ${p.page} ---\n${p.text || '(no text on this page; it may be a scan)'}`).join('\n');
    // Line breaks kept: they are the page's paragraphs.
    return `${read.title} (${read.total} pages)\n${body.length > READ_LIMIT ? `${body.slice(0, READ_LIMIT)}…` : body}`;
  } catch (error) {
    if (error instanceof SourceTextError) throw new ToolError(error.message);
    throw error;
  }
}

/** Run one tool call; returns what the model is told. Throws ToolError for a refusal it should read. */
async function runTool(ctx: TaskContext, call: ProviderToolCall): Promise<string> {
  const a = call.arguments as Record<string, unknown>;
  const container = ctx.container;
  switch (call.name) {
    case 'read_board':
      return describeBoard(await boardNow(ctx), ctx.tags, ctx.deps.describe, ctx.me);
    case 'search_project':
      return searchProject(ctx, str(a.query));
    case 'read_source':
      return readSource(ctx, a);
    case 'add_cards': {
      const state = await boardNow(ctx);
      const made: string[] = [];
      const near = new Map<string, number>();
      for (const raw of list(a.cards)) {
        const c = (raw ?? {}) as Record<string, unknown>;
        const text = str(c.text);
        if (!text) continue;
        const key = String(c.near ?? '');
        const nth = near.get(key) ?? 0;
        near.set(key, nth + 1);
        const spot = spotFor(ctx, state, c, nth);
        const mark = c.kind === 'question' ? 'question' : c.kind === 'todo' ? 'todo' : undefined;
        const result = await runBoardCommand(ctx.run().deps, container, { op: 'add_card', ...spot, text, ...(mark ? { mark } : {}) });
        if (result.op !== 'add_card') continue;
        const ref = { kind: 'free', id: result.cardId } as const;
        made.push(ctx.tags.tag({ t: 'item', itemId: result.itemId, ref }, 'c'));
        ctx.tally.made += 1;
        touched(ctx, ref);
      }
      return made.length ? `Made ${made.join(', ')}.` : 'No card had text.';
    }
    case 'edit_card': {
      const state = await boardNow(ctx);
      const item = itemOf(ctx, state, a.card);
      const card = item.ref.kind === 'free' ? state.freeCards.find((c) => c.id === item.ref.id) : undefined;
      if (!card) throw new ToolError('Only plain cards have text to rewrite.');
      if (card.createdBy.kind !== 'ai') throw new ToolError("That card was written by a person; their words stay theirs. Make a new card instead.");
      await runBoardCommand(ctx.run().deps, container, { op: 'edit_text', cardId: card.id, text: str(a.text) });
      ctx.tally.edited += 1;
      touched(ctx, item.ref);
      return 'Rewritten.';
    }
    case 'move_cards': {
      const state = await boardNow(ctx);
      const moves = list(a.moves).flatMap((raw) => {
        const m = (raw ?? {}) as Record<string, unknown>;
        const x = num(m.x);
        const y = num(m.y);
        if (x === undefined || y === undefined) return [];
        const item = itemOf(ctx, state, m.card);
        return [{ itemId: item.id, x, y, ref: item.ref }];
      });
      if (moves.length === 0) return 'Nothing to move.';
      await runBoardCommand(ctx.run().deps, container, { op: 'move', moves: moves.map(({ itemId, x, y }) => ({ itemId, x, y })) });
      ctx.tally.moved += moves.length;
      moves.forEach((m) => touched(ctx, m.ref));
      return `Moved ${moves.length}.`;
    }
    case 'arrange': {
      const state = await boardNow(ctx);
      const items = list(a.cards).map((t) => itemOf(ctx, state, t));
      if (items.length === 0) return 'Nothing to arrange.';
      const columns = Math.max(1, Math.min(8, Math.round(num(a.columns) ?? 3)));
      const ax = num(a.x);
      const ay = num(a.y);
      let start: { x: number; y: number };
      if (ax !== undefined && ay !== undefined) start = { x: ax, y: ay };
      else {
        const others = state.items.filter((i) => !items.some((x) => x.id === i.id));
        const right = others.reduce((most, i) => Math.max(most, i.x + i.w), 0);
        start = { x: others.length ? right + 80 : 0, y: others.length ? Math.min(...others.map((i) => i.y)) : 0 };
      }
      const w = Math.max(...items.map((i) => i.w));
      const h = Math.max(...items.map((i) => i.h));
      const moves = items.map((item, i) => ({ itemId: item.id, x: start.x + (i % columns) * (w + GAP), y: start.y + Math.floor(i / columns) * (h + GAP) }));
      await runBoardCommand(ctx.run().deps, container, { op: 'move', moves });
      ctx.tally.moved += moves.length;
      items.forEach((i) => touched(ctx, i.ref));
      const right = start.x + Math.min(columns, items.length) * (w + GAP) - GAP;
      const bottom = start.y + Math.ceil(items.length / columns) * (h + GAP) - GAP;
      return `Arranged ${items.length} from (${Math.round(start.x)}, ${Math.round(start.y)}) to (${Math.round(right)}, ${Math.round(bottom)}).`;
    }
    case 'group': {
      const state = await boardNow(ctx);
      const items = list(a.cards).map((t) => itemOf(ctx, state, t));
      if (items.length === 0) throw new ToolError('A group needs cards.');
      const x = Math.min(...items.map((i) => i.x)) - 24;
      const y = Math.min(...items.map((i) => i.y)) - 48;
      const right = Math.max(...items.map((i) => i.x + i.w)) + 24;
      const bottom = Math.max(...items.map((i) => i.y + i.h)) + 24;
      const result = await runBoardCommand(ctx.run().deps, container, { op: 'add_group', bounds: { x, y, w: right - x, h: bottom - y }, name: str(a.name) });
      ctx.tally.grouped += 1;
      items.forEach((i) => inStep(ctx, i.ref));
      return result.op === 'add_group' ? `Made ${ctx.tags.tag({ t: 'group', groupId: result.groupId }, 'g')}.` : 'Made the group.';
    }
    case 'rename_group': {
      const target = ctx.tags.get(a.group);
      if (!target || target.t !== 'group') throw new ToolError(`${String(a.group)} is not a group`);
      const group = (await boardNow(ctx)).groups.find((g) => g.id === target.groupId);
      if (!group) throw new ToolError('That group is gone.');
      if (group.createdBy.kind !== 'ai' && group.name.trim()) throw new ToolError('A person named that group; it keeps its name.');
      await runBoardCommand(ctx.run().deps, container, { op: 'rename_group', groupId: group.id, name: str(a.name) });
      ctx.tally.grouped += 1;
      return 'Renamed.';
    }
    case 'connect': {
      const state = await boardNow(ctx);
      const from = itemOf(ctx, state, a.from);
      const to = itemOf(ctx, state, a.to);
      if (from.id === to.id) throw new ToolError('A line needs two different cards.');
      await runBoardCommand(ctx.run().deps, container, { op: 'connect', from: from.ref, to: to.ref });
      ctx.tally.linked += 1;
      inStep(ctx, from.ref);
      inStep(ctx, to.ref);
      return 'Connected.';
    }
    case 'add_point': {
      const research = ctx.deps.research;
      if (!research) throw new ToolError('This board has no project, so it has no points; make a card instead.');
      const title = clamp(str(a.text), 400);
      if (!title) throw new ToolError('A point needs its sentence.');
      const run = ctx.run();
      const claim = await createClaim(research.repository, { projectId: research.projectId, title, body: '', aiSuggested: true });
      // "Undo all of it" takes the point away too, unless someone has backed or changed it since.
      run.addExtra(async () => {
        const now = await research.repository.getClaim(claim.id);
        if (!now || now.updatedAt !== claim.updatedAt) return;
        if ((await research.repository.listLinks({ projectId: research.projectId, claimId: claim.id })).length > 0) return;
        await research.repository.transact(async (tx) => tx.deleteClaim(claim.id));
      });
      const ref = knowledgeRef(claim.id, 'claim');
      const state = await boardNow(ctx);
      const inColumn = num(a.x) === undefined && a.near === undefined;
      const spot = spotFor(ctx, state, a, 0);
      await runBoardCommand(run.deps, container, { op: 'place', ref, ...spot });
      const placed = (await boardNow(ctx)).items.find((i) => i.id === itemIdFor(container, ref));
      if (inColumn && ctx.column && placed) ctx.column.y = spot.y + placed.h + COLUMN_GAP;
      const tag = ctx.tags.tag({ t: 'item', itemId: itemIdFor(container, ref), ref }, 'c');
      ctx.tags.label(tag, title);
      ctx.tally.made += 1;
      touched(ctx, ref);
      return `Made the point as ${tag}.`;
    }
    case 'place': {
      const target = ctx.tags.get(a.item);
      if (!target || target.t === 'group' || target.ref.kind === 'free') throw new ToolError(`${String(a.item)} is not a source, excerpt or point from search_project`);
      const state = await boardNow(ctx);
      const there = state.items.find((i) => i.ref.kind === target.ref.kind && i.ref.id === target.ref.id);
      if (there) return `Already on the board as ${ctx.tags.tag({ t: 'item', itemId: there.id, ref: there.ref }, 'c')}.`;
      const inColumn = num(a.x) === undefined && a.near === undefined;
      const spot = spotFor(ctx, state, a, 0);
      await runBoardCommand(ctx.run().deps, container, { op: 'place', ref: target.ref, ...spot });
      const placed = (await boardNow(ctx)).items.find((i) => i.id === itemIdFor(container, target.ref));
      if (inColumn && ctx.column && placed) ctx.column.y = spot.y + placed.h + COLUMN_GAP;
      ctx.tally.placed += 1;
      touched(ctx, target.ref);
      return `Placed as ${ctx.tags.tag({ t: 'item', itemId: itemIdFor(container, target.ref), ref: target.ref }, 'c')}.`;
    }
    case 'suggest_remove': {
      const state = await boardNow(ctx);
      const items = list(a.cards).map((t) => itemOf(ctx, state, t));
      if (items.length === 0) throw new ToolError('Name the cards to remove.');
      const labels = items.map((i) => {
        const card = i.ref.kind === 'free' ? state.freeCards.find((c) => c.id === i.ref.id) : undefined;
        return clamp(card ? readText(card.text) : ctx.deps.describe(i.ref)?.label ?? '', 80);
      });
      const reason = str(a.reason);
      ctx.suggestions.push({ op: 'remove', refs: items.map((i) => i.ref), labels, ...(reason ? { reason: clamp(reason, 300) } : {}) });
      return 'Suggested; a person decides.';
    }
    case 'suggest_relate': {
      const ex = ctx.tags.get(a.excerpt);
      const pt = ctx.tags.get(a.point);
      const isKind = (t: Target | null, kind: string): t is Exclude<Target, { t: 'group' }> =>
        t !== null && t.t !== 'group' && t.ref.kind === 'knowledge' && t.ref.objectKind === kind;
      if (!isKind(ex, 'evidence')) throw new ToolError(`${String(a.excerpt)} is not an excerpt`);
      if (!isKind(pt, 'claim')) throw new ToolError(`${String(a.point)} is not a point`);
      const relation = a.relation === 'contradicts' || a.relation === 'qualifies' ? a.relation : 'supports';
      const label = (t: Exclude<Target, { t: 'group' }>) => clamp(t.t === 'object' ? t.label : ctx.deps.describe(t.ref)?.label ?? '', 80);
      const reason = str(a.reason);
      ctx.suggestions.push({ op: 'relate', evidenceId: ex.ref.id, claimId: pt.ref.id, relation, labels: [label(ex), label(pt)], ...(reason ? { reason: clamp(reason, 300) } : {}) });
      return 'Suggested; a person decides.';
    }
    default:
      throw new ToolError(`There is no tool called ${call.name}.`);
  }
}

// ---------------------------------------------------------------------------
// The task
// ---------------------------------------------------------------------------

/** The cards block in an acting answer carries only what tools cannot do. */
const DRAFTS_WHEN_ACTING: readonly DraftKind[] = ['decision', 'memory', 'skill'];

/**
 * Answer `input.question` (already posted), acting on the board when the
 * model can. The answer is written whatever happens.
 */
export async function runAiTask(
  deps: AiTaskDeps,
  container: EntityContainer,
  input: AskAiInput,
  options: AiTaskOptions = {},
): Promise<ConversationMessage> {
  const { router } = deps;
  if (!router.supportsTools?.() || input.tidy) return askAi(deps.conversation, router, container, input);

  const me = deps.board.actor.userId;
  const tags = new Tags();
  const state = hideUnrevealed(await deps.board.repository.load(container), me).state;
  const board = describeBoard(state, tags, deps.describe, me);
  const { messages: base, tags: messageTags, shown } = buildAskMessages(input);
  const messages: ProviderChatMessage[] = [
    { role: 'system', content: `${base[0]!.content}\n\n${AGENT_SYSTEM}\n\nThe board now:\n${board}` },
    ...base.slice(1),
  ];

  const context: AnswerContextItem[] = [
    // "The whole board" (not the cards in view).
    { kind: 'board', id: WHOLE_BOARD, label: String(state.items.length) },
    ...input.cards.filter(() => !input.cardsFromBoard).map((c): AnswerContextItem => ({ kind: c.kind, id: c.id, label: c.label })),
    { kind: 'message', id: null, label: `${Math.min(input.history.length, HISTORY_LIMIT) + 1}` },
  ];
  const common = { answers: input.question.id, context, skillId: input.skill?.id ?? null, memoryIds: shown.map((m) => m.id) };

  let provider = 'ai';
  let model = 'unknown';
  let opened: BoardRun | null = null;
  const ctx: TaskContext = {
    deps,
    container,
    me,
    tags,
    tally: { made: 0, edited: 0, moved: 0, grouped: 0, linked: 0, placed: 0, refs: [] },
    suggestions: [],
    run: () => {
      if (!opened) {
        const actor: Actor = { kind: 'ai', userId: me, provider, model };
        opened = deps.history.begin({ ...deps.board, actor }, container, 'ai');
      }
      return opened;
    },
    column: null,
    step: [],
    steps: [],
  };
  const usage = { input: 0, output: 0 };
  let rounds = 0;
  let stopped = false;
  let failure: string | null = null;
  let finalText = '';

  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    if (options.signal?.aborted) {
      stopped = true;
      break;
    }
    options.onRound?.(round);
    let response;
    try {
      response = await router.chat({ messages, tools: AI_TOOLS });
    } catch (error) {
      // The model or server cannot take tools: the plain answer, with draft cards.
      if (round === 1) return askAi(deps.conversation, router, container, input, { withoutTools: true });
      failure = normaliseProviderError(error).message;
      break;
    }
    rounds = round;
    provider = response.provider || provider;
    model = response.model || model;
    usage.input += response.usage?.input ?? 0;
    usage.output += response.usage?.output ?? 0;
    const calls = response.toolCalls ?? [];
    if (calls.length === 0 || round === MAX_ROUNDS) {
      finalText = response.content;
      break;
    }
    messages.push({ role: 'assistant', content: response.content, toolCalls: calls, ...(response.reasoning ? { reasoning: response.reasoning } : {}) });
    for (const call of calls) {
      let result: string;
      if (options.signal?.aborted) {
        stopped = true;
        result = 'Stopped by the person.';
      } else {
        try {
          result = await runStep(ctx, call);
        } catch (error) {
          result = error instanceof ToolError ? `Not done: ${error.message}` : `Failed: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
      messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: result });
    }
    if (stopped) {
      finalText = response.content;
      break;
    }
    if (round === MAX_ROUNDS - 1) {
      messages.push({ role: 'user', content: 'That was the last step you can take. Now answer the person in one or two short sentences.' });
    }
  }

  const stepId = (opened as BoardRun | null)?.end() ?? null;
  const actions: AiActions = {
    stepId,
    ...ctx.tally,
    refs: [...ctx.tally.refs],
    rounds,
    ...(usage.input + usage.output > 0 ? { usage } : {}),
    ...(stopped ? { stopped: true } : {}),
    ...(ctx.steps.length > 0 ? { steps: ctx.steps } : {}),
  };
  const acted = stepId !== null || ctx.suggestions.length > 0 || rounds > 1;
  const parsed = parseAnswer(finalText, messageTags, input.question.id);
  const { body, cited } = citedMemories(withoutTags(parsed.body, tags.labels), memoryTags(shown));
  const drafts = parsed.drafts.filter((d) => DRAFTS_WHEN_ACTING.includes(d.kind));
  return postAnswer(deps.conversation, container, {
    ...common,
    ...(shown.length > 0 ? { citedMemoryIds: cited } : {}),
    body: failure ?? (body || '…'),
    drafts,
    ...(ctx.suggestions.length ? { suggestions: ctx.suggestions } : {}),
    ...(acted ? { actions } : {}),
    provider,
    model,
    ...(failure ? { status: 'failed' as const } : stopped ? { status: 'cancelled' as const } : {}),
  });
}

/**
 * v0.6 MCP: an outside agent calls the same board tools, under the same
 * two-tier rules. Its tags (c1, g1 …) last for its session on this
 * board; each call that changes the board is one undo step, written as
 * the AI acting for the person, with the agent's name as the model.
 */
export interface BoardToolSession {
  readonly tags: Tags;
  column: { x: number; y: number } | null;
}

export function newBoardToolSession(): BoardToolSession {
  return { tags: new Tags(), column: null };
}

export async function runBoardToolCall(
  deps: Omit<AiTaskDeps, 'router' | 'conversation'>,
  container: EntityContainer,
  session: BoardToolSession,
  agent: string,
  call: { readonly name: string; readonly arguments: Record<string, unknown> },
): Promise<{ text: string; ok: boolean; actions: AiActions | null; suggestions: NewSuggestion[] }> {
  const me = deps.board.actor.userId;
  let opened: BoardRun | null = null;
  const ctx: TaskContext = {
    deps: deps as AiTaskDeps,
    container,
    me,
    tags: session.tags,
    tally: { made: 0, edited: 0, moved: 0, grouped: 0, linked: 0, placed: 0, refs: [] },
    suggestions: [],
    run: () => {
      if (!opened) opened = deps.history.begin({ ...deps.board, actor: { kind: 'ai', userId: me, provider: 'mcp', model: agent } }, container, 'ai');
      return opened;
    },
    column: session.column,
    step: [],
    steps: [],
  };
  if (!AI_TOOLS.some((t) => t.name === call.name)) return { text: `There is no tool called ${call.name}.`, ok: false, actions: null, suggestions: [] };
  let text: string;
  let ok = true;
  try {
    text = await runStep(ctx, { id: call.name, name: call.name, arguments: call.arguments });
  } catch (error) {
    ok = false;
    text = error instanceof ToolError ? `Not done: ${error.message}` : `Failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  session.column = ctx.column;
  const stepId = (opened as BoardRun | null)?.end() ?? null;
  const actions: AiActions | null = stepId ? { stepId, ...ctx.tally, refs: [...ctx.tally.refs], rounds: 1, ...(ctx.steps.length > 0 ? { steps: ctx.steps } : {}) } : null;
  return { text, ok, actions, suggestions: ctx.suggestions };
}

/** For tests: the tags class, to read a board the way the model does. */
export function newTags(): Tags {
  return new Tags();
}
