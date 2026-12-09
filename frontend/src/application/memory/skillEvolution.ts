/**
 * StudyKit v0.6 memory P3 — skills that improve with use (memory report
 * §4.6; D11 and D12 as recommended, 2026-12-08).
 *
 *   - **Trial skills.** When the person asks the AI for much the same
 *     thing at least 3 times, on at least 2 separate occasions, the
 *     tidy-up makes a skill of it from their own words (the model only
 *     names it). It is listed apart under `/`, marked "trial"; used and
 *     not asked again, it joins their skills; unused for 30 days, it is
 *     put away (and can be put back).
 *   - **Current words and an addition being tried.** When a skill is
 *     often asked again right after use, the tidy-up proposes a short
 *     addition (never a rewrite), from the words the person used when
 *     asking again. For skills the tidy-up may improve by itself, the two
 *     wordings take turns; after 6 uses each, the addition stays only if
 *     it was clearly asked again less, and otherwise is dropped and not
 *     tried again. Every change is a new version; any earlier one can be
 *     restored. A hand-written skill is never changed by itself (D11):
 *     the addition waits on the skills page for the person.
 *   - **Merging.** Two trial / tidied skills that say much the same are
 *     merged; the other is put away. Hand-written ones only get a note.
 *   - **Seldom used.** A skill unused for 90 days moves to a "seldom
 *     used" group under `/`; it still works.
 *
 * Only the person's own skills (personal container). Shared copies,
 * the project's skills and built-in skills are left alone.
 */

import { mayImproveByItself, type Skill, type SkillChallenger, type SourceLink } from '../../domain/conversation';
import { newEntityMeta, touchMeta, type Actor, type EntityContainer } from '../../domain/entityMeta';
import { plainText, readText } from '../../domain/text';
import type { BoardState } from '../../repositories/board';
import { newId, now as nowOf, type BoardDeps } from '../board/boardUseCases';
import { versionOf } from '../conversation/conversationUseCases';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import { SKILL_HISTORY } from '../../domain/conversation';
import { pieces, relevance } from './retrieval';
import { askedAgainRate, lastUsed, readSkillUse, type SkillUseEntry, type SkillUseIndex } from './skillUse';
import { addTokensSpent, DAILY_TOKENS, tidyOn, tokensSpentToday } from './feedbackGate';

const DAY = 24 * 60 * 60 * 1000;
export const TRIAL_MIN_REQUESTS = 3;
export const TRIAL_MIN_OCCASIONS = 2;
/** Requests further apart than this are separate occasions. */
const OCCASION_GAP_MS = 2 * 60 * 60 * 1000;
export const TRIAL_DAYS = 30;
export const SELDOM_DAYS = 90;
export const TRY_USES = 6;
/** The addition stays only if it was asked again clearly less often. */
const BETTER_BY = 0.2;
const ASKED_AGAIN_FOR_ADDITION = 2;
const SAME_REQUEST = 0.5;
export const SIMILAR_SKILLS = 0.6;
const EVERY_MS = 30 * 60 * 1000;

export function similarity(a: string, b: string): number {
  return relevance(pieces(a), pieces(b));
}

const skillText = (s: Pick<Skill, 'name' | 'summary' | 'instructions'>): string => `${s.name}\n${s.summary}\n${readText(s.instructions)}`;

// ---------------------------------------------------------------------------
// Trial skills from repeated requests
// ---------------------------------------------------------------------------

export interface Request {
  readonly id: string;
  readonly text: string;
  readonly at: number;
}

/** What I asked the AI in this conversation, in my words, without a skill. */
export function myRequests(state: BoardState, me: string): Request[] {
  const answered = new Set(state.messages.map((m) => m.ai?.answers).filter((x): x is string => Boolean(x)));
  return state.messages
    .filter((m) => m.createdBy.kind === 'user' && m.createdBy.userId === me && !m.skillId && answered.has(m.id))
    .map((m) => ({ id: m.id, text: readText(m.body).replace(/@ai\b/gi, '').replace(/\s+/g, ' ').trim(), at: Date.parse(m.createdAt) }))
    .filter((r) => r.text.length >= 6);
}

