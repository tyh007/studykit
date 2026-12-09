import { beforeEach, describe, expect, it } from 'vitest';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { skillChoices } from '../../domain/skills';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { roleCan } from '../sync/registry';
import { postMessage } from '../conversation/conversationUseCases';
import { buildAskMessages } from '../conversation/askAi';
import { answerStyleFor, myAnswerStyle, setCourseAnswerStyle, setMyAnswerStyle } from './answerStyle';
import { EMPTY_REVIEW, oftenTurned, withFlipped, withSeeAgain } from './courseReview';
import { addFreeCard } from '../board/boardUseCases';

const C = projectContainer(null, 'course-1');

beforeEach(() => localStorage.clear());

function setup() {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps = { repository, actor: userActor('u-teacher'), newId: (p: string) => `${p}_${++n}` };
  return { repository, deps };
}

describe('how the AI answers in a course (S5: D1, D2)', () => {
  it('each person picks; the teacher may set the default and whether students may change it', async () => {
    const { repository, deps } = setup();
    expect(answerStyleFor(null, null, false)).toEqual({ style: 'direct', fixed: false });

    setMyAnswerStyle('u-student', 'course-1', 'hint');
    expect(myAnswerStyle('u-student', 'course-1')).toBe('hint');
    expect(myAnswerStyle('u-student', 'course-2')).toBeNull();

    await setCourseAnswerStyle(deps, C, { answerStyle: 'outline', studentsMayChange: true });
    let setting = (await repository.load(C)).courseSetting;
    expect(setting).toMatchObject({ answerStyle: 'outline', studentsMayChange: true });
    // A default: students who chose keep their choice; others get the default.
    expect(answerStyleFor(setting, 'hint', false)).toEqual({ style: 'hint', fixed: false });
    expect(answerStyleFor(setting, null, false)).toEqual({ style: 'outline', fixed: false });

    await setCourseAnswerStyle(deps, C, { answerStyle: 'quiz', studentsMayChange: false });
    setting = (await repository.load(C)).courseSetting;
    expect(answerStyleFor(setting, 'hint', false)).toEqual({ style: 'quiz', fixed: true });
    // The teacher still chooses for themself.
    expect(answerStyleFor(setting, 'direct', true)).toEqual({ style: 'direct', fixed: false });

    // Only the owner (the teacher) may write it; the server reads the same rule.
    expect(roleCan('owner', 'course.settings')).toBe(true);
    expect(['editor', 'commenter', 'viewer', 'supervisor'].some((r) => roleCan(r, 'course.settings'))).toBe(false);
  });

  it('the style and the course rules reach the model; a skill or tidy-up goes first; nothing outside a course', async () => {
    const { deps } = setup();
    const question = await postMessage(deps, C, { body: '@AI 工作记忆和短期记忆有什么区别？' });
    const system = (input: Partial<Parameters<typeof buildAskMessages>[0]>) => buildAskMessages({ question, history: [], cards: [], ...input }).messages[0]!.content;

    expect(system({ course: true, answerStyle: 'hint' })).toContain('give a hint that points the way');
    expect(system({ course: true, answerStyle: 'hint' })).toContain('do not grade, praise, lecture or set work');
    expect(system({ course: true, answerStyle: 'direct' })).not.toContain('How to answer here');
    expect(system({ answerStyle: 'quiz' })).not.toContain('How to answer here');
    expect(system({ answerStyle: 'quiz' })).not.toContain('This is a course');
    const skill = skillChoices([], undefined, { course: true }).find((s) => s.id === 'builtin:simpler')!;
    expect(system({ course: true, answerStyle: 'quiz', skill })).not.toContain('How to answer here');
  });

  it('the two study skills are listed only in a course', () => {
    const ids = (course: boolean) => skillChoices([], undefined, { course }).map((s) => s.id);
    expect(ids(true)).toEqual(expect.arrayContaining(['builtin:quiz', 'builtin:simpler']));
    expect(ids(false)).not.toContain('builtin:quiz');
    expect(ids(false)).not.toContain('builtin:simpler');
  });
});

describe('questions I keep coming back to (S5, study plan §5)', () => {
  it('turned over often, or labelled "see again" by me; most turned first', async () => {
    const { repository, deps } = setup();
    await addFreeCard(deps, C, { x: 0, y: 0, text: '工作记忆的容量是多少？', mark: 'question' });
    await addFreeCard(deps, C, { x: 0, y: 0, text: '什么是组块？', mark: 'question' });
    await addFreeCard(deps, C, { x: 0, y: 0, text: '只翻过一次？', mark: 'question' });
    const cards = (await repository.load(C)).freeCards;
    const id = (text: string) => cards.find((c) => readText(c.text).includes(text))!.id;
    let review = EMPTY_REVIEW;
    for (let i = 0; i < 4; i++) review = withFlipped(review, id('容量'), `2026-12-0${i + 1}T10:00:00Z`);
    review = withFlipped(review, id('一次'), '2026-12-01T10:00:00Z');
    review = withSeeAgain(review, id('组块'), true);
    expect(review.turns?.[id('容量')]).toBe(4);
    expect(oftenTurned(cards, review).map((x) => x.card.id)).toEqual([id('容量'), id('组块')]);
  });
});
