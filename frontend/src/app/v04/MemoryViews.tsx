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

export function MemoryView(props: Common & { readonly focusId?: string | null; readonly onOpenSource: (source: SourceLink) => void }): React.ReactElement {
  return <WithDeps>{(deps) => <MemoryWithDeps {...props} deps={deps} />}</WithDeps>;
}

function MemoryWithDeps(props: Common & { deps: BoardDeps; focusId?: string | null; onOpenSource: (source: SourceLink) => void }): React.ReactElement {
  const project = React.useMemo(() => projectContainer(null, props.projectId), [props.projectId]);
  const load = useBoardState(props.deps, project);
  const shelf = usePersonalShelf(props.deps);
  return (
    <MemoryPage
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
