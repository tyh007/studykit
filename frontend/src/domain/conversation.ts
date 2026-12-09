/**
 * StudyKit v0.6 — `domain/conversation` (plan §4, §5A.1, §7.2, §7.7)
 *
 * The right-hand conversation and what grows out of it. Like the board,
 * everything hangs off a container, carries the common envelope
 * (`EntityMeta`) and is stored one small record each, in the same
 * per-container store as the board — so "mark this message as a
 * decision" can write the mark and its card in one transaction.
 *
 *   conversation   one per container: the focus (§4.6) and settings
 *   message        append-only; written by a member or by the AI on a
 *                  member's request. Never edited once saved
 *   mark           ✅ decision / ❓ question / ☐ to-do on a message: a
 *                  separate record, so the message itself never changes
 *   draft_outcome  what someone did with a draft card in an AI answer:
 *                  put it on the board or dismissed it
 *   decision       the team's reasoning memory (§4.3): only a person
 *                  confirms one; the AI can only propose
 *   verdict        a person's answer to an AI judgement in the
 *                  discussion status ("not settled yet", "it is on
 *                  topic") so the same suggestion is not made again
 *   skill          a reusable way of asking (§7.7); built-in skills are
 *                  code, not records (see `skills.ts`)
 *   memory         something the AI may rely on (§7.7); starts as a
 *                  draft, counts only once a person confirms it
 *
 * Rules that protect the "AI never writes by itself" principle are
 * checked here, at the trust boundary, not only in the UI.
 */

import { isCanvasObjectRef, type CanvasObjectRef } from './canvas';
import { containerKey, isActor, isPersonalContainer, type Actor, type EntityContainer, type EntityMeta } from './entityMeta';
import { isTextValue, readText, type TextValue } from './text';

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

export interface Conversation extends EntityMeta {
  /** "What are we trying to answer now"; null means the project question. */
  readonly focus: TextValue | null;
  /** Who last set the focus, and when (§4.6: focus changes are recorded). */
  readonly focusSetBy: Actor | null;
  readonly focusSetAt: string | null;
  /** The discussion-status panel can be switched off (§4.4, §4.6). */
  readonly statusEnabled: boolean;
  /**
   * "Seems off the focus" reminders, for a group that wants them
   * (2026-12-09: off unless the group turns them on; absent means off).
   */
  readonly driftReminder?: boolean;
  /** v0.5 AI threads folded into this conversation (kept as history). */
  readonly importedThreadIds: readonly string[];
}

/**
 * v0.6 S5 (D1, D2): how the AI answers in a course. Each person picks
 * for themselves; the course's owner (the teacher) may set the default
 * and whether students can change it. One per course, id derived.
 */
export const ANSWER_STYLES = ['direct', 'hint', 'outline', 'quiz'] as const;
export type AnswerStyle = (typeof ANSWER_STYLES)[number];

export interface CourseSetting extends EntityMeta {
  readonly answerStyle: AnswerStyle;
  readonly studentsMayChange: boolean;
}

export function courseSettingIdFor(container: EntityContainer): string {
  return `course_setting:${containerKey(container)}`;
}

