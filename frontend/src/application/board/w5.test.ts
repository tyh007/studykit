/**
 * v0.6 W5: writing-alone areas, snapshots and "what changed", the meeting
 * agenda, and disagreement cards raised from the conversation.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { itemIdFor } from '../../domain/board';
import { decisionRef, disagreementRef, freeRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import type { BoardRepository } from '../../repositories/board';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { clashGuesses, discussionStatus } from '../../features/conversation/status';
import { makeResearchProject } from '../../domain/__fixtures__/domain-fixtures';
import { MemoryResearchRepository } from '../research/researchRepository';
import { postMessage, overturnDecision, confirmDecision } from '../conversation/conversationUseCases';
import { addFreeCard, editFreeCardText, moveItems, removeGroup, removeItems, type BoardDeps } from './boardUseCases';
import { AloneZoneError, aloneZoneAt, hideUnrevealed, revealZone, startAloneZone } from './aloneZones';
import { compareMoments, describeBoardCards, isEmptyDiff, momentNow, takeSnapshot } from './snapshots';
import { addAgendaCard, agendaText, buildMeetingAgenda, AGENDA_SECTION_LIMIT, type AgendaPhrases } from './meetingAgenda';
import { raiseFromClash, settleWithDecision } from './disagreementCards';

const P = projectContainer(null, 'p1');
const BOUNDS = { x: 0, y: 0, w: 880, h: 560 };

let repository: BoardRepository;
let n = 0;
let tick = 0;
const as = (userId: string): BoardDeps => ({
  repository,
  actor: userActor(userId),
  newId: (prefix) => `${prefix}_${++n}`,
  now: () => new Date(Date.UTC(2026, 11, 4, 10, 0, tick++)).toISOString(),
});

beforeEach(() => {
  repository = createBoardRepository(createInMemoryBoardRecordStore());
  n = 0;
  tick = 0;
});

describe('writing alone', () => {
  it('each member sees only their own cards in the area, and how many the others wrote', async () => {
    const zone = await startAloneZone(as('u-a'), P, { name: 'Methods', bounds: BOUNDS });
    await addFreeCard(as('u-a'), P, { x: 10, y: 10, text: 'A1', aloneIn: zone.id });
    await addFreeCard(as('u-b'), P, { x: 300, y: 10, text: 'B1', aloneIn: zone.id });
    await addFreeCard(as('u-b'), P, { x: 300, y: 200, text: 'B2', aloneIn: zone.id });
    await addFreeCard(as('u-b'), P, { x: 2000, y: 10, text: 'outside' });
    const state = await repository.load(P);

    const forA = hideUnrevealed(state, 'u-a');
    expect(forA.state.freeCards.map((c) => readText(c.text)).sort()).toEqual(['A1', 'outside']);
    expect(forA.state.items).toHaveLength(2);
    expect(Object.fromEntries(forA.tallies.get(zone.id)!)).toEqual({ 'u-a': 1, 'u-b': 2 });

    const forB = hideUnrevealed(state, 'u-b');
    expect(forB.state.freeCards.map((c) => readText(c.text)).sort()).toEqual(['B1', 'B2', 'outside']);
  });

  it('once revealed, everyone sees every card, and a later card is an ordinary one', async () => {
    const zone = await startAloneZone(as('u-a'), P, { name: 'Methods', bounds: BOUNDS });
    await addFreeCard(as('u-b'), P, { x: 300, y: 10, text: 'B1', aloneIn: zone.id });
    const revealed = await revealZone(as('u-a'), P, zone.id);
    expect(revealed.revealedAt).toBeTruthy();
    const { card } = await addFreeCard(as('u-b'), P, { x: 300, y: 200, text: 'B2', aloneIn: zone.id });
    expect(card.aloneIn).toBeUndefined();
    const state = await repository.load(P);
    expect(hideUnrevealed(state, 'u-a').state.freeCards).toHaveLength(2);
    expect(aloneZoneAt(state.groups, { x: 10, y: 10 })).toBeNull();
  });

  it('only the person who started the area can reveal it', async () => {
    const zone = await startAloneZone(as('u-a'), P, { name: 'Methods', bounds: BOUNDS });
    await expect(revealZone(as('u-b'), P, zone.id)).rejects.toBeInstanceOf(AloneZoneError);
    const state = await repository.load(P);
    expect(aloneZoneAt(state.groups, { x: 10, y: 10 })?.id).toBe(zone.id);
  });

  it('a card whose area was removed is no longer hidden', async () => {
    const zone = await startAloneZone(as('u-a'), P, { name: 'Methods', bounds: BOUNDS });
    await addFreeCard(as('u-b'), P, { x: 300, y: 10, text: 'B1', aloneIn: zone.id });
    await removeGroup(as('u-a'), P, zone.id);
    expect(hideUnrevealed(await repository.load(P), 'u-a').state.freeCards).toHaveLength(1);
  });
});

describe('snapshots and what changed', () => {
  it('a snapshot keeps what each card said, and leaves out cards still hidden in an area', async () => {
    const zone = await startAloneZone(as('u-a'), P, { name: 'Methods', bounds: BOUNDS });
    await addFreeCard(as('u-b'), P, { x: 300, y: 10, text: 'secret', aloneIn: zone.id });
    await addFreeCard(as('u-a'), P, { x: 2000, y: 10, text: 'Use a diary' });
    const state = await repository.load(P);
    const snap = await takeSnapshot(as('u-a'), P, { label: 'Meeting 1', describe: describeBoardCards(state) });
    expect(snap.items.map((i) => i.title)).toEqual(['Use a diary']);
    expect(snap.headSeq).toBeNull();
  });

  it('reads the change in words: added, removed, reworded, decided, overturned, moved', async () => {
    const keep = await addFreeCard(as('u-a'), P, { x: 0, y: 0, text: 'Sample 20 people' });
    const gone = await addFreeCard(as('u-a'), P, { x: 400, y: 0, text: 'Pilot first' });
    const old = await confirmDecision(as('u-a'), P, { statement: 'Use method A', messageIds: [], at: { x: 0, y: 400 } });
    const before = await repository.load(P);
    const snap = await takeSnapshot(as('u-a'), P, { label: 'Meeting 1', describe: describeBoardCards(before) });

    await editFreeCardText(as('u-a'), P, keep.card.id, 'Sample 40 people');
    await removeItems(as('u-a'), P, [gone.item.id]);
    await addFreeCard(as('u-a'), P, { x: 800, y: 0, text: 'Ask the ethics board' });
    await moveItems(as('u-a'), P, [{ itemId: keep.item.id, x: 100, y: 100 }]);
    const replacement = await overturnDecision(as('u-a'), P, { decisionId: old.id, statement: 'Use method B', reasons: [] });

    const after = await repository.load(P);
    const diff = compareMoments(snap, momentNow(after, describeBoardCards(after)));
    expect(diff.added.map((c) => c.title)).toEqual(expect.arrayContaining(['Ask the ethics board', 'Use method B']));
    expect(diff.removed.map((c) => c.title)).toEqual(['Pilot first']);
    expect(diff.reworded).toEqual([{ ref: freeRef(keep.card.id), title: 'Sample 40 people', before: 'Sample 20 people' }]);
    expect(diff.changedState).toEqual([{ ref: decisionRef(old.id), title: 'Use method A', before: 'active', after: 'overturned' }]);
    expect(diff.decided).toEqual([replacement.id]);
    expect(diff.overturned).toEqual([old.id]);
    expect(diff.moved).toBe(1);
  });

  it('nothing changed reads as nothing changed; small nudges are not moves', async () => {
    const { item } = await addFreeCard(as('u-a'), P, { x: 0, y: 0, text: 'One' });
    const state = await repository.load(P);
    const snap = await takeSnapshot(as('u-a'), P, { label: 'M', describe: describeBoardCards(state) });
    await moveItems(as('u-a'), P, [{ itemId: item.id, x: 5, y: 5 }]);
    const now = await repository.load(P);
    expect(isEmptyDiff(compareMoments(snap, momentNow(now, describeBoardCards(now))))).toBe(true);
  });
});

describe('meeting agenda', () => {
  const phrases: AgendaPhrases = {
    title: 'Agenda',
    since: (label) => (label ? `Since ${label}` : 'First meeting'),
    heading: (kind) => `## ${kind}`,
    more: (count) => `+${count} more`,
    nothing: 'Nothing to discuss',
  };

  it('puts disagreements first, then questions, what was decided since the last meeting, to-dos and gaps', async () => {
    const q = await postMessage(as('u-a'), P, { body: 'Do we need a control group?', replyTo: null, about: null, embeds: [], skillId: null });
    const old = await confirmDecision(as('u-a'), P, { statement: 'Old decision', messageIds: [], at: { x: 0, y: 0 } });
    const before = await repository.load(P);
    const lastMeeting = await takeSnapshot(as('u-a'), P, { label: 'Meeting 1', describe: describeBoardCards(before) });
    const fresh = await confirmDecision(as('u-a'), P, { statement: 'New decision', messageIds: [], at: { x: 400, y: 0 } });
    const state = await repository.load(P);
    const status = discussionStatus(state, { group: true });

    const agenda = buildMeetingAgenda({
      status,
      openDisagreements: [{ id: 'dis-1', question: 'Is 20 people enough?' }],
      decisions: state.decisions,
      lastMeeting,
      gaps: ['No source for claim 2'],
    });
    expect(agenda.since?.label).toBe('Meeting 1');
    expect(agenda.sections.map((s) => s.kind)).toEqual(['disagreements', 'questions', 'decided', 'gaps']);
    expect(agenda.sections[0]!.lines[0]).toMatchObject({ text: 'Is 20 people enough?', ref: disagreementRef('dis-1') });
    expect(agenda.sections[1]!.lines[0]!.messageIds).toEqual([q.id]);
    expect(agenda.sections[2]!.lines.map((l) => l.text)).toEqual(['New decision']);
    expect(agenda.sections[2]!.lines.map((l) => l.ref)).toEqual([decisionRef(fresh.id)]);
    expect(old.id).not.toBe(fresh.id);

    const text = agendaText(agenda, phrases);
    expect(text.split('\n').slice(0, 4)).toEqual(['Agenda', 'Since Meeting 1', '', '## disagreements']);
    const { card, item } = await addAgendaCard(as('u-a'), P, { text, at: { x: 0, y: 800 } });
    expect(card.mark).toBe('agenda');
    expect(item.id).toBe(itemIdFor(P, freeRef(card.id)));
  });

  it('lists at most a few lines a section, and says when there is nothing', () => {
    const status = { ...emptyStatus(), todos: Array.from({ length: AGENDA_SECTION_LIMIT + 3 }, (_, i) => ({ id: `t${i}`, text: `todo ${i}`, messageIds: [], card: null, assignee: null })) };
    const agenda = buildMeetingAgenda({ status, openDisagreements: [], decisions: [], lastMeeting: null, gaps: [] });
    const text = agendaText(agenda, phrases);
    expect(text).toContain('First meeting');
    expect(text).toContain('+3 more');
    expect(agendaText(buildMeetingAgenda({ status: emptyStatus(), openDisagreements: [], decisions: [], lastMeeting: null, gaps: [] }), phrases)).toContain('Nothing to discuss');
  });
});

function emptyStatus(): ReturnType<typeof discussionStatus> {
  return { guessedBy: 'rules', disagreements: [], clashes: [], focus: null, focusSetBy: null, settled: [], seemsSettled: [], openQuestions: [], todos: [], offTopic: null };
}

describe('disagreements from the conversation', () => {
  const say = (userId: string, body: string, replyTo: string | null = null) => postMessage(as(userId), P, { body, replyTo, about: null, embeds: [], skillId: null });

  it('guesses a disagreement between two members, with both sides linked to their messages', async () => {
    const a = await say('u-a', 'Twenty people is enough for a pilot.');
    const b = await say('u-b', '我不同意，二十个人太少了。');
    await say('u-b', 'I disagree with myself sometimes.');
    await say('u-a', "I don't agree, but fine.");
    const clashes = clashGuesses((await repository.load(P)).messages);
    expect(clashes).toHaveLength(2);
    // Not an agreement, though it has the word.
    expect(discussionStatus(await repository.load(P)).seemsSettled).toEqual([]);
    expect(clashes[0]).toMatchObject({ id: `clash:${a.id}`, messageIds: [a.id, b.id] });
    expect(clashes[0]!.sides.map((s) => [s.userId, s.messageId])).toEqual([
      ['u-a', a.id],
      ['u-b', b.id],
    ]);
    // Only for a group, and gone once dismissed or raised.
    expect(discussionStatus(await repository.load(P)).clashes).toEqual([]);
    expect(discussionStatus(await repository.load(P), { group: true }).clashes).toHaveLength(2);
  });

  it('raising it makes a disagreement card with both views; settling it can make a decision card, kept on record', async () => {
    const research = new MemoryResearchRepository();
    await research.transact(async (tx) => tx.putProject(makeResearchProject({ id: 'p1' })));
    const a = await say('u-a', 'Twenty people is enough for a pilot.');
    const b = await say('u-b', 'I disagree, twenty is too few.');
    const clash = clashGuesses((await repository.load(P)).messages)[0]!;
    const deps = { board: as('u-a'), container: P, research, projectId: 'p1', idFactory: (p: string) => `${p}-${++n}` };

    const { disagreement, card } = await raiseFromClash(deps, { clash, names: { 'u-a': 'Ana', 'u-b': 'Ben' }, at: { inbox: 'other', name: 'Conversation' } });
    expect(card).toEqual(disagreementRef(disagreement.id));
    expect(disagreement.fromMessages).toEqual([a.id, b.id]);
    const positions = await research.listDisagreementPositions({ disagreementId: disagreement.id });
    expect(positions.map((p) => [p.holder, p.holderId, p.fromMessages])).toEqual([
      ['Ana', 'u-a', [a.id]],
      ['Ben', 'u-b', [b.id]],
    ]);
    let state = await repository.load(P);
    expect(state.items.some((i) => i.ref.kind === 'disagreement' && i.ref.id === disagreement.id)).toBe(true);
    // Raised: no longer a guess.
    expect(discussionStatus(state, { group: true }).clashes).toEqual([]);

    const { decision } = await settleWithDecision(deps, {
      disagreementId: disagreement.id,
      summary: 'Pilot with 20, then 40 for the study',
      positionId: null,
      decide: true,
      messageIds: [a.id, b.id, a.id],
      participants: ['u-a', 'u-b'],
      at: { x: 0, y: 600 },
    });
    expect(decision).not.toBeNull();
    expect(decision!.reasons).toEqual(
      expect.arrayContaining([
        { type: 'message', id: a.id },
        { type: 'message', id: b.id },
        expect.objectContaining({ type: 'card' }),
      ]),
    );
    expect(decision!.participants).toEqual(expect.arrayContaining(['u-a', 'u-b']));
    const kept = await research.getDisagreement(disagreement.id);
    expect(kept).toMatchObject({ status: 'settled', decisionId: decision!.id });
    state = await repository.load(P);
    expect(state.decisions.map((d) => d.id)).toContain(decision!.id);
  });
});
