/**
 * v0.6 W3 (ADR-005 §6): sync of shared records between a project's
 * members, by registry type.
 *
 * Out: every committed local write of a synced type (the board
 * repository's recorder, the research repository's recording wrapper)
 * becomes an `entity-saved` / `entity-removed` op in the outbox, if the
 * project is shared and the record is not private. The op carries the
 * last server revision this device saw (`baseVersion`), which the server
 * needs to tell an edit made from an old version (`locked-text`).
 *
 * In: ops pulled from the server are applied in server order. A record
 * is only changed by an op newer than the revision this device already
 * has, so an op that arrives after this device's own later write never
 * undoes it. Remote writes are applied with `origin: 'remote'` (board)
 * or `transactAsIs` (research): not stamped with the local user and not
 * sent back.
 *
 * Starting over (no cursor): the device loads the current state from
 * `/entities` instead of replaying history, then sends records it wrote
 * that the server has never seen (a project shared after the fact).
 *
 * Kept aside: a text save made from an old version comes back as a
 * conflict with the version that stays. The device shows that version
 * and keeps its own text: a board card as a new card next to it; a
 * paragraph in `keptAside`, until the writer chooses (W4). Nothing is lost.
 */

import { roleCan, syncRule, type SyncRule } from './registry';
import { BoardWriteError, type BoardRepository, type RecordedWrite, type WriteRecorder } from '../../repositories/board';
import type { ResearchRepository } from '../research/researchRepository';
import { transactAsIs, type ResearchSyncType, type ResearchWrite } from './researchRecording';
import { keptAside as defaultKeptAside, type KeptAsideStore } from './keptAside';
import {
  assertOutputInvariants,
  assertOutputSectionInvariants,
  assertOutputStatementInvariants,
  assertStatementSupportInvariants,
  type ResearchRepositoryTransaction,
} from '../research/researchRepository';
import { isStatementCitation } from '../../domain/citation';
import { checkBoardEntity, isBoardEntityType, itemIdFor, type BoardEntities, type BoardEntityType, type BoardItem, type FreeCard } from '../../domain/board';
import { freeRef } from '../../domain/canvas';
import { isEntityContainer, newEntityMeta, userActor, type Actor, type EntityContainer, type EntityMeta } from '../../domain/entityMeta';
import { isClaim, isClaimEvidenceLink, isEvidence, isWork, type Work } from '../../domain/research';
import type { EntitySnapshot } from '../../lib/collab-api';
import { projectContainer } from '../../domain/workspace';

export type EntityOpKind = 'entity-saved' | 'entity-removed';

export type EntityPayload =
  | { readonly type: string; readonly entity: { readonly id: string } & Record<string, unknown> }
  | { readonly type: string; readonly id: string };

export interface EntityOp {
  readonly projectId: string;
  readonly kind: EntityOpKind;
  readonly payload: EntityPayload;
  readonly baseVersion?: number;
}

/** An op from the server, as pulled. */
export interface RemoteEntityOp {
  readonly kind: string;
  readonly payload: string | null;
  readonly seq: number;
  readonly actorUserId?: string | null;
}

export interface PushedEntityOp {
  readonly id: string;
  readonly kind: string;
  readonly payload: string;
}

export interface PushOutcome {
  readonly revs?: readonly { readonly id: string; readonly type: string; readonly entityId: string; readonly seq: number }[];
  readonly conflicts?: readonly { readonly id: string; readonly type: string; readonly entityId: string; readonly current: unknown; readonly rev: number; readonly lastActorUserId?: string | null }[];
}

export interface EntityTargets {
  readonly board: BoardRepository | null;
  readonly research: ResearchRepository | null;
}

export { ENTITY_OP_KINDS } from './writeHub';

const RESEARCH_TYPES: readonly ResearchSyncType[] = [
  'research/claim',
  'research/evidence',
  'research/link',
  'research/work',
  'research/output',
  'research/output_section',
  'research/output_statement',
  'research/statement_support',
  'research/statement_citation',
];