function occasions(list: readonly Request[]): number {
  const times = [...list].map((r) => r.at).sort((a, b) => a - b);
  let n = times.length > 0 ? 1 : 0;
  for (let i = 1; i < times.length; i++) if (times[i]! - times[i - 1]! > OCCASION_GAP_MS) n += 1;
  return n;
}

/** Groups of much the same request, asked often enough, not already a skill. */
export function repeatedRequests(requests: readonly Request[], taken: ReadonlySet<string>): Request[][] {
  const free = requests.filter((r) => !taken.has(r.id));
  const used = new Set<string>();
  const groups: Request[][] = [];
  for (const r of [...free].reverse()) {
    if (used.has(r.id)) continue;
    const group = free.filter((x) => !used.has(x.id) && (x.id === r.id || similarity(r.text, x.text) >= SAME_REQUEST));
    if (group.length >= TRIAL_MIN_REQUESTS && occasions(group) >= TRIAL_MIN_OCCASIONS) {
      groups.push(group);
      for (const x of group) used.add(x.id);
    }
  }
  return groups;
}

/** The skill's words: the person's own requests (up to three different wordings). */
export function wordsFrom(group: readonly Request[]): string {
  const kept: string[] = [];
  for (const r of [...group].sort((a, b) => b.at - a.at)) {
    if (kept.length >= 3) break;
    if (!kept.some((k) => similarity(k, r.text) >= 0.85)) kept.push(r.text.slice(0, 400));
  }
  return kept.join('\n');
}

const NAME_SYSTEM = [
  'Give a short name (at most 12 Chinese characters, or 4 English words) for a request a person keeps making to an AI, in the language of the request.',
  'Reply with the name only.',
].join('\n');

