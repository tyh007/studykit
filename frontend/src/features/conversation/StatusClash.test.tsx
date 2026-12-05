/**
 * v0.6 W5: the status's disagreements block — open disagreements on the
 * board, and guessed ones from the conversation, which a member raises as
 * a card or dismisses.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disagreementRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import type { BoardRepository } from '../../repositories/board';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { placeDisagreement, postMessage } from '../../application/conversation/conversationUseCases';
import { DiscussionStatus } from './DiscussionStatus';

const P = projectContainer(null, 'p1');
let repository: BoardRepository;
let n = 0;
const as = (userId: string): BoardDeps => ({ repository, actor: userActor(userId), newId: (prefix) => `${prefix}_${++n}` });
const say = (userId: string, body: string) => postMessage(as(userId), P, { body, replyTo: null, about: null, embeds: [], skillId: null });

beforeEach(() => {
  localStorage.clear();
  repository = createBoardRepository(createInMemoryBoardRecordStore());
});
afterEach(cleanup);

async function show(options: { role?: string; onRaiseClash?: () => Promise<ReturnType<typeof disagreementRef>>; disagreements?: { id: string; question: string; status: 'open' | 'settled' }[] } = {}) {
  const onShowMessage = vi.fn();
  const onShowCard = vi.fn();
  render(
    <DiscussionStatus
      deps={as('u-a')}
      container={P}
      state={await repository.load(P)}
      names={{ 'u-a': 'Ana', 'u-b': 'Ben' }}
      projectQuestion=""
      onShowMessage={onShowMessage}
      onShowCard={onShowCard}
      group
      {...(options.role ? { role: options.role } : {})}
      {...(options.onRaiseClash ? { onRaiseClash: options.onRaiseClash } : {})}
      {...(options.disagreements ? { disagreements: options.disagreements } : {})}
    />,
  );
  return { onShowMessage, onShowCard };
}

describe('disagreements in the discussion status', () => {
  it('shows both sides of a guessed disagreement, each leading to its message; raising it opens the card', async () => {
    const a = await say('u-a', 'Twenty people is enough.');
    const b = await say('u-b', '我不同意，太少了。');
    const onRaiseClash = vi.fn(async () => disagreementRef('dis-1'));
    const { onShowMessage, onShowCard } = await show({ onRaiseClash });
    const sides = screen.getAllByTestId('status-clash-side');
    expect(sides.map((s) => s.textContent)).toEqual(['You: Twenty people is enough.', 'Ben: 我不同意，太少了。']);
    fireEvent.click(sides[1]!);
    expect(onShowMessage).toHaveBeenCalledWith(b.id);
    fireEvent.click(screen.getByTestId('status-raise'));
    await waitFor(() => expect(onShowCard).toHaveBeenCalledWith(disagreementRef('dis-1')));
    expect(onRaiseClash).toHaveBeenCalledWith(expect.objectContaining({ messageIds: [a.id, b.id] }));
  });

  it('"not a disagreement" is kept, and the guess does not come back', async () => {
    const a = await say('u-a', 'Twenty people is enough.');
    await say('u-b', 'I disagree.');
    await show();
    fireEvent.click(screen.getByTestId('status-not-clash'));
    await waitFor(async () => expect((await repository.load(P)).verdicts.map((v) => [v.subject, v.verdict])).toEqual([[`clash:${a.id}`, 'dismissed']]));
    cleanup();
    await show();
    expect(screen.queryByTestId('status-clash')).toBeNull();
  });

  it('a commenter sees the guess but cannot raise it', async () => {
    await say('u-a', 'Twenty people is enough.');
    await say('u-b', 'I disagree.');
    await show({ role: 'commenter', onRaiseClash: async () => disagreementRef('x') });
    expect(screen.getByTestId('status-clash')).toBeTruthy();
    expect(screen.queryByTestId('status-raise')).toBeNull();
  });

  it('lists open disagreements on the board', async () => {
    await placeDisagreement(as('u-a'), P, { disagreementId: 'dis-1', at: { x: 0, y: 0 } });
    await show({ disagreements: [{ id: 'dis-1', question: 'Is twenty enough?', status: 'open' }, { id: 'dis-2', question: 'Not on the board', status: 'open' }] });
    const block = screen.getByTestId('status-disagreements');
    expect(block.textContent).toContain('Is twenty enough?');
    expect(block.textContent).not.toContain('Not on the board');
  });
});