/** Writing records: checked as the repository would, then written; removed by id. */
const WRITING: Partial<
  Record<
    ResearchSyncType,
    {
      readonly check: (e: unknown) => boolean;
      readonly put: (tx: ResearchRepositoryTransaction, e: never) => void;
      readonly remove: (tx: ResearchRepositoryTransaction, id: string) => void;
    }
  >
> = {
  'research/output': { check: passes(assertOutputInvariants), put: (tx, e) => tx.putOutput(e), remove: (tx, id) => tx.deleteOutput(id) },
  'research/output_section': { check: passes(assertOutputSectionInvariants), put: (tx, e) => tx.putOutputSection(e), remove: (tx, id) => tx.deleteOutputSection(id) },
  'research/output_statement': { check: passes(assertOutputStatementInvariants), put: (tx, e) => tx.putOutputStatement(e), remove: (tx, id) => tx.deleteOutputStatement(id) },
  'research/statement_support': { check: passes(assertStatementSupportInvariants), put: (tx, e) => tx.putStatementSupport(e), remove: (tx, id) => tx.deleteStatementSupport(id) },
  'research/statement_citation': { check: isStatementCitation, put: (tx, e) => tx.putStatementCitation(e), remove: (tx, id) => tx.deleteStatementCitation(id) },
};

function passes(assert: (e: never) => void): (e: unknown) => boolean {
  return (e) => {
    try {
      assert(e as never);
      return true;
    } catch {
      return false;
    }
  };
}
/** Seeding order: what others point at first. */
const BOARD_SEED_ORDER: readonly BoardEntityType[] = ['conversation', 'message', 'mark', 'draft_outcome', 'verdict', 'decision', 'skill', 'memory', 'tidy_run', 'course_setting', 'free_card', 'item', 'group', 'link', 'snapshot'];
const MAX_DEFERRED = 500;


