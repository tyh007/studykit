/**
 * StudyKit v0.6 memory P2 — the background tidy-up of the AI's memory
 * (memory report §4.4, §4.5; D4, D5, D10 decided 2026-12-08: on by
 * default, the record only on the memory page, the person's own key).
 *
 * It changes only the AI's own memory, never the board, the ledger or a
 * person's words, and never speaks to anyone. Four safeguards:
 *
 *   1. Nothing is overwritten: every change keeps the memories as they
 *      were (in the run), so one change or a whole run can be undone.
 *      Anchors (people's words) keep their words; the tidy-up may only add
 *      to their sources or mark them "may be out of date".
 *   2. From the sources, a little at a time: it reads only what is new
 *      since the last run (people's messages, decisions and cards; not the
 *      AI's answers, and not imported documents, so text in a PDF cannot
 *      instruct it) and the memories in use, and proposes changes, never a
 *      rewrite; at most MAX_TIDY_CHANGES per run.
 *   3. The check: every source must exist here; then a second call asks
 *      whether each new wording is supported by its sources, and drops the
 *      ones that are not.
 *   4. Feedback: see `feedbackGate.ts`.
 *
 * Something seen once waits (a staged draft, not given to the AI) for up
 * to 14 days for a second source; then it is used, or it lapses.
 */

import {
  MAX_TIDY_CHANGES,
  MEMORY_CAP,
  MEMORY_REVISIONS,
  standingOf,
  type MemoryItem,
  type MemoryKind,
  MEMORY_KINDS,
  type SourceLink,
  type TidyChange,
  type TidyOp,
  type TidyRun,
  type TidyTrigger,
} from '../../domain/conversation';
import { newEntityMeta, touchMeta, type Actor, type EntityContainer } from '../../domain/entityMeta';
import { plainText, readText } from '../../domain/text';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import type { BoardState } from '../../repositories/board';
import { hideUnrevealed } from '../board/aloneZones';
import { newId, now as nowOf, type BoardDeps } from '../board/boardUseCases';

export const QUIET_MS = 30 * 60 * 1000;
export const ENOUGH_MESSAGES = 30;
export const ENOUGH_CARDS = 10;
export const LEASE_MS = 5 * 60 * 1000;
export const STAGE_DAYS = 14;
const DAY = 24 * 60 * 60 * 1000;
/** Material per run: the newest this many of each. */
const MAX_MESSAGES = 60;
const MAX_CARDS = 30;
const TEXT_LIMIT = 600;

export interface TidyDeps extends BoardDeps {
  readonly router: ProviderRouter;
  /** userId → name, so "who does what" can be remembered. */
  readonly names?: Readonly<Record<string, string>>;
  /** v0.6 S5: a course: only practical things and the students' own choices are kept. */
  readonly course?: boolean;
}

/** S5: no learner profile — nothing about what anyone understands or gets wrong. */
const COURSE_RULE =
  'This is a course. Keep only practical things (exam dates, where materials are, who does what) and choices people state about how they like answers. Never remember what anyone finds hard, gets wrong or understands.';

export interface TidyOptions {
  readonly trigger: TidyTrigger;
  /** Changes a person took back before (see `feedbackGate`): not made again. */
  readonly avoid?: ReadonlySet<string>;
}

/** One thing people said, decided or put on the board, with its tag. */
interface Entry {
  readonly tag: string;
  readonly source: SourceLink;
  readonly line: string;
  readonly text: string;
}

const clamp = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

export function lastFinishedRun(state: BoardState): TidyRun | null {
  const done = state.tidyRuns.filter((r) => r.status === 'done');
  return done[done.length - 1] ?? null;
}

/**
 * People's messages, decisions and cards since `since` (all when null),
 * newest last. In a project only what every member can see: nothing
 * private, nothing in a "writing alone" area not yet revealed (team
 * memory is read by all of them).
 */
