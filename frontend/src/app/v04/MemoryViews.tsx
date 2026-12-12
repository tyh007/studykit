/**
 * v0.6 W7 — what the AI remembers, and skills, opened over the board.
 * The app side: the project's records and the user's own shelf, given to
 * the pages in `features/memory`. Loaded on first open.
 */

import React from 'react';
import type { SourceLink } from '../../domain/conversation';
import { projectContainer } from '../../domain/workspace';
import { roleCan, type SyncCapability } from '../../application/sync/registry';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { useBoardState } from '../../features/board/useBoardState';
import { MemoryPage } from '../../features/memory/MemoryPage';
import { SkillsPage, type SkillDraft } from '../../features/memory/SkillsPage';
import { useT } from '../../shared/i18n';
import { usePersonalShelf, useUserBoardDeps } from './personalShelf';
import { useResearchDeps } from '../../features/research/researchContext';
import { setTidyOn, subscribeTidyOn, tidyOn } from '../../application/memory/feedbackGate';
import { maybeTidy } from '../../application/memory/tidySchedule';
import { deviceReviewStore, loadReview, oftenTurned } from '../../application/study/courseReview';
import { confirmMemory, proposeMemory } from '../../application/conversation/conversationUseCases';
import { readText } from '../../domain/text';

const may = (role: string | null, capability: SyncCapability): boolean => role === null || roleCan(role, capability);

interface Common {
  readonly projectId: string;
  /** The local user's role in the shared project; null when not shared. */
  readonly role: string | null;
  readonly names: Readonly<Record<string, string>>;
}

function WithDeps(props: { children: (deps: BoardDeps) => React.ReactElement }): React.ReactElement {
  const t = useT();
  const deps = useUserBoardDeps();
  if (!deps) {
    return (
      <p className="project-loading" role="status">
        {t('project.opening')}
      </p>
    );
  }
  return props.children(deps);
}

export function MemoryView(props: Common & { readonly focusId?: string | null; readonly onOpenSource: (source: SourceLink) => void; readonly onOpenSkills?: () => void }): React.ReactElement {
  return <WithDeps>{(deps) => <MemoryWithDeps {...props} deps={deps} />}</WithDeps>;
}

function MemoryWithDeps(props: Common & { deps: BoardDeps; focusId?: string | null; onOpenSource: (source: SourceLink) => void; onOpenSkills?: () => void }): React.ReactElement {
  const project = React.useMemo(() => projectContainer(null, props.projectId), [props.projectId]);
  const load = useBoardState(props.deps, project);
  const shelf = usePersonalShelf(props.deps);
  const personalLoad = useBoardState(props.deps, shelf.container);
  const { providerRouter } = useResearchDeps();
  const me = props.deps.actor.userId;
  const on = React.useSyncExternalStore(subscribeTidyOn, () => tidyOn(me));
  const canEdit = may(props.role, 'memory.team.confirm');
  const deps = props.deps;
  const names = props.names;
  const container = shelf.container;
  const tidyNow = React.useCallback(async () => {
    if (!providerRouter) return;
    const tidyDeps = { ...deps, router: providerRouter, names };
    if (canEdit) await maybeTidy(tidyDeps, project, { byHand: true });
    await maybeTidy(tidyDeps, container, { byHand: true });
  }, [providerRouter, deps, names, canEdit, project, container]);
  // S5: in a course, the questions I keep turning back to in review.
  const freeCards = load.status === 'ready' ? load.state.freeCards : null;
  const personalMemories = shelf.memories;
  const projectId = props.projectId;
  const comingBack = React.useMemo(() => {
    if (!freeCards) return [];
    const review = loadReview(deviceReviewStore, me, projectId);
    return oftenTurned(freeCards, review).map(({ card }) => ({
      cardId: card.id,
      text: readText(card.text).split('\n')[0]!.slice(0, 300),
      remembered: personalMemories.some((m) => m.status !== 'retired' && m.sources.some((s) => s.type === 'card' && s.id === card.id)),
    }));
  }, [freeCards, me, projectId, personalMemories]);
  const rememberQuestion = React.useCallback(
    async (cardId: string, text: string) => {
      const memory = await proposeMemory(deps, container, {
        content: text,
        layer: 'personal',
        sources: [{ type: 'card', id: cardId, projectId }],
        wordedBy: 'person',
      });
      await confirmMemory(deps, container, memory.id);
    },
    [deps, container, projectId],
  );
  return (
    <MemoryPage
      comingBack={comingBack}
      onRememberQuestion={rememberQuestion}
      projectRuns={load.status === 'ready' ? load.state.tidyRuns : []}
      personalRuns={personalLoad.status === 'ready' ? personalLoad.state.tidyRuns : []}
      tidyOn={on}
      onTidyOn={(next) => setTidyOn(me, next)}
      {...(providerRouter ? { onTidyNow: tidyNow } : {})}
      deps={props.deps}
      project={project}
      projectMemories={load.status === 'ready' ? load.state.memories : []}
      personal={shelf.container}
      personalMemories={shelf.memories}
      personalOn={shelf.memoryOn}
      onPersonalOn={shelf.setMemoryOn}
      canEditProject={may(props.role, 'memory.team.confirm')}
      names={props.names}
      focusId={props.focusId ?? null}
      onOpenSource={props.onOpenSource}
      skillCounts={{ personal: shelf.skills.length, project: load.status === 'ready' ? load.state.skills.length : 0 }}
      {...(props.onOpenSkills ? { onOpenSkills: props.onOpenSkills } : {})}
    />
  );
}

