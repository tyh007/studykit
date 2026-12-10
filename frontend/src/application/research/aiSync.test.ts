import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryResearchRepository } from './researchRepository';
import { decideDraft } from './mcp/agentProposals';
import { aiApplyTarget, canPostShared, listUnsentSharedThreads, publishThread, settleEarlierThreads, type AiSyncOp, type AiSyncPort } from './aiSync';
import type { AiMessage, AiThread } from '../../domain/aiThread';
import { pullAndApply, __setClientIdForTests, __resetCursorsForTests } from '../collaboration/syncService';
import type { CollabGateway, CollabOp } from '../../lib/collab-api';
import { makeResearchProject } from '../../domain/__fixtures__/domain-fixtures';

const P = 'p-001';
let repo: MemoryResearchRepository;
let n = 0;

function port(hasMembers = true): AiSyncPort & { ops: AiSyncOp[] } {
  const ops: AiSyncOp[] = [];
  return { hasMembers, ops, record: (op) => void ops.push(op) };
}

const deps = (sync?: AiSyncPort) => ({ userId: 'u-a', idFactory: (p: string) => `${p}-${++n}`, ...(sync ? { sync } : {}) });
const kinds = (ops: readonly AiSyncOp[]): string[] => ops.map((o) => o.kind);

beforeEach(async () => {
  n = 0;
  repo = new MemoryResearchRepository();
  await repo.transact(async (tx) => tx.putProject(makeResearchProject({ id: P })));
});

/** A thread with a question and a reply carrying one proposed point, as an agent or old data leaves it. */
async function seedThread(r: MemoryResearchRepository, input: { userId: string; visibility?: AiThread['visibility']; prompt?: string }) {
  const now = new Date().toISOString();
  const thread: AiThread = { id: `thr-${++n}`, projectId: P, title: input.prompt ?? 'Hi', visibility: input.visibility ?? 'shared', createdBy: input.userId, createdAt: now, updatedAt: now, archivedAt: null };
  const message = (role: AiMessage['role'], body: string, drafts: AiMessage['drafts'] = []): AiMessage => ({
    id: `msg-${++n}`, threadId: thread.id, projectId: P, role, authorId: input.userId, body, context: [], drafts, provider: role === 'assistant' ? { id: 'cloud', model: 'm' } : null, status: 'complete', createdAt: now,
  });
  const question = message('user', input.prompt ?? 'Hi');
  const reply = message('assistant', 'Small step?', [{ draftId: `draft-${++n}`, actionId: 'add-point', target: { kind: 'argument', id: P }, summary: 'P', args: { title: 'P' } }]);
  await r.transact(async (tx) => {
    tx.putAiThread(thread);
    tx.appendAiMessage(question);
    tx.appendAiMessage(reply);
  });
  return { thread, reply };
}

