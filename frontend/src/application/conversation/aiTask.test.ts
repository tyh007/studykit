import { describe, expect, it } from 'vitest';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import type { ProviderChatRequest, ProviderChatResponse, ProviderRouter, ProviderToolCall } from '../../features/ai/kernel/providerRouter';
import { BoardHistory } from '../board/boardHistory';
import { addFreeCard } from '../board/boardUseCases';
import { postMessage } from './conversationUseCases';
import { MemoryResearchRepository } from '../research/researchRepository';
import { makeEvidence, makeResearchLocator, makeWork } from '../../domain/__fixtures__/domain-fixtures';
import { describeBoard, newTags, runAiTask, withoutTags, type AiTaskDeps } from './aiTask';

const P = projectContainer(null, 'p1');

type Turn = { content?: string; calls?: ProviderToolCall[] } | Error;

function setup(turns: Turn[], tools = true, research: MemoryResearchRepository | null = null, readSource?: NonNullable<AiTaskDeps['research']>['readSource']) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const person = { repository, actor: userActor('u-me'), newId: (p: string) => `${p}_${++n}` };
  const sent: ProviderChatRequest[] = [];
  const router: ProviderRouter = {
    probe: async () => ({ aiAvailable: true, providerName: 'cloud' }),
    supportsTools: () => tools,
    chat: async (request): Promise<ProviderChatResponse> => {
      sent.push(request);
      const turn = turns.shift() ?? { content: 'Done.' };
      if (turn instanceof Error) throw turn;
      return { content: turn.content ?? '', provider: 'cloud', model: 'test-model', toolCalls: turn.calls ?? [], usage: { input: 100, output: 10 } };
    },
  };
  const history = new BoardHistory();
  const deps: AiTaskDeps = { conversation: person, board: person, history, router, describe: () => null, research: research ? { repository: research, projectId: 'p1', ...(readSource ? { readSource } : {}) } : null };
  const ask = async (body: string, options: Parameters<typeof runAiTask>[3] = {}) => {
    const question = await postMessage(person, P, { body });
    return runAiTask(deps, P, { question, history: [], cards: [] }, options);
  };
  return { repository, person, router, sent, history, ask };
}

const call = (name: string, args: Record<string, unknown>, id = name): ProviderToolCall => ({ id, name, arguments: args });

