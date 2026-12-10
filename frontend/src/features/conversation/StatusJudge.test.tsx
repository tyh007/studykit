/**
 * The discussion status judged by the model: off unless switched on;
 * when on, the model's pairs replace the wording rules (names are not
 * sent); messages after what it read still go by the rules; if the AI
 * cannot be reached, the rules stay.
 */

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildJudgeMessages, judgeWindow, parseJudgement } from '../../application/conversation/judgeStatus';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { postMessage } from '../../application/conversation/conversationUseCases';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import type { BoardRepository } from '../../repositories/board';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import type { ProviderRouter } from '../ai/kernel/providerRouter';
import { DiscussionStatus } from './DiscussionStatus';
import { ConversationSettings } from './ConversationSettings';
import { discussionStatus } from './status';
import { useStatusJudgement } from './useStatusJudgement';

const P = projectContainer(null, 'p1');
let repository: BoardRepository;
let n = 0;
const as = (userId: string): BoardDeps => ({ repository, actor: userActor(userId), newId: (prefix) => `${prefix}_${++n}` });
const say = (userId: string, body: string) => postMessage(as(userId), P, { body, replyTo: null, about: null, embeds: [], skillId: null });

function routerAnswering(content: string | Error) {
  const chat = vi.fn(async () => {
    if (content instanceof Error) throw content;
    return { content, provider: 'cloud' as const, model: 'test' };
  });
  return { router: { probe: async () => ({ aiAvailable: true, providerName: 'cloud' }), chat } as unknown as ProviderRouter, chat };
}

beforeEach(() => {
  localStorage.clear();
  repository = createBoardRepository(createInMemoryBoardRecordStore());
});
afterEach(cleanup);

describe('the model’s reading of the conversation', () => {
  it('names members by letter only, and keeps only pairs between two members, in order', async () => {
    await say('u-a', 'Let us use 20 people.');
    await say('u-b', 'Fine by me.');
    await say('u-a', 'And I also agree with myself.');
    await say('u-c', 'Hmm, 20 is too few.');
    const window = judgeWindow((await repository.load(P)).messages);
    const { messages, tags } = buildJudgeMessages(window);
    const sent = JSON.stringify(messages);
    expect(sent).toContain('[m1] Member A: Let us use 20 people.');
    expect(sent).toContain('[m4] Member C: Hmm, 20 is too few.');
    expect(sent).not.toMatch(/u-a|u-b|u-c/);

    const judged = parseJudgement(
      'Sure: {"agreements":[{"target":"m1","by":"m2"},{"target":"m1","by":"m3"},{"target":"m2","by":"m1"},{"target":"m9","by":"m2"}],"clashes":[{"target":"[m1]","by":"[m4]"}]}',
      window,
      tags,
    );
    expect(judged.agreements).toEqual([{ target: window[0]!.id, by: window[1]!.id }]);
    expect(judged.clashes).toEqual([{ target: window[0]!.id, by: window[3]!.id }]);
    expect(parseJudgement('not json', window, tags)).toEqual({ agreements: [], clashes: [] });
  });

  it('replaces the wording rules; later messages still go by the rules', async () => {
    const a = await say('u-a', 'We drop the pilot study.');
    const b = await say('u-b', 'Makes sense to me.'); // no "agree" word: the rules miss it
    await say('u-a', 'Agreed.'); // the rules would read this as agreeing with b
    const state1 = await repository.load(P);
    const byRules = discussionStatus(state1, { group: true });
    expect(byRules.guessedBy).toBe('rules');
    expect(byRules.seemsSettled.map((r) => r.id)).toEqual([`agree:${b.id}`]);

    const judgement = { upTo: state1.messages[2]!.id, agreements: [{ target: a.id, by: b.id }], clashes: [] };
    const byModel = discussionStatus(state1, { group: true, judgement });
    expect(byModel.guessedBy).toBe('model');
    expect(byModel.seemsSettled.map((r) => [r.id, r.messageIds])).toEqual([[`agree:${a.id}`, [a.id, b.id]]]);

    const c = await say('u-b', 'Twenty is enough.');
    const d = await say('u-a', '我不同意，太少了。');
    const later = discussionStatus(await repository.load(P), { group: true, judgement });
    expect(later.clashes.map((x) => x.messageIds)).toEqual([[c.id, d.id]]);
  });
});

describe('switching the AI judgement on', () => {
  it('is offered only when the AI is available, and is off by default', async () => {
    await say('u-a', 'Let us use 20 people.');
    const { router, chat } = routerAnswering('{}');
    const state = await repository.load(P);
    const common = { deps: as('u-a'), container: P, state, names: {}, projectQuestion: '', onShowMessage: vi.fn(), onShowCard: vi.fn(), group: true };
    // The switch is in the conversation's settings; the status does the judging.
    render(<DiscussionStatus {...common} router={router} aiAvailable />);
    const settings = (canJudge: boolean) => <ConversationSettings deps={as('u-a')} container={P} group driftReminder={false} canJudge={canJudge} />;
    const view = render(settings(false));
    fireEvent.click(screen.getByTestId('conversation-settings'));
    expect(screen.queryByTestId('status-ai-judge')).toBeNull();
    view.rerender(settings(true));
    expect((screen.getByTestId('status-ai-judge') as HTMLInputElement).checked).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(chat).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('status-ai-judge'));
    expect(localStorage.getItem('studykit.conversation.aiJudge')).toBe('1');
  });

  it('asks the model once per new message and keeps the answer on the device; a failure leaves the rules', async () => {
    const a = await say('u-a', 'We drop the pilot study.');
    const b = await say('u-b', 'Makes sense to me.');
    localStorage.setItem('studykit.conversation.aiJudge', '1');
    const { router, chat } = routerAnswering('{"agreements":[{"target":"m1","by":"m2"}],"clashes":[]}');
    const messages = (await repository.load(P)).messages;
    const { result, rerender } = renderHook((props: { messages: typeof messages }) =>
      useStatusJudgement({ on: true, router, container: P, messages: props.messages, delayMs: 0 }),
    { initialProps: { messages } });
    await waitFor(() => expect(result.current.judgement?.agreements).toEqual([{ target: a.id, by: b.id }]));
    expect(chat).toHaveBeenCalledTimes(1);
    rerender({ messages });
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(chat).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('studykit.statusJudgement.v1:local/project/p1')).toContain(b.id);

    // After a reload, with a new message and the AI out of reach: the last judgement stays, flagged.
    await say('u-a', 'Then we start in May.');
    const failing = routerAnswering(new Error('offline'));
    const more = (await repository.load(P)).messages;
    const after = renderHook(() => useStatusJudgement({ on: true, router: failing.router, container: P, messages: more, delayMs: 0 }));
    expect(after.result.current.judgement?.upTo).toBe(b.id);
    await waitFor(() => expect(after.result.current.failed).toBe(true));
    expect(failing.chat).toHaveBeenCalledTimes(1);
    expect(after.result.current.judgement?.upTo).toBe(b.id);
  });
});
