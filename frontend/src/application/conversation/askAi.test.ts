import { describe, expect, it } from 'vitest';
import { userActor } from '../../domain/entityMeta';
import { skillChoices } from '../../domain/skills';
import { plainText, readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import type { MemoryItem } from '../../domain/conversation';
import { askAi, asksAi, asksToTidy, buildAskMessages, citedMemories, memoriesShown, parseAnswer } from './askAi';
import { postMessage } from './conversationUseCases';

const P = projectContainer(null, 'p1');

function setup(reply: string | Error) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps = { repository, actor: userActor('u-me'), newId: (p: string) => `${p}_${++n}` };
  const sent: unknown[] = [];
  const router: ProviderRouter = {
    probe: async () => ({ aiAvailable: true, providerName: 'cloud' }),
    chat: async (request) => {
      sent.push(request);
      if (reply instanceof Error) throw reply;
      return { content: reply, provider: 'cloud', model: 'test-model' };
    },
  } as ProviderRouter;
  return { repository, deps, router, sent };
}

describe('parseAnswer', () => {
  it('turns the cards block into drafts that name their source messages', () => {
    const tags = new Map([
      ['m1', 'msg_a'],
      ['m2', 'msg_b'],
    ]);
    const reply = 'You seem to agree on A.\n```cards\n{"cards":[{"kind":"decision","text":"Use A","from":["m1","[m2]"]},{"kind":"todo","text":"Email Li","owner":"Wang"},{"kind":"bogus","text":"x"}]}\n```';
    const parsed = parseAnswer(reply, tags, 'msg_q');
    expect(parsed.body).toBe('You seem to agree on A.');
    expect(parsed.drafts).toEqual([
      { kind: 'decision', text: 'Use A', sourceMessageIds: ['msg_a', 'msg_b'] },
      { kind: 'todo', text: 'Email Li', sourceMessageIds: ['msg_q'], owner: 'Wang' },
    ]);
  });

  it('ignores a malformed block', () => {
    expect(parseAnswer('Hi\n```cards\nnot json\n```', new Map(), 'q')).toEqual({ body: 'Hi', drafts: [] });
  });
});