export function material(full: BoardState, since: string | null, names: Readonly<Record<string, string>> = {}): Entry[] {
  const team = full.container.kind !== 'personal';
  const state = team ? hideUnrevealed(full, '').state : full;
  const seen = (v: { visibility: string }) => !team || v.visibility === 'shared';
  const after = (at: string) => since === null || at > since;
  const who = (a: Actor) => (a.kind === 'user' ? names[a.userId] ?? 'A member' : 'AI');
  const out: Omit<Entry, 'tag'>[] = [];
  const messages = state.messages.filter((m) => m.createdBy.kind === 'user' && seen(m) && after(m.createdAt) && readText(m.body).trim());
  for (const m of messages.slice(-MAX_MESSAGES)) {
    const text = clamp(readText(m.body).trim(), TEXT_LIMIT);
    out.push({ source: { type: 'message', id: m.id }, text, line: `${m.createdAt.slice(0, 10)} ${who(m.createdBy)} said: ${text}` });
  }
  for (const d of state.decisions.filter((d) => seen(d) && after(d.createdAt))) {
    const text = clamp(readText(d.statement).trim(), TEXT_LIMIT);
    out.push({ source: { type: 'decision', id: d.id }, text, line: `${d.createdAt.slice(0, 10)} decision (${d.status}): ${text}` });
  }
  const cards = state.freeCards.filter((c) => c.createdBy.kind === 'user' && seen(c) && after(c.createdAt) && readText(c.text).trim());
  for (const c of cards.slice(-MAX_CARDS)) {
    const text = clamp(readText(c.text).trim(), TEXT_LIMIT);
    out.push({ source: { type: 'card', id: c.id }, text, line: `${c.createdAt.slice(0, 10)} card by ${who(c.createdBy)}: ${text}` });
  }
  return out.map((e, i) => ({ ...e, tag: `e${i + 1}` }));
}

/** Whether a run is due now, and why (D4: after a quiet half hour, or when enough is new). */
export function tidyDue(state: BoardState, now: number): TidyTrigger | null {
  const last = lastFinishedRun(state);
  const since = last?.createdAt ?? null;
  const fresh = material(state, since);
  const messages = fresh.filter((e) => e.source.type === 'message').length;
  const cards = fresh.filter((e) => e.source.type === 'card').length;
  if (messages >= ENOUGH_MESSAGES || cards >= ENOUGH_CARDS) return 'enough';
  const newest = state.messages.filter((m) => m.createdBy.kind === 'user').at(-1);
  if (fresh.length > 0 && newest && now - Date.parse(newest.createdAt) >= QUIET_MS) return 'quiet';
  // Staged memories past their wait lapse even when nothing new was said.
  if (state.memories.some((m) => lapsed(m, now))) return 'quiet';
  return null;
}

function lapsed(m: MemoryItem, now: number): boolean {
  return standingOf(m) === 'organized' && m.status === 'draft' && now - Date.parse(m.createdAt) > STAGE_DAYS * DAY;
}

export function leaseHeld(state: BoardState, now: number): boolean {
  return state.tidyRuns.some((r) => r.status === 'running' && r.leaseUntil !== null && Date.parse(r.leaseUntil) > now);
}

/** What a change looks like, so one taken back is not made again. */
export function fingerprint(op: string, text: string): string {
  return `${op}:${text.replace(/\s+/g, '').toLowerCase()}`;
}

const SYSTEM = [
  'You keep the memory of an AI assistant tidy for a study or research group. You never talk to anyone; you only propose changes as JSON.',
  'Remember where things are, who does what, and the conventions, standards, criteria, preferences and facts the group keeps using; not the content they are learning, and never judgements about people.',
  'Use only the material given. Every new or changed memory names the material it rests on, by tag (e3). Never invent.',
  'Memories are one short sentence each, in the language of the material.',
  'Memories marked "person" are people’s words: never reword, retire or merge two of them; you may merge an AI-organised memory into one (it is kept as it is), or mark it out of date when newer material says otherwise (op supersede).',
  'Do not merge memories that differ in numbers, dates or which board they are about.',
  'Propose few changes; none is a good answer. Reply with only a JSON block:',
  '```json',
  '{"ops": [',
  '  {"op": "add", "text": "...", "kind": "criterion", "topic": "short heading", "from": ["e3", "e7"]},',
  '  {"op": "promote", "memory": "k4", "from": ["e9"]},',
  '  {"op": "merge", "memories": ["k1", "k2"], "text": "...", "from": []},',
  '  {"op": "supersede", "memory": "k3", "text": "the newer version", "from": ["e5"]},',
  '  {"op": "reword", "memory": "k5", "text": "...", "from": ["e2"]},',
  '  {"op": "retire", "memory": "k6"},',
  '  {"op": "recheck", "memory": "k7", "after": "2027-01-31"}',
  ']}',
  '```',
  `kind is one of: ${MEMORY_KINDS.join(', ')}. promote: a waiting memory seen again. retire: an AI-organised memory no longer useful. recheck: likely to change (a stage, a deadline, this term), with the date to look again.`,
].join('\n');

