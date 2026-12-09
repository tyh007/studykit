import { beforeEach, describe, expect, it } from 'vitest';
import { personalContainer, userActor } from '../../domain/entityMeta';
import { plainText, readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { skillChoices } from '../../domain/skills';
import type { ProviderChatRequest, ProviderRouter } from '../../features/ai/kernel/providerRouter';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { postAnswer, postMessage, saveSkill } from '../conversation/conversationUseCases';
import { acceptAddition, evolveSkills, planSkillSteps, restoreSkillVersion, TRY_USES } from './skillEvolution';
import { nextArm, readSkillUse, recordSkillUse, resetSkillUseCache, type SkillUseEntry } from './skillUse';

const P = projectContainer(null, 'p-1');
const ME = personalContainer(null, 'u-me');
const T0 = Date.parse('2026-12-08T10:00:00Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function setup(replies: string[]) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  let clock = T0;
  const sent: ProviderChatRequest[] = [];
  const router: ProviderRouter = {
    probe: async () => ({ aiAvailable: true, providerName: 'cloud' }),
    chat: async (request) => {
      sent.push(request);
      return { content: replies.shift() ?? '', provider: 'cloud', model: 'flash', usage: { input: 200, output: 20 } };
    },
  };
  const deps = { repository, actor: userActor('u-me'), router, newId: (p: string) => `${p}_${++n}`, now: () => new Date(clock).toISOString() };
  /** I ask the AI, and it answers. */
  const askAi = async (body: string) => {
    const q = await postMessage(deps, P, { body });
    await postAnswer(deps, P, { answers: q.id, body: 'ok', context: [], provider: 'cloud', model: 'flash' });
    clock += 60_000;
    return q;
  };
  return { repository, deps, sent, askAi, tick: (ms: number) => (clock += ms), now: () => clock };
}

const use = (at: number, arm: SkillUseEntry['arm'], askedAgain = false, conversation = 'p-1'): SkillUseEntry => ({ at, arm, conversation, words: 'w', messageId: `m${at}`, askedAgain });

beforeEach(() => {
  localStorage.clear();
  resetSkillUseCache();
});

describe('trial skills from what I keep asking (memory P3)', () => {
  it('three similar requests on two occasions become a trial skill in my words; the model only names it', async () => {
    const { repository, deps, sent, askAi, tick } = setup(['检查引用格式']);
    await askAi('@AI 帮我检查这段的引用格式是不是 APA 第 7 版');
    await askAi('@AI 检查一下引用格式是不是 APA 第 7 版');
    tick(3 * HOUR);
    await askAi('@AI 再帮我检查这一段的引用格式是不是 APA 第 7 版');
    await askAi('@AI 今天天气怎么样');

    const result = await evolveSkills(deps, ME, await repository.load(P), { byHand: true });
    expect(result).toMatchObject({ made: 1 });
    expect(sent).toHaveLength(1);
    const [skill] = (await repository.load(ME)).skills;
    expect(skill).toMatchObject({ name: '检查引用格式', origin: 'tidied', standing: 'trial', scope: 'personal' });
    expect(readText(skill!.instructions)).toContain('APA 第 7 版');
    expect(readText(skill!.instructions)).not.toContain('天气');
    expect(skill!.sources).toHaveLength(3);
    expect(skill!.createdBy).toMatchObject({ kind: 'ai', userId: 'u-me' });

    // Listed apart under `/`, marked as a trial (D12).
    const choice = skillChoices([skill!]).find((c) => c.id === skill!.id);
    expect(choice?.group).toBe('trial');

    // The same requests are not made into a skill twice.
    await evolveSkills(deps, ME, await repository.load(P), { byHand: true });
    expect((await repository.load(ME)).skills).toHaveLength(1);
  });

  it('a trial skill used joins my skills; one unused for 30 days is put away; look-alikes the tidy-up made are merged', () => {
    const base = { container: ME, createdBy: userActor('u-me'), updatedBy: userActor('u-me'), visibility: 'private' as const, params: [], scope: 'personal' as const, version: 1, sharedFrom: null, sources: [{ type: 'message' as const, id: 'm' }] };
    const at = new Date(T0).toISOString();
    const skills = [
      { ...base, id: 's-used', name: '检查引用格式', summary: '', instructions: plainText('检查引用格式是不是 APA 第 7 版'), origin: 'tidied' as const, standing: 'trial' as const, createdAt: at, updatedAt: at },
      { ...base, id: 's-old', name: '列出研究方法', summary: '', instructions: plainText('列出每篇文献用的研究方法'), origin: 'tidied' as const, standing: 'trial' as const, createdAt: at, updatedAt: at },
      { ...base, id: 's-twin', name: '看引用格式', summary: '', instructions: plainText('检查引用格式是不是 APA 第 7 版，标出不对的'), origin: 'tidied' as const, createdAt: at, updatedAt: at },
    ];
    const index = { 's-used': [use(T0 + DAY, 'current')] };
    const steps = planSkillSteps(skills as never, index, T0 + 31 * DAY);
    expect(steps).toContainEqual({ op: 'adopt', skillId: 's-used' });
    expect(steps).toContainEqual({ op: 'put-away', skillId: 's-old' });
    expect(steps).toContainEqual({ op: 'merge', keep: 's-used', into: 's-twin' });
  });
});

describe('an addition tried against the current words', () => {
  it('asked again right after use: the next use in the same conversation marks it', () => {
    recordSkillUse('u-me', 's', { at: T0, arm: 'current', conversation: 'p-1', words: 'a', messageId: 'm1' });
    recordSkillUse('u-me', 's', { at: T0 + 2 * 60_000, arm: 'current', conversation: 'p-1', words: 'b', messageId: 'm2' });
    recordSkillUse('u-me', 's', { at: T0 + HOUR, arm: 'current', conversation: 'p-1', words: 'c', messageId: 'm3' });
    expect(readSkillUse('u-me').s!.map((u) => Boolean(u.askedAgain))).toEqual([true, false, false]);
    // Taking turns: the addition goes first, then each wording in turn.
    const since = new Date(T0).toISOString();
    expect(nextArm([], since)).toBe('trying');
    expect(nextArm([use(T0 + 1, 'trying')], since)).toBe('current');
    expect(nextArm([use(T0 + 1, 'trying'), use(T0 + 2, 'current')], since)).toBe('trying');
  });

  it('a hand-written skill is never changed by itself (D11): the addition waits for me, and earlier words can be restored', async () => {
    const { repository, deps, sent } = setup(['{"add": ["只看正文里的引用，不看参考文献表"], "why": "两次都追问了正文"}']);
    const skill = await saveSkill(deps, ME, { name: '查引用', summary: '', instructions: '检查引用格式', origin: 'own' });
    for (let i = 0; i < 4; i++) {
      recordSkillUse('u-me', skill.id, { at: Date.parse(skill.updatedAt) + i * 3 * 60_000, arm: 'current', conversation: 'p-1', words: i % 2 ? '只看正文' : '查引用', messageId: `m${i}` });
    }
    await evolveSkills(deps, ME, null, { byHand: true });
    expect(sent[0]!.messages[1]!.content).toContain('只看正文');
    let stored = (await repository.load(ME)).skills[0]!;
    expect(stored.challenger).toMatchObject({ added: '只看正文里的引用，不看参考文献表', fromVersion: 1 });
    expect(readText(stored.instructions)).toBe('检查引用格式');

    // Nothing decides it from use: only I can take it.
    expect(planSkillSteps([stored], readSkillUse('u-me'), Date.now())).toEqual([]);
    await acceptAddition(deps, ME, stored.id);
    stored = (await repository.load(ME)).skills[0]!;
    expect(stored.version).toBe(2);
    expect(readText(stored.instructions)).toBe('检查引用格式\n只看正文里的引用，不看参考文献表');
    expect(stored.challenger).toBeUndefined();
    expect(stored.history?.map((h) => h.version)).toEqual([1]);

    await restoreSkillVersion(deps, ME, stored.id, 1);
    stored = (await repository.load(ME)).skills[0]!;
    expect(stored.version).toBe(3);
    expect(readText(stored.instructions)).toBe('检查引用格式');
    expect(stored.history?.map((h) => h.version)).toEqual([1, 2]);
  });

  it('a skill the tidy-up may improve: after 6 uses each, the addition stays only if asked again clearly less', () => {
    const at = new Date(T0).toISOString();
    const skill = {
      id: 's',
      container: ME,
      createdBy: userActor('u-me'),
      updatedBy: userActor('u-me'),
      createdAt: at,
      updatedAt: at,
      visibility: 'private' as const,
      name: '查引用',
      summary: '',
      instructions: plainText('检查引用格式'),
      params: [],
      origin: 'distilled' as const,
      scope: 'personal' as const,
      version: 1,
      sharedFrom: null,
      sources: [{ type: 'answer' as const, id: 'a' }],
      challenger: { instructions: plainText('检查引用格式\n只看正文'), added: '只看正文', why: '', sources: [], startedAt: at, fromVersion: 1, fingerprint: 'add:只看正文' },
    };
    const turns = (againTrying: number, againCurrent: number) =>
      Array.from({ length: TRY_USES * 2 }, (_, i) => {
        const arm = i % 2 ? 'current' : 'trying';
        const k = Math.floor(i / 2);
        return use(T0 + i + 1, arm, arm === 'trying' ? k < againTrying : k < againCurrent, `c${i}`);
      });
    expect(planSkillSteps([skill], { s: turns(0, 3) }, T0 + DAY)).toEqual([{ op: 'keep-addition', skillId: 's' }]);
    expect(planSkillSteps([skill], { s: turns(2, 3) }, T0 + DAY)).toEqual([{ op: 'drop-addition', skillId: 's' }]);
    expect(planSkillSteps([skill], { s: turns(0, 3).slice(0, 8) }, T0 + DAY)).toEqual([]);
  });
});
