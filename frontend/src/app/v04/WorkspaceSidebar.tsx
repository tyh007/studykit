import React from 'react';
import { isWorkbenchEnabled } from './workbenchRoutes';
import { makeAppLocation, type AppLocation, type ContainerRef } from '../../domain/workspace';
import { useResearchDepsOptional } from '../../features/research/researchContext';
import { useStudyDepsOptional } from '../../features/study/studyContext';
import { locationStore, useLocation } from './locationStore';
import { useT } from '../../shared/i18n';

interface NavItem {
  readonly label: string;
  readonly location: AppLocation;
  readonly matches: (location: AppLocation) => boolean;
  readonly testId: string;
}

function scopedLocation(
  mode: 'study' | 'research',
  surface: AppLocation['surface'],
  container: ContainerRef,
  params?: Readonly<Record<string, string>>,
): AppLocation {
  return makeAppLocation({ mode, surface, container, ...(params ? { params } : {}) });
}

/** The sidebar switches context; creation stays in the active workspace. */
export function WorkspaceSidebar(): React.ReactElement {
  const t = useT();
  const location = useLocation();
  const study = useStudyDepsOptional();
  const research = useResearchDepsOptional();
  const [reviewAvailable, setReviewAvailable] = React.useState(false);
  const [firstOutputId, setFirstOutputId] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    const refresh = async (): Promise<void> => {
      if (!study || location.mode !== 'study' || location.container?.kind !== 'course') {
        if (!cancelled) setReviewAvailable(false);
        return;
      }
      const rows = await study.repository.listQuestions({ containerId: location.container.id });
      if (!cancelled) {
        setReviewAvailable(rows.some((row) => row.review !== 'understood' && row.status !== 'reviewed'));
      }
    };
    void refresh();
    const off = study?.repository.subscribe(() => void refresh()) ?? (() => undefined);
    return () => { cancelled = true; off(); };
  }, [location.container, location.mode, study]);

  React.useEffect(() => {
    let cancelled = false;
    const refresh = async (): Promise<void> => {
      if (!research || location.mode !== 'research' || location.container?.kind !== 'project') {
        if (!cancelled) setFirstOutputId(null);
        return;
      }
      const rows = await research.repository.listOutputs({ projectId: location.container.id });
      if (!cancelled) setFirstOutputId(rows[0]?.id ?? null);
    };
    void refresh();
    const off = research?.repository.subscribe(() => void refresh()) ?? (() => undefined);
    return () => { cancelled = true; off(); };
  }, [location.container, location.mode, research]);

  const items = React.useMemo<readonly NavItem[]>(() => {
    const homeSurface = location.mode === 'study' ? 'study-home' : 'research-home';
    const home: NavItem = {
      label: t('sidebar.home'),
      location: makeAppLocation({ mode: location.mode, surface: homeSurface }),
      matches: (current) => current.surface === homeSurface,
      testId: 'v04-sidebar-home',
    };
    if (!location.container) {
      // Mine, not a course's or a project's: open from anywhere.
      return [
        home,
        {
          label: t('sidebar.memory'),
          location: makeAppLocation({ mode: location.mode, surface: 'memory' }),
          matches: (current) => current.surface === 'memory',
          testId: 'v04-sidebar-memory',
        },
        {
          label: t('sidebar.skills'),
          location: makeAppLocation({ mode: location.mode, surface: 'skills' }),
          matches: (current) => current.surface === 'skills',
          testId: 'v04-sidebar-skills',
        },
      ];
    }

    if (location.mode === 'study') {
      const container = location.container;
      return [
        home,
        {
          label: t('sidebar.course'),
          location: scopedLocation('study', 'course', container),
          matches: (current) => current.surface === 'course' || current.surface === 'lecture',
          testId: 'v04-sidebar-course',
        },
        ...(reviewAvailable ? [{
          label: t('sidebar.review'),
          location: scopedLocation('study', 'review', container, { containerId: container.id }),
          matches: (current: AppLocation) => current.surface === 'review',
          testId: 'v04-sidebar-review',
        }] : []),
      ];
    }

    const container = location.container;
    return [
      home,
      {
        label: t('sidebar.project'),
        location: scopedLocation('research', 'project', container),
        matches: (current) => current.surface === 'project',
        testId: 'v04-sidebar-project',
      },
      {
        label: t('sidebar.sources'),
        location: scopedLocation('research', 'library', container, { view: 'library' }),
        matches: (current) => current.surface === 'library' || (current.surface === 'reader' && current.params?.view !== 'discovery'),
        testId: 'v04-sidebar-sources',
      },
      // The old canvas became the board (v0.6); its links open the board.
      ...(isWorkbenchEnabled() ? [{
        label: t('board.label'),
        location: scopedLocation('research', 'cognitive-canvas', container),
        matches: (current: AppLocation) => current.surface === 'cognitive-canvas',
        testId: 'v04-sidebar-board',
      }] : []),
      ...(firstOutputId ? [{
        label: t('sidebar.output'),
        location: makeAppLocation({ mode: 'research', surface: 'output', surfaceId: firstOutputId, container }),
        matches: (current: AppLocation) => current.surface === 'output',
        testId: 'v04-sidebar-output',
      }] : []),
    ];
  }, [firstOutputId, location.container, location.mode, reviewAvailable, t]);

  return (
    <aside
      className="v04-workspace-sidebar"
      aria-label={t(location.mode === 'study' ? 'sidebar.label.study' : 'sidebar.label.research')}
      data-testid="v04-workspace-sidebar"
    >
      <div className="v04-workspace-sidebar-heading">
        <span>{t(location.mode === 'study' ? 'mode.study' : 'mode.research')}</span>
        <small>
          {t(location.container
            ? (location.mode === 'study' ? 'sidebar.scope.course' : 'sidebar.scope.project')
            : 'sidebar.scope.workspace')}
        </small>
      </div>
      <nav className="v04-workspace-nav" aria-label={t('sidebar.navLabel')}>
        {items.map((item) => {
          const active = item.matches(location);
          return (
            <button
              key={`${item.testId}-${item.location.surface}`}
              type="button"
              className={`v04-workspace-nav-item${active ? ' is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => locationStore.push(item.location)}
              data-testid={item.testId}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
