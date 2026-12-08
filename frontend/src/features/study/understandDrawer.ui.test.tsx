/**
 * Real user-gesture tests for the `UnderstandDrawer` (2026-12-08 flow:
 * one screen, nothing required before asking the AI).
 *
 *   1. Ask straight away, with or without a question or an understanding.
 *   2. Keep writes an AI-authored answer; Discard keeps the question and
 *      lets the person ask again.
 *   3. AI failure → Retry; or Save without AI.
 *   4. Save without AI writes the question (+ understanding) and no answer.
 *   5. The locator round-trips; the keyboard reaches Ask AI.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StudyProvider, UnderstandDrawer } from '.';
import {
  __resetAiKernelForTests,
  draftLayer,
  type ProviderRouter,
} from '../../features/ai';
import { __resetFeatureFlagsForTests, __setFeatureFlagForTests } from '../../app/feature-flags';
import { setWorkspaceFlavour } from '../../application/dataGateway';
import { useStore } from '../../store/useStore';
import { locationStore } from '../../app/v04/locationStore';
import { makeAppLocation } from '../../domain/workspace';
import { MemoryStudyRepository } from '../../application/study/studyRepository';
import { makeLocator } from '../../domain/__fixtures__/domain-fixtures';
import type { UseCaseDeps } from '../../application/study/studyUseCases';

// ---------------------------------------------------------------------------
// Test infrastructure
// ---------------------------------------------------------------------------

function makeRouter(overrides: Partial<{
  shouldThrow: Error | null;
  content: string;
  provider: 'ollama' | 'cloud';
  model: string | undefined;
  callCount: { value: number };
}> = {}): ProviderRouter {
  return {
    async probe() {
      return { aiAvailable: true, providerName: 'cloud' };
    },
    async chat() {
      if (overrides.callCount) overrides.callCount.value++;
      if (overrides.shouldThrow) throw overrides.shouldThrow;
      return {
        content: overrides.content ?? 'AI feedback body.',
        provider: overrides.provider ?? 'cloud',
        ...(overrides.model !== undefined ? { model: overrides.model } : {}),
      };
    },
  };
}

function makeStudyDeps(overrides: {
  router?: ProviderRouter | null;
} = {}): UseCaseDeps & { repository: MemoryStudyRepository } {
  const repo = new MemoryStudyRepository();
  return {
    repository: repo,
    providerRouter: overrides.router === null ? undefined : (overrides.router ?? makeRouter()),
    draftLayer,
  };
}

function WithDeps(props: {
  deps: UseCaseDeps;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <StudyProvider
      value={props.deps as unknown as Parameters<typeof StudyProvider>[0]['value']}
    >
      {props.children}
    </StudyProvider>
  );
}

const CONTAINER = {
  workspaceId: null as string | null,
  mode: 'study' as const,
  kind: 'course' as const,
  id: 'c-1',
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  setWorkspaceFlavour('local');
  __resetAiKernelForTests();
  draftLayer.__resetForTests();
  __resetFeatureFlagsForTests();
  useStore.getState().resetStore();
  act(() => {
    locationStore.replace(makeAppLocation({ mode: 'study', surface: 'study-home' }));
  });
});

afterEach(() => {
  cleanup();
  __resetFeatureFlagsForTests();
  __resetAiKernelForTests();
  draftLayer.__resetForTests();
});

function renderDrawer(
  deps: UseCaseDeps & { repository: MemoryStudyRepository },
  locator = makeLocator({ kind: 'page', pageNumber: 3, sourceDocumentId: 'doc-1' }),
): { onCompleted: ReturnType<typeof vi.fn> } {
  const onCompleted = vi.fn();
  render(
    <WithDeps deps={deps}>
      <UnderstandDrawer
        courseId="c-1"
        lectureId="lec-1"
        locator={locator}
        selectionText="Some source passage text."
        container={CONTAINER}
        onCompleted={onCompleted}
        onClose={vi.fn()}
      />
    </WithDeps>,
  );
  return { onCompleted };
}

async function typeBoth(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByTestId('v04-understand-question'), 'What does the theorem state?');
  await user.type(screen.getByTestId('v04-understand-attempt'), 'The theorem says: every continuous function is bounded.');
}

describe('features/study / UnderstandDrawer (real user gestures)', () => {
  it('Ask AI straight away → Keep persists the question, the understanding and an AI answer', async () => {
    const user = userEvent.setup();
    const deps = makeStudyDeps({ router: makeRouter({ content: 'You missed step 2.', provider: 'cloud', model: 'm' }) });
    const { onCompleted } = renderDrawer(deps);
    await typeBoth(user);
    await user.click(screen.getByTestId('v04-understand-ask'));
    await waitFor(() => expect(screen.getByTestId('v04-understand-review')).toBeInTheDocument());
    expect(screen.getByTestId('v04-understand-draft').textContent).toContain('step 2');
    await user.click(screen.getByTestId('v04-understand-accept'));

    const qs = await deps.repository.listQuestions({});
    expect(qs.length).toBe(1);
    const q = qs[0]!;
    expect(q.body).toBe('What does the theorem state?');
    expect(q.locator).toEqual(makeLocator({ kind: 'page', pageNumber: 3, sourceDocumentId: 'doc-1' }));
    const attempts = await deps.repository.listAttemptsForQuestion(q.id);
    expect(attempts.map((a) => a.body)).toEqual(['The theorem says: every continuous function is bounded.']);
    const fbs = await deps.repository.listFeedbackForQuestion(q.id);
    expect(fbs.length).toBe(1);
    expect(fbs[0]?.authorType).toBe('ai');
    expect(fbs[0]?.provenance.provider).toBe('cloud');
    expect(fbs[0]?.provenance.draftId).toMatch(/^draft_/);
    expect(onCompleted).toHaveBeenCalledWith({ questionId: q.id, feedbackId: fbs[0]?.id });
  });

  it('nothing typed: Ask AI asks what the passage means and saves no attempt', async () => {
    const user = userEvent.setup();
    const deps = makeStudyDeps();
    renderDrawer(deps);
    await user.click(screen.getByTestId('v04-understand-ask'));
    await waitFor(() => expect(screen.getByTestId('v04-understand-review')).toBeInTheDocument());
    const q = (await deps.repository.listQuestions({}))[0]!;
    expect(q.body).toBe('What does this mean?');
    expect(await deps.repository.listAttemptsForQuestion(q.id)).toHaveLength(0);
  });

  it('Discard keeps the question; asking again reuses it and makes a new draft', async () => {
    const user = userEvent.setup();
    const callCount = { value: 0 };
    const deps = makeStudyDeps({ router: makeRouter({ content: 'first answer', callCount }) });
    renderDrawer(deps);
    await typeBoth(user);
    await user.click(screen.getByTestId('v04-understand-ask'));
    await waitFor(() => expect(screen.getByTestId('v04-understand-review')).toBeInTheDocument());
    const firstDraft = draftLayer.list()[0]?.id;
    await user.click(screen.getByTestId('v04-understand-reject'));
    await waitFor(() => expect(screen.getByTestId('v04-understand-ask')).toBeInTheDocument());

    const q = (await deps.repository.listQuestions({}))[0]!;
    expect(await deps.repository.listFeedbackForQuestion(q.id)).toHaveLength(0);

    await user.click(screen.getByTestId('v04-understand-ask'));
    await waitFor(() => expect(screen.getByTestId('v04-understand-review')).toBeInTheDocument());
    const all = draftLayer.list();
    expect(all[all.length - 1]?.id).not.toBe(firstDraft);
    expect(callCount.value).toBe(2);
    // Same question, and the unchanged understanding is not saved twice.
    expect(await deps.repository.listQuestions({})).toHaveLength(1);
    expect(await deps.repository.listAttemptsForQuestion(q.id)).toHaveLength(1);
  });

  it('AI fail → Retry succeeds on the same question', async () => {
    const user = userEvent.setup();
    const callCount = { value: 0 };
    const flaky: ProviderRouter = {
      async probe() {
        return { aiAvailable: true, providerName: 'cloud' };
      },
      async chat() {
        callCount.value++;
        if (callCount.value === 1) throw new Error('transient network down');
        return { content: 'retry ok', provider: 'cloud' };
      },
    };
    const deps = makeStudyDeps({ router: flaky });
    renderDrawer(deps);
    await typeBoth(user);
    await user.click(screen.getByTestId('v04-understand-ask'));
    await waitFor(() => expect(screen.getByTestId('v04-understand-failed')).toBeInTheDocument());
    expect(screen.getByTestId('v04-understand-failed').textContent).toContain('transient');
    // What was typed is still there.
    expect((screen.getByTestId('v04-understand-attempt') as HTMLTextAreaElement).value).toContain('continuous');
    await user.click(screen.getByTestId('v04-understand-retry'));
    await waitFor(() => expect(screen.getByTestId('v04-understand-review')).toBeInTheDocument());
    expect(await deps.repository.listQuestions({})).toHaveLength(1);
  });

  it('AI off → Save keeps the question and the understanding, with no answer', async () => {
    const user = userEvent.setup();
    const deps = makeStudyDeps({ router: null });
    const { onCompleted } = renderDrawer(deps);
    await typeBoth(user);
    await user.click(screen.getByTestId('v04-understand-ask'));
    await waitFor(() => expect(screen.getByTestId('v04-understand-failed')).toBeInTheDocument());
    await user.click(screen.getByTestId('v04-understand-failed-save'));
    const q = (await deps.repository.listQuestions({}))[0]!;
    expect(await deps.repository.listAttemptsForQuestion(q.id)).toHaveLength(1);
    expect(await deps.repository.listFeedbackForQuestion(q.id)).toHaveLength(0);
    expect(onCompleted).toHaveBeenCalledWith({ questionId: q.id });
  });

  it('Save without asking: the question is kept with its locator (a broken locator stays broken)', async () => {
    const user = userEvent.setup();
    const deps = makeStudyDeps({ router: null });
    const original = makeLocator({ kind: 'page', pageNumber: 7, sourceDocumentId: 'doc-77' });
    renderDrawer(deps, original);
    await user.type(screen.getByTestId('v04-understand-question'), 'q');
    await user.click(screen.getByTestId('v04-understand-save'));
    const qs = await deps.repository.listQuestions({});
    expect(qs[0]?.locator).toEqual(original);
  });

  it('keyboard: Tab from the understanding reaches Ask AI; Enter asks', async () => {
    const user = userEvent.setup();
    const deps = makeStudyDeps();
    renderDrawer(deps);
    screen.getByTestId('v04-understand-question').focus();
    await user.keyboard('q');
    await user.tab();
    await user.keyboard('a');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByTestId('v04-understand-ask'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByTestId('v04-understand-review')).toBeInTheDocument());
  });

  it('nothing is disabled at the start: Ask AI and Save work with empty fields', () => {
    const deps = makeStudyDeps({ router: null });
    renderDrawer(deps);
    expect((screen.getByTestId('v04-understand-ask') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId('v04-understand-save') as HTMLButtonElement).disabled).toBe(false);
  });
});