export function SkillsView(props: Common & { readonly draft?: SkillDraft | null }): React.ReactElement {
  return <WithDeps>{(deps) => <SkillsWithDeps {...props} deps={deps} />}</WithDeps>;
}

function SkillsWithDeps(props: Common & { deps: BoardDeps; draft?: SkillDraft | null }): React.ReactElement {
  const project = React.useMemo(() => projectContainer(null, props.projectId), [props.projectId]);
  const load = useBoardState(props.deps, project);
  const shelf = usePersonalShelf(props.deps);
  return (
    <SkillsPage
      deps={props.deps}
      project={project}
      projectSkills={load.status === 'ready' ? load.state.skills : []}
      personal={shelf.container}
      personalSkills={shelf.skills}
      canEditProject={may(props.role, 'skill.share')}
      names={props.names}
      draft={props.draft ?? null}
    />
  );
}

/**
 * Reached from the sidebar, outside any project: only what is mine — my
 * memories and my skills. A project's own are on its board.
 */
export function MyMemoryView(props: { readonly onOpenSource: (source: SourceLink) => void; readonly onOpenSkills?: () => void }): React.ReactElement {
  return <WithDeps>{(deps) => <MyMemoryWithDeps deps={deps} onOpenSource={props.onOpenSource} {...(props.onOpenSkills ? { onOpenSkills: props.onOpenSkills } : {})} />}</WithDeps>;
}

function MyMemoryWithDeps(props: { deps: BoardDeps; onOpenSource: (source: SourceLink) => void; onOpenSkills?: () => void }): React.ReactElement {
  const shelf = usePersonalShelf(props.deps);
  const personalLoad = useBoardState(props.deps, shelf.container);
  const { providerRouter } = useResearchDeps();
  const deps = props.deps;
  const me = deps.actor.userId;
  const on = React.useSyncExternalStore(subscribeTidyOn, () => tidyOn(me));
  const container = shelf.container;
  const tidyNow = React.useCallback(async () => {
    if (!providerRouter) return;
    await maybeTidy({ ...deps, router: providerRouter, names: NO_NAMES }, container, { byHand: true });
  }, [providerRouter, deps, container]);
  return (
    <MemoryPage
      personalOnly
      personalRuns={personalLoad.status === 'ready' ? personalLoad.state.tidyRuns : []}
      tidyOn={on}
      onTidyOn={(next) => setTidyOn(me, next)}
      {...(providerRouter ? { onTidyNow: tidyNow } : {})}
      deps={deps}
      project={container}
      projectMemories={[]}
      personal={container}
      personalMemories={shelf.memories}
      personalOn={shelf.memoryOn}
      onPersonalOn={shelf.setMemoryOn}
      canEditProject={false}
      names={NO_NAMES}
      focusId={null}
      onOpenSource={props.onOpenSource}
      skillCounts={{ personal: shelf.skills.length }}
      {...(props.onOpenSkills ? { onOpenSkills: props.onOpenSkills } : {})}
    />
  );
}

const NO_NAMES: Readonly<Record<string, string>> = {};

export function MySkillsView(): React.ReactElement {
  return <WithDeps>{(deps) => <MySkillsWithDeps deps={deps} />}</WithDeps>;
}

function MySkillsWithDeps(props: { deps: BoardDeps }): React.ReactElement {
  const shelf = usePersonalShelf(props.deps);
  return (
    <SkillsPage
      personalOnly
      deps={props.deps}
      project={shelf.container}
      projectSkills={[]}
      personal={shelf.container}
      personalSkills={shelf.skills}
      canEditProject={false}
      names={NO_NAMES}
      draft={null}
    />
  );
}