describe('sending shared threads', () => {
  it('sends the whole history the first time; nothing while alone, nothing private', async () => {
    const { thread } = await seedThread(repo, { userId: 'u-a' });
    const alone = port(false);
    expect((await publishThread(repo, alone, thread.id)).publishedAt).toBeUndefined();
    expect(alone.ops).toEqual([]);

    const sync = port();
    expect((await publishThread(repo, sync, thread.id)).publishedAt).toBeDefined();
    expect(kinds(sync.ops)).toEqual(['ai-thread-created', 'ai-message-appended', 'ai-message-appended']);
    // Sent once only.
    await publishThread(repo, sync, thread.id);
    expect(sync.ops).toHaveLength(3);

    const priv = await seedThread(repo, { userId: 'u-a', visibility: 'private' });
    await expect(publishThread(repo, sync, priv.thread.id)).rejects.toThrow(/only shared/);
  });

  it('a decision on a sent thread is sent too', async () => {
    const { thread, reply } = await seedThread(repo, { userId: 'u-a' });
    const sync = port();
    await publishThread(repo, sync, thread.id);
    await decideDraft(repo, { message: reply, draftId: reply.drafts[0]!.draftId, decision: 'rejected' }, deps(sync));
    expect(kinds(sync.ops).at(-1)).toBe('ai-draft-decided');
  });

  it('asks before sending earlier conversations: chosen ones go out, the rest turn private', async () => {
    const a = await seedThread(repo, { userId: 'u-a', prompt: 'Keep' });
    const b = await seedThread(repo, { userId: 'u-a', prompt: 'Hide' });
    await seedThread(repo, { userId: 'u-a', visibility: 'private' });
    expect((await listUnsentSharedThreads(repo, P, 'u-a')).map((t) => t.id).sort()).toEqual([a.thread.id, b.thread.id].sort());
    // Someone else's thread is never ours to publish.
    expect(await listUnsentSharedThreads(repo, P, 'u-other')).toEqual([]);

    const sync = port();
    await settleEarlierThreads(repo, sync, { projectId: P, userId: 'u-a', share: [a.thread.id] });
    expect(sync.ops.filter((o) => o.kind === 'ai-thread-created').map((o) => o.payload.id)).toEqual([a.thread.id]);
    expect(sync.ops.every((o) => o.kind === 'ai-thread-created' || ('threadId' in o.payload && o.payload.threadId === a.thread.id))).toBe(true);
    expect((await repo.getAiThread(b.thread.id))?.visibility).toBe('private');
    expect(await listUnsentSharedThreads(repo, P, 'u-a')).toEqual([]);
  });

  it('mirrors the server role rule', () => {
    expect(['owner', 'editor', null].map(canPostShared)).toEqual([true, true, true]);
    expect(['commenter', 'viewer'].map(canPostShared)).toEqual([false, false]);
  });
});

describe('receiving shared threads', () => {
  it('applies remote thread, message and decision ops once, and ignores private or malformed ones', async () => {
    // Another member's device produced these.
    const other = new MemoryResearchRepository();
    await other.transact(async (tx) => tx.putProject(makeResearchProject({ id: P })));
    const sync = port();
    const { thread, reply } = await seedThread(other, { userId: 'u-b', prompt: 'From B' });
    await publishThread(other, sync, thread.id);
    await decideDraft(other, { message: reply, draftId: reply.drafts[0]!.draftId, decision: 'applied' }, { userId: 'u-b', sync });

    let i = 0;
    const toOp = (o: AiSyncOp): CollabOp => ({
      id: `op-${++i}`,
      clientId: 'cli-b',
      projectId: P,
      kind: o.kind,
      payload: JSON.stringify(o.payload),
      createdAt: new Date(Date.now() + i).toISOString(),
    });
    const ops = [
      ...sync.ops.map(toOp),
      ...sync.ops.map(toOp), // duplicates, e.g. a resend
      toOp({ kind: 'ai-thread-created', payload: { ...thread, id: 'thr-private', visibility: 'private' } }),
      { ...toOp(sync.ops[1]!), payload: '{"not":"a message"}' },
    ];
    const gateway = { id: 'memory', pullOps: vi.fn(async () => ({ ops, cursor: 'c' })) } as unknown as CollabGateway;
    __setClientIdForTests('cli-a');
    __resetCursorsForTests();
    await pullAndApply(
      {
        gateway,
        localUserId: 'u-a',
        collabRepository: {} as never,
        researchRepository: { upsertTask: async () => undefined, getTask: async () => null, ...aiApplyTarget(repo) },
      },
      P,
    );
    const threads = await repo.listAiThreads({ projectId: P });
    expect(threads.map((t) => t.id)).toEqual([thread.id]);
    expect(threads[0]!.publishedAt).toBeDefined();
    expect((await repo.listAiMessages({ threadId: thread.id })).map((m) => m.authorId)).toEqual(['u-b', 'u-b']);
    expect(await repo.listAiDraftDecisions({ threadId: thread.id })).toHaveLength(1);
    // The decision is recorded; the point it created stays on B's device.
    expect(await repo.listClaims({ projectId: P })).toHaveLength(0);
  });
});