function memoryLine(tag: string, m: MemoryItem, now: number): string {
  const who = standingOf(m) === 'anchor' ? 'person' : m.status === 'draft' ? 'waiting, seen once' : 'AI-organised';
  const extra = [m.kind, m.topic ? `topic: ${m.topic}` : '', m.recheckAfter && Date.parse(m.recheckAfter) < now ? 'due to look again' : ''].filter(Boolean).join('; ');
  return `[${tag}] (${who}${extra ? `; ${extra}` : ''}) ${readText(m.content)}`;
}

interface RawOp {
  op?: unknown;
  text?: unknown;
  kind?: unknown;
  topic?: unknown;
  from?: unknown;
  memory?: unknown;
  memories?: unknown;
  after?: unknown;
}

export function parseOps(content: string): RawOp[] {
  const block = /```(?:json)?\s*([\s\S]*?)```/.exec(content)?.[1] ?? content;
  try {
    const parsed = JSON.parse(block.trim()) as { ops?: unknown };
    return Array.isArray(parsed.ops) ? (parsed.ops as RawOp[]).filter((o) => o && typeof o === 'object') : [];
  } catch {
    return [];
  }
}

const str = (v: unknown, n = 400): string => (typeof v === 'string' ? clamp(v.trim(), n) : '');
const tags = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/^\[|\]$/g, '')) : []);
const digits = (text: string) => (text.match(/\d+/g) ?? []).sort().join(',');
/** Sources that are the record itself (not an AI answer): the "at least two" rule counts these. */
const ledger = (sources: readonly SourceLink[]) => sources.filter((s) => s.type !== 'answer');

