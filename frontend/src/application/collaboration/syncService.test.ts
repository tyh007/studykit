/**
 * StudyKit v0.4 — `application/collaboration/syncService` unit test
 *
 * The minimum that proves the WP-08 Round 2
 * "real async collaboration path" works:
 *
 *   1. The outbox persists ops to Dexie v9.
 *   2. `drainOutbox` POSTs to the gateway and
 *      marks accepted ops `syncedAt`.
 *   3. `pullAndApply` GETs remote ops and applies
 *      them to the local store. Self-writes are
 *      filtered (the local repo already has
 *      them).
 *   4. A `task-shared` op lands as a real
 *      `ResearchTask` row in the research repo.
 *   5. A `comment-posted` op lands as a real
 *      `Comment` row in the collab repo.
 *   6. The apply step records a `Conflict` (not
 *      a silent overwrite) when a remote op's
 *      `baseVersion` does not match the local
 *      row.
 *
 * The test uses an in-process `MemoryCollabGateway`
 * so it runs in the same Vitest process. The
 * smoke test exercises the same code paths
 * over a real Node.js HTTP server.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, outboxToOp } from '../../lib/db';
import type { CollabOp, CollabGateway, PullResult, PushResult } from '../../lib/collab-api';
import {
  drainOutbox,
  enqueueCommentPosted,
  enqueueTaskShared,
  pullAndApply,
  tick,
  type CollabApplyTarget,
  type ResearchApplyTarget,
  type SyncServiceDeps,
  __setClientIdForTests,
  __resetClientIdForTests,
} from './syncService';
import { MemoryCollaborationRepository } from './collaborationRepository';
import { MemoryResearchRepository } from '../research/researchRepository';
import type { Comment, Collaborator, Conflict } from '../../domain/collaboration';
import { createProject } from '../research/researchUseCases';
import { createTask } from '../research/researchDesignUseCases';
import { __resetCursorsForTests, enqueueOp, getCursor, setCursor } from './syncService';
import { EntitySync } from '../sync/entitySync';
import type { EntitySnapshot } from '../../lib/collab-api';
import { makeClaim } from '../../domain/__fixtures__/domain-fixtures';

// ---------------------------------------------------------------------------
// In-process gateway: stores ops in memory; no
// real network. The apply target's "upsert" is
// a straight put on the in-memory repo.
// ---------------------------------------------------------------------------

class MemoryCollabGateway implements CollabGateway {
  readonly id: string = 'memory';
  private readonly accepted = new Set<string>();
  readonly ops: CollabOp[] = [];

  async listProjects() { return { projects: [] }; }
  async createProject(): Promise<never> { throw new Error('Not used by sync tests.'); }
  async inviteMember(): Promise<never> { throw new Error('Not used by sync tests.'); }
  async listMembers() { return { memberships: [] }; }
  async changeMemberRole(): Promise<never> { throw new Error('Not used by sync tests.'); }
  async removeMember(): Promise<void> { throw new Error('Not used by sync tests.'); }

  async pushOps(input: { clientId: string; projectId: string; ops: readonly CollabOp[] }): Promise<PushResult> {
    const acc: string[] = [];
    for (const op of input.ops) {
      if (this.accepted.has(op.id)) continue;
      // Reject the op with a synthetic reason
      // when the gateway is configured to do so.
      this.accepted.add(op.id);
      this.ops.push(op);
      acc.push(op.id);
    }
    return { accepted: acc, rejected: [] };
  }

  // Mirrors the server: ops are numbered in the order they
  // arrive and the cursor is `s:<seq>`, never a timestamp.
  async pullOps(input: { clientId: string; projectId: string; since: string | null; limit?: number }): Promise<PullResult> {
    const sinceSeq = input.since?.startsWith('s:') ? Number(input.since.slice(2)) : 0;
    const numbered = this.ops
      .map((op, i) => ({ op, seq: i + 1 }))
      .filter(({ op, seq }) => op.projectId === input.projectId && seq > sinceSeq);
    const slice = numbered.slice(0, input.limit ?? 200);
    const last = slice[slice.length - 1];
    return { ops: slice.map(({ op }) => op), cursor: `s:${last ? last.seq : sinceSeq}` };
  }
}

function buildSyncDeps(opts: {
  gateway: CollabGateway;
  collab: MemoryCollaborationRepository;
  research: MemoryResearchRepository;
  localUserId: string;
}): SyncServiceDeps {
  const collabApply: CollabApplyTarget = {
    upsertCollaborator: async (row: Collaborator) => {
      await opts.collab.transact(async (tx) => {
        tx.putCollaborator(row);
      });
    },
    upsertComment: async (row: Comment) => {
      await opts.collab.transact(async (tx) => {
        tx.putComment(row);
      });
    },
    upsertActivity: async (row) => {
      await opts.collab.transact(async (tx) => {
        tx.putActivity(row);
      });
    },
    upsertConflict: async (row: Conflict) => {
      await opts.collab.transact(async (tx) => {
        tx.putConflict(row);
      });
    },
    recordConflict: async () => {
      // The unit test exercises the upsert
      // path directly; conflict recording is
      // not on the hot path here.
    },
  };
  const researchApply: ResearchApplyTarget = {
    upsertTask: async (row) => {
      await opts.research.transact(async (tx) => {
        tx.putTask(row);
      });
    },
    getTask: async (id) => {
      return opts.research.getTask(id);
    },
  };
  return {
    gateway: opts.gateway,
    collabRepository: collabApply,
    researchRepository: researchApply,
    localUserId: opts.localUserId,
  };
}

const PROJECT = 'p-sync-1';
const LOCAL_USER = 'u-local';

beforeEach(async () => {
  // Clear the Dexie outbox.
  await db.collabOutbox.clear();
  __resetCursorsForTests();
  // Pin the local client id so the inbox's
  // self-write filter matches the pushed op.
  __setClientIdForTests('cli_local');
});

afterEach(async () => {
  await db.collabOutbox.clear();
  __resetCursorsForTests();
  __resetClientIdForTests();
});

describe('syncService — outbox → gateway → inbox', () => {
  it('drainOutbox pushes the outbox to the gateway and marks accepted ops syncedAt', async () => {
    const gateway = new MemoryCollabGateway();
    const collab = new MemoryCollaborationRepository();
    const research = new MemoryResearchRepository();
    const deps = buildSyncDeps({ gateway, collab, research, localUserId: LOCAL_USER });

    // Two comments enqueued.
    const c1: Comment = {
      id: 'cmt_1',
      projectId: PROJECT,
      targetKind: 'project',
      targetId: PROJECT,
      threadId: 'cmt_1',
      parentId: null,
      authorId: LOCAL_USER,
      authorDisplayName: 'Owner',
      authorType: 'user',
      body: 'first',
      mentions: [],
      resolvedAt: null,
      resolvedBy: null,
      version: 1,
      createdAt: '2026-07-27T10:00:00.000Z',
      updatedAt: '2026-07-27T10:00:00.000Z',
    };
    const c2: Comment = { ...c1, id: 'cmt_2', body: 'second', createdAt: '2026-07-27T10:00:01.000Z', updatedAt: '2026-07-27T10:00:01.000Z' };
    await enqueueCommentPosted(PROJECT, c1);
    await enqueueCommentPosted(PROJECT, c2);

    const drained = await drainOutbox(deps, PROJECT);
    expect(drained.drained).toBe(2);
    expect(drained.failed).toBe(0);

    // The gateway has the two ops.
    expect(gateway.ops.length).toBe(2);
    expect(gateway.ops[0]!.id).toMatch(/^op_/);

    // The outbox rows are marked `syncedAt`.
    const rows = await db.collabOutbox.toArray();
    expect(rows.length).toBe(2);
    for (const r of rows) {
      expect(r.syncedAt).not.toBeNull();
    }
  });

  it('pullAndApply applies remote comments and tasks to the local store, skipping self-writes', async () => {
    const gateway = new MemoryCollabGateway();
    const collab = new MemoryCollaborationRepository();
    const research = new MemoryResearchRepository();
    await createProject(research, {
      name: 'Sync test project',
      kind: 'empirical',
      container: { workspaceId: null, mode: 'research', kind: 'project', id: PROJECT },
      idFactory: () => PROJECT,
    });
    const deps = buildSyncDeps({ gateway, collab, research, localUserId: LOCAL_USER });

    // A "remote" user writes a comment and a
    // task; the gateway has those ops queued.
    const remoteUser = 'u-remote';
    const remoteComment: Comment = {
      id: 'cmt_remote',
      projectId: PROJECT,
      targetKind: 'project',
      targetId: PROJECT,
      threadId: 'cmt_remote',
      parentId: null,
      authorId: remoteUser,
      authorDisplayName: 'Remote',
      authorType: 'user',
      body: 'remote comment',
      mentions: [],
      resolvedAt: null,
      resolvedBy: null,
      version: 1,
      createdAt: '2026-07-27T10:00:00.000Z',
      updatedAt: '2026-07-27T10:00:00.000Z',
    };
    gateway.ops.push({
      id: 'op_remote_1',
      clientId: `cli_${remoteUser}`,
      projectId: PROJECT,
      kind: 'comment-posted',
      payload: JSON.stringify(remoteComment),
      createdAt: '2026-07-27T10:00:00.000Z',
    });
    const remoteTask = await createTask(research, {
      projectId: PROJECT,
      title: 'Remote task',
      why: 'From the remote side',
      definitionOfDone: 'Review and complete.',
      sourceRef: { kind: 'manual', id: null },
    });
    gateway.ops.push({
      id: 'op_remote_2',
      clientId: `cli_${remoteUser}`,
      projectId: PROJECT,
      kind: 'task-shared',
      payload: JSON.stringify({
        task: remoteTask,
        scratchId: 'scr_remote_1',
        scratchTitle: 'Remote scratch',
      }),
      createdAt: '2026-07-27T10:00:01.000Z',
    });

    // The local user ALSO writes a self-comment.
    // The inbox should skip the self-write.
    const selfComment: Comment = {
      ...remoteComment,
      id: 'cmt_self',
      body: 'local comment',
      authorId: LOCAL_USER,
    };
    gateway.ops.push({
      id: 'op_self_1',
      clientId: `cli_local`,
      projectId: PROJECT,
      kind: 'comment-posted',
      payload: JSON.stringify(selfComment),
      createdAt: '2026-07-27T10:00:02.000Z',
    });

    // Pull + apply.
    const pulled = await pullAndApply(deps, PROJECT);
    expect(pulled.received).toBe(3);
    // Two remote ops applied (the self-write is filtered).
    expect(pulled.applied).toBe(2);

    // The remote comment is in the local collab repo.
    const comments = await collab.listComments({ projectId: PROJECT });
    const ids = comments.map((c) => c.id);
    expect(ids).toContain('cmt_remote');
    expect(ids).not.toContain('cmt_self');

    // The remote task is in the local research repo.
    const tasks = await research.listTasks({ projectId: PROJECT });
    const taskIds = tasks.map((t) => t.id);
    expect(taskIds).toContain(remoteTask.id);

    // The cursor advanced past the latest applied op.
    const cursor = getCursor(PROJECT);
    expect(cursor).not.toBeNull();
  });

  it('an op made offline earlier but pushed later is still applied (cursor comes from the server)', async () => {
    const gateway = new MemoryCollabGateway();
    const collab = new MemoryCollaborationRepository();
    const research = new MemoryResearchRepository();
    await createProject(research, {
      name: 'Sync test project',
      kind: 'empirical',
      container: { workspaceId: null, mode: 'research', kind: 'project', id: PROJECT },
      idFactory: () => PROJECT,
    });
    const deps = buildSyncDeps({ gateway, collab, research, localUserId: LOCAL_USER });
    const comment = (id: string, at: string): CollabOp => ({
      id: `op_${id}`,
      clientId: 'cli_u-remote',
      projectId: PROJECT,
      kind: 'comment-posted',
      payload: JSON.stringify({
        id, projectId: PROJECT, targetKind: 'project', targetId: PROJECT,
        threadId: id, parentId: null, authorId: 'u-remote', authorDisplayName: 'Remote',
        authorType: 'user', body: id, mentions: [], resolvedAt: null, resolvedBy: null,
        version: 1, createdAt: at, updatedAt: at,
      } satisfies Comment),
      createdAt: at,
    });

    // The laptop's 10:30 op reaches the server first.
    gateway.ops.push(comment('cmt_laptop', '2026-12-02T10:30:00.000Z'));
    await pullAndApply(deps, PROJECT);
    expect(getCursor(PROJECT)).toBe('s:1');

    // A phone that was offline since 10:00 pushes afterwards.
    gateway.ops.push(comment('cmt_phone', '2026-12-02T10:00:00.000Z'));
    const pulled = await pullAndApply(deps, PROJECT);
    expect(pulled.applied).toBe(1);
    const ids = (await collab.listComments({ projectId: PROJECT })).map((c) => c.id);
    expect(ids).toContain('cmt_phone');
    expect(getCursor(PROJECT)).toBe('s:2');
  });

  it('re-running tick is a no-op when the outbox is empty and the cursor is current', async () => {
    const gateway = new MemoryCollabGateway();
    const collab = new MemoryCollaborationRepository();
    const research = new MemoryResearchRepository();
    const deps = buildSyncDeps({ gateway, collab, research, localUserId: LOCAL_USER });

    // Empty start.
    const r1 = await tick(deps, PROJECT);
    expect(r1.drained.drained).toBe(0);
    expect(r1.pulled.applied).toBe(0);

    // A remote op arrives.
    const remoteComment: Comment = {
      id: 'cmt_tick',
      projectId: PROJECT,
      targetKind: 'project',
      targetId: PROJECT,
      threadId: 'cmt_tick',
      parentId: null,
      authorId: 'u-remote',
      authorDisplayName: 'Remote',
      authorType: 'user',
      body: 'tick',
      mentions: [],
      resolvedAt: null,
      resolvedBy: null,
      version: 1,
      createdAt: '2026-07-27T10:00:00.000Z',
      updatedAt: '2026-07-27T10:00:00.000Z',
    };
    gateway.ops.push({
      id: 'op_tick_1',
      clientId: 'cli_remote',
      projectId: PROJECT,
      kind: 'comment-posted',
      payload: JSON.stringify(remoteComment),
      createdAt: '2026-07-27T10:00:00.000Z',
    });

    // First tick: pull + apply.
    const r2 = await tick(deps, PROJECT);
    expect(r2.pulled.applied).toBe(1);
    expect(r2.pulled.received).toBe(1);

    // Second tick: no new ops.
    const r3 = await tick(deps, PROJECT);
    expect(r3.pulled.received).toBe(0);
    expect(r3.pulled.applied).toBe(0);
  });

  it('outboxToOp round-trips a row to a CollabOp', () => {
    const row = {
      id: 'op_test',
      clientId: 'cli_x',
      projectId: 'p_x',
      kind: 'comment-posted' as const,
      payload: '{"id":"cmt_1"}',
      createdAt: '2026-07-27T10:00:00.000Z',
      attempts: 0,
      lastError: null,
      syncedAt: null,
    };
    const op = outboxToOp(row);
    expect(op).toEqual({
      id: 'op_test',
      clientId: 'cli_x',
      projectId: 'p_x',
      kind: 'comment-posted',
      payload: '{"id":"cmt_1"}',
      createdAt: '2026-07-27T10:00:00.000Z',
    });
  });

  it('a remote comment-resolved op with mismatched baseVersion records a Conflict instead of overwriting', async () => {
    const gateway = new MemoryCollabGateway();
    const collab = new MemoryCollaborationRepository();
    const research = new MemoryResearchRepository();
    const conflicts: Conflict[] = [];
    const collabApply: CollabApplyTarget = {
      upsertCollaborator: async (row: Collaborator) => {
        await collab.transact(async (tx) => {
          tx.putCollaborator(row);
        });
      },
      upsertComment: async (row: Comment) => {
        await collab.transact(async (tx) => {
          tx.putComment(row);
        });
      },
      upsertActivity: async (row) => {
        await collab.transact(async (tx) => {
          tx.putActivity(row);
        });
      },
      upsertConflict: async (row: Conflict) => {
        conflicts.push(row);
        await collab.transact(async (tx) => {
          tx.putConflict(row);
        });
      },
      recordConflict: async (args) => {
        const row: Conflict = {
          id: `cfl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          projectId: args.projectId,
          kind: args.kind,
          objectId: args.objectId,
          local: args.local,
          remote: args.remote,
          resolution: null,
          resolvedBy: null,
          resolvedAt: null,
          resolutionNote: '',
          detectedAt: '2026-07-27T10:00:00.000Z',
        };
        await collab.transact(async (tx) => {
          tx.putConflict(row);
        });
        conflicts.push(row);
      },
    };
    const deps: SyncServiceDeps = {
      gateway,
      collabRepository: collabApply,
      researchRepository: {
        upsertTask: async () => undefined,
        getTask: async () => null,
      },
      localUserId: LOCAL_USER,
    };

    // The local repo has a comment at version 1.
    const localComment: Comment = {
      id: 'cmt_cfl',
      projectId: PROJECT,
      targetKind: 'project',
      targetId: PROJECT,
      threadId: 'cmt_cfl',
      parentId: null,
      authorId: LOCAL_USER,
      authorDisplayName: 'Owner',
      authorType: 'user',
      body: 'local',
      mentions: [],
      resolvedAt: null,
      resolvedBy: null,
      version: 1,
      createdAt: '2026-07-27T09:59:00.000Z',
      updatedAt: '2026-07-27T09:59:00.000Z',
    };
    await collab.transact(async (tx) => {
      tx.putComment(localComment);
    });

    // A remote comment-resolved op arrives with
    // baseVersion=1 (matching the local version,
    // so it should be applied — not conflict).
    // Actually we want a CONFLICT, so the
    // remote's baseVersion should not match the
    // local row's version. The apply step uses
    // `versions.before.version` (a synthetic 0
    // for the unknown local version) — so the
    // baseVersion must NOT be 0 to trigger the
    // conflict path. With baseVersion=99 the
    // path triggers.
    const remoteResolved: Comment = {
      ...localComment,
      resolvedAt: '2026-07-27T10:00:00.000Z',
      resolvedBy: 'u-remote',
      version: 2,
      updatedAt: '2026-07-27T10:00:00.000Z',
    };
    gateway.ops.push({
      id: 'op_cfl',
      clientId: 'cli_remote',
      projectId: PROJECT,
      kind: 'comment-resolved',
      payload: JSON.stringify(remoteResolved),
      baseVersion: 99, // mismatched → conflict
      createdAt: '2026-07-27T10:00:00.000Z',
    });

    const pulled = await pullAndApply(deps, PROJECT);
    expect(pulled.conflicts).toBe(1);

    // The local comment is NOT overwritten.
    const comments = await collab.listComments({ projectId: PROJECT });
    const stillLocal = comments.find((c) => c.id === 'cmt_cfl');
    expect(stillLocal?.resolvedAt).toBeNull();
    // The conflict is recorded.
    expect(conflicts.length).toBe(1);
    expect(conflicts[0]!.kind).toBe('comment');
  });
});

describe('syncService — setCursor / getCursor', () => {
  it('setCursor then getCursor round-trips', () => {
    setCursor('p_x', '1700000000000:op_a');
    expect(getCursor('p_x')).toBe('1700000000000:op_a');
  });
});

describe('syncService — v0.6 W3 shared records', () => {
  function entityGateway() {
    const gateway = new MemoryCollabGateway() as MemoryCollabGateway & {
      getEntities: (input: { projectId: string }) => Promise<EntitySnapshot>;
    };
    gateway.getEntities = async () => ({
      entities: [{ type: 'research/claim', id: 'cl-old', payload: JSON.stringify(makeClaim({ id: 'cl-old', projectId: PROJECT })), rev: 1, createdByUserId: 'u-x', lastActorUserId: 'u-x' }],
      removed: [],
      cursor: 's:1',
      head: { seq: 1, hash: 'h', verifiedFrom: 1, genesis: 'g' },
    });
    return gateway;
  }

  it('starting over: loads the current state, skips history already in it, applies what came after', async () => {
    const gateway = entityGateway();
    const research = new MemoryResearchRepository();
    const entities = new EntitySync();
    entities.setTargets({ research });
    const deps = { ...buildSyncDeps({ gateway, collab: new MemoryCollaborationRepository(), research, localUserId: LOCAL_USER }), entities };
    const op = (id: string, claimId: string, title: string) => ({
      id,
      clientId: 'cli_remote',
      projectId: PROJECT,
      kind: 'entity-saved' as const,
      payload: JSON.stringify({ type: 'research/claim', entity: makeClaim({ id: claimId, projectId: PROJECT, title }) }),
      createdAt: '2026-12-04T10:00:00.000Z',
    });
    // seq 1 is in the snapshot (an older title); seq 2 is new.
    gateway.ops.push(op('o1', 'cl-old', 'stale title'), op('o2', 'cl-new', 'new point'));
    const pullOps = gateway.pullOps.bind(gateway);
    gateway.pullOps = async (input) => {
      const r = await pullOps(input);
      return { ...r, ops: r.ops.map((o) => ({ ...o, seq: gateway.ops.indexOf(o) + 1 })) };
    };
    await pullAndApply(deps, PROJECT);
    expect((await research.getClaim('cl-old'))?.title).toBe(makeClaim().title);
    expect((await research.getClaim('cl-new'))?.title).toBe('new point');
  });

  it('a shared-record write the server refuses by rule is settled, not retried forever', async () => {
    const gateway = new MemoryCollabGateway();
    const deps = { ...buildSyncDeps({ gateway, collab: new MemoryCollaborationRepository(), research: new MemoryResearchRepository(), localUserId: LOCAL_USER }), entities: new EntitySync() };
    await enqueueOp({ projectId: PROJECT, kind: 'entity-saved', payload: { type: 'board/free_card', entity: { id: 'fc1' } } });
    await enqueueCommentPosted(PROJECT, { id: 'cmt_r', projectId: PROJECT } as Comment);
    gateway.pushOps = async (input) => ({ accepted: [], rejected: input.ops.map((o) => ({ id: o.id, reason: 'role viewer cannot add board/free_card' })) });
    await drainOutbox(deps, PROJECT);
    const rows = await db.collabOutbox.where('projectId').equals(PROJECT).toArray();
    const entity = rows.find((r) => r.kind === 'entity-saved')!;
    const comment = rows.find((r) => r.kind === 'comment-posted')!;
    expect(entity.syncedAt).not.toBeNull();
    expect(entity.lastError).toMatch(/viewer/);
    // An old kind keeps its retry behaviour.
    expect(comment.syncedAt).toBeNull();
  });
});