describe('the AI acting on the board (two tiers)', () => {
  it('makes cards and a group as the AI for the person asking; the whole task is one undo step', async () => {
    const { repository, sent, history, ask } = setup([
      { calls: [call('add_cards', { cards: [{ text: 'Recall' }, { text: 'Why four?', kind: 'question' }] })] },
      { calls: [call('group', { cards: ['c1', 'c2'], name: 'Memory' })] },
      { content: 'Made two cards and grouped them.' },
    ]);
    const answer = await ask('@AI put up two cards and group them');

    expect(sent[0]!.tools!.map((t) => t.name)).toContain('suggest_remove');
    expect(sent[0]!.messages[0]!.content).toContain('The board is empty.');
    const state = await repository.load(P);
    expect(state.freeCards.map((c) => readText(c.text))).toEqual(['Recall', 'Why four?']);
    expect(state.freeCards.every((c) => c.createdBy.kind === 'ai' && c.createdBy.userId === 'u-me')).toBe(true);
    expect(state.freeCards[1]!.mark).toBe('question');
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0]!.name).toBe('Memory');

    expect(readText(answer.body)).toBe('Made two cards and grouped them.');
    expect(answer.ai?.actions).toMatchObject({ made: 2, grouped: 1, rounds: 3, usage: { input: 300, output: 30 } });
    expect(answer.ai?.actions?.stepId).toBeTruthy();
    // Each step kept for the replay, with the cards it touched (the group shows its cards).
    const cardRefs = state.freeCards.map((c) => ({ kind: 'free', id: c.id }));
    expect(answer.ai?.actions?.steps).toEqual([
      { tool: 'add_cards', refs: cardRefs },
      { tool: 'group', refs: cardRefs },
    ]);

    await history.undoStep(answer.ai!.actions!.stepId!, { repository, actor: userActor('u-me') });
    const after = await repository.load(P);
    expect(after.freeCards).toHaveLength(0);
    expect(after.groups).toHaveLength(0);
  });

  it("people's cards: moved, never rewritten; removing is only suggested", async () => {
    const { repository, person, sent, ask } = setup([
      { calls: [call('edit_card', { card: 'c1', text: 'Better words' }), call('move_cards', { moves: [{ card: 'c1', x: 500, y: 40 }] })] },
      { calls: [call('suggest_remove', { cards: ['c1'], reason: 'Repeats another card' })] },
      { content: 'Moved it; I suggest removing it.' },
    ]);
    await addFreeCard(person, P, { x: 0, y: 0, text: 'My own words' });
    const answer = await ask('@AI tidy this card');

    const toolResults = sent[1]!.messages.filter((m) => m.role === 'tool').map((m) => m.content);
    expect(toolResults[0]).toMatch(/words stay theirs/);
    expect(toolResults[1]).toBe('Moved 1.');
    const card = (await repository.load(P)).freeCards[0]!;
    expect(readText(card.text)).toBe('My own words');
    expect((await repository.load(P)).items[0]).toMatchObject({ x: 500, y: 40 });
    const suggestion = answer.embeds.find((e) => e.type === 'suggestion');
    expect(suggestion).toMatchObject({ suggestion: { op: 'remove', labels: ['My own words'], reason: 'Repeats another card' } });
    expect(answer.ai?.actions).toMatchObject({ moved: 1, edited: 0 });
  });

  it('board tags left in the answer are taken out', () => {
    expect(withoutTags('已加三张卡：[c3] 时钟时间、[c4] 测试间隔，圈为组 [g1]。')).toBe('已加三张卡：时钟时间、测试间隔，圈为组。');
    expect(withoutTags('Moved card [c2] next to the AI 做的 card [c5].')).toBe('Moved card next to the AI 做的 card.');
    // Bare tags it knows: the words given in brackets, or the card's own words. Others are left alone.
    const labels = new Map([['c1', 'Walker 2004'], ['c2', '睡眠之后，回忆准确率提高了 20%']]);
    expect(withoutTags('c1（Walker 2004）和 c2 是两张卡；p9 不认识。', labels)).toBe('Walker 2004和 “睡眠之后，回忆准确率提高了 20%” 是两张卡；p9 不认识。');
  });

  it('reads the board with tags, authors and positions', async () => {
    const { repository, person } = setup([]);
    await addFreeCard(person, P, { x: 10, y: 20, text: 'Mine' });
    const text = describeBoard(await repository.load(P), newTags(), () => null, 'u-me');
    expect(text).toContain('[c1] card by the person asking at (10, 20): Mine');
  });

  it('a model without tools, or failing at the first call, answers plainly with draft cards', async () => {
    const plain = setup([{ content: 'Try this.\n```cards\n{"cards":[{"kind":"idea","text":"A"}]}\n```' }], false);
    const a = await plain.ask('@AI ideas?');
    expect(plain.sent[0]!.tools).toBeUndefined();
    expect(a.embeds.filter((e) => e.type === 'draft')).toHaveLength(1);
    expect(a.ai?.actions).toBeUndefined();

    const failing = setup([new Error('tools not supported'), { content: 'Plain answer.' }]);
    const b = await failing.ask('@AI ideas?');
    expect(failing.sent).toHaveLength(2);
    expect(failing.sent[1]!.tools).toBeUndefined();
    expect(readText(b.body)).toBe('Plain answer.');
    // Said under the answer; a model that never had tools offered is not marked.
    expect(b.ai?.withoutTools).toBe(true);
    expect(a.ai?.withoutTools).toBeUndefined();

    // No AI at all: the failure says so, not that the board was out of reach.
    const none = setup([new Error('tools not supported'), new Error('no AI set up')]);
    const c = await none.ask('@AI ideas?');
    expect(c.ai?.status).toBe('failed');
    expect(c.ai?.withoutTools).toBeUndefined();
  });

  it('stop: what is done stays, and the answer says it was stopped', async () => {
    const controller = new AbortController();
    const { repository, ask } = setup([
      { calls: [call('add_cards', { cards: [{ text: 'One' }] })] },
      { calls: [call('add_cards', { cards: [{ text: 'Two' }] })] },
    ]);
    // "Stop" pressed while the second call is under way.
    const answer = await ask('@AI make cards', { signal: controller.signal, onRound: (n) => n === 2 && controller.abort() });
    expect(answer.ai?.status).toBe('cancelled');
    expect(answer.ai?.actions?.stopped).toBe(true);
    expect((await repository.load(P)).freeCards.map((c) => readText(c.text))).toEqual(['One']);
  });

  it('makes a point in the project, on the board, as the AI; "undo all of it" takes the point away too', async () => {
    const research = new MemoryResearchRepository();
    const { repository, history, ask } = setup(
      [{ calls: [call('add_point', { text: 'Working memory holds about four chunks.' })] }, { content: 'Made the point.' }],
      true,
      research,
    );
    const answer = await ask('@AI make a point from what we said');
    const [claim] = await research.listClaims({ projectId: 'p1' });
    expect(claim).toMatchObject({ title: 'Working memory holds about four chunks.', aiSuggested: true });
    const state = await repository.load(P);
    expect(state.items.map((i) => i.ref)).toEqual([{ kind: 'knowledge', objectKind: 'claim', id: claim!.id }]);
    expect(state.items[0]!.createdBy).toMatchObject({ kind: 'ai', userId: 'u-me' });
    expect(answer.ai?.actions).toMatchObject({ made: 1, steps: [{ tool: 'add_point' }] });

    await history.undoStep(answer.ai!.actions!.stepId!, { repository, actor: userActor('u-me') });
    expect((await repository.load(P)).items).toHaveLength(0);
    expect(await research.listClaims({ projectId: 'p1' })).toHaveLength(0);
  });

  it('without a project, the AI is told it can only make a card', async () => {
    const { sent, ask } = setup([{ calls: [call('add_point', { text: 'X' })] }, { content: 'ok' }]);
    await ask('@AI make a point');
    expect(sent[1]!.messages.at(-1)!.content).toContain('no project');
  });

  it("reads a source's pages: an excerpt opens at its page; nothing on the board changes", async () => {
    const research = new MemoryResearchRepository();
    await research.transact(async (tx) => {
      tx.putWork(makeWork({ id: 'w-1', title: 'Baddeley 2000', projectIds: ['p1'] }));
      tx.putEvidence(makeEvidence({ id: 'e-1', projectId: 'p1', workId: 'w-1', exactQuote: 'the episodic buffer', locator: makeResearchLocator({ workId: 'w-1', pageNumber: 3 }) }));
    });
    const asked: [string, number, number][] = [];
    const readSource = async (workId: string, from: number, count: number) => {
      asked.push([workId, from, count]);
      return { title: 'Baddeley 2000', total: 9, pages: [{ page: from, text: 'A fourth component, the episodic buffer.' }] };
    };
    const { sent, ask } = setup(
      [
        { calls: [call('search_project', { query: '' })] },
        { calls: [call('read_source', { source: 'e1' })] },
        { calls: [call('read_source', { source: 's1', page: 7, pages: 2 })] },
        { content: 'It adds an episodic buffer.' },
      ],
      true,
      research,
      readSource,
    );
    const answer = await ask('@AI what does Baddeley say about the buffer?');
    expect(asked).toEqual([
      ['w-1', 3, 1],
      ['w-1', 7, 2],
    ]);
    expect(sent.at(-1)!.messages.map((m) => m.content).join('\n')).toContain('--- page 3 ---\nA fourth component, the episodic buffer.');
    expect(answer.ai?.actions?.stepId ?? null).toBeNull();
    expect(answer.ai?.actions?.steps).toBeUndefined();
  });
});