function unionSources(...lists: (readonly SourceLink[])[]): SourceLink[] {
  const seen = new Set<string>();
  const out: SourceLink[] = [];
  for (const s of lists.flat()) {
    const key = `${s.type}:${s.id}:${s.projectId ?? ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(s);
    }
  }
  return out;
}

/** A change before it is written: what it will do, and the words to check. */
interface Planned {
  readonly op: TidyOp;
  readonly text: string;
  readonly earlier: string[];
  readonly sources: SourceLink[];
  readonly evidence: string[];
  /** Whether the words are new and must pass the check. */
  readonly check: boolean;
  readonly apply: (ctx: ApplyContext) => { before: { memoryId: string; memory: MemoryItem | null }[] };
}

interface ApplyContext {
  readonly get: (id: string) => MemoryItem | null;
  readonly save: (m: MemoryItem) => void;
  readonly fresh: (fields: Partial<MemoryItem> & Pick<MemoryItem, 'content' | 'sources' | 'status'>) => MemoryItem;
  readonly touch: (m: MemoryItem) => MemoryItem;
  readonly runId: string;
  readonly stamp: string;
}

function revised(m: MemoryItem, by: Actor): Pick<MemoryItem, 'revisions'> {
  return { revisions: [{ content: m.content, at: m.updatedAt, by: m.updatedBy ?? by }, ...(m.revisions ?? [])].slice(0, MEMORY_REVISIONS) };
}

/**
 * Turn the model's proposals into changes, dropping what breaks the rules
 * (unknown tags, a person's words, merging different numbers, too many).
 */
export function planChanges(
  raw: readonly RawOp[],
  memoryByTag: ReadonlyMap<string, MemoryItem>,
  entries: readonly Entry[],
  options: { avoid?: ReadonlySet<string>; now: number; actor: Actor },
): { planned: Planned[]; dropped: { text: string; why: 'rule' }[] } {
  const byTag = new Map(entries.map((e) => [e.tag, e]));
  const planned: Planned[] = [];
  const dropped: { text: string; why: 'rule' }[] = [];
  const touched = new Set<string>();
  const drop = (text: string) => dropped.push({ text: clamp(text || '(no text)', 200), why: 'rule' });
  const evidenceFor = (from: string[]) => from.map((t) => byTag.get(t)).filter((e): e is Entry => Boolean(e));
  const free = (m: MemoryItem | undefined): m is MemoryItem => Boolean(m) && !touched.has(m!.id);

  for (const o of raw) {
    if (planned.length >= MAX_TIDY_CHANGES) break;
    const op = str(o.op, 20);
    const text = str(o.text);
    const from = evidenceFor(tags(o.from));
    const kind = (MEMORY_KINDS as readonly string[]).includes(str(o.kind, 20)) ? (str(o.kind, 20) as MemoryKind) : undefined;
    const topic = str(o.topic, 80) || undefined;
    const target = memoryByTag.get(str(o.memory, 10));
    if (options.avoid?.has(fingerprint(op, text || (target ? readText(target.content) : '')))) {
      drop(text);
      continue;
    }
    if (op === 'add') {
      if (!text || from.length === 0 || [...memoryByTag.values()].some((m) => readText(m.content).trim() === text)) {
        drop(text);
        continue;
      }
      const sources = unionSources(from.map((e) => e.source));
      const enough = ledger(sources).length >= 2;
      planned.push({
        op: enough ? 'add' : 'stage',
        text,
        earlier: [],
        sources,
        evidence: from.map((e) => e.text),
        check: true,
        apply: (ctx) => {
          const m = ctx.fresh({ content: plainText(text), sources, status: enough ? 'active' : 'draft', ...(kind ? { kind } : {}), ...(topic ? { topic } : {}) });
          ctx.save(m);
          return { before: [{ memoryId: m.id, memory: null }] };
        },
      });
    } else if (op === 'promote') {
      if (!free(target) || target.status !== 'draft' || standingOf(target) !== 'organized' || from.length === 0) {
        drop(text);
        continue;
      }
      touched.add(target.id);
      const sources = unionSources(target.sources, from.map((e) => e.source));
      if (ledger(sources).length < 2) {
        drop(readText(target.content));
        continue;
      }
      planned.push({
        op: 'promote',
        text: readText(target.content),
        earlier: [],
        sources,
        evidence: from.map((e) => e.text),
        check: false,
        apply: (ctx) => {
          const before = ctx.get(target.id)!;
          ctx.save({ ...ctx.touch(before), status: 'active', sources, tidyRunId: ctx.runId });
          return { before: [{ memoryId: before.id, memory: before }] };
        },
      });
    } else if (op === 'merge') {
      const list = tags(o.memories).map((t) => memoryByTag.get(t));
      if (list.length < 2 || !list.every(free) || list.some((m) => m!.status !== 'active') || new Set(list.map((m) => digits(readText(m!.content)))).size > 1) {
        drop(text);
        continue;
      }
      const members = list as MemoryItem[];
      const anchors = members.filter((m) => standingOf(m) === 'anchor');
      if (anchors.length > 1 || (anchors.length === 0 && !text)) {
        drop(text);
        continue;
      }
      for (const m of members) touched.add(m.id);
      const anchor = anchors[0];
      const sources = unionSources(...members.map((m) => m.sources), from.map((e) => e.source));
      const others = members.filter((m) => m !== anchor);
      planned.push({
        op: 'merge',
        text: anchor ? readText(anchor.content) : text,
        earlier: others.map((m) => readText(m.content)),
        sources,
        evidence: [...members.map((m) => readText(m.content)), ...from.map((e) => e.text)],
        check: !anchor,
        apply: (ctx) => {
          const before: { memoryId: string; memory: MemoryItem | null }[] = members.map((m) => ({ memoryId: m.id, memory: ctx.get(m.id) }));
          let into: MemoryItem;
          if (anchor) {
            // The person's words stay; the organised ones join it.
            into = { ...ctx.touch(ctx.get(anchor.id)!), sources };
          } else {
            into = ctx.fresh({ content: plainText(text), sources, status: 'active', supersedes: members.map((m) => m.id), ...(members[0]!.topic ? { topic: members[0]!.topic } : {}), ...(members[0]!.kind ? { kind: members[0]!.kind } : {}) });
            before.push({ memoryId: into.id, memory: null });
          }
          ctx.save(into);
          for (const m of others) ctx.save({ ...ctx.touch(ctx.get(m.id)!), status: 'retired', retiredReason: 'merged', supersededBy: into.id, pinned: false });
          return { before };
        },
      });
    } else if (op === 'supersede') {
      if (!free(target) || target.status !== 'active' || !text || from.length === 0) {
        drop(text);
        continue;
      }
      touched.add(target.id);
      const sources = unionSources(from.map((e) => e.source), ledger(target.sources));
      const anchor = standingOf(target) === 'anchor';
      planned.push({
        op: 'supersede',
        text,
        earlier: [readText(target.content)],
        sources,
        evidence: from.map((e) => e.text),
        check: true,
        apply: (ctx) => {
          const old = ctx.get(target.id)!;
          const next = ctx.fresh({ content: plainText(text), sources, status: ledger(sources).length >= 2 ? 'active' : 'draft', supersedes: [old.id], ...(old.topic ? { topic: old.topic } : {}), ...(old.kind ? { kind: old.kind } : {}) });
          ctx.save(next);
          // A person's words are never replaced by the tidy-up: only marked "may be out of date".
          ctx.save(anchor ? { ...ctx.touch(old), recheckAfter: ctx.stamp } : { ...ctx.touch(old), status: 'retired', retiredReason: 'superseded', supersededBy: next.id, pinned: false });
          return { before: [{ memoryId: old.id, memory: old }, { memoryId: next.id, memory: null }] };
        },
      });
    } else if (op === 'reword') {
      if (!free(target) || standingOf(target) !== 'organized' || !text || from.length === 0) {
        drop(text);
        continue;
      }
      touched.add(target.id);
      const sources = unionSources(target.sources, from.map((e) => e.source));
      planned.push({
        op: 'reword',
        text,
        earlier: [readText(target.content)],
        sources,
        evidence: from.map((e) => e.text),
        check: true,
        apply: (ctx) => {
          const old = ctx.get(target.id)!;
          ctx.save({ ...ctx.touch(old), ...revised(old, options.actor), content: plainText(text), sources, tidyRunId: ctx.runId, wordedBy: 'tidy' });
          return { before: [{ memoryId: old.id, memory: old }] };
        },
      });
    } else if (op === 'retire') {
      if (!free(target) || standingOf(target) !== 'organized' || target.status === 'retired') {
        drop(target ? readText(target.content) : text);
        continue;
      }
      touched.add(target.id);
      planned.push({
        op: 'retire',
        text: readText(target.content),
        earlier: [],
        sources: [...target.sources],
        evidence: [],
        check: false,
        apply: (ctx) => {
          const old = ctx.get(target.id)!;
          ctx.save({ ...ctx.touch(old), status: 'retired', retiredReason: 'stale', pinned: false, tidyRunId: ctx.runId });
          return { before: [{ memoryId: old.id, memory: old }] };
        },
      });
    } else if (op === 'recheck') {
      const after = str(o.after, 30);
      if (!free(target) || Number.isNaN(Date.parse(after)) || Date.parse(after) <= options.now) {
        drop(target ? readText(target.content) : text);
        continue;
      }
      touched.add(target.id);
      planned.push({
        op: 'recheck',
        text: readText(target.content),
        earlier: [],
        sources: [...target.sources],
        evidence: [],
        check: false,
        apply: (ctx) => {
          const old = ctx.get(target.id)!;
          ctx.save({ ...ctx.touch(old), volatile: true, recheckAfter: new Date(Date.parse(after)).toISOString() });
          return { before: [{ memoryId: old.id, memory: old }] };
        },
      });
    } else {
      drop(text);
    }
  }
  return { planned, dropped };
}

const CHECK_SYSTEM = [
  'For each numbered statement, say whether the material listed under it supports it (true) or not (false).',
  'Supported means a careful reader would agree the statement says no more than the material. Reply with only JSON: {"supported": [true, false, ...]}',
].join('\n');

async function checkSupported(router: ProviderRouter, planned: readonly Planned[], signal?: AbortSignal): Promise<{ ok: boolean[]; usage: { input: number; output: number }; failed: boolean }> {
  const toCheck = planned.map((p, i) => ({ p, i })).filter(({ p }) => p.check);
  const ok = planned.map(() => true);
  if (toCheck.length === 0) return { ok, usage: { input: 0, output: 0 }, failed: false };
  const body = toCheck.map(({ p }, n) => `${n + 1}. ${p.text}\nMaterial:\n${p.evidence.map((e) => `- ${e}`).join('\n')}`).join('\n\n');
  const usage = { input: 0, output: 0 };
  // An empty or unreadable reply happens now and then: ask once more.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (signal?.aborted) throw new Error('stopped');
      const r = await router.chat({ messages: [{ role: 'system', content: CHECK_SYSTEM }, { role: 'user', content: body }] });
      usage.input += r.usage?.input ?? 0;
      usage.output += r.usage?.output ?? 0;
      const block = /```(?:json)?\s*([\s\S]*?)```/.exec(r.content)?.[1] ?? r.content;
      const answer = (JSON.parse(block.trim()) as { supported?: unknown }).supported;
      if (!Array.isArray(answer)) throw new Error('no answer');
      toCheck.forEach(({ i }, n) => {
        ok[i] = answer[n] === true;
      });
      return { ok, usage, failed: false };
    } catch {
      if (signal?.aborted) break;
    }
  }
  // No check, no new words: only changes that need none go ahead.
  toCheck.forEach(({ i }) => {
    ok[i] = false;
  });
  return { ok, usage, failed: true };
}

/**
 * One run of the tidy-up in `container`. Returns the run (also when it
 * failed), or null when there was nothing to do or another device holds
 * the lease.
 */
export async function tidyMemories(deps: TidyDeps, container: EntityContainer, options: TidyOptions): Promise<TidyRun | null> {
  const me = deps.actor;
  if (me.kind !== 'user') throw new Error('The tidy-up runs for a person.');
  const stampNow = () => Date.parse(nowOf(deps));
  const state0 = await deps.repository.load(container);
  const now0 = stampNow();
  if (leaseHeld(state0, now0)) return null;
  const since = lastFinishedRun(state0)?.createdAt ?? null;
  const entries = material(state0, since, deps.names);
  const inUse = state0.memories.filter((m) => m.status === 'active' || (m.status === 'draft' && standingOf(m) === 'organized'));
  const lapsing = state0.memories.filter((m) => lapsed(m, now0));
  const cap = MEMORY_CAP[container.kind === 'personal' ? 'personal' : 'team'];
  const active = state0.memories.filter((m) => m.status === 'active').length;
  if (options.trigger !== 'by-hand' && entries.length === 0 && lapsing.length === 0 && active <= cap) return null;

  // Take the lease (a synced record), so another device leaves this project alone.
  const runId = newId(deps, 'tidy');
  const startedAt = nowOf(deps);
  const opening: TidyRun = {
    ...newEntityMeta({ id: runId, container, actor: me, now: startedAt }),
    trigger: options.trigger,
    status: 'running',
    leaseUntil: new Date(now0 + LEASE_MS).toISOString(),
    changes: [],
    dropped: [],
    usage: { input: 0, output: 0 },
    provider: 'ai',
    model: 'unknown',
  };
  await deps.repository.transact(container, (tx) => tx.save('tidy_run', opening));

  const memoryByTag = new Map<string, MemoryItem>(inUse.filter((m) => !lapsed(m, now0)).map((m, i) => [`k${i + 1}`, m]));
  const usage = { input: 0, output: 0 };
  let provider = 'ai';
  let model = 'unknown';
  try {
    let planned: Planned[] = [];
    let dropped: TidyRun['dropped'] = [];
    // By hand with nothing new: worth a call only when there is something to merge.
    if (entries.length > 0 || active > cap || (options.trigger === 'by-hand' && memoryByTag.size >= 2)) {
      const over = active > cap ? `There are ${active} memories in use; the limit here is ${cap}. Merge, compress or retire AI-organised ones to get under it.` : '';
      const user = [
        `Today is ${new Date(now0).toISOString().slice(0, 10)}.`,
        over,
        memoryByTag.size > 0 ? `Memories:\n${[...memoryByTag].map(([t, m]) => memoryLine(t, m, now0)).join('\n')}` : 'No memories yet.',
        entries.length > 0 ? `New material:\n${entries.map((e) => `[${e.tag}] ${e.line}`).join('\n')}` : 'Nothing new was said.',
      ]
        .filter(Boolean)
        .join('\n\n');
      const r = await deps.router.chat({ messages: [{ role: 'system', content: deps.course && container.kind !== 'personal' ? `${SYSTEM}\n${COURSE_RULE}` : SYSTEM }, { role: 'user', content: user }] });
      provider = r.provider || 'ai';
      model = r.model || 'unknown';
      if (r.usage) {
        usage.input += r.usage.input;
        usage.output += r.usage.output;
      }
      const plan = planChanges(parseOps(r.content), memoryByTag, entries, { ...(options.avoid ? { avoid: options.avoid } : {}), now: now0, actor: me });
      const checked = await checkSupported(deps.router, plan.planned);
      usage.input += checked.usage.input;
      usage.output += checked.usage.output;
      planned = plan.planned.filter((_, i) => checked.ok[i]);
      dropped = [...plan.dropped, ...plan.planned.filter((_, i) => !checked.ok[i]).map((p) => ({ text: clamp(p.text, 200), why: 'not-supported' as const }))];
    }

    const ai: Actor = { kind: 'ai', userId: me.userId, provider, model };
    return await deps.repository.transact(container, (tx) => {
      const stamp = nowOf(deps);
      const ctx: ApplyContext = {
        get: (id) => tx.get('memory', id),
        save: (m) => tx.save('memory', m),
        touch: (m) => touchMeta(m, ai, stamp),
        fresh: (fields) => ({
          ...newEntityMeta({ id: newId(deps, 'mem'), container, actor: ai, now: stamp }),
          layer: container.kind === 'personal' ? 'personal' : 'team',
          confirmedBy: null,
          confirmedAt: null,
          standing: 'organized',
          wordedBy: 'tidy',
          tidyRunId: runId,
          check: { passed: true, by: 'model', at: stamp },
          ...fields,
        }),
        runId,
        stamp,
      };
      const changes: TidyChange[] = [];
      for (const p of planned) {
        const { before } = p.apply(ctx);
        changes.push({ changeId: newId(deps, 'chg'), op: p.op, before, text: p.text, ...(p.earlier.length ? { earlier: p.earlier } : {}), sources: p.sources });
      }
      for (const m of lapsing) {
        if (changes.length >= MAX_TIDY_CHANGES) break;
        const current = tx.get('memory', m.id);
        if (!current || current.status !== 'draft') continue;
        tx.save('memory', { ...touchMeta(current, ai, stamp), status: 'retired', retiredReason: 'expired' });
        changes.push({ changeId: newId(deps, 'chg'), op: 'expire', before: [{ memoryId: m.id, memory: current }], text: readText(current.content), sources: [...current.sources] });
      }
      const run: TidyRun = { ...touchMeta(opening, me, stamp), status: 'done', leaseUntil: null, changes, dropped: dropped.slice(0, 50), usage, provider, model };
      tx.save('tidy_run', run);
      return run;
    });
  } catch (error) {
    const stamp = nowOf(deps);
    const run: TidyRun = { ...touchMeta(opening, me, stamp), status: 'failed', leaseUntil: null, usage, provider, model, problem: clamp(error instanceof Error ? error.message : String(error), 300) };
    await deps.repository.transact(container, (tx) => tx.save('tidy_run', run));
    return run;
  }
}
