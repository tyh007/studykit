/**
 * Pages that belong to the person, not to a course or project: what the AI
 * remembers about me, my skills, and settings. They open the same in both
 * modes, from the sidebar or the header.
 */

import React from 'react';
import type { SourceLink } from '../../domain/conversation';
import { useLocation, locationStore } from './locationStore';
import { makeAppLocation } from '../../domain/workspace';
import { projectMessageLocation, workbenchLocation } from './workbenchRoutes';
import { useResearchDepsOptional } from '../../features/research/researchContext';
import type { SettingsHost } from './SettingsView';

const MyMemoryView = React.lazy(() => import('./MemoryViews').then((module) => ({ default: module.MyMemoryView })));
const SettingsView = React.lazy(() => import('./SettingsView').then((module) => ({ default: module.SettingsView })));
const MySkillsView = React.lazy(() => import('./MemoryViews').then((module) => ({ default: module.MySkillsView })));

export function PersonalRouter(props: SettingsHost): React.ReactElement | null {
  const location = useLocation();
  const research = useResearchDepsOptional();
  const repository = research?.repository ?? null;
  const openSource = React.useCallback(
    async (source: SourceLink) => {
      const projectId = source.projectId;
      if (!projectId) return;
      // A memory's source carries its project, not which space it is in.
      const space = repository && (await repository.getProject(projectId)) ? 'research' : 'course';
      locationStore.push(
        source.type === 'answer' || source.type === 'message'
          ? projectMessageLocation(projectId, source.id, space)
          : workbenchLocation(projectId, null, space),
      );
    },
    [repository],
  );
  if (location.surface === 'memory') return (
      <MyMemoryView
        onOpenSource={(source) => void openSource(source)}
        onOpenSkills={() => locationStore.push(makeAppLocation({ mode: location.mode, surface: 'skills' }))}
      />
    );
  if (location.surface === 'skills') return <MySkillsView />;
  if (location.surface === 'settings') return <SettingsView ai={props.ai} data={props.data} />;
  return null;
}