/** Like the board, one per container, with an id derived from it. */
export function conversationIdFor(container: EntityContainer): string {
  return `conversation:${containerKey(container)}`;
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export const DRAFT_KINDS = [
  'decision',
  'question',
  'todo',
  'idea',
  'point',
  'critique',
  'excerpt',
  'paragraph',
  'disagreement',
  'memory',
  'skill',
] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

/**
 * A card the AI suggests. It is not on the board and not research data
 * until a person chooses "put it on the board" (a `draft_outcome`).
 */
export interface DraftCard {
  readonly draftId: string;
  readonly kind: DraftKind;
  readonly text: string;
  /** The messages it was drawn from (§4.1: every card links back). */
  readonly sourceMessageIds: readonly string[];
  /** For a to-do: who it is suggested for. */
  readonly owner?: string;
  /** For a skill: its short name (`text` holds the instructions). */
  readonly name?: string;
}

/**
 * v0.6 two-tier rules (AI agent plan §2): something the AI may only
 * suggest. Nothing happens until a person confirms it (a `draft_outcome`
 * with this id, `placed` for confirmed); "no" makes it go away.
 */
export type AiSuggestion =
  | {
      readonly suggestionId: string;
      readonly op: 'remove';
      readonly refs: readonly CanvasObjectRef[];
      readonly labels: readonly string[];
      readonly reason?: string;
    }
  | {
      readonly suggestionId: string;
      readonly op: 'relate';
      readonly evidenceId: string;
      readonly claimId: string;
      readonly relation: 'supports' | 'contradicts' | 'qualifies';
      /** The excerpt's and the point's labels, in that order. */
      readonly labels: readonly string[];
      readonly reason?: string;
    };

/** A suggestion before it has an id. */
export type NewSuggestion = { [K in AiSuggestion['op']]: Omit<Extract<AiSuggestion, { op: K }>, 'suggestionId'> }[AiSuggestion['op']];

export type MessageEmbed =
  | { readonly type: 'card'; readonly ref: CanvasObjectRef; readonly label: string }
  | {
      readonly type: 'quote';
      readonly workId: string;
      readonly excerptId: string | null;
      readonly quote: string;
      readonly page: number | null;
    }
  | { readonly type: 'draft'; readonly draft: DraftCard }
  | { readonly type: 'suggestion'; readonly suggestion: AiSuggestion };

/** What the AI looked at for an answer (shown above it, §4.4). */
export interface AnswerContextItem {
  readonly kind: 'card' | 'message' | 'quote' | 'board' | 'project';
  readonly id: string | null;
  readonly label: string;
}

/** v0.6: what the AI did on the board for one answer (AI agent plan §4). */
export interface AiActions {
  /** The board history step that takes it all back; null when nothing changed. */
  readonly stepId: string | null;
  readonly made: number;
  readonly edited: number;
  readonly moved: number;
  readonly grouped: number;
  readonly linked: number;
  readonly placed: number;
  /** The cards it made or changed, to show them. */
  readonly refs: readonly CanvasObjectRef[];
  /** Model calls in the task. */
  readonly rounds: number;
  readonly usage?: { readonly input: number; readonly output: number };
  /** Stopped by the person before it finished. */
  readonly stopped?: boolean;
  /** Each tool call that changed the board, in order, to replay it (plan §4). */
  readonly steps?: readonly AiStep[];
}

/** One step of an AI task: the tool it used and the cards it touched. */
export interface AiStep {
  readonly tool: string;
  readonly refs: readonly CanvasObjectRef[];
}

/** At most this many steps are kept for a replay, each with at most this many cards. */
export const MAX_STEPS = 40;
export const MAX_STEP_REFS = 20;

export interface AiAnswer {
  /** The member's message this answers. */
  readonly answers: string;
  readonly context: readonly AnswerContextItem[];
  /** "Used skill: …" (§5A.1). */
  readonly skillId: string | null;
  /** The memories the AI was shown (§5A.1). */
  readonly memoryIds: readonly string[];
  /**
   * Memory P0: the ones it says it relied on (tagged in its answer). Absent
   * on older answers, which only know what was shown.
   */
  readonly citedMemoryIds?: readonly string[];
  readonly status: 'complete' | 'failed' | 'cancelled';
  /** v0.6: what it did on the board, when it acted. */
  readonly actions?: AiActions;
  /** "Think first, then look": recorded honestly, never blocked. */
  readonly skippedOwnThinking?: boolean;
  /**
   * v0.6: the AI was asked to act on the board but this model or path
   * could not take tools, so it answered with draft cards instead.
   */
  readonly withoutTools?: boolean;
  /**
   * v0.6 MCP: an outside AI agent (by the name it gave) acted for the
   * person on this device. Such a message answers no message (`answers`
   * is empty); it reports what the agent did and suggested.
   */
  readonly agent?: string;
}

export interface ConversationMessage extends EntityMeta {
  readonly body: TextValue;
  /** A reply to another message. */
  readonly replyTo: string | null;
  /** A discussion attached to a card (§4.2 "💬 discuss"). */
  readonly about: CanvasObjectRef | null;
  readonly embeds: readonly MessageEmbed[];
  /** Present exactly when the AI wrote it (`createdBy.kind === 'ai'`). */
  readonly ai: AiAnswer | null;
  /** A skill invoked with `/` on a member's message. */
  readonly skillId: string | null;
  /** Set on messages carried over from a v0.5 AI thread. */
  readonly importedFrom?: { readonly threadId: string; readonly messageId: string };
}

// ---------------------------------------------------------------------------
// Marks, draft outcomes, verdicts
// ---------------------------------------------------------------------------

export const MARK_KINDS = ['decision', 'question', 'todo'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

export interface MessageMark extends EntityMeta {
  readonly messageId: string;
  readonly kind: MarkKind;
  /** The part of the message marked; null for the whole message. */
  readonly excerpt: string | null;
  /** The card it produced: a free card, or a decision. */
  readonly result: CanvasObjectRef | { readonly type: 'decision'; readonly id: string } | null;
}

export interface DraftOutcome extends EntityMeta {
  readonly messageId: string;
  readonly draftId: string;
  readonly outcome: 'placed' | 'dismissed';
  readonly result: CanvasObjectRef | { readonly type: 'decision'; readonly id: string } | null;
}

export const VERDICTS = ['confirmed', 'not-settled', 'on-topic', 'parked', 'focus-adopted', 'dismissed'] as const;
export type VerdictKind = (typeof VERDICTS)[number];

/**
 * A person's answer to one AI judgement. `subject` identifies the
 * judgement stably (kind plus the messages it is about), so it is not
 * raised again after "not yet".
 */
export interface StatusVerdict extends EntityMeta {
  readonly subject: string;
  readonly verdict: VerdictKind;
  readonly messageIds: readonly string[];
}

// ---------------------------------------------------------------------------
// Decisions (§4.3)
// ---------------------------------------------------------------------------

export type DecisionReason =
  | { readonly type: 'message'; readonly id: string }
  | { readonly type: 'card'; readonly ref: CanvasObjectRef };

export interface Decision extends EntityMeta {
  readonly statement: TextValue;
  /** May be empty; an empty one shows in the gaps lens. */
  readonly reasons: readonly DecisionReason[];
  /** User ids of who took part. */
  readonly participants: readonly string[];
  readonly status: 'active' | 'overturned';
  /** The decision this one replaces, forming the "why we changed our mind" chain. */
  readonly supersedes: string | null;
  /** Required when overturned. */
  readonly supersededBy: string | null;
  /** The person who confirmed it. Never the AI. */
  readonly confirmedBy: Actor;
  readonly confirmedAt: string;
}

// ---------------------------------------------------------------------------
// Skills and memory (§7.7)
// ---------------------------------------------------------------------------

/** Where a memory or skill came from; every one links back. */
export interface SourceLink {
  readonly type: 'decision' | 'message' | 'excerpt' | 'answer' | 'card';
  readonly id: string;
  /**
   * W7: the project the source is in, when it is not the record's own
   * container (a personal memory remembered from a project's conversation).
   */
  readonly projectId?: string;
}

/** `tidied`: made by the tidy-up from the person's own repeated requests (memory P3). */
export const SKILL_ORIGINS = ['builtin', 'own', 'distilled', 'shared', 'tidied'] as const;
export type SkillOrigin = (typeof SKILL_ORIGINS)[number];

export const SHARE_SCOPES = ['personal', 'team', 'class'] as const;
export type ShareScope = (typeof SHARE_SCOPES)[number];

export interface SkillParam {
  readonly key: string;
  readonly label: string;
  readonly required: boolean;
  readonly defaultValue: string | null;
}

export interface Skill extends EntityMeta {
  /** Short; what `/` lists. */
  readonly name: string;
  readonly summary: string;
  /** The instructions, plain text; exported as-is. */
  readonly instructions: TextValue;
  readonly params: readonly SkillParam[];
  readonly origin: SkillOrigin;
  readonly scope: ShareScope;
  /** Increases with every change; a shared copy records the version it came from. */
  readonly version: number;
  readonly sharedFrom: { readonly skillId: string; readonly version: number } | null;
  readonly sources: readonly SourceLink[];
  // --- Memory P3 (memory report §4.6); all optional, absent on older records ---
  /** A skill the tidy-up made: listed apart under `/` until it has been used (D12). */
  readonly standing?: 'trial';
  /** Set aside: not listed under `/`, and can be put back. */
  readonly putAway?: { readonly at: string; readonly reason: 'unused' | 'merged'; readonly into?: string };
  /** D11: may the tidy-up improve its words by itself? Absent: yes for AI-made skills, no for hand-written. */
  readonly autoImprove?: boolean;
  /** Earlier versions, oldest first; each one as it was saved, never changed. */
  readonly history?: readonly SkillVersion[];
  /** A small addition being tried against the current words (or, for a hand-written skill, waiting for the person). */
  readonly challenger?: SkillChallenger | null;
  /** The last time the tidy-up's improvement replaced the words. */
  readonly improved?: { readonly at: string; readonly fromVersion: number };
  /** Additions tried and dropped, so they are not tried again. */
  readonly triedPatches?: readonly string[];
}

export const SKILL_HISTORY = 10;

export interface SkillVersion {
  readonly version: number;
  readonly name: string;
  readonly summary: string;
  readonly instructions: TextValue;
  readonly at: string;
  readonly by: Actor;
}

export interface SkillChallenger {
  /** The whole new wording: the current words with a short addition. */
  readonly instructions: TextValue;
  /** What was added, and why, in a line. */
  readonly added: string;
  readonly why: string;
  /** The requests that led to it. */
  readonly sources: readonly SourceLink[];
  readonly startedAt: string;
  readonly fromVersion: number;
  readonly fingerprint: string;
}

/** D11: whether the tidy-up may change this skill's words by itself. */
export function mayImproveByItself(skill: Pick<Skill, 'origin' | 'autoImprove'>): boolean {
  return skill.autoImprove ?? (skill.origin === 'tidied' || skill.origin === 'distilled');
}

export const MEMORY_LAYERS = ['personal', 'team'] as const;
export type MemoryLayer = (typeof MEMORY_LAYERS)[number];

/**
 * Memory P1 (memory report §4.2). An anchor is written or confirmed by a
 * person and only a person changes its words; an organised memory is made
 * by the background tidy-up (P2), checked against its sources, and can be
 * undone. Records saved before P1 have no `standing`: they are anchors.
 */
export const MEMORY_STANDINGS = ['anchor', 'organized'] as const;
export type MemoryStanding = (typeof MEMORY_STANDINGS)[number];

/** What kind of thing it remembers: where, who, conventions; not what is being learned. */
export const MEMORY_KINDS = ['preference', 'convention', 'criterion', 'fact', 'pointer', 'directory'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const RETIRED_REASONS = ['by-hand', 'superseded', 'merged', 'stale', 'expired', 'undone'] as const;
export type RetiredReason = (typeof RETIRED_REASONS)[number];

/** D7 (2026-12-08): how many memories are in use at once, and how many are pinned. */
export const MEMORY_CAP = { personal: 60, team: 40 } as const;
export const PINNED_LIMIT = 5;
/** The last few wordings, so a change can be seen and taken back. */
export const MEMORY_REVISIONS = 5;
export const MAX_MEMORY_TOPIC = 80;

export interface MemoryRevision {
  readonly content: TextValue;
  readonly at: string;
  readonly by: Actor;
}

export interface MemoryItem extends EntityMeta {
  readonly content: TextValue;
  readonly layer: MemoryLayer;
  /** Required: a memory without a source is not allowed (§6). */
  readonly sources: readonly SourceLink[];
  readonly status: 'draft' | 'active' | 'retired';
  readonly confirmedBy: Actor | null;
  readonly confirmedAt: string | null;
  /** Absent: an anchor (everything before P1 was confirmed by a person). */
  readonly standing?: MemoryStanding;
  /** The tidy-up that made or last changed it (organised memories). */
  readonly tidyRunId?: string;
  /** How it was checked against its sources. */
  readonly check?: { readonly passed: boolean; readonly by: 'rule' | 'model'; readonly at: string };
  /** Times it was marked "not relevant", led to a correction, or was undone. */
  readonly feedback?: { readonly notRelevant: number; readonly corrected: number; readonly undone: number };
  readonly kind?: MemoryKind;
  /** A heading for the memory page; by default the board it came from. */
  readonly topic?: string;
  /** Whose words: a person's, the AI's proposal, or the tidy-up's. */
  readonly wordedBy?: 'person' | 'ai' | 'tidy';
  /** Always given to the AI (at most PINNED_LIMIT per container). */
  readonly pinned?: boolean;
  readonly supersededBy?: string;
  readonly supersedes?: readonly string[];
  readonly retiredReason?: RetiredReason;
  /** Likely to change (this term's courses, the current stage): looked at again after `recheckAfter`. */
  readonly volatile?: boolean;
  readonly recheckAfter?: string;
  /** Earlier wordings, newest first. */
  readonly revisions?: readonly MemoryRevision[];
}

export function standingOf(memory: Pick<MemoryItem, 'standing'>): MemoryStanding {
  return memory.standing ?? 'anchor';
}

/**
 * Memory P2 (memory report §4.4): one run of the background tidy-up, and
 * what it changed. Every change keeps the memories as they were before,
 * so one change, or the whole run, can be taken back. A run that is under
 * way holds a lease, so two devices do not tidy the same project at once.
 */
export const TIDY_OPS = ['add', 'stage', 'promote', 'merge', 'supersede', 'reword', 'retire', 'recheck', 'expire'] as const;
export type TidyOp = (typeof TIDY_OPS)[number];
export const TIDY_TRIGGERS = ['quiet', 'opened', 'enough', 'by-hand'] as const;
export type TidyTrigger = (typeof TIDY_TRIGGERS)[number];
/** At most this many changes per run (no big rewrites). */
export const MAX_TIDY_CHANGES = 20;

export interface TidyChange {
  readonly changeId: string;
  readonly op: TidyOp;
  /** Every memory the change touched, as it was before (null: the change made it). */
  readonly before: readonly { readonly memoryId: string; readonly memory: MemoryItem | null }[];
  /** The words the change left (or, for retire / recheck, the memory's words). */
  readonly text: string;
  /** Earlier words it replaced or merged. */
  readonly earlier?: readonly string[];
  readonly sources: readonly SourceLink[];
  readonly undone?: { readonly at: string; readonly by: Actor; readonly reason: 'by-hand' | 'feedback' };
}

export interface TidyRun extends EntityMeta {
  readonly trigger: TidyTrigger;
  readonly status: 'running' | 'done' | 'failed';
  /** While running: until when the lease holds. */
  readonly leaseUntil: string | null;
  readonly changes: readonly TidyChange[];
  /** Proposed but dropped by the checks, with why. */
  readonly dropped: readonly { readonly text: string; readonly why: 'not-supported' | 'rule' }[];
  readonly usage: { readonly input: number; readonly output: number };
  readonly provider: string;
  readonly model: string;
  readonly problem?: string;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export const MAX_EMBEDS = 50;
export const MAX_DRAFTS_TEXT = 4_000;
export const MAX_QUOTE = 4_000;
export const MAX_SKILL_NAME = 80;
export const MAX_SKILL_SUMMARY = 400;
export const MAX_LIST = 200;

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isDate = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const idList = (v: unknown, max = MAX_LIST): boolean => Array.isArray(v) && v.length <= max && v.every(isStr);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

function resultProblems(v: unknown, field: string): string[] {
  if (v === null) return [];
  if (isCanvasObjectRef(v)) return [];
  const r = (v ?? {}) as Record<string, unknown>;
  return r.type === 'decision' && isStr(r.id) ? [] : [`${field} must be a card, a decision or null`];
}

function draftProblems(v: unknown, at: string): string[] {
  const d = (v ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  if (!isStr(d.draftId)) problems.push(`${at}.draftId is missing`);
  if (!oneOf(DRAFT_KINDS, d.kind)) problems.push(`${at}.kind is not a known draft kind`);
  if (typeof d.text !== 'string' || d.text.length > MAX_DRAFTS_TEXT) problems.push(`${at}.text is missing or too long`);
  if (!idList(d.sourceMessageIds)) problems.push(`${at}.sourceMessageIds must be a list of ids`);
  if (d.owner !== undefined && typeof d.owner !== 'string') problems.push(`${at}.owner must be text`);
  if (d.name !== undefined && (typeof d.name !== 'string' || d.name.length > MAX_SKILL_NAME)) problems.push(`${at}.name must be short text`);
  return problems;
}

function embedProblems(v: unknown, i: number): string[] {
  const e = (v ?? {}) as Record<string, unknown>;
  const at = `embeds[${i}]`;
  switch (e.type) {
    case 'card':
      return isCanvasObjectRef(e.ref) && typeof e.label === 'string' ? [] : [`${at} needs a card and a label`];
    case 'quote':
      return isStr(e.workId) &&
        (e.excerptId === null || isStr(e.excerptId)) &&
        typeof e.quote === 'string' &&
        e.quote.length <= MAX_QUOTE &&
        (e.page === null || (Number.isInteger(e.page) && (e.page as number) > 0))
        ? []
        : [`${at} needs a work, a quote and a page or null`];
    case 'draft':
      return draftProblems(e.draft, `${at}.draft`);
    case 'suggestion':
      return suggestionProblems(e.suggestion, `${at}.suggestion`);
    default:
      return [`${at} is not a known embed`];
  }
}

const RELATIONS = ['supports', 'contradicts', 'qualifies'] as const;

function suggestionProblems(v: unknown, at: string): string[] {
  const x = (v ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  if (!isStr(x.suggestionId)) problems.push(`${at}.suggestionId is missing`);
  if (!Array.isArray(x.labels) || x.labels.length > MAX_LIST || !x.labels.every((l) => typeof l === 'string' && l.length <= 500)) problems.push(`${at}.labels must be a short list`);
  if (x.reason !== undefined && (typeof x.reason !== 'string' || x.reason.length > 1000)) problems.push(`${at}.reason is too long`);
  if (x.op === 'remove') {
    if (!Array.isArray(x.refs) || x.refs.length === 0 || x.refs.length > MAX_LIST || !x.refs.every(isCanvasObjectRef)) problems.push(`${at}.refs must name cards`);
  } else if (x.op === 'relate') {
    if (!isStr(x.evidenceId) || !isStr(x.claimId)) problems.push(`${at} needs an excerpt and a point`);
    if (!oneOf(RELATIONS, x.relation)) problems.push(`${at}.relation is not known`);
  } else {
    problems.push(`${at}.op is not known`);
  }
  return problems;
}

function actionsProblems(v: unknown): string[] {
  const x = (v ?? {}) as Record<string, unknown>;
  const counts = ['made', 'edited', 'moved', 'grouped', 'linked', 'placed', 'rounds'];
  const problems: string[] = [];
  if (x.stepId !== null && !isStr(x.stepId)) problems.push('ai.actions.stepId must be an id or null');
  if (!counts.every((k) => Number.isInteger(x[k]) && (x[k] as number) >= 0)) problems.push('ai.actions counts must be whole numbers');
  if (!Array.isArray(x.refs) || x.refs.length > MAX_LIST || !x.refs.every(isCanvasObjectRef)) problems.push('ai.actions.refs must be cards');
  if (x.usage !== undefined) {
    const u = (x.usage ?? {}) as Record<string, unknown>;
    if (!Number.isFinite(u.input) || !Number.isFinite(u.output)) problems.push('ai.actions.usage must count tokens');
  }
  if (x.stopped !== undefined && typeof x.stopped !== 'boolean') problems.push('ai.actions.stopped must be true or false');
  if (x.steps !== undefined) {
    const ok =
      Array.isArray(x.steps) &&
      x.steps.length <= MAX_STEPS &&
      x.steps.every((st) => {
        const y = (st ?? {}) as Record<string, unknown>;
        return isStr(y.tool) && Array.isArray(y.refs) && y.refs.length <= MAX_STEP_REFS && y.refs.every(isCanvasObjectRef);
      });
    if (!ok) problems.push('ai.actions.steps must be tools with cards');
  }
  return problems;
}

function sourceProblems(v: unknown, field: string): string[] {
  if (!Array.isArray(v) || v.length > MAX_LIST) return [`${field} must be a list`];
  return v.every((s) => {
    const r = (s ?? {}) as Record<string, unknown>;
    return oneOf(['decision', 'message', 'excerpt', 'answer', 'card'] as const, r.type) && isStr(r.id) && (r.projectId === undefined || isStr(r.projectId));
  })
    ? []
    : [`${field} has an entry without a type and id`];
}

function isUser(a: unknown): boolean {
  return isActor(a) && (a as Actor).kind === 'user';
}

type Validators = {
  conversation(v: Record<string, unknown>): string[];
  message(v: Record<string, unknown>): string[];
  mark(v: Record<string, unknown>): string[];
  draft_outcome(v: Record<string, unknown>): string[];
  verdict(v: Record<string, unknown>): string[];
  decision(v: Record<string, unknown>): string[];
  skill(v: Record<string, unknown>): string[];
  memory(v: Record<string, unknown>): string[];
  tidy_run(v: Record<string, unknown>): string[];
  course_setting(v: Record<string, unknown>): string[];
};

export const CONVERSATION_VALIDATORS: Validators = {
  conversation(v) {
    const problems: string[] = [];
    if (v.focus !== null && !isTextValue(v.focus)) problems.push('focus must be text or null');
    if (v.focusSetBy !== null && !isActor(v.focusSetBy)) problems.push('focusSetBy must be an actor or null');
    if (v.focusSetAt !== null && !isDate(v.focusSetAt)) problems.push('focusSetAt must be a date or null');
    if (v.focus !== null && v.focusSetBy !== null && !isUser(v.focusSetBy)) problems.push('only a person sets the focus');
    if (typeof v.statusEnabled !== 'boolean') problems.push('statusEnabled must be true or false');
    if (v.driftReminder !== undefined && typeof v.driftReminder !== 'boolean') problems.push('driftReminder must be true or false');
    if (!idList(v.importedThreadIds, 10_000)) problems.push('importedThreadIds must be a list of ids');
    return problems;
  },
  message(v) {
    const problems: string[] = [];
    if (!isTextValue(v.body)) problems.push('body must be text');
    if (v.replyTo !== null && !isStr(v.replyTo)) problems.push('replyTo must be a message id or null');
    if (v.about !== null && !isCanvasObjectRef(v.about)) problems.push('about must be a card or null');
    if (!Array.isArray(v.embeds) || v.embeds.length > MAX_EMBEDS) problems.push(`embeds must be a list of at most ${MAX_EMBEDS}`);
    else v.embeds.forEach((e, i) => problems.push(...embedProblems(e, i)));
    if (v.skillId !== null && !isStr(v.skillId)) problems.push('skillId must be an id or null');
    const byAi = isActor(v.createdBy) && (v.createdBy as Actor).kind === 'ai';
    if (byAi !== (v.ai !== null && v.ai !== undefined)) problems.push('ai is present exactly when the AI wrote the message');
    if (v.ai) {
      const a = v.ai as Record<string, unknown>;
      const fromAgent = typeof a.agent === 'string' && a.agent.trim().length > 0 && a.agent.length <= 60;
      if (a.agent !== undefined && !fromAgent) problems.push('ai.agent must be a short name');
      if (a.withoutTools !== undefined && typeof a.withoutTools !== 'boolean') problems.push('ai.withoutTools must be true or false');
      if (!isStr(a.answers) && !(fromAgent && a.answers === '')) problems.push('ai.answers must name the message it answers');
      if (!Array.isArray(a.context)) problems.push('ai.context must be a list');
      if (a.skillId !== null && !isStr(a.skillId)) problems.push('ai.skillId must be an id or null');
      if (!idList(a.memoryIds)) problems.push('ai.memoryIds must be a list of ids');
      if (a.citedMemoryIds !== undefined && !idList(a.citedMemoryIds)) problems.push('ai.citedMemoryIds must be a list of ids');
      if (!oneOf(['complete', 'failed', 'cancelled'] as const, a.status)) problems.push('ai.status is not known');
      if (a.actions !== undefined) problems.push(...actionsProblems(a.actions));
    } else if (Array.isArray(v.embeds) && v.embeds.some((e) => ['draft', 'suggestion'].includes((e as { type?: unknown })?.type as string))) {
      problems.push('only an AI answer carries draft cards and suggestions');
    }
    if (v.importedFrom !== undefined) {
      const f = (v.importedFrom ?? {}) as Record<string, unknown>;
      if (!isStr(f.threadId) || !isStr(f.messageId)) problems.push('importedFrom needs a thread and message id');
    }
    return problems;
  },
  mark(v) {
    const problems: string[] = [];
    if (!isStr(v.messageId)) problems.push('messageId is missing');
    if (!oneOf(MARK_KINDS, v.kind)) problems.push('kind must be decision, question or todo');
    if (v.excerpt !== null && (typeof v.excerpt !== 'string' || v.excerpt.length > MAX_QUOTE)) problems.push('excerpt must be text or null');
    problems.push(...resultProblems(v.result, 'result'));
    if (!isUser(v.createdBy)) problems.push('only a person marks a message');
    return problems;
  },
  draft_outcome(v) {
    const problems: string[] = [];
    if (!isStr(v.messageId) || !isStr(v.draftId)) problems.push('messageId and draftId are required');
    if (v.outcome !== 'placed' && v.outcome !== 'dismissed') problems.push('outcome must be placed or dismissed');
    problems.push(...resultProblems(v.result, 'result'));
    if (!isUser(v.createdBy)) problems.push('only a person puts a draft on the board or dismisses it');
    return problems;
  },
  verdict(v) {
    const problems: string[] = [];
    if (!isStr(v.subject) || v.subject.length > 500) problems.push('subject is missing or too long');
    if (!oneOf(VERDICTS, v.verdict)) problems.push('verdict is not known');
    if (!idList(v.messageIds)) problems.push('messageIds must be a list of ids');
    if (!isUser(v.createdBy)) problems.push('only a person answers the discussion status');
    return problems;
  },
  decision(v) {
    const problems: string[] = [];
    if (!isTextValue(v.statement) || readText(v.statement as TextValue).trim().length === 0) problems.push('statement must be non-empty text');
    if (!Array.isArray(v.reasons) || v.reasons.length > MAX_LIST) problems.push('reasons must be a list');
    else if (
      !v.reasons.every((r) => {
        const x = (r ?? {}) as Record<string, unknown>;
        return (x.type === 'message' && isStr(x.id)) || (x.type === 'card' && isCanvasObjectRef(x.ref));
      })
    ) {
      problems.push('every reason is a message or a card');
    }
    if (!idList(v.participants)) problems.push('participants must be a list of user ids');
    if (v.status !== 'active' && v.status !== 'overturned') problems.push('status must be active or overturned');
    if (v.supersedes !== null && !isStr(v.supersedes)) problems.push('supersedes must be a decision id or null');
    if (v.supersededBy !== null && !isStr(v.supersededBy)) problems.push('supersededBy must be a decision id or null');
    if (v.status === 'overturned' && !isStr(v.supersededBy)) problems.push('an overturned decision links the decision that replaced it');
    if (v.supersedes === v.id || v.supersededBy === v.id) problems.push('a decision cannot replace itself');
    if (!isUser(v.confirmedBy)) problems.push('a decision is confirmed by a person, never the AI');
    if (!isUser(v.createdBy)) problems.push('a decision is created by a person; the AI can only propose one');
    if (!isDate(v.confirmedAt)) problems.push('confirmedAt is not a date');
    return problems;
  },
  skill(v) {
    const problems: string[] = [];
    if (!isStr(v.name) || v.name.length > MAX_SKILL_NAME) problems.push('name is missing or too long');
    if (typeof v.summary !== 'string' || v.summary.length > MAX_SKILL_SUMMARY) problems.push('summary is missing or too long');
    if (!isTextValue(v.instructions)) problems.push('instructions must be text');
    if (!Array.isArray(v.params) || v.params.length > 20) problems.push('params must be a list of at most 20');
    else if (
      !v.params.every((p) => {
        const x = (p ?? {}) as Record<string, unknown>;
        return isStr(x.key) && typeof x.label === 'string' && typeof x.required === 'boolean' && (x.defaultValue === null || typeof x.defaultValue === 'string');
      })
    ) {
      problems.push('every param needs a key, label, required and a default or null');
    }
    if (!oneOf(SKILL_ORIGINS, v.origin)) problems.push('origin is not known');
    if (v.origin === 'builtin') problems.push('built-in skills are part of the app and are not stored');
    if (typeof v.id === 'string' && v.id.startsWith('builtin:')) problems.push('a stored skill cannot use a built-in id');
    if (!oneOf(SHARE_SCOPES, v.scope)) problems.push('scope is not known');
    if (!(Number.isInteger(v.version) && (v.version as number) >= 1)) problems.push('version must be a whole number from 1');
    if (v.sharedFrom !== null) {
      const s = (v.sharedFrom ?? {}) as Record<string, unknown>;
      if (!isStr(s.skillId) || !(Number.isInteger(s.version) && (s.version as number) >= 1)) problems.push('sharedFrom needs a skill id and version');
    }
    if (v.origin === 'shared' && v.sharedFrom === null) problems.push('a shared skill records where it came from');
    problems.push(...sourceProblems(v.sources, 'sources'));
    if ((v.origin === 'distilled' || v.origin === 'tidied') && Array.isArray(v.sources) && v.sources.length === 0) problems.push('a skill saved from a conversation links where it came from');
    if (v.standing !== undefined && v.standing !== 'trial') problems.push('standing must be trial when set');
    if (v.autoImprove !== undefined && typeof v.autoImprove !== 'boolean') problems.push('autoImprove must be true or false');
    if (v.putAway !== undefined) {
      const pa = (v.putAway ?? {}) as Record<string, unknown>;
      if (!isStr(pa.at) || (pa.reason !== 'unused' && pa.reason !== 'merged')) problems.push('putAway needs a time and a reason');
    }
    if (v.history !== undefined) {
      if (!Array.isArray(v.history) || v.history.length > SKILL_HISTORY) problems.push(`history must be a list of at most ${SKILL_HISTORY}`);
      else if (!v.history.every((h) => { const x = (h ?? {}) as Record<string, unknown>; return Number.isInteger(x.version) && isStr(x.name) && typeof x.summary === 'string' && isTextValue(x.instructions) && isStr(x.at); })) problems.push('every earlier version needs its number, name and words');
    }
    if (v.challenger !== undefined && v.challenger !== null) {
      const c = v.challenger as Record<string, unknown>;
      if (!isTextValue(c.instructions) || !isStr(c.added) || typeof c.why !== 'string' || !isStr(c.startedAt) || !Number.isInteger(c.fromVersion) || !isStr(c.fingerprint)) problems.push('challenger is incomplete');
      else problems.push(...sourceProblems(c.sources, 'challenger.sources'));
    }
    if (v.triedPatches !== undefined && (!Array.isArray(v.triedPatches) || v.triedPatches.length > 30 || !v.triedPatches.every(isStr))) problems.push('triedPatches must be at most 30 strings');
    const personal = isPersonalContainer((v.container ?? {}) as EntityContainer);
    if (personal !== (v.scope === 'personal')) problems.push('a personal skill lives in the personal container, and only there');
    return problems;
  },
  memory(v) {
    const problems: string[] = [];
    if (!isTextValue(v.content) || readText(v.content as TextValue).trim().length === 0) problems.push('content must be non-empty text');
    if (!oneOf(MEMORY_LAYERS, v.layer)) problems.push('layer must be personal or team');
    problems.push(...sourceProblems(v.sources, 'sources'));
    if (Array.isArray(v.sources) && v.sources.length === 0) problems.push('a memory always links where it came from');
    if (!oneOf(['draft', 'active', 'retired'] as const, v.status)) problems.push('status is not known');
    if (v.confirmedBy !== null && !isUser(v.confirmedBy)) problems.push('a memory is confirmed by a person, never the AI');
    if (v.confirmedAt !== null && !isDate(v.confirmedAt)) problems.push('confirmedAt must be a date or null');
    if (v.standing !== undefined && !oneOf(MEMORY_STANDINGS, v.standing)) problems.push('standing must be anchor or organized');
    const organized = v.standing === 'organized';
    if (!organized && v.status === 'active' && (v.confirmedBy === null || v.confirmedAt === null)) problems.push('a memory counts only once a person confirms it');
    if (organized) {
      // Memory report §4.2: no person confirms it, so it must show its work.
      if (!isStr(v.tidyRunId)) problems.push('an organised memory names the tidy-up that made it');
      if (v.status === 'active') {
        const check = (v.check ?? {}) as Record<string, unknown>;
        if (check.passed !== true) problems.push('an organised memory is used only once it passed the check');
        const ledger = Array.isArray(v.sources) ? (v.sources as SourceLink[]).filter((s) => s && s.type !== 'answer') : [];
        if (ledger.length < 2) problems.push('an organised memory links at least two things people said or made');
      }
    }
    if (v.check !== undefined) {
      const c = (v.check ?? {}) as Record<string, unknown>;
      if (typeof c.passed !== 'boolean' || !oneOf(['rule', 'model'] as const, c.by) || !isDate(c.at)) problems.push('check must be {passed, by, at}');
    }
    if (v.feedback !== undefined) {
      const f = (v.feedback ?? {}) as Record<string, unknown>;
      const count = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
      if (!count(f.notRelevant) || !count(f.corrected) || !count(f.undone)) problems.push('feedback must be counts');
    }
    if (v.kind !== undefined && !oneOf(MEMORY_KINDS, v.kind)) problems.push('kind is not known');
    if (v.topic !== undefined && !(typeof v.topic === 'string' && v.topic.length <= MAX_MEMORY_TOPIC)) problems.push('topic must be short text');
    if (v.wordedBy !== undefined && !oneOf(['person', 'ai', 'tidy'] as const, v.wordedBy)) problems.push('wordedBy is not known');
    if (v.pinned !== undefined && typeof v.pinned !== 'boolean') problems.push('pinned must be true or false');
    if (v.supersededBy !== undefined && !isStr(v.supersededBy)) problems.push('supersededBy must be an id');
    if (v.supersedes !== undefined && !idList(v.supersedes)) problems.push('supersedes must be a list of ids');
    if (v.retiredReason !== undefined && !oneOf(RETIRED_REASONS, v.retiredReason)) problems.push('retiredReason is not known');
    if (v.volatile !== undefined && typeof v.volatile !== 'boolean') problems.push('volatile must be true or false');
    if (v.recheckAfter !== undefined && !isDate(v.recheckAfter)) problems.push('recheckAfter must be a date');
    if (v.revisions !== undefined) {
      const ok =
        Array.isArray(v.revisions) &&
        v.revisions.length <= MEMORY_REVISIONS &&
        v.revisions.every((r: unknown) => {
          const x = (r ?? {}) as Record<string, unknown>;
          return isTextValue(x.content) && isDate(x.at) && isActor(x.by);
        });
      if (!ok) problems.push(`revisions: at most ${MEMORY_REVISIONS} earlier wordings`);
    }
    const personal = isPersonalContainer((v.container ?? {}) as EntityContainer);
    if (personal !== (v.layer === 'personal')) problems.push('personal memory lives in the personal container, and only there');
    return problems;
  },
  course_setting(v) {
    const problems: string[] = [];
    if (!oneOf(ANSWER_STYLES, v.answerStyle)) problems.push('answerStyle is not known');
    if (typeof v.studentsMayChange !== 'boolean') problems.push('studentsMayChange must be true or false');
    if (isPersonalContainer((v.container ?? {}) as EntityContainer)) problems.push('a course setting belongs to a course');
    return problems;
  },
  tidy_run(v) {
    const problems: string[] = [];
    if (!oneOf(TIDY_TRIGGERS, v.trigger)) problems.push('trigger is not known');
    if (!oneOf(['running', 'done', 'failed'] as const, v.status)) problems.push('status is not known');
    if (v.leaseUntil !== null && !isDate(v.leaseUntil)) problems.push('leaseUntil must be a date or null');
    if (!Array.isArray(v.changes) || v.changes.length > MAX_TIDY_CHANGES) problems.push(`changes: at most ${MAX_TIDY_CHANGES}`);
    else
      for (const c of v.changes as Record<string, unknown>[]) {
        const ok =
          c !== null &&
          typeof c === 'object' &&
          isStr(c.changeId) &&
          oneOf(TIDY_OPS, c.op) &&
          typeof c.text === 'string' &&
          Array.isArray(c.before) &&
          (c.before as unknown[]).every((b) => {
            const x = (b ?? {}) as Record<string, unknown>;
            return isStr(x.memoryId) && (x.memory === null || (typeof x.memory === 'object' && isStr((x.memory as Record<string, unknown>).id)));
          }) &&
          sourceProblems(c.sources, 'sources').length === 0;
        if (!ok) {
          problems.push('every change needs an id, an op, its words, what it touched and its sources');
          break;
        }
      }
    if (!Array.isArray(v.dropped) || v.dropped.length > MAX_LIST) problems.push('dropped must be a list');
    const u = (v.usage ?? {}) as Record<string, unknown>;
    if (typeof u.input !== 'number' || typeof u.output !== 'number') problems.push('usage must be token counts');
    if (typeof v.provider !== 'string' || typeof v.model !== 'string') problems.push('provider and model must be text');
    return problems;
  },
};

/** Records that are a record of what was said, and never change once saved. */
export const APPEND_ONLY_TYPES = ['message', 'mark', 'draft_outcome', 'verdict', 'snapshot'] as const;
