import { describe, expect, it } from 'vitest';
import { checkBoardEntity, itemIdFor } from '../../domain/board';
import { decisionRef } from '../../domain/canvas';
import { conversationIdFor } from '../../domain/conversation';
import { personalContainer, userActor, type Actor } from '../../domain/entityMeta';
import { BUILTIN_SKILLS, skillAsText, skillChoices, skillFromText } from '../../domain/skills';
import { plainText, readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { BoardWriteError } from '../../repositories/board';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import type { BoardDeps } from '../board/boardUseCases';
import {
  answerJudgement,
  confirmDecision,
  confirmMemory,
  dismissDraft,
  markMessage,
  overturnDecision,
  placeDraft,
  postAnswer,
  postMessage,
  proposeMemory,
  quoteToBoard,
  rememberDraftForMe,
  removeSkill,
  saveSkill,
  shareSkill,
  setFocus,
  undoDraftOutcome,
  inboxGroupId,
  unmark,
} from './conversationUseCases';

const P = projectContainer(null, 'p1');
const ME = userActor('u-me');
const AI: Actor = { kind: 'ai', userId: 'u-me', provider: 'test', model: 'm' };

function setup() {
  const store = createInMemoryBoardRecordStore();
  const repository = createBoardRepository(store);
  let n = 0;
  let t = 0;
  const deps = (actor: Actor = ME): BoardDeps => ({
    repository,
    actor,
    newId: (prefix) => `${prefix}_${++n}`,
    now: () => new Date(Date.UTC(2026, 11, 4, 12, 0, t++)).toISOString(),
  });
  return { repository, store, deps };
}

async function askAndAnswer(s: ReturnType<typeof setup>) {
  const question = await postMessage(s.deps(), P, { body: 'Shall we use method A?' });
  const answer = await postAnswer(s.deps(), P, {
    answers: question.id,
    body: 'Sounds like A.',
    provider: 'test',
    model: 'm',
    context: [{ kind: 'message', id: question.id, label: 'Your question' }],
    skillId: 'builtin:skeptic',
    drafts: [
      { kind: 'decision', text: 'Use method A', sourceMessageIds: [question.id] },
      { kind: 'question', text: 'Is the sample big enough?', sourceMessageIds: [question.id] },
      { kind: 'memory', text: 'We reject single-source claims', sourceMessageIds: [question.id] },
    ],
  });
  const drafts = answer.embeds.flatMap((e) => (e.type === 'draft' ? [e.draft] : []));
  return { question, answer, drafts };
}

describe('messages', () => {
  it('a member posts; the AI answers on their behalf with draft cards and what it used', async () => {
    const s = setup();
    const { question, answer, drafts } = await askAndAnswer(s);
    const state = await s.repository.load(P);
    expect(state.conversation?.id).toBe(conversationIdFor(P));
    expect(state.messages.map((m) => m.id)).toEqual([question.id, answer.id]);
    expect(answer.createdBy).toEqual(AI);
    expect(answer.ai).toMatchObject({ answers: question.id, skillId: 'builtin:skeptic', status: 'complete' });
    expect(drafts).toHaveLength(3);
    // Nothing reached the board.
    expect(state.items).toEqual([]);
  });

  it('messages never change once written', async () => {
    const s = setup();
    const message = await postMessage(s.deps(), P, { body: 'hello' });
    await expect(
      s.repository.transact(P, (tx) => tx.save('message', { ...message, body: plainText('edited') })),
    ).rejects.toBeInstanceOf(BoardWriteError);
  });

  it('the AI cannot post as a member, mark, place drafts, decide or confirm memory', async () => {
    const s = setup();
    const { question, drafts } = await askAndAnswer(s);
    const ai = s.deps(AI);
    await expect(postMessage(ai, P, { body: 'x' })).rejects.toMatchObject({ problem: 'not-a-person' });
    await expect(markMessage(ai, P, { messageId: question.id, kind: 'decision', at: { x: 0, y: 0 } })).rejects.toMatchObject({ problem: 'not-a-person' });
    await expect(placeDraft(ai, P, { messageId: question.id, draftId: drafts[0]!.draftId, at: { x: 0, y: 0 } })).rejects.toMatchObject({ problem: 'not-a-person' });
    await expect(confirmDecision(ai, P, { statement: 'x', messageIds: [], at: { x: 0, y: 0 } })).rejects.toMatchObject({ problem: 'not-a-person' });
    // Even writing the record directly is refused at the boundary.
    const forged = { ...(await s.repository.load(P)).messages[0]!, id: 'msg_forged', createdBy: AI, updatedBy: AI };
    expect(checkBoardEntity('message', forged)).toContain('ai is present exactly when the AI wrote the message');
  });

  it('only an AI answer carries draft cards', async () => {
    const s = setup();
    await expect(
      postMessage(s.deps(), P, { body: 'x', embeds: [{ type: 'draft', draft: { draftId: 'd', kind: 'idea', text: 'x', sourceMessageIds: [] } }] }),
    ).rejects.toBeInstanceOf(BoardWriteError);
  });
});

describe('conversation → board', () => {
  it('marking a message as a question puts a linked card on the board; undo takes both back', async () => {
    const s = setup();
    const message = await postMessage(s.deps(), P, { body: 'Is the effect real in older adults?' });
    const { mark, card } = await markMessage(s.deps(), P, { messageId: message.id, kind: 'question', at: { x: 10, y: 20 } });
    let state = await s.repository.load(P);
    expect(state.marks).toHaveLength(1);
    expect(state.items.map((i) => i.ref)).toEqual([card]);
    expect(state.freeCards[0]).toMatchObject({ hintRole: 'question', mark: 'question', fromMessages: [message.id] });
    expect(readText(state.freeCards[0]!.text)).toBe('Is the effect real in older adults?');
    // The message itself is untouched.
    expect(state.messages[0]).toEqual(message);

    await unmark(s.deps(), P, mark.id);
    state = await s.repository.load(P);
    expect(state.marks).toEqual([]);
    expect(state.items).toEqual([]);
    expect(state.freeCards).toEqual([]);
  });

  it('marking a decision makes a confirmed decision card citing the message', async () => {
    const s = setup();
    const message = await postMessage(s.deps(), P, { body: 'Let us use method A, not B.' });
    const { card } = await markMessage(s.deps(), P, { messageId: message.id, kind: 'decision', excerpt: 'use method A', at: { x: 0, y: 0 } });
    const state = await s.repository.load(P);
    expect(card.kind).toBe('decision');
    expect(state.decisions[0]).toMatchObject({ status: 'active', reasons: [{ type: 'message', id: message.id }], confirmedBy: ME, participants: ['u-me'] });
    expect(readText(state.decisions[0]!.statement)).toBe('use method A');
    expect(state.items[0]!.id).toBe(itemIdFor(P, card));
  });

  it('someone else cannot undo my mark', async () => {
    const s = setup();
    const message = await postMessage(s.deps(), P, { body: 'todo: email the author' });
    const { mark } = await markMessage(s.deps(), P, { messageId: message.id, kind: 'todo', at: { x: 0, y: 0 } });
    await expect(unmark(s.deps(userActor('u-other')), P, mark.id)).rejects.toMatchObject({ problem: 'not-yours' });
  });

  it('dragging a message makes a quote card that links back', async () => {
    const s = setup();
    const message = await postMessage(s.deps(), P, { body: 'The 2019 study used a tiny sample.' });
    await quoteToBoard(s.deps(), P, { messageId: message.id, at: { x: 0, y: 0 } });
    expect((await s.repository.load(P)).freeCards[0]).toMatchObject({ mark: 'quote', fromMessages: [message.id] });
  });

  it('a draft reaches the board only through "put it on the board", once', async () => {
    const s = setup();
    const { answer, drafts, question } = await askAndAnswer(s);
    const placed = await placeDraft(s.deps(), P, { messageId: answer.id, draftId: drafts[1]!.draftId, at: { x: 0, y: 0 } });
    let state = await s.repository.load(P);
    expect(state.freeCards[0]).toMatchObject({ hintRole: 'question', fromMessages: [question.id] });
    expect(state.draftOutcomes[0]).toMatchObject({ outcome: 'placed', createdBy: ME });
    await expect(placeDraft(s.deps(), P, { messageId: answer.id, draftId: drafts[1]!.draftId, at: { x: 0, y: 0 } })).rejects.toMatchObject({
      problem: 'already-decided',
    });

    await undoDraftOutcome(s.deps(), P, placed.outcome.id);
    state = await s.repository.load(P);
    expect(state.freeCards).toEqual([]);
    expect(state.draftOutcomes).toEqual([]);

    await dismissDraft(s.deps(), P, { messageId: answer.id, draftId: drafts[1]!.draftId });
    expect((await s.repository.load(P)).draftOutcomes[0]).toMatchObject({ outcome: 'dismissed', result: null });
  });

  it('a decision draft, once placed, is a decision the person confirmed', async () => {
    const s = setup();
    const { answer, drafts, question } = await askAndAnswer(s);
    const { card } = await placeDraft(s.deps(), P, { messageId: answer.id, draftId: drafts[0]!.draftId, at: { x: 0, y: 0 } });
    const state = await s.repository.load(P);
    expect(card).toEqual(decisionRef(state.decisions[0]!.id));
    expect(state.decisions[0]).toMatchObject({ confirmedBy: ME, reasons: [{ type: 'message', id: question.id }] });
  });

  it('a memory draft becomes a draft memory, which counts only once confirmed', async () => {
    const s = setup();
    const { question, answer, drafts } = await askAndAnswer(s);
    const { memory, card } = await placeDraft(s.deps(), P, { messageId: answer.id, draftId: drafts[2]!.draftId, at: { x: 0, y: 0 } });
    expect(card).toBeNull();
    // Memory P0: the person's own words the memory was drawn from are linked too.
    expect(memory).toMatchObject({
      status: 'draft',
      layer: 'team',
      sources: [
        { type: 'answer', id: answer.id },
        { type: 'message', id: question.id },
      ],
    });
    const confirmed = await confirmMemory(s.deps(), P, memory!.id);
    expect(confirmed).toMatchObject({ status: 'active', confirmedBy: ME });
  });
});

describe('decisions and the discussion status', () => {
  it('confirming "seems settled" records the decision, its participants and the answer to the AI', async () => {
    const s = setup();
    const a = await postMessage(s.deps(), P, { body: 'A is better' });
    const b = await postMessage(s.deps(userActor('u-li')), P, { body: 'Agreed, A' });
    await confirmDecision(s.deps(), P, { statement: 'Use A', messageIds: [a.id, b.id], subject: 'settled:A', at: { x: 0, y: 0 } });
    const state = await s.repository.load(P);
    expect([...state.decisions[0]!.participants].sort()).toEqual(['u-li', 'u-me']);
    expect(state.verdicts[0]).toMatchObject({ subject: 'settled:A', verdict: 'confirmed' });
    expect(state.items).toHaveLength(1);
  });

  it('overturning links the old and new decision both ways', async () => {
    const s = setup();
    const m = await postMessage(s.deps(), P, { body: 'Use A' });
    const first = await confirmDecision(s.deps(), P, { statement: 'Use A', messageIds: [m.id], at: { x: 100, y: 100 } });
    const why = await postMessage(s.deps(), P, { body: 'A failed the pilot' });
    const second = await overturnDecision(s.deps(), P, { decisionId: first.id, statement: 'Use B', reasons: [{ type: 'message', id: why.id }] });
    const state = await s.repository.load(P);
    const old = state.decisions.find((d) => d.id === first.id)!;
    expect(old).toMatchObject({ status: 'overturned', supersededBy: second.id });
    expect(second.supersedes).toBe(first.id);
    expect(state.items.find((i) => i.ref.id === second.id)).toMatchObject({ x: 140, y: 140 });
  });

  it('an overturned decision without its replacement is refused', async () => {
    const s = setup();
    const m = await postMessage(s.deps(), P, { body: 'Use A' });
    const d = await confirmDecision(s.deps(), P, { statement: 'Use A', messageIds: [m.id], at: { x: 0, y: 0 } });
    await expect(s.repository.transact(P, (tx) => tx.save('decision', { ...d, status: 'overturned' }))).rejects.toBeInstanceOf(BoardWriteError);
  });

  it('only a person sets the focus, and who did it is kept', async () => {
    const s = setup();
    const c = await setFocus(s.deps(), P, '  Does sleep help memory?  ');
    expect(readText(c.focus!)).toBe('Does sleep help memory?');
    expect(c.focusSetBy).toEqual(ME);
    await expect(setFocus(s.deps(AI), P, 'x')).rejects.toMatchObject({ problem: 'not-a-person' });
    await answerJudgement(s.deps(), P, { subject: 'offtopic:1', verdict: 'on-topic', messageIds: [] });
    expect((await s.repository.load(P)).verdicts).toHaveLength(1);
  });
});

describe('memory and skills', () => {
  it('personal memory lives only in the personal container; every memory has a source', async () => {
    const s = setup();
    const me = personalContainer(null, 'me');
    const memory = await proposeMemory(s.deps(AI), me, { content: 'Prefers APA', layer: 'personal', sources: [{ type: 'message', id: 'm1' }] });
    expect(memory).toMatchObject({ status: 'draft', visibility: 'private' });
    await expect(proposeMemory(s.deps(), P, { content: 'x', layer: 'personal', sources: [{ type: 'message', id: 'm1' }] })).rejects.toBeInstanceOf(BoardWriteError);
    await expect(proposeMemory(s.deps(), P, { content: 'x', layer: 'team', sources: [] })).rejects.toBeInstanceOf(BoardWriteError);
  });

  it('a saved skill is versioned, scoped by its container, and exports as text', async () => {
    const s = setup();
    const v1 = await saveSkill(s.deps(), P, { name: 'Sample check', summary: 'Checks sample size', instructions: 'Ask about n.', origin: 'own' });
    const v2 = await saveSkill(s.deps(), P, { id: v1.id, name: 'Sample check', summary: 'Checks sample size', instructions: 'Ask about n and power.', origin: 'own' });
    expect(v1).toMatchObject({ version: 1, scope: 'team' });
    expect(v2).toMatchObject({ version: 2, id: v1.id });
    expect(skillAsText({ name: v2.name, summary: v2.summary, instructions: readText(v2.instructions), version: v2.version })).toContain('Ask about n and power.');
    const choices = skillChoices((await s.repository.load(P)).skills);
    expect(choices.map((c) => c.id)).toEqual([...BUILTIN_SKILLS.filter((b) => !b.courseOnly).map((b) => b.id), v1.id]);
    expect(choices.at(-1)).toMatchObject({ command: 'sample-check', scope: 'team' });
  });

  it('a stored skill cannot pose as a built-in one', async () => {
    const s = setup();
    await expect(saveSkill(s.deps(), P, { id: 'builtin:skeptic', name: 'x', summary: '', instructions: 'x', origin: 'own' })).rejects.toBeInstanceOf(BoardWriteError);
  });

  it('W7: "remember just for me" keeps the memory in the personal container, linked back to the project', async () => {
    const s = setup();
    const me = personalContainer(null, 'u-me');
    const { question, answer, drafts } = await askAndAnswer(s);
    const memory = await rememberDraftForMe(s.deps(), P, me, { messageId: answer.id, draftId: drafts[2]!.draftId });
    expect(memory).toMatchObject({
      layer: 'personal',
      status: 'active',
      visibility: 'private',
      confirmedBy: ME,
      sources: [
        { type: 'answer', id: answer.id, projectId: 'p1' },
        { type: 'message', id: question.id, projectId: 'p1' },
      ],
    });
    const project = await s.repository.load(P);
    // The project knows only that the draft was taken; nothing about what was remembered.
    expect(project.memories).toEqual([]);
    expect(project.draftOutcomes).toMatchObject([{ messageId: answer.id, draftId: drafts[2]!.draftId, outcome: 'placed', result: null }]);
    expect((await s.repository.load(me)).memories.map((m) => m.id)).toEqual([memory.id]);
    // Taken once only; and only memory drafts.
    await expect(rememberDraftForMe(s.deps(), P, me, { messageId: answer.id, draftId: drafts[2]!.draftId })).rejects.toMatchObject({ problem: 'already-decided' });
    await expect(rememberDraftForMe(s.deps(), P, me, { messageId: answer.id, draftId: drafts[1]!.draftId })).rejects.toMatchObject({ problem: 'not-memory' });
    await expect(rememberDraftForMe(s.deps(), P, P, { messageId: answer.id, draftId: drafts[1]!.draftId })).rejects.toMatchObject({ problem: 'not-personal' });
  });

  it('W7: sharing my skill puts a copy in the project that records its version; sharing again updates it', async () => {
    const s = setup();
    const me = personalContainer(null, 'u-me');
    const mine = await saveSkill(s.deps(), me, { name: 'Sample check', summary: 'n and power', instructions: 'Ask about n.', origin: 'own' });
    expect(mine.scope).toBe('personal');
    const copy = await shareSkill(s.deps(), P, mine);
    expect(copy).toMatchObject({ origin: 'shared', scope: 'team', sharedFrom: { skillId: mine.id, version: 1 }, version: 1 });
    const mine2 = await saveSkill(s.deps(), me, { id: mine.id, name: 'Sample check', summary: 'n and power', instructions: 'Ask about n and power.', origin: 'own' });
    const copy2 = await shareSkill(s.deps(), P, mine2);
    expect(copy2).toMatchObject({ id: copy.id, sharedFrom: { skillId: mine.id, version: 2 }, version: 2 });
    expect((await s.repository.load(P)).skills).toHaveLength(1);
    await expect(shareSkill(s.deps(), me, mine2)).rejects.toMatchObject({ problem: 'not-shared' });
    await removeSkill(s.deps(), P, copy.id);
    expect((await s.repository.load(P)).skills).toEqual([]);
    expect((await s.repository.load(me)).skills).toHaveLength(1);
  });

  it('W7: a skill exports as text with a front-matter header, and reads back', () => {
    const text = skillAsText({
      name: 'Sample check',
      summary: 'Checks\nsample size',
      instructions: 'Ask about n.\nThen power.',
      version: 3,
      params: [{ key: 'criteria', label: 'Inclusion criteria', required: true, defaultValue: null }],
    });
    expect(text.split('\n').slice(0, 7)).toEqual(['---', 'name: Sample check', 'description: Checks sample size', 'version: 3', 'params:', '  - criteria (required): Inclusion criteria', '---']);
    expect(skillFromText(text)).toEqual({
      name: 'Sample check',
      summary: 'Checks sample size',
      instructions: 'Ask about n.\nThen power.',
      params: [{ key: 'criteria', label: 'Inclusion criteria', required: true, defaultValue: null }],
    });
    expect(skillFromText('Just do it.')).toEqual({ name: '', summary: '', instructions: 'Just do it.', params: [] });
  });
});

describe('the conversation area on the board', () => {
  it('appears beside the cards on first use, one column per kind, and grows without overlaps', async () => {
    const s = setup();
    const { addFreeCard } = await import('../board/boardUseCases');
    await addFreeCard(s.deps(), P, { x: 0, y: 0, text: 'mine' });
    const m = await postMessage(s.deps(), P, { body: 'q?' });
    const name = 'From the conversation';
    const a = await markMessage(s.deps(), P, { messageId: m.id, kind: 'question', at: { inbox: 'question', name } });
    const b = await markMessage(s.deps(), P, { messageId: m.id, kind: 'question', at: { inbox: 'question', name } });
    const c = await markMessage(s.deps(), P, { messageId: m.id, kind: 'decision', at: { inbox: 'decision', name } });
    const state = await s.repository.load(P);
    const group = state.groups.find((g) => g.id === inboxGroupId(P))!;
    expect(group.name).toBe(name);
    expect(group.bounds.x).toBeGreaterThanOrEqual(240 + 120);
    const at = (ref: { id: string }) => state.items.find((i) => i.ref.id === ref.id)!;
    expect(at(a.card).x).toBe(at(b.card).x);
    expect(at(b.card).y).toBeGreaterThan(at(a.card).y);
    expect(at(c.card).x).toBeLessThan(at(a.card).x);
    expect(group.bounds.y + group.bounds.h).toBeGreaterThanOrEqual(at(b.card).y + at(b.card).h);
  });
});
