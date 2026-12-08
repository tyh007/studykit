/**
 * v0.6 W5 on a real board: a writing-alone area hides other members'
 * cards until it is revealed; the palette makes a meeting agenda, keeps a
 * snapshot, and compares the board with it.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import type { BoardRepository } from '../../repositories/board';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { addFreeCard, editFreeCardText, type BoardDeps } from '../../application/board/boardUseCases';
import { startAloneZone } from '../../application/board/aloneZones';
import { postMessage } from '../../application/conversation/conversationUseCases';
import { BoardView } from './BoardView';
import { EMPTY_BOARD_CONTENT } from './content';

const P = projectContainer(null, 'p1');
const content = { ...EMPTY_BOARD_CONTENT, loaded: true };

let repository: BoardRepository;
let n = 0;
const as = (userId: string): BoardDeps => ({ repository, actor: userActor(userId), newId: (prefix) => `${prefix}_${++n}` });

beforeEach(() => {
  localStorage.clear();
  repository = createBoardRepository(createInMemoryBoardRecordStore());
});
afterEach(cleanup);

const cmdK = () => fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
function runCommand(label: string) {
  cmdK();
  fireEvent.change(screen.getByTestId('board-palette-input'), { target: { value: label } });
  const option = screen.getAllByTestId('board-palette-option').find((o) => o.textContent?.includes(label));
  expect(option, label).toBeTruthy();
  fireEvent.click(option!);
}

describe('writing alone on the board', () => {
  async function setup(me: string) {
    const zone = await startAloneZone(as('u-a'), P, { name: 'Methods', bounds: { x: 0, y: 0, w: 880, h: 560 } });
    const mine = await addFreeCard(as('u-a'), P, { x: 20, y: 60, aloneIn: zone.id });
    await editFreeCardText(as('u-a'), P, mine.card.id, 'Ana: diary study');
    const theirs = await addFreeCard(as('u-b'), P, { x: 400, y: 60, aloneIn: zone.id });
    await editFreeCardText(as('u-b'), P, theirs.card.id, 'Ben: interviews');
    render(<BoardView deps={as(me)} container={P} content={content} actions={{ group: true, names: { 'u-a': 'Ana', 'u-b': 'Ben' } }} />);
    await waitFor(() => expect(screen.getByTestId('board-zone')).toBeTruthy());
    return zone;
  }

  it('hides the others’ cards and counts them; the starter reveals them all at once', async () => {
    await setup('u-a');
    const cards = () => screen.getAllByTestId('board-card').map((c) => c.textContent ?? '');
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(cards()[0]).toContain('Ana: diary study');
    expect(screen.getByTestId('board-zone-tally').textContent).toBe('You wrote 1 · others wrote 1');

    fireEvent.click(screen.getByTestId('board-zone-reveal'));
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(cards().join(' ')).toContain('Ben: interviews');
    expect(screen.queryByTestId('board-zone-reveal')).toBeNull();
    expect((await repository.load(P)).groups[0]!.revealedAt).toBeTruthy();
  });

  it('another member sees only their own card and cannot reveal', async () => {
    await setup('u-b');
    await waitFor(() => expect(screen.getAllByTestId('board-card')).toHaveLength(1));
    expect(screen.getByTestId('board-card').textContent).toContain('Ben: interviews');
    expect(screen.queryByTestId('board-zone-reveal')).toBeNull();
    expect(screen.getByTestId('board-zone').textContent).toContain('Ana reveals them');
  });
});

describe('group meetings from the palette', () => {
  it('makes an agenda card, keeps a snapshot, and shows what changed since', async () => {
    const first = await addFreeCard(as('u-a'), P, { x: 0, y: 0 });
    await editFreeCardText(as('u-a'), P, first.card.id, 'Do we need a control group?');
    await postMessage(as('u-b'), P, { body: 'Who books the lab?', replyTo: null, about: null, embeds: [], skillId: null });
    render(<BoardView deps={as('u-a')} container={P} content={content} actions={{ group: true }} />);
    await waitFor(() => expect(screen.getAllByTestId('board-card')).toHaveLength(1));

    runCommand('Group meeting agenda');
    await waitFor(async () => expect((await repository.load(P)).freeCards.filter((c) => c.mark === 'agenda')).toHaveLength(1));
    const agenda = (await repository.load(P)).freeCards.find((c) => c.mark === 'agenda')!;
    expect(readText(agenda.text)).toContain('First meeting on this board');
    expect(readText(agenda.text)).toContain('Open questions');
    expect(readText(agenda.text)).toContain('· Who books the lab?');

    // "Meeting over" on the agenda card keeps a snapshot.
    fireEvent.click(await screen.findByTestId('board-agenda-done'));
    await waitFor(async () => expect((await repository.load(P)).snapshots).toHaveLength(1));

    await editFreeCardText(as('u-a'), P, first.card.id, 'Do we need a waiting-list control?');
    runCommand('What changed since a snapshot');
    const panel = await screen.findByTestId('board-compare');
    await waitFor(() => expect(within(panel).getByTestId('compare-reworded').textContent).toContain('“Do we need a control group?” → “Do we need a waiting-list control?”'));
    fireEvent.click(within(panel).getByTestId('board-compare-close'));
    expect(screen.queryByTestId('board-compare')).toBeNull();
  });
});

describe('where the agenda card goes', () => {
  it('does not cover cards already on the board', async () => {
    for (const [x, y] of [[-300, -300], [-60, -300], [180, -300], [-300, -60], [-60, -60], [180, -60], [-300, 180], [-60, 180], [180, 180]] as const) {
      await addFreeCard(as('u-a'), P, { x, y });
    }
    render(<BoardView deps={as('u-a')} container={P} content={content} actions={{ group: true }} />);
    await waitFor(() => expect(screen.getAllByTestId('board-card')).toHaveLength(9));

    runCommand('Group meeting agenda');
    await waitFor(async () => expect((await repository.load(P)).freeCards.filter((c) => c.mark === 'agenda')).toHaveLength(1));
    const state = await repository.load(P);
    const agendaId = state.freeCards.find((c) => c.mark === 'agenda')!.id;
    const agenda = state.items.find((i) => i.ref.kind === 'free' && i.ref.id === agendaId)!;
    for (const other of state.items.filter((i) => i !== agenda)) {
      const apart = agenda.x >= other.x + other.w || other.x >= agenda.x + agenda.w || agenda.y >= other.y + other.h || other.y >= agenda.y + agenda.h;
      expect(apart, `agenda covers ${other.id}`).toBe(true);
    }
  });
});