function mayWriteAtAll(role: string, rule: SyncRule): boolean {
  return Object.values(rule.write).some((cap) => cap !== undefined && roleCan(role, cap));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type BoardStep =
  | { readonly op: 'save'; readonly type: BoardEntityType; readonly entity: BoardEntities[BoardEntityType]; readonly seq: number; readonly key: string }
  | { readonly op: 'remove'; readonly type: BoardEntityType; readonly id: string; readonly actor: Actor; readonly seq: number; readonly key: string };

export class EntitySync {
  private readonly roles = new Map<string, string>();
  private readonly revs = new Map<string, number>();
  /** `type|id` → projects a research record was seen in (removals carry no project). */
  private readonly homes = new Map<string, Set<string>>();
  private readonly deferred = new Map<string, BoardStep[]>();
  private readonly seeded = new Set<string>();
  private sink: ((op: EntityOp) => void) | null = null;
  /** Writes made before the roles were first loaded: sent once they are. */
  private rolesLoaded = false;
  private early: (() => void)[] = [];
  private targets: EntityTargets = { board: null, research: null };
  private localUserId: string | null = null;

  constructor(private readonly kept: KeptAsideStore = defaultKeptAside) {}

  /** The board repository's recorder: build the repository with it. */
  readonly boardRecorder: WriteRecorder = { recordWrite: (w) => this.recordBoardWrite(w) };

  /** Start sending: `sink` puts ops in the outbox. Returns a function that stops. */
  connect(sink: (op: EntityOp) => void, localUserId: string): () => void {
    this.sink = sink;
    this.localUserId = localUserId;
    return () => {
      if (this.sink === sink) this.sink = null;
    };
  }

  setTargets(targets: Partial<EntityTargets>): void {
    this.targets = { ...this.targets, ...targets };
  }

  /** The caller's role in a shared project; `null` when it is not shared (or no longer). */
  setRole(projectId: string, role: string | null): void {
    if (role) this.roles.set(projectId, role);
    else this.roles.delete(projectId);
  }

  /** Every shared project and the caller's role, as the server lists them. */
  setRoles(roles: readonly { readonly projectId: string; readonly role: string }[]): void {
    for (const r of roles) this.roles.set(r.projectId, r.role);
    if (!this.rolesLoaded) {
      this.rolesLoaded = true;
      for (const send of this.early.splice(0)) send();
    }
  }

  /** Until the roles are known, whether a write is for a shared project is not either. */
  private whenRolesKnown(send: () => void): void {
    if (this.rolesLoaded) send();
    else if (this.early.length < 2000) this.early.push(send);
  }

  role(projectId: string): string | null {
    return this.roles.get(projectId) ?? null;
  }

  isShared(projectId: string): boolean {
    return this.roles.has(projectId);
  }

  rev(projectId: string, type: string, id: string): number | undefined {
    return this.revs.get(`${projectId}|${type}|${id}`);
  }

  private noteRev(projectId: string, type: string, id: string, seq: number): void {
    const key = `${projectId}|${type}|${id}`;
    if ((this.revs.get(key) ?? 0) < seq) this.revs.set(key, seq);
  }

  private noteHome(type: string, id: string, projectId: string): void {
    const key = `${type}|${id}`;
    let set = this.homes.get(key);
    if (!set) {
      set = new Set();
      this.homes.set(key, set);
    }
    set.add(projectId);
  }

  // -------------------------------------------------------------------------
  // Out
  // -------------------------------------------------------------------------

  /** The op a board write becomes, or null when it does not sync. */
  planBoardWrite(w: RecordedWrite): EntityOp | null {
    const c = w.container;
    if (c.kind !== 'project' && c.kind !== 'course') return null;
    const role = this.roles.get(c.id);
    if (!role) return null;
    const type = `board/${w.type}`;
    const rule = syncRule(type);
    if (!rule || !mayWriteAtAll(role, rule)) return null;
    const baseVersion = this.rev(c.id, type, w.id);
    const extra = baseVersion !== undefined ? { baseVersion } : {};
    if (w.op === 'save') {
      if ((w.entity as EntityMeta).visibility === 'private') return null;
      return { projectId: c.id, kind: 'entity-saved', payload: { type, entity: w.entity as unknown as { id: string } & Record<string, unknown> }, ...extra };
    }
    return { projectId: c.id, kind: 'entity-removed', payload: { type, id: w.id }, ...extra };
  }

  recordBoardWrite(w: RecordedWrite): void {
    if (w.origin === 'remote' || !this.sink) return;
    this.whenRolesKnown(() => {
      const op = this.planBoardWrite(w);
      if (op) this.sink?.(op);
    });
  }

  /** The ops a research write becomes (a source may be in several shared projects). */
  planResearchWrite(w: ResearchWrite): EntityOp[] {
    const rule = syncRule(w.type);
    if (!rule) return [];
    let projects: string[];
    if (w.op === 'save') {
      if (w.entity.visibility === 'private') return [];
      if (w.type === 'research/work') projects = Array.isArray(w.entity.projectIds) ? (w.entity.projectIds as string[]) : [];
      else projects = typeof w.entity.projectId === 'string' ? [w.entity.projectId] : [];
    } else {
      // A removal names no project: where it was seen, else every shared one
      // (the server ignores a removal of something it does not have).
      projects = [...(this.homes.get(`${w.type}|${w.id}`) ?? this.roles.keys())];
    }
    const ops: EntityOp[] = [];
    for (const projectId of projects) {
      const role = this.roles.get(projectId);
      if (!role || !mayWriteAtAll(role, rule)) continue;
      const id = w.op === 'save' ? w.entity.id : w.id;
      const baseVersion = this.rev(projectId, w.type, id);
      const extra = baseVersion !== undefined ? { baseVersion } : {};
      if (w.op === 'save') {
        this.noteHome(w.type, id, projectId);
        ops.push({ projectId, kind: 'entity-saved', payload: { type: w.type, entity: w.entity }, ...extra });
      } else {
        ops.push({ projectId, kind: 'entity-removed', payload: { type: w.type, id }, ...extra });
      }
    }
    return ops;
  }

  recordResearchWrites(writes: readonly ResearchWrite[]): void {
    if (!this.sink) return;
    this.whenRolesKnown(() => {
      for (const w of writes) for (const op of this.planResearchWrite(w)) this.sink?.(op);
    });
  }

  // -------------------------------------------------------------------------
  // In
  // -------------------------------------------------------------------------

  /**
   * Apply pulled ops (server order) for one project. Returns how many
   * changed something here.
   */
  async applyRemote(projectId: string, ops: readonly RemoteEntityOp[]): Promise<number> {
    const boardSteps: BoardStep[] = [...(this.deferred.get(projectId) ?? [])];
    this.deferred.delete(projectId);
    const research: { op: 'save' | 'remove'; type: ResearchSyncType; entity?: Record<string, unknown>; id: string; seq: number }[] = [];
    let container: EntityContainer | null = null;

    for (const op of ops) {
      if (op.kind !== 'entity-saved' && op.kind !== 'entity-removed') continue; // a kept-aside save changes nothing
      let parsed: unknown;
      try {
        parsed = op.payload === null ? null : JSON.parse(op.payload);
      } catch {
        continue;
      }
      if (!isRecord(parsed) || typeof parsed.type !== 'string') continue;
      const type = parsed.type;
      const id = op.kind === 'entity-saved' ? (isRecord(parsed.entity) ? parsed.entity.id : undefined) : parsed.id;
      if (typeof id !== 'string') continue;
      const key = `${projectId}|${type}|${id}`;
      if ((this.revs.get(key) ?? 0) >= op.seq) continue; // this device already has something newer
      if (type.startsWith('board/')) {
        const t = type.slice('board/'.length);
        if (!isBoardEntityType(t) || t === 'board') continue;
        if (op.kind === 'entity-saved') {
          const entity = parsed.entity as BoardEntities[BoardEntityType];
          const c = (entity as EntityMeta).container;
          if (!isEntityContainer(c) || c.id !== projectId || (c.kind !== 'project' && c.kind !== 'course')) continue;
          if (checkBoardEntity(t, entity).length > 0) continue;
          container ??= c;
          boardSteps.push({ op: 'save', type: t, entity, seq: op.seq, key });
        } else {
          boardSteps.push({ op: 'remove', type: t, id, actor: userActor(op.actorUserId ?? 'unknown'), seq: op.seq, key });
        }
      } else if ((RESEARCH_TYPES as readonly string[]).includes(type)) {
        research.push({ op: op.kind === 'entity-saved' ? 'save' : 'remove', type: type as ResearchSyncType, ...(op.kind === 'entity-saved' ? { entity: parsed.entity as Record<string, unknown> } : {}), id, seq: op.seq });
      }
    }

    let changed = 0;
    if (boardSteps.length > 0 && this.targets.board) {
      changed += await this.applyBoard(projectId, container ?? projectContainer(null, projectId), boardSteps);
    }
    if (research.length > 0 && this.targets.research) {
      changed += await this.applyResearch(projectId, research);
    }
    return changed;
  }

  private async applyBoard(projectId: string, container: EntityContainer, steps: BoardStep[]): Promise<number> {
    const board = this.targets.board!;
    const run = (batch: readonly BoardStep[]) =>
      board.transact(
        container,
        (tx) => {
          for (const s of batch) {
            // The deferred list may hold an op since overtaken by a newer one.
            const have = this.revs.get(s.key) ?? 0;
            if (have >= s.seq) continue;
            if (s.op === 'save') tx.save(s.type, s.entity);
            else tx.remove(s.type, s.id, s.actor);
          }
        },
        { origin: 'remote' },
      );
    const done = (batch: readonly BoardStep[]) => {
      for (const s of batch) {
        const [, type, id] = s.key.split('|');
        this.noteRev(projectId, type!, id!, s.seq);
      }
    };
    try {
      await run(steps);
      done(steps);
      return steps.length;
    } catch (error) {
      if (!(error instanceof BoardWriteError)) throw error;
    }
    // One at a time; what still fails may need a later op (a card's place on
    // the board): try those together once more, else keep them for next time.
    const failed: BoardStep[] = [];
    let applied = 0;
    for (const s of steps) {
      try {
        await run([s]);
        done([s]);
        applied += 1;
      } catch (error) {
        if (!(error instanceof BoardWriteError)) throw error;
        failed.push(s);
      }
    }
    if (failed.length > 0) {
      try {
        await run(failed);
        done(failed);
        applied += failed.length;
      } catch (error) {
        if (!(error instanceof BoardWriteError)) throw error;
        this.deferred.set(projectId, failed.slice(-MAX_DEFERRED));
      }
    }
    return applied;
  }

  private async applyResearch(projectId: string, steps: readonly { op: 'save' | 'remove'; type: ResearchSyncType; entity?: Record<string, unknown>; id: string; seq: number }[]): Promise<number> {
    const research = this.targets.research!;
    // A source is shared between projects: read what is here first.
    const works = new Map<string, Work | null>();
    for (const s of steps) if (s.type === 'research/work' && !works.has(s.id)) works.set(s.id, await research.getWork(s.id));
    let applied = 0;
    await transactAsIs(research, (tx) => {
      for (const s of steps) {
        if (s.op === 'save') {
          const e = s.entity;
          switch (s.type) {
            case 'research/claim':
              if (!isClaim(e) || e.projectId !== projectId) continue;
              tx.putClaim(e);
              break;
            case 'research/evidence':
              if (!isEvidence(e) || e.projectId !== projectId) continue;
              tx.putEvidence(e);
              break;
            case 'research/link':
              if (!isClaimEvidenceLink(e) || e.projectId !== projectId) continue;
              tx.putLink(e);
              break;
            case 'research/work': {
              if (!isWork(e) || !e.projectIds.includes(projectId)) continue;
              // Only the projects this device knows: this one, and its own.
              const here = works.get(e.id);
              const projectIds = [...new Set([...(here?.projectIds ?? []), projectId])];
              const next = { ...e, projectIds };
              tx.putWork(next);
              works.set(e.id, next);
              break;
            }
            default: {
              const w = WRITING[s.type];
              if (!w || !w.check(e) || (e as { projectId?: unknown }).projectId !== projectId) continue;
              w.put(tx, e as never);
            }
          }
          this.noteHome(s.type, s.id, projectId);
        } else {
          switch (s.type) {
            case 'research/claim':
              tx.deleteClaim(s.id);
              break;
            case 'research/evidence':
              tx.deleteEvidence(s.id);
              break;
            case 'research/link':
              tx.deleteLink(s.id);
              break;
            case 'research/work': {
              // Removed from this project; still kept for the others it is in here.
              const here = works.get(s.id);
              if (!here) continue;
              const projectIds = here.projectIds.filter((p) => p !== projectId);
              if (projectIds.length === 0) tx.deleteWork(s.id);
              else tx.putWork({ ...here, projectIds });
              works.set(s.id, projectIds.length === 0 ? null : { ...here, projectIds });
              break;
            }
            default:
              WRITING[s.type]?.remove(tx, s.id);
          }
        }
        this.noteRev(projectId, s.type, s.id, s.seq);
        applied += 1;
      }
    });
    return applied;
  }

  // -------------------------------------------------------------------------
  // After a push
  // -------------------------------------------------------------------------

  /** Record the server's revisions; show the version that stayed for each kept-aside save. */
  async onPushed(projectId: string, sent: readonly PushedEntityOp[], outcome: PushOutcome): Promise<void> {
    for (const r of outcome.revs ?? []) this.noteRev(projectId, r.type, r.entityId, r.seq);
    for (const c of outcome.conflicts ?? []) {
      this.noteRev(projectId, c.type, c.entityId, c.rev);
      if (c.type === 'research/output_statement') {
        await this.keepParagraphAside(projectId, sent, c);
        continue;
      }
      if (c.type !== 'board/free_card' || !this.targets.board || !isRecord(c.current)) continue;
      const mine = sent.find((s) => s.id === c.id);
      let myCard: FreeCard | null = null;
      try {
        const p = mine ? (JSON.parse(mine.payload) as { entity?: FreeCard }) : null;
        myCard = p?.entity ?? null;
      } catch {
        myCard = null;
      }
      const current = c.current as unknown as FreeCard;
      if (checkBoardEntity('free_card', current).length > 0) continue;
      const container = current.container;
      const actor = userActor(this.localUserId ?? myCard?.updatedBy.userId ?? 'local');
      // Show the version that stays...
      await this.targets.board.transact(container, (tx) => tx.save('free_card', current), { origin: 'remote' });
      if (!myCard) continue;
      // ...and keep this device's text as a card of its own beside it.
      await this.targets.board.transact(container, (tx) => {
        const at = new Date().toISOString();
        const copyId = `fc_kept_${c.id.replace(/[^A-Za-z0-9_-]/g, '')}`;
        if (tx.get('free_card', copyId)) return;
        const original = tx.get('item', itemIdFor(container, freeRef(current.id)));
        const card: FreeCard = {
          ...newEntityMeta({ id: copyId, container, actor, now: at }),
          text: myCard!.text,
          hintRole: myCard!.hintRole,
          ...(myCard!.fromMessages ? { fromMessages: myCard!.fromMessages } : {}),
        };
        const ref = freeRef(copyId);
        const item: BoardItem = {
          ...newEntityMeta({ id: itemIdFor(container, ref), container, actor, now: at }),
          ref,
          x: (original?.x ?? 0) + 32,
          y: (original?.y ?? 0) + 32,
          w: original?.w ?? 240,
          h: original?.h ?? 120,
          z: tx.list('item').reduce((m, i) => Math.max(m, i.z), 0) + 1,
          collapsed: false,
          excerptsDocked: true,
        };
        tx.save('free_card', card);
        tx.save('item', item);
      });
    }
  }

  /**
   * A paragraph changed meanwhile by someone else: show their version,
   * keep this device's text aside for the writer to choose (plan §7.6).
   */
  private async keepParagraphAside(
    projectId: string,
    sent: readonly PushedEntityOp[],
    c: NonNullable<PushOutcome['conflicts']>[number],
  ): Promise<void> {
    const research = this.targets.research;
    const theirs = c.current;
    if (!isRecord(theirs) || !WRITING['research/output_statement']!.check(theirs) || theirs.projectId !== projectId) return;
    if (research) await transactAsIs(research, (tx) => tx.putOutputStatement(theirs as never));
    const op = sent.find((s) => s.id === c.id);
    let mine: Record<string, unknown> | null = null;
    try {
      const parsed = op ? (JSON.parse(op.payload) as { entity?: unknown }) : null;
      mine = isRecord(parsed?.entity) ? parsed.entity : null;
    } catch {
      mine = null;
    }
    // The same words: nothing to choose.
    if (!mine || mine.body === theirs.body) return;
    this.kept.add({
      id: c.id,
      projectId,
      type: c.type,
      entityId: c.entityId,
      mine,
      theirs,
      theirsBy: c.lastActorUserId ?? (typeof theirs.updatedBy === 'string' ? theirs.updatedBy : null),
      rev: c.rev,
      at: new Date().toISOString(),
    });
  }

  // -------------------------------------------------------------------------
  // Starting over
  // -------------------------------------------------------------------------

  /**
   * Load the server's current state. Returns the seq it is correct at:
   * pulled entity ops at or below it are already in.
   */
  async bootstrap(projectId: string, snapshot: EntitySnapshot): Promise<number> {
    const ops: RemoteEntityOp[] = [
      ...snapshot.entities.map((e) => ({ kind: 'entity-saved', payload: `{"type":${JSON.stringify(e.type)},"entity":${e.payload}}`, seq: e.rev })),
      ...snapshot.removed.map((r) => ({ kind: 'entity-removed', payload: JSON.stringify({ type: r.type, id: r.id }), seq: r.rev })),
    ].sort((a, b) => a.seq - b.seq);
    // Removed records count as seen, so they are never sent back.
    await this.applyRemote(projectId, ops);
    for (const r of snapshot.removed) this.noteRev(projectId, r.type, r.id, r.rev);
    return snapshot.head.seq;
  }

  /**
   * Send records this user wrote in the project that the server has never
   * seen (written before the project was shared, or before W3). Once per
   * project per session. Records by others are left alone: only their
   * author may introduce them.
   */
  async seed(projectId: string): Promise<number> {
    const role = this.roles.get(projectId);
    const me = this.localUserId;
    if (!role || !me || !this.sink || this.seeded.has(projectId)) return 0;
    this.seeded.add(projectId);
    let sent = 0;
    const send = (type: string, entity: Record<string, unknown> & { id: string }) => {
      const rule = syncRule(type);
      if (!rule || !roleCan(role, rule.write.create)) return;
      if (this.rev(projectId, type, entity.id) !== undefined) return;
      this.sink!({ projectId, kind: 'entity-saved', payload: { type, entity } });
      sent += 1;
    };

    const board = this.targets.board;
    if (board) {
      const state = await board.load(projectContainer(null, projectId));
      const byType: Record<string, readonly EntityMeta[]> = {
        conversation: state.conversation ? [state.conversation] : [],
        message: state.messages,
        mark: state.marks,
        draft_outcome: state.draftOutcomes,
        verdict: state.verdicts,
        decision: state.decisions,
        skill: state.skills,
        memory: state.memories,
        tidy_run: state.tidyRuns,
        course_setting: state.courseSetting ? [state.courseSetting] : [],
        free_card: state.freeCards,
        item: state.items,
        group: state.groups,
        link: state.links,
        snapshot: state.snapshots,
      };
      for (const t of BOARD_SEED_ORDER) {
        for (const e of byType[t] ?? []) {
          if (e.visibility === 'private' || e.createdBy.userId !== me) continue;
          const entity = e.updatedBy.userId === me ? e : { ...e, updatedBy: userActor(me) };
          send(`board/${t}`, entity as unknown as Record<string, unknown> & { id: string });
        }
      }
    }

    const research = this.targets.research;
    if (research) {
      const lists: [ResearchSyncType, readonly (Record<string, unknown> & { id: string })[]][] = [
        ['research/work', (await research.listWorks({ projectId })) as never],
        ['research/evidence', (await research.listEvidence({ projectId })) as never],
        ['research/claim', (await research.listClaims({ projectId })) as never],
        ['research/link', (await research.listLinks({ projectId })) as never],
      ];
      // Writing, parents first (W4).
      const outputs = await research.listOutputs({ projectId });
      const sections = (await Promise.all(outputs.map((o) => research.listOutputSections({ outputId: o.id })))).flat();
      lists.push(
        ['research/output', outputs as never],
        ['research/output_section', sections as never],
        ['research/output_statement', (await research.listOutputStatements({ projectId })) as never],
        ['research/statement_support', (await research.listStatementSupports({ projectId })) as never],
        ['research/statement_citation', (await research.listStatementCitations({ projectId })) as never],
      );
      for (const [type, rows] of lists) {
        for (const e of rows) {
          if (e.visibility === 'private') continue;
          if (e.createdBy !== undefined && e.createdBy !== me) continue;
          this.noteHome(type, e.id, projectId);
          send(type, e.updatedBy === me ? e : { ...e, updatedBy: me });
        }
      }
    }
    return sent;
  }
}

/** One per app: the board and research repositories report to it. */
export const entitySync = new EntitySync();
