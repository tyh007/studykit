import { beforeEach, describe, expect, it } from 'vitest';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import type { ProviderChatRequest, ProviderRouter } from '../../features/ai/kernel/providerRouter';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { confirmMemory, postMessage, proposeMemory } from '../conversation/conversationUseCases';
import { tidyDue, tidyMemories, type TidyDeps } from './consolidate';
import { notRelevantFeedback, takenBack, tidyPaused, undoTidyChange, undoTidyRun } from './feedbackGate';

const P = projectContainer(null, 'p-tidy');
const T0 = Date.parse('2026-12-08T10:00:00Z');
const MIN = 60_000;

function setup(replies: string[]) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  let clock = T0;
  const sent: ProviderChatRequest[] = [];
  const router: ProviderRouter = {
    probe: async () => ({ aiAvailable: true, providerName: 'cloud' }),
    chat: async (request) => {
      sent.push(request);
      return { content: replies.shift() ?? '{"ops": []}', provider: 'cloud', model: 'flash', usage: { input: 1000, output: 100 } };
    },
  };
  const deps: TidyDeps = {
    repository,
    actor: userActor('u-me'),
    router,
    names: { 'u-me': 'Ana', 'u-li': 'Li' },
    newId: (p) => `${p}_${++n}`,
    now: () => new Date(clock).toISOString(),
  };
  const say = async (body: string, userId = 'u-me') => {
    const m = await postMessage({ ...deps, actor: userActor(userId) }, P, { body });
    clock += MIN;
    return m;
  };
  return { repository, deps, sent, say, tick: (ms: number) => (clock += ms), now: () => clock };
}

const ops = (list: unknown[]) => `\`\`\`json\n${JSON.stringify({ ops: list })}\n\`\`\``;
const supported = (list: boolean[]) => JSON.stringify({ supported: list });

beforeEach(() => localStorage.clear());

