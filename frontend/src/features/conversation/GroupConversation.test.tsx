/**
 * v0.6 W3: the conversation in a shared project — who is here, who is
 * typing, drifting off the focus, to-dos given to members, and what is
 * for "me".
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type BoardDeps } from '../../application/board/boardUseCases';
import { assignTodo, markMessage, postMessage, setFocus } from '../../application/conversation/conversationUseCases';
import type { CanvasObjectRef } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { readText } from '../../domain/text';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import type { BoardRepository } from '../../repositories/board';
import { useBoardState } from '../board/useBoardState';
import { ConversationPanel, type ConversationPanelProps } from './ConversationPanel';
import { mentions, noticesFor } from './notifications';
import { discussionStatus, offTopicGuess, topicTerms } from './status';

const P = projectContainer(null, 'p1');
const NAMES = { 'u-me': 'Mei', 'u-li': 'Li', 'u-wang': 'Wang' };

function Harness(props: { deps: BoardDeps } & Partial<ConversationPanelProps>) {
  const load = useBoardState(props.deps, P);
  const state = load.status === 'ready' ? load.state : null;
  return (
    <ConversationPanel
      container={P}
      state={state}
      describe={(_ref: CanvasObjectRef) => null}
      router={null}
      ai="off"
      names={NAMES}
      solo={false}
      {...props}
    />
  );
}

function repo() {
  return createBoardRepository(createInMemoryBoardRecordStore());
}

let n = 0;
const as = (repository: BoardRepository, userId: string): BoardDeps => ({ repository, actor: userActor(userId), newId: (p) => `${p}_${++n}` });

async function say(repository: BoardRepository, userId: string, body: string) {
  return postMessage(as(repository, userId), P, { body, replyTo: null, about: null, embeds: [], skillId: null });
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('off-topic guess', () => {
  it('reads words in English and pairs of characters in Chinese', () => {
    expect([...topicTerms('Sampling the night-shift workers')]).toEqual(expect.arrayContaining(['sampl', 'night-shift', 'worker']));
    expect(topicTerms('睡眠与记忆').has('睡眠')).toBe(true);
    expect(topicTerms('the and for').size).toBe(0);
  });

  it('three messages in a row with nothing in common with the focus; answered once, it waits for a new run', async () => {
    const repository = repo();
    await setFocus(as(repository, 'u-me'), P, '睡眠对记忆巩固的影响');
    await say(repository, 'u-li', '睡眠时长怎么测量比较好？');
    expect(offTopicGuess(await repository.load(P), '睡眠对记忆巩固的影响', new Set())).toBeNull();
    await say(repository, 'u-wang', '下周的聚餐去哪家餐厅');
    await say(repository, 'u-li', '我想吃火锅，大家觉得呢');
    await say(repository, 'u-wang', '火锅可以，周五晚上吧');
    const state = await repository.load(P);
    const guess = offTopicGuess(state, '睡眠对记忆巩固的影响', new Set())!;
    expect(guess.messageIds).toHaveLength(3);
    expect(guess.text).toBe('下周的聚餐去哪家餐厅');
    // Answered ("not off topic"): the same run stays quiet.
    expect(offTopicGuess(state, '睡眠对记忆巩固的影响', new Set([guess.id]))).toBeNull();
    // Only in a group, and only when the group turned reminders on (off by default).
    expect(discussionStatus(state).offTopic).toBeNull();
    expect(discussionStatus(state, { group: true })?.offTopic).toBeNull();
    expect(discussionStatus(state, { group: true, driftReminder: true })?.offTopic?.id).toBe(guess.id);
  });

  it('asking the AI and very short replies do not count', async () => {
    const repository = repo();
    await setFocus(as(repository, 'u-me'), P, 'Sleep and memory consolidation');
    await say(repository, 'u-li', 'ok');
    await say(repository, 'u-li', '@AI what about lunch places');
    await say(repository, 'u-wang', 'Lunch at noon tomorrow?');
    expect(offTopicGuess(await repository.load(P), 'Sleep and memory consolidation', new Set())).toBeNull();
  });
});

describe('notices', () => {
  it('a mention by name, not part of a longer name; to-dos given by someone else', async () => {
    const repository = repo();
    const hi = await say(repository, 'u-li', '@Mei can you check the sample size?');
    const other = await say(repository, 'u-li', '@Meiling this one is not for Mei');
    expect(mentions(hi, 'Mei')).toBe(true);
    expect(mentions(other, 'Mei')).toBe(false);
    const todo = await say(repository, 'u-me', 'Recruit ten more participants');
    const { card } = await markMessage(as(repository, 'u-me'), P, { messageId: todo.id, kind: 'todo', excerpt: null, at: { inbox: 'todo', name: 'Inbox' } });
    await assignTodo(as(repository, 'u-me'), P, { cardId: card.id, assignee: 'u-me' });
    expect(noticesFor(await repository.load(P), 'u-me', 'Mei', '').map((x) => x.kind)).toEqual(['mention']);
    await assignTodo(as(repository, 'u-li'), P, { cardId: card.id, assignee: 'u-me' });
    const notices = noticesFor(await repository.load(P), 'u-me', 'Mei', '');
    expect(notices.map((x) => [x.kind, x.from])).toEqual([
      ['mention', 'u-li'],
      ['assigned', 'u-li'],
    ]);
    // Read since then: nothing new.
    expect(noticesFor(await repository.load(P), 'u-me', 'Mei', notices.at(-1)!.at)).toEqual([]);
  });
});

describe('the conversation in a group', () => {
  it('shows who is here and who is typing, and tells the others when I type', async () => {
    const repository = repo();
    const onTyping = vi.fn();
    render(
      <Harness
        deps={as(repository, 'u-me')}
        people={[
          { userId: 'u-li', displayName: 'Li', state: 'active' },
          { userId: 'u-wang', displayName: 'Wang', state: 'idle' },
        ]}
        typing={['Li']}
        onTyping={onTyping}
      />,
    );
    const people = await screen.findByTestId('conversation-people');
    expect(people).toHaveAttribute('aria-label', expect.stringContaining('Li'));
    expect(within(people).getAllByRole('listitem', { hidden: true })).toHaveLength(2);
    expect(screen.getByTestId('conversation-typing')).toHaveTextContent('Li');
    fireEvent.change(screen.getByTestId('conversation-input'), { target: { value: 'hello' } });
    expect(onTyping).toHaveBeenCalled();
  });

  it('a mention of me stands out', async () => {
    const repository = repo();
    await say(repository, 'u-li', '@Mei have a look');
    render(<Harness deps={as(repository, 'u-me')} />);
    const message = await screen.findByText('@Mei have a look');
    expect(message.closest('[data-testid="conversation-message"]')).toHaveClass('is-mention');
  });

  it('drifting off the focus: "park it on the board" makes a parked card from those messages, for everyone', async () => {
    const repository = repo();
    await setFocus(as(repository, 'u-me'), P, 'Sleep and memory consolidation');
    await say(repository, 'u-li', 'Where shall we go for dinner on Friday?');
    await say(repository, 'u-wang', 'The noodle restaurant near campus');
    await say(repository, 'u-li', 'Booking a table for seven people');
    render(<Harness deps={as(repository, 'u-me')} />);
    // Off until someone in the group turns it on.
    fireEvent.click(await screen.findByTestId('conversation-settings'));
    fireEvent.click(await screen.findByTestId('status-drift-switch'));
    const reminder = await screen.findByTestId('status-off-topic');
    expect(reminder).toHaveTextContent('Sleep and memory consolidation');
    fireEvent.click(within(reminder).getByTestId('status-park'));
    await waitFor(async () => {
      const state = await repository.load(P);
      expect(state.freeCards.map((c) => [c.mark, readText(c.text)])).toEqual([['parked', 'Where shall we go for dinner on Friday?']]);
    });
    await waitFor(() => expect(screen.queryByTestId('status-off-topic')).toBeNull());
  });

  it('a to-do can be given to a member; a commenter cannot give someone else’s', async () => {
    const repository = repo();
    const m = await say(repository, 'u-li', 'Someone should email the ethics board');
    await markMessage(as(repository, 'u-li'), P, { messageId: m.id, kind: 'todo', excerpt: null, at: { inbox: 'todo', name: 'Inbox' } });
    const { unmount } = render(<Harness deps={as(repository, 'u-me')} role="editor" />);
    const select = await screen.findByTestId('status-assign');
    fireEvent.change(select, { target: { value: 'u-wang' } });
    await waitFor(async () => expect((await repository.load(P)).freeCards[0]?.assignee).toBe('u-wang'));
    unmount();

    render(<Harness deps={as(repository, 'u-me')} role="commenter" />);
    await screen.findByTestId('status-todos');
    expect(screen.queryByTestId('status-assign')).toBeNull();
    expect(screen.getByTestId('status-todos')).toHaveTextContent('Wang');
  });
});
