/**
 * Plan §4.1: a long stretch of talk that has gone quiet offers "tidy
 * onto the board" under the conversation, once per stretch.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type BoardDeps } from '../../application/board/boardUseCases';
import { postMessage } from '../../application/conversation/conversationUseCases';
import type { ConversationMessage } from '../../domain/conversation';
import { userActor } from '../../domain/entityMeta';
import { plainText, readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { useBoardState } from '../board/useBoardState';
import { ConversationPanel } from './ConversationPanel';
import { TIDY_NUDGE_MESSAGES, TIDY_NUDGE_QUIET_MS, tidyNudge, tidyRequestTest, writeTidyNudgeSwitch } from './tidyNudge';

const P = projectContainer(null, 'p1');
const MIN = 60_000;

function msg(id: string, minutesAgo: number, body = 'talk'): ConversationMessage {
  return { id, createdAt: new Date(Date.now() - minutesAgo * MIN).toISOString(), body: plainText(body), ai: null } as unknown as ConversationMessage;
}

describe('which stretch is offered', () => {
  const isTidy = tidyRequestTest('Tidy up');
  const talk = (n: number, from = 0) => Array.from({ length: n }, (_, i) => msg(`m${from + i}`, 60 - from - i));

  it('only after enough messages; due once the last one is quiet long enough', () => {
    expect(tidyNudge(talk(TIDY_NUDGE_MESSAGES - 1), null, isTidy)).toBeNull();
    const stretch = talk(TIDY_NUDGE_MESSAGES);
    const n = tidyNudge(stretch, null, isTidy)!;
    expect(n.upTo).toBe(`m${TIDY_NUDGE_MESSAGES - 1}`);
    expect(n.at).toBe(new Date(stretch.at(-1)!.createdAt).getTime() + TIDY_NUDGE_QUIET_MS);
  });

  it('a tidy request or a dismissal starts a new stretch', () => {
    const before = talk(TIDY_NUDGE_MESSAGES);
    expect(tidyNudge([...before, msg('t', 30, '/tidy'), ...talk(5, 30)], null, isTidy)).toBeNull();
    expect(tidyNudge([...before, msg('t', 30, 'Tidy up'), ...talk(5, 30)], null, isTidy)).toBeNull();
    expect(tidyNudge(before, `m${TIDY_NUDGE_MESSAGES - 1}`, isTidy)).toBeNull();
    expect(tidyNudge([...before, ...talk(TIDY_NUDGE_MESSAGES, 30)], `m${TIDY_NUDGE_MESSAGES - 1}`, isTidy)?.upTo).toBe(`m${30 + TIDY_NUDGE_MESSAGES - 1}`);
  });
});

function Harness(props: { deps: BoardDeps; router: ProviderRouter }) {
  const load = useBoardState(props.deps, P);
  return (
    <ConversationPanel
      deps={props.deps}
      container={P}
      state={load.status === 'ready' ? load.state : null}
      describe={() => null}
      router={props.router}
      ai="available"
      solo
    />
  );
}

async function setup(quietMinutes: number) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const at = new Date(Date.now() - quietMinutes * MIN).toISOString();
  const old: BoardDeps = { repository, actor: userActor('u-me'), newId: (p) => `${p}_${++n}`, now: () => at };
  for (let i = 0; i < TIDY_NUDGE_MESSAGES; i += 1) await postMessage(old, P, { body: `point ${i}` });
  const chat = vi.fn(async () => ({ content: 'Decided: method A.', provider: 'cloud' as const, model: 'test' }));
  const router = { probe: async () => ({ aiAvailable: true, providerName: 'cloud' }), chat } as unknown as ProviderRouter;
  render(<Harness deps={{ repository, actor: userActor('u-me'), newId: (p) => `${p}_${++n}` }} router={router} />);
  await screen.findByText('point 0');
  return { repository, chat };
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the tidy line under the conversation', () => {
  it('not while the talk is fresh', async () => {
    await setup(2);
    expect(screen.queryByTestId('conversation-tidy-nudge')).toBeNull();
  });

  it('after a quiet while: tidying asks the AI to tidy, and the line goes', async () => {
    const { repository, chat } = await setup(15);
    fireEvent.click(await screen.findByTestId('conversation-tidy-now'));
    await waitFor(() => expect(chat).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('conversation-tidy-nudge')).toBeNull();
    const posted = (await repository.load(P)).messages.find((m) => !m.ai && !readText(m.body).startsWith('point'));
    expect(readText(posted!.body)).toBe('Tidy up');
  });

  it('dismissed: gone, and not back for the same stretch', async () => {
    await setup(15);
    fireEvent.click(await screen.findByTestId('conversation-tidy-dismiss'));
    expect(screen.queryByTestId('conversation-tidy-nudge')).toBeNull();
    expect(localStorage.getItem('studykit.tidyNudge.project.p1')).toBeTruthy();
  });

  it('switched off in the conversation settings: never shown', async () => {
    writeTidyNudgeSwitch(false);
    await setup(15);
    expect(screen.queryByTestId('conversation-tidy-nudge')).toBeNull();
    fireEvent.click(screen.getByTestId('conversation-settings'));
    const box = screen.getByTestId('conversation-tidy-switch') as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(await screen.findByTestId('conversation-tidy-nudge')).toBeTruthy();
  });
});