describe('asking', () => {
  it('@AI, /tidy and "@AI 整理一下" are recognised; plain mentions of AI are not', () => {
    expect(asksAi('@AI what now?')).toBe(true);
    expect(asksAi('the ai said so')).toBe(false);
    expect(asksToTidy('@AI 整理一下')).toBe(true);
    expect(asksToTidy('/tidy')).toBe(true);
    expect(asksToTidy('@AI why?')).toBe(false);
  });

  it('sends the skill, confirmed memories only, the cards and a tagged transcript', () => {
    const skeptic = skillChoices([]).find((s) => s.id === 'builtin:skeptic')!;
    const memory = (status: MemoryItem['status'], text: string, layer: MemoryItem['layer'] = 'team') =>
      ({ status, layer, content: plainText(text), id: text }) as unknown as MemoryItem;
    const question = { id: 'q', body: plainText('@AI is this right?'), createdBy: userActor('u-me') } as never;
    const { messages, tags } = buildAskMessages({
      question,
      history: [],
      cards: [{ kind: 'card', id: 'c1', label: 'Point: Sleep helps memory', text: 'Sleep helps memory' }],
      skill: skeptic,
      memories: [memory('active', 'No single-source claims'), memory('draft', 'Unconfirmed'), memory('active', 'Explain terms simply', 'personal')],
      names: { 'u-me': 'Me' },
    });
    expect(messages[0]!.content).toContain('Speak as a skeptic');
    expect(messages[0]!.content).toContain('No single-source claims');
    // W7: the project's memory and the asker's own are kept apart.
    expect(messages[0]!.content).toMatch(/project asked you to remember:\n\[k1\] No single-source claims/);
    expect(messages[0]!.content).toMatch(/person asking asked you to remember \(in all their projects\):\n\[k2\] Explain terms simply/);
    expect(messages[0]!.content).toContain('Memories are tagged like [k2]');
    expect(messages[0]!.content).not.toContain('Unconfirmed');
    expect(messages[0]!.content).toContain('Point: Sleep helps memory');
    expect(messages[1]!.content).toContain('[m1] Me: @AI is this right?');
    expect(tags.get('m1')).toBe('q');
  });

  it('memory P0: in a group the asker\'s own memories are left out; "no memory this time" sends none', () => {
    const memory = (text: string, layer: MemoryItem['layer']) =>
      ({ status: 'active', layer, content: plainText(text), id: text }) as unknown as MemoryItem;
    const memories = [memory('Team rule', 'team'), memory('Mine', 'personal')];
    expect(memoriesShown({ memories }).map((m) => m.id)).toEqual(['Team rule', 'Mine']);
    expect(memoriesShown({ memories, group: true }).map((m) => m.id)).toEqual(['Team rule']);
    expect(memoriesShown({ memories, withoutMemory: true })).toEqual([]);
    const question = { id: 'q', body: plainText('@AI hi'), createdBy: userActor('u-me') } as never;
    const none = buildAskMessages({ question, history: [], cards: [], skill: skillChoices([])[0]!, memories, withoutMemory: true });
    expect(none.messages[0]!.content).not.toContain('Team rule');
    expect(none.messages[0]!.content).not.toContain('[k1]');
  });

  it('memory P0: memory tags are taken out of the answer and listed as cited', () => {
    const tags = new Map([['k1', 'mem_a'], ['k2', 'mem_b']]);
    expect(citedMemories('Use two sources [k1]. Also define terms [k1][k9].', tags)).toEqual({
      body: 'Use two sources. Also define terms.',
      cited: ['mem_a'],
    });
  });

  it('memory P0: the answer keeps what the AI said it used apart from what it was shown', async () => {
    const memory = (id: string, text: string) =>
      ({ status: 'active', layer: 'team', content: plainText(text), id }) as unknown as MemoryItem;
    const s = setup('Keep it to adults [k2].\n```cards\n{"cards":[{"kind":"idea","text":"Adults only [k2]"}]}\n```');
    const q = await postMessage(s.deps, P, { body: '@AI scope?' });
    const answer = await askAi(s.deps, s.router, P, {
      question: q,
      history: [],
      cards: [],
      skill: skillChoices([])[0]!,
      memories: [memory('mem_a', 'Two sources'), memory('mem_b', 'Adults only')],
    });
    expect(readText(answer.body)).toBe('Keep it to adults.');
    expect(answer.ai).toMatchObject({ memoryIds: ['mem_a', 'mem_b'], citedMemoryIds: ['mem_b'] });
    expect(answer.embeds?.[0]).toMatchObject({ draft: { text: 'Adults only' } });
  });

  it('posts the answer with what it used; a failure is posted as failed', async () => {
    const ok = setup('Try a smaller claim.\n```cards\n{"cards":[{"kind":"idea","text":"Narrow to adults"}]}\n```');
    const q = await postMessage(ok.deps, P, { body: '@AI help' });
    const answer = await askAi(ok.deps, ok.router, P, {
      question: q,
      history: [],
      cards: [],
      skill: skillChoices([])[0]!,
    });
    expect(answer.createdBy).toEqual({ kind: 'ai', userId: 'u-me', provider: 'cloud', model: 'test-model' });
    expect(answer.ai).toMatchObject({ answers: q.id, skillId: 'builtin:skeptic', status: 'complete' });
    expect(answer.embeds).toEqual([{ type: 'draft', draft: expect.objectContaining({ kind: 'idea', text: 'Narrow to adults', sourceMessageIds: [q.id] }) }]);

    const bad = setup(new Error('network down'));
    const q2 = await postMessage(bad.deps, P, { body: '@AI help' });
    const failed = await askAi(bad.deps, bad.router, P, { question: q2, history: [], cards: [] });
    expect(failed.ai?.status).toBe('failed');
    expect((await bad.repository.load(P)).messages).toHaveLength(2);
  });
});