describe('the tidy-up (memory P2)', () => {
  it('two sources: an organised memory in use; one source: it waits; words the check rejects are dropped', async () => {
    const { repository, deps, sent, say } = setup([
      ops([
        { op: 'add', text: '只纳入 2015 年及以后的文献', kind: 'criterion', topic: '筛选标准', from: ['e1', 'e2'] },
        { op: 'add', text: '每周三组会', from: ['e3'] },
        { op: 'add', text: 'Li 负责数据提取', kind: 'directory', from: ['e3'] },
      ]),
      supported([true, true, false]),
    ]);
    await say('筛选只要 2015 年后的');
    await say('对，2015 年以前的都排除', 'u-li');
    await say('周三开组会');
    const run = (await tidyMemories(deps, P, { trigger: 'by-hand' }))!;

    expect(run.status).toBe('done');
    expect(run.changes.map((c) => c.op)).toEqual(['add', 'stage']);
    expect(run.dropped).toEqual([{ text: 'Li 负责数据提取', why: 'not-supported' }]);
    expect(run.usage).toEqual({ input: 2000, output: 200 });
    // The material names who said what; the model is told which memories are people's words.
    expect(sent[0]!.messages[1]!.content).toMatch(/\[e2\] 2026-12-08 Li said: 对，2015 年以前的都排除/);

    const memories = (await repository.load(P)).memories;
    expect(memories[0]).toMatchObject({ standing: 'organized', status: 'active', wordedBy: 'tidy', tidyRunId: run.id, topic: '筛选标准', kind: 'criterion', confirmedBy: null });
    expect(memories[0]!.createdBy).toMatchObject({ kind: 'ai', userId: 'u-me' });
    expect(memories[1]).toMatchObject({ standing: 'organized', status: 'draft' });
  });

  it("people's words are never reworded or retired; newer material only marks them out of date", async () => {
    const { repository, deps, say } = setup([
      ops([
        { op: 'reword', memory: 'k1', text: 'Better words', from: ['e1'] },
        { op: 'retire', memory: 'k1' },
        { op: 'supersede', memory: 'k1', text: '组会改到周四', from: ['e1', 'e2'] },
      ]),
      supported([true]),
    ]);
    const anchor = await proposeMemory(deps, P, { content: '每周三组会', layer: 'team', sources: [{ type: 'message', id: 'x' }] });
    await confirmMemory(deps, P, anchor.id);
    await say('组会改到周四了');
    await say('好，周四', 'u-li');
    const run = (await tidyMemories(deps, P, { trigger: 'by-hand' }))!;

    expect(run.changes.map((c) => c.op)).toEqual(['supersede']);
    expect(run.dropped.filter((d) => d.why === 'rule')).toHaveLength(2);
    const [kept, next] = (await repository.load(P)).memories;
    expect(readText(kept!.content)).toBe('每周三组会');
    expect(kept).toMatchObject({ status: 'active', standing: 'anchor' });
    expect(kept!.recheckAfter).toBeTruthy();
    expect(next).toMatchObject({ standing: 'organized', status: 'active', supersedes: [anchor.id] });
  });

  it('merges organised repeats into one, but not ones with different numbers', async () => {
    const { repository, deps, say } = setup([
      ops([{ op: 'add', text: '只要 2015 年后的', from: ['e1', 'e2'] }, { op: 'add', text: '排除 2015 年前的', from: ['e1', 'e2'] }, { op: 'add', text: '样本至少 30 人', from: ['e1', 'e2'] }]),
      supported([true, true, true]),
      ops([
        { op: 'merge', memories: ['k1', 'k3'], text: 'x' },
        { op: 'merge', memories: ['k1', 'k2'], text: '只纳入 2015 年及以后的文献', from: [] },
      ]),
      supported([true]),
    ]);
    await say('2015 年后');
    await say('样本 30 人以上', 'u-li');
    await tidyMemories(deps, P, { trigger: 'by-hand' });
    const second = (await tidyMemories(deps, P, { trigger: 'by-hand' }))!;
    expect(second.changes.map((c) => c.op)).toEqual(['merge']);
    const state = await repository.load(P);
    const active = state.memories.filter((m) => m.status === 'active').map((m) => readText(m.content));
    expect(active.sort()).toEqual(['只纳入 2015 年及以后的文献', '样本至少 30 人'].sort());
    expect(state.memories.filter((m) => m.retiredReason === 'merged')).toHaveLength(2);

    // Undo the merge: the two come back, the merged one is set aside.
    await undoTidyChange(deps, P, second.id, second.changes[0]!.changeId);
    const after = await repository.load(P);
    expect(after.memories.filter((m) => m.status === 'active').map((m) => readText(m.content)).sort()).toEqual(['只要 2015 年后的', '排除 2015 年前的', '样本至少 30 人'].sort());
    expect(after.tidyRuns.find((r) => r.id === second.id)!.changes[0]!.undone).toMatchObject({ reason: 'by-hand' });
  });

  it('reads only what everyone in the project can see', async () => {
    const { repository, deps, sent, say } = setup([ops([])]);
    await say('shared words');
    await repository.transact(P, (tx) => {
      const shared = tx.list('message')[0]!;
      tx.save('message', { ...shared, id: 'secret', visibility: 'private', body: { ...shared.body, text: 'private words' } as never });
    });
    await tidyMemories(deps, P, { trigger: 'by-hand' });
    expect(sent[0]!.messages[1]!.content).toContain('shared words');
    expect(sent[0]!.messages[1]!.content).not.toContain('private words');
  });

  it('"not relevant" within two weeks takes the change back and it is not made again; too many and it pauses', async () => {
    const { repository, deps, say, tick } = setup([ops([{ op: 'add', text: '图表用 APA 7', from: ['e1', 'e2'] }]), supported([true]), ops([{ op: 'add', text: '图表用 APA 7', from: ['e1', 'e2'] }])]);
    await say('APA 7');
    await say('同意', 'u-li');
    await tidyMemories(deps, P, { trigger: 'by-hand' });
    const made = (await repository.load(P)).memories[0]!;
    tick(3 * 24 * 60 * MIN);
    expect(await notRelevantFeedback(deps, P, made.id)).toBe(true);
    const back = (await repository.load(P)).memories[0]!;
    expect(back).toMatchObject({ status: 'retired', retiredReason: 'undone', feedback: { notRelevant: 1 } });
    expect(takenBack('u-me', P).size).toBe(1);

    await say('APA 7 again');
    const again = (await tidyMemories(deps, P, { trigger: 'by-hand', avoid: takenBack('u-me', P) }))!;
    expect(again.changes).toEqual([]);
    expect(tidyPaused([{ ...again, createdAt: new Date().toISOString(), changes: Array.from({ length: 5 }, (_, i) => ({ changeId: `c${i}`, op: 'add', before: [], text: '', sources: [], ...(i < 2 ? { undone: { at: '', by: userActor('u'), reason: 'feedback' } } : {}) })) } as never], Date.now())).toBe(true);
  });

  it('a lease keeps a second device out; a run is due after a quiet half hour; seen-once memories lapse after two weeks', async () => {
    const { repository, deps, say, tick, now } = setup([ops([{ op: 'add', text: 'Once', from: ['e1'] }]), supported([true])]);
    await say('something');
    const state = await repository.load(P);
    expect(tidyDue(state, now())).toBe(null);
    tick(31 * MIN);
    expect(tidyDue(await repository.load(P), now())).toBe('quiet');

    await repository.transact(P, (tx) =>
      tx.save('tidy_run', {
        ...(state.messages[0] as never as object),
        id: 'other-device',
        trigger: 'quiet',
        status: 'running',
        leaseUntil: new Date(now() + 60_000).toISOString(),
        changes: [],
        dropped: [],
        usage: { input: 0, output: 0 },
        provider: 'cloud',
        model: 'm',
      } as never),
    );
    expect(await tidyMemories(deps, P, { trigger: 'quiet' })).toBe(null);
    tick(2 * MIN);
    const run = (await tidyMemories(deps, P, { trigger: 'quiet' }))!;
    expect(run.changes.map((c) => c.op)).toEqual(['stage']);
    tick(15 * 24 * 60 * MIN);
    expect(tidyDue(await repository.load(P), now())).toBe('quiet');
    const later = (await tidyMemories(deps, P, { trigger: 'quiet' }))!;
    expect(later.changes.map((c) => c.op)).toEqual(['expire']);
    expect((await repository.load(P)).memories[0]).toMatchObject({ status: 'retired', retiredReason: 'expired' });

    await undoTidyRun(deps, P, later.id);
    expect((await repository.load(P)).memories[0]).toMatchObject({ status: 'draft' });
  });
});