async function nameFor(router: ProviderRouter, words: string): Promise<{ name: string; usage: number; provider: string; model: string } | null> {
  try {
    const r = await router.chat({ messages: [{ role: 'system', content: NAME_SYSTEM }, { role: 'user', content: words }] });
    const name = r.content.replace(/["“”「」『』*`#]/g, '').split('\n')[0]!.trim().slice(0, 40);
    return name ? { name, usage: (r.usage?.input ?? 0) + (r.usage?.output ?? 0), provider: r.provider, model: r.model ?? 'unknown' } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Additions to try
// ---------------------------------------------------------------------------

/** Uses of the current words since they were last changed, and which were asked again. */
function sinceChange(skill: Skill, uses: readonly SkillUseEntry[]): SkillUseEntry[] {
  const from = Date.parse(skill.updatedAt);
  return uses.filter((u) => u.arm === 'current' && u.at >= from);
}

/** Asked again often enough, nothing being tried, and allowed to be looked at. */
export function wantsAddition(skill: Skill, uses: readonly SkillUseEntry[]): boolean {
  if (skill.putAway || skill.challenger || skill.origin === 'shared' || skill.scope !== 'personal') return false;
  const recent = sinceChange(skill, uses).slice(-TRY_USES);
  return recent.filter((u) => u.askedAgain).length >= ASKED_AGAIN_FOR_ADDITION;
}

/** What the person said when they asked again, next to what they first asked. */
function askedAgainWords(uses: readonly SkillUseEntry[]): { first: string; again: string; messageId: string; projectId?: string }[] {
  const out: { first: string; again: string; messageId: string; projectId?: string }[] = [];
  uses.forEach((u, i) => {
    if (!u.askedAgain) return;
    const next = uses.slice(i + 1).find((x) => x.conversation === u.conversation);
    if (next) out.push({ first: u.words, again: next.words, messageId: next.messageId, ...(next.projectId ? { projectId: next.projectId } : {}) });
  });
  return out.slice(-4);
}

const ADD_SYSTEM = [
  'A person keeps a short skill: instructions they give an AI. Several times they used it and then asked again straight away, in other words.',
  'Suggest at most two short lines to ADD to the instructions so that, next time, they would not need to ask again. Use their own words where you can.',
  'Never change or repeat the existing lines. If nothing clear can be added, add nothing.',
  'Reply with only JSON: {"add": ["..."], "why": "one short line"}',
].join('\n');

export function patchPrint(added: string): string {
  return `add:${added.replace(/\s+/g, '').toLowerCase()}`;
}

export function parseAddition(content: string, current: string, tried: readonly string[]): { added: string; why: string } | null {
  try {
    const block = /```(?:json)?\s*([\s\S]*?)```/.exec(content)?.[1] ?? content;
    const parsed = JSON.parse(block.trim()) as { add?: unknown; why?: unknown };
    const lines = (Array.isArray(parsed.add) ? parsed.add : [])
      .filter((l): l is string => typeof l === 'string')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && l.length <= 200 && !current.includes(l))
      .slice(0, 2);
    if (lines.length === 0) return null;
    const added = lines.join('\n');
    if (tried.includes(patchPrint(added))) return null;
    return { added, why: typeof parsed.why === 'string' ? parsed.why.trim().slice(0, 200) : '' };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The plan, without a model: adopt, put away, decide additions, merge
// ---------------------------------------------------------------------------

export type SkillStep =
  | { readonly op: 'adopt'; readonly skillId: string }
  | { readonly op: 'put-away'; readonly skillId: string }
  | { readonly op: 'keep-addition'; readonly skillId: string }
  | { readonly op: 'drop-addition'; readonly skillId: string }
  | { readonly op: 'merge'; readonly keep: string; readonly into: string };

export function planSkillSteps(skills: readonly Skill[], use: SkillUseIndex, now: number): SkillStep[] {
  const steps: SkillStep[] = [];
  const live = skills.filter((s) => !s.putAway && s.scope === 'personal');
  for (const s of live) {
    const uses = use[s.id] ?? [];
    if (s.standing === 'trial') {
      const since = uses.filter((u) => u.at >= Date.parse(s.createdAt));
      if (since.length > 0 && askedAgainRate(since) < 0.5) steps.push({ op: 'adopt', skillId: s.id });
      else if (now - Date.parse(s.createdAt) > TRIAL_DAYS * DAY && (lastUsed(since) ?? 0) < now - TRIAL_DAYS * DAY) steps.push({ op: 'put-away', skillId: s.id });
    }
    const c = s.challenger;
    if (c && mayImproveByItself(s)) {
      if (c.fromVersion !== s.version) {
        steps.push({ op: 'drop-addition', skillId: s.id });
        continue;
      }
      const since = uses.filter((u) => u.at >= Date.parse(c.startedAt));
      const trying = since.filter((u) => u.arm === 'trying');
      const current = since.filter((u) => u.arm === 'current');
      if (trying.length >= TRY_USES && current.length >= TRY_USES) {
        const better = askedAgainRate(trying) + BETTER_BY <= askedAgainRate(current);
        steps.push({ op: better ? 'keep-addition' : 'drop-addition', skillId: s.id });
      }
    }
  }
  // Merge skills the tidy-up made that say much the same.
  const made = live.filter((s) => s.origin === 'tidied');
  const gone = new Set<string>();
  for (let i = 0; i < made.length; i++) {
    for (let j = i + 1; j < made.length; j++) {
      const a = made[i]!;
      const b = made[j]!;
      if (gone.has(a.id) || gone.has(b.id) || similarity(skillText(a), skillText(b)) < SIMILAR_SKILLS) continue;
      const ua = (use[a.id] ?? []).length;
      const ub = (use[b.id] ?? []).length;
      const [keep, into] = ua > ub || (ua === ub && a.createdAt <= b.createdAt) ? [a, b] : [b, a];
      steps.push({ op: 'merge', keep: keep.id, into: into.id });
      gone.add(into.id);
    }
  }
  return steps;
}

/** Hand-written skills that look like another: a note only, never merged. */
export function lookAlike(skill: Skill, others: readonly Skill[]): Skill | null {
  if (skill.putAway) return null;
  let best: Skill | null = null;
  let score = SIMILAR_SKILLS;
  for (const o of others) {
    if (o.id === skill.id || o.putAway) continue;
    const s = similarity(skillText(skill), skillText(o));
    if (s >= score) {
      best = o;
      score = s;
    }
  }
  return best;
}

export function isSeldomUsed(skill: Skill, uses: readonly SkillUseEntry[] | undefined, now: number): boolean {
  const last = lastUsed(uses) ?? Date.parse(skill.createdAt);
  return now - last > SELDOM_DAYS * DAY;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

function nextVersion(skill: Skill, by: Actor, stamp: string, change: Partial<Skill>): Skill {
  return {
    ...touchMeta(skill, by, stamp),
    ...change,
    version: skill.version + 1,
    history: [...(skill.history ?? []), versionOf(skill)].slice(-SKILL_HISTORY),
  };
}

function withoutTrying(skill: Skill, tried?: string): Skill {
  const { challenger: _c, ...rest } = skill;
  return { ...rest, ...(tried ? { triedPatches: [...(skill.triedPatches ?? []), tried].slice(-30) } : {}) } as Skill;
}

function applyStep(state: Map<string, Skill>, step: SkillStep, by: Actor, stamp: string): Skill[] {
  const get = (id: string) => state.get(id);
  switch (step.op) {
    case 'adopt': {
      const s = get(step.skillId);
      if (!s) return [];
      const { standing: _t, ...rest } = s;
      return [{ ...touchMeta(rest as Skill, by, stamp) }];
    }
    case 'put-away': {
      const s = get(step.skillId);
      return s ? [{ ...touchMeta(s, by, stamp), putAway: { at: stamp, reason: 'unused' } }] : [];
    }
    case 'keep-addition': {
      const s = get(step.skillId);
      if (!s?.challenger) return [];
      const c = s.challenger;
      return [{ ...withoutTrying(nextVersion(s, by, stamp, { instructions: c.instructions }), undefined), improved: { at: stamp, fromVersion: s.version } }];
    }
    case 'drop-addition': {
      const s = get(step.skillId);
      return s?.challenger ? [{ ...touchMeta(withoutTrying(s, s.challenger.fingerprint), by, stamp) }] : [];
    }
    case 'merge': {
      const keep = get(step.keep);
      const into = get(step.into);
      if (!keep || !into) return [];
      const have = readText(keep.instructions);
      const extra = readText(into.instructions)
        .split('\n')
        .filter((l) => l.trim() && !have.split('\n').some((h) => similarity(h, l) >= 0.85));
      const merged = extra.length > 0 ? nextVersion(keep, by, stamp, { instructions: plainText([have, ...extra].join('\n')), sources: [...keep.sources, ...into.sources].slice(0, 20) }) : touchMeta(keep, by, stamp);
      return [merged, { ...touchMeta(into, by, stamp), putAway: { at: stamp, reason: 'merged', into: keep.id } }];
    }
  }
}

export interface EvolveResult {
  readonly steps: number;
  readonly made: number;
  readonly additions: number;
  readonly tokens: number;
}

/**
 * One pass: settle what can be settled from use, then (with a model) make
 * at most one trial skill from this conversation and propose at most one
 * addition. Automatic passes run at most every half hour, only while the
 * tidy-up is on and within the day's budget.
 */
export async function evolveSkills(
  deps: BoardDeps & { readonly router: ProviderRouter | null },
  personal: EntityContainer,
  conversation: BoardState | null,
  options: { byHand?: boolean } = {},
): Promise<EvolveResult | null> {
  const me = deps.actor.userId;
  const at = Date.parse(nowOf(deps));
  if (!options.byHand) {
    if (!tidyOn(me) || tokensSpentToday(me, at) >= DAILY_TOKENS) return null;
    if (at - lastPass(me) < EVERY_MS) return null;
  }
  markPass(me, at);
  const use = readSkillUse(me);
  const state = await deps.repository.load(personal);
  const rules: Actor = { kind: 'ai', userId: me, provider: 'studykit', model: 'tidy-rules' };
  const stamp = nowOf(deps);
  const steps = planSkillSteps(state.skills, use, at);
  if (steps.length > 0) {
    await deps.repository.transact(personal, (tx) => {
      const byId = new Map(state.skills.map((s) => [s.id, tx.get('skill', s.id) ?? s]));
      for (const step of steps) {
        for (const s of applyStep(byId, step, rules, stamp)) {
          tx.save('skill', s);
          byId.set(s.id, s);
        }
      }
    });
  }
  let made = 0;
  let additions = 0;
  let tokens = 0;
  const router = deps.router;
  if (router) {
    // A trial skill from my repeated requests here.
    if (conversation) {
      const taken = new Set(state.skills.flatMap((s) => s.sources.map((x) => x.id)));
      const group = repeatedRequests(myRequests(conversation, me), taken)[0];
      if (group) {
        const words = wordsFrom(group);
        const exists = state.skills.some((s) => !s.putAway && similarity(skillText(s), words) >= SIMILAR_SKILLS);
        const named = exists ? null : await nameFor(router, words);
        if (named) {
          tokens += named.usage;
          const ai: Actor = { kind: 'ai', userId: me, provider: named.provider, model: named.model };
          const projectId = conversation.container.kind === 'personal' ? undefined : conversation.container.id;
          await deps.repository.transact(personal, (tx) => {
            const meta = newEntityMeta({ id: newId(deps, 'skill'), container: personal, actor: ai, now: stamp });
            const skill: Skill = {
              ...meta,
              name: named.name,
              summary: words.split('\n')[0]!.slice(0, 120),
              instructions: plainText(words),
              params: [],
              origin: 'tidied',
              scope: 'personal',
              version: 1,
              sharedFrom: null,
              sources: group.map((r): SourceLink => ({ type: 'message', id: r.id, ...(projectId ? { projectId } : {}) })),
              standing: 'trial',
            };
            tx.save('skill', skill);
          });
          made += 1;
        }
      }
    }
    // An addition to try, for the skill most often asked again.
    const fresh = await deps.repository.load(personal);
    const target = fresh.skills.find((s) => wantsAddition(s, use[s.id] ?? []));
    if (target) {
      const pairs = askedAgainWords(use[target.id] ?? []);
      const current = readText(target.instructions);
      try {
        const r = await router.chat({
          messages: [
            { role: 'system', content: ADD_SYSTEM },
            { role: 'user', content: `Instructions:\n${current}\n\nAsked, then asked again:\n${pairs.map((p) => `- "${p.first}" → "${p.again}"`).join('\n')}` },
          ],
        });
        tokens += (r.usage?.input ?? 0) + (r.usage?.output ?? 0);
        const addition = parseAddition(r.content, current, target.triedPatches ?? []);
        if (addition) {
          const ai: Actor = { kind: 'ai', userId: me, provider: r.provider, model: r.model ?? 'unknown' };
          const challenger: SkillChallenger = {
            instructions: plainText(`${current}\n${addition.added}`),
            added: addition.added,
            why: addition.why,
            sources: pairs.map((p): SourceLink => ({ type: 'message', id: p.messageId, ...(p.projectId ? { projectId: p.projectId } : {}) })),
            startedAt: stamp,
            fromVersion: target.version,
            fingerprint: patchPrint(addition.added),
          };
          await deps.repository.transact(personal, (tx) => {
            const latest = tx.get('skill', target.id);
            if (latest && latest.version === target.version) tx.save('skill', { ...touchMeta(latest, ai, stamp), challenger });
          });
          additions += 1;
        }
      } catch {
        // Try again on a later pass.
      }
    }
  }
  if (tokens > 0) addTokensSpent(me, at, tokens);
  return { steps: steps.length, made, additions, tokens };
}

// ---------------------------------------------------------------------------
// What a person does on the skills page
// ---------------------------------------------------------------------------

async function change(deps: BoardDeps, container: EntityContainer, skillId: string, fn: (s: Skill, stamp: string) => Skill | null): Promise<Skill | null> {
  if (deps.actor.kind !== 'user') throw new Error('Only a person does this.');
  return deps.repository.transact(container, (tx) => {
    const s = tx.get('skill', skillId);
    if (!s) return null;
    const next = fn(s, nowOf(deps));
    if (next) tx.save('skill', next);
    return next;
  });
}

/** Put an earlier version's words back, as a new version (nothing is lost). */
export function restoreSkillVersion(deps: BoardDeps, container: EntityContainer, skillId: string, version: number): Promise<Skill | null> {
  return change(deps, container, skillId, (s, stamp) => {
    const v = (s.history ?? []).find((h) => h.version === version);
    if (!v) return null;
    const { improved: _i, ...rest } = withoutTrying(s);
    return nextVersion(rest as Skill, deps.actor, stamp, { name: v.name, summary: v.summary, instructions: v.instructions });
  });
}

/** Take the addition into the words now. */
export function acceptAddition(deps: BoardDeps, container: EntityContainer, skillId: string): Promise<Skill | null> {
  return change(deps, container, skillId, (s, stamp) => (s.challenger ? withoutTrying(nextVersion(s, deps.actor, stamp, { instructions: s.challenger.instructions })) : null));
}

/** No to the addition: dropped, and not proposed again. */
export function dropAddition(deps: BoardDeps, container: EntityContainer, skillId: string): Promise<Skill | null> {
  return change(deps, container, skillId, (s, stamp) => (s.challenger ? touchMeta(withoutTrying(s, s.challenger.fingerprint), deps.actor, stamp) : null));
}

export function setAutoImprove(deps: BoardDeps, container: EntityContainer, skillId: string, on: boolean): Promise<Skill | null> {
  return change(deps, container, skillId, (s, stamp) => ({ ...touchMeta(s, deps.actor, stamp), autoImprove: on }));
}

/** A trial skill kept by the person. */
export function keepTrial(deps: BoardDeps, container: EntityContainer, skillId: string): Promise<Skill | null> {
  return change(deps, container, skillId, (s, stamp) => {
    const { standing: _t, ...rest } = s;
    return touchMeta(rest as Skill, deps.actor, stamp);
  });
}

export function putSkillAway(deps: BoardDeps, container: EntityContainer, skillId: string): Promise<Skill | null> {
  return change(deps, container, skillId, (s, stamp) => ({ ...touchMeta(s, deps.actor, stamp), putAway: { at: stamp, reason: 'unused' } }));
}

export function putSkillBack(deps: BoardDeps, container: EntityContainer, skillId: string): Promise<Skill | null> {
  return change(deps, container, skillId, (s, stamp) => {
    const { putAway: _p, ...rest } = s;
    return touchMeta(rest as Skill, deps.actor, stamp);
  });
}

// ---------------------------------------------------------------------------
// When the last automatic pass ran, on this device
// ---------------------------------------------------------------------------

const PASS = 'studykit.skillEvolution.lastPass.v1:';

function lastPass(userId: string): number {
  try {
    return Number(localStorage.getItem(PASS + userId) ?? 0) || 0;
  } catch {
    return 0;
  }
}

function markPass(userId: string, at: number): void {
  try {
    localStorage.setItem(PASS + userId, String(at));
  } catch {
    // Private mode.
  }
}
