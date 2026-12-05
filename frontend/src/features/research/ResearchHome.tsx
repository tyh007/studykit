/**
 * StudyKit v0.4 — `features/research/ResearchHome` (WP-11R2)
 *
 * Research Mode's top-level Home. WP-11R2 reverses the
 * order so **Resume existing project** comes first and
 * **New project** is collapsed:
 *
 *   - The "Your projects" list is the visual primary
 *     (the user almost always wants to keep working on
 *     a project they've already started).
 *   - "New project" is a single small button that
 *     opens an inline form. The form no longer
 *     auto-focuses the input (the audit noted the
 *     auto-focus was a visual hint that creating is
 *     the default — wrong for return users).
 *
 * The component is otherwise unchanged: it reads via
 * `useResearchDeps()`, hands the host the navigation
 * callback, and the router maps it to
 * `locationStore.push`. No new state store, no new
 * repository, no schema change.
 */
import React from 'react';
import { Button } from '../../shared/ui/Button';
import { Input } from '../../shared/ui/Input';
import { Pill } from '../../shared/ui/Pill';
import { Surface } from '../../shared/ui/Surface';
import { useResearchDeps } from './researchContext';
import { createProject } from '../../application/research/researchUseCases';
import { type ResearchProject } from '../../domain/research';
import { useCollaborationDepsOptional } from '../collaboration/collaborationContext';
import { useCurrentUserId } from '../../lib/auth';
import { isWorkbenchEnabled } from '../../app/v04/workbenchRoutes';
import { legacyLiteratureSource, legacyReadingListSource } from '../../application/research/legacyLiteratureSource';
import type { LegacyLiteratureSource } from '../../application/research/importLegacyLiterature';
import { LegacyLiteratureImport } from './LegacyLiteratureImport';
import { useT, type MessageKey } from '../../shared/i18n';
import type { CanvasRepository } from '../../repositories/canvas';
import type { LegacyReadingListSource } from '../../application/research/importLegacyReadingList';


const PROJECT_KIND_LABEL: Readonly<Record<ResearchProject['kind'], MessageKey | null>> = {
  blank: null,
  explore: 'research.kind.explore',
  review: 'research.kind.review',
  empirical: 'research.kind.empirical',
  thesis: 'research.kind.thesis',
};

export interface ResearchHomeProps {
  readonly initialAddOpen?: boolean;
  readonly onOpenProject: (projectId: string) => void;
  /**
   * v0.5 P7a: where to read the old literature hub. Defaults to the
   * data gateway when the workbench is on; null hides the section.
   */
  readonly legacySource?: LegacyLiteratureSource | null;
  /** v0.5 P7b: the canvas store, so old canvases come across too. */
  readonly canvasRepository?: CanvasRepository | null;
  /** v0.5 P7c: reading lists of the old hub. Defaults like `legacySource`. */
  readonly readingLists?: LegacyReadingListSource | null;
}

export function ResearchHome(props: ResearchHomeProps): React.ReactElement {
  const t = useT();
  const deps = useResearchDeps();
  const collab = useCollaborationDepsOptional();
  const userId = useCurrentUserId();
  const legacySource = React.useMemo(
    () => (props.legacySource !== undefined ? props.legacySource : isWorkbenchEnabled() ? legacyLiteratureSource() : null),
    [props.legacySource],
  );
  const readingLists = React.useMemo(
    () => (props.readingLists !== undefined ? props.readingLists : isWorkbenchEnabled() ? legacyReadingListSource() : null),
    [props.readingLists],
  );
  const [projects, setProjects] = React.useState<readonly ResearchProject[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [showNew, setShowNew] = React.useState(props.initialAddOpen ?? false);
  const [name, setName] = React.useState('');
  const [brief, setBrief] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (props.initialAddOpen) setShowNew(true);
  }, [props.initialAddOpen]);

  const mountedRef = React.useRef<boolean>(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const reload = React.useCallback(async (): Promise<void> => {
    if (!mountedRef.current) return;
    setLoading(true);
    setError(null);
    try {
      if (collab?.listSharedProjects) {
        const shared = await collab.listSharedProjects();
        const local = await deps.repository.listProjects();
        const localIds = new Set(local.map((p) => p.id));
        const missing = shared.filter((p) => !localIds.has(p.id));
        if (missing.length > 0) {
          await deps.repository.transact(async (tx) => {
            for (const p of missing) {
              tx.putProject({
                id: p.id,
                container: {
                  workspaceId: null,
                  mode: 'research',
                  kind: 'project',
                  id: p.id,
                },
                name: p.name,
                livingBrief: '',
                kind: p.kind === 'literature-review'
                  ? 'review'
                  : p.kind === 'mixed'
                    ? 'explore'
                    : p.kind === 'empirical'
                      ? 'empirical'
                      : 'blank',
                createdAt: p.created_at,
                updatedAt: p.updated_at,
                authorType: 'imported',
              });
            }
          });
        }
      }
      const all = await deps.repository.listProjects();
      if (!mountedRef.current) return;
      setProjects(all);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : t('research.home.loadFailed'));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [collab, deps.repository]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  React.useEffect(() => {
    const off = deps.repository.subscribe(() => {
      if (mountedRef.current) void reload();
    });
    return off;
  }, [deps.repository, reload]);

  // Resume priority: the most recently updated
  // project. The list is already sorted by the
  // repository in the production path; we re-sort
  // defensively so a unit test that pokes the list
  // directly still finds the right row.
  const resumeProject = React.useMemo(() => {
    if (projects.length === 0) return null;
    const sorted = [...projects].sort((a, b) =>
      (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''),
    );
    return sorted[0] ?? null;
  }, [projects]);

  const handleCreate = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!mountedRef.current) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createProject(deps.repository, {
        name: trimmed,
        livingBrief: brief,
        kind: 'blank',
        container: { workspaceId: null, mode: 'research', kind: 'project', id: '' },
      });
      if (!mountedRef.current) return;
      const fixed: ResearchProject = {
        ...created,
        container: { ...created.container, id: created.id },
      };
      await deps.repository.transact(async (tx) => {
        tx.putProject(fixed);
      });
      if (collab?.createSharedProject) {
        await collab.createSharedProject({
          id: fixed.id,
          name: fixed.name,
          kind: fixed.kind,
        });
      } else {
        await collab?.bootstrapLocalOwner?.(fixed.id);
      }
      if (!mountedRef.current) return;
      setName('');
      setBrief('');
      setShowNew(false);
      props.onOpenProject(fixed.id);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : t('research.home.createFailed'));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <div data-testid="research-home" className="v04-research-home" style={{ padding: '1rem', maxWidth: 920, margin: '0 auto' }}>
      <header style={{ marginBottom: '1rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>{t('research.home.title')}</h1>
        <p style={{ margin: '0.25rem 0 0 0', color: 'var(--color-text-secondary, #666)' }}>
          {t('research.home.lede')}
        </p>
      </header>

      {error && (
        <p role="alert" data-testid="research-home-error" style={{ color: 'var(--color-danger, #b00)', fontSize: '0.85rem' }}>
          {error}
        </p>
      )}

      {/*
        Resume first: the most recently updated
        project is the visual primary.
      */}
      {/* With no projects there is nothing to resume: the projects empty
          state below carries the single call to action. */}
      {(loading || projects.length > 0) && (
      <section data-testid="research-home-resume" aria-label={t('research.home.resume')} style={{ marginBottom: '1rem' }}>
        <h2 style={{ margin: '0 0 0.5rem 0', fontSize: '1rem' }}>{t('research.home.resume')}</h2>
        {loading ? (
          <p data-testid="research-projects-loading" style={{ color: 'var(--color-text-secondary, #666)' }}>
            {t('research.home.loading')}
          </p>
        ) : resumeProject ? (
          <div data-testid="research-home-resume-actions">
            <Button
              variant="primary"
              size="md"
              onClick={() => props.onOpenProject(resumeProject.id)}
              data-testid="research-home-resume-button"
            >
              {t('research.home.open', { name: resumeProject.name })}
            </Button>
          </div>
        ) : null}
      </section>
      )}

      <section data-testid="research-projects-list" aria-label={t('research.home.projects')} style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 style={{ margin: '0 0 0.5rem 0', fontSize: '1rem' }}>{t('research.home.projects')}</h2>
          {!showNew && projects.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setShowNew(true);
                setError(null);
              }}
              data-testid="research-new-project-toggle"
            >
              {t('research.home.new')}
            </Button>
          )}
        </div>
        {!loading && projects.length === 0 && !showNew && (
          <Surface
            level="sunken"
            data-testid="research-projects-empty"
            style={{ padding: '1rem', borderRadius: '8px' }}
          >
            <p style={{ margin: '0 0 0.75rem 0', color: 'var(--color-text-secondary, #666)' }}>
              {t('research.home.empty')}
            </p>
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                setShowNew(true);
                setError(null);
              }}
              data-testid="research-new-project-toggle"
            >
              {t('research.home.new')}
            </Button>
          </Surface>
        )}
        {projects.length > 0 && (
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.5rem' }}>
            {projects.map((p) => (
              <li key={p.id}>
                <ProjectRow
                  project={p}
                  onOpen={() => props.onOpenProject(p.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {legacySource ? <LegacyLiteratureImport source={legacySource} userId={userId} onOpenProject={props.onOpenProject} canvasRepository={props.canvasRepository ?? null} readingLists={readingLists} /> : null}

      {showNew && (
        <Surface
          data-testid="research-new-project"
          style={{ padding: '1rem', borderRadius: '0.5rem' }}
        >
          <h2 style={{ margin: 0, fontSize: '1rem' }}>{t('research.home.new')}</h2>
          <p style={{ margin: '0.25rem 0 0.75rem 0', color: 'var(--color-text-secondary, #666)' }}>
            {t('research.home.newLede')}
          </p>
          <form onSubmit={handleCreate} data-testid="research-new-project-form">
            <label
              htmlFor="research-new-project-name"
              style={{ display: 'block', marginBottom: '0.5rem' }}
            >
              <span style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                {t('research.home.name')}
              </span>
              <Input
                id="research-new-project-name"
                data-testid="research-new-project-name"
                value={name}
                onChange={(e) => setName(e.currentTarget.value)}
                placeholder={t('research.home.namePlaceholder')}
              />
            </label>
            <label
              htmlFor="research-new-project-brief"
              style={{ display: 'block', marginBottom: '0.75rem' }}
            >
              <span style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                {t('research.home.brief')}
              </span>
              <textarea
                id="research-new-project-brief"
                data-testid="research-new-project-brief"
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                placeholder={t('research.home.briefPlaceholder')}
                rows={3}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.625rem',
                  border: '1px solid var(--color-border, #ccc)',
                  borderRadius: 'var(--radius-sm, 4px)',
                  background: 'var(--color-bg, transparent)',
                  color: 'var(--color-text, inherit)',
                  font: 'inherit',
                  resize: 'vertical',
                }}
              />
            </label>
            <div style={{ display: 'flex', gap: '0.35rem', justifyContent: 'flex-end' }}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowNew(false);
                  setName('');
                  setBrief('');
                  setError(null);
                }}
              >
                {t('research.cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={busy || name.trim().length === 0}
                data-testid="research-new-project-submit"
              >
                {busy ? t('research.home.creating') : t('research.home.create')}
              </Button>
            </div>
          </form>
        </Surface>
      )}
    </div>
  );
}

function ProjectRow(props: {
  readonly project: ResearchProject;
  readonly onOpen: () => void;
}): React.ReactElement {
  const t = useT();
  const p = props.project;
  const kind = PROJECT_KIND_LABEL[p.kind];
  return (
    <button
      type="button"
      onClick={props.onOpen}
      data-testid="research-project-row"
      data-project-id={p.id}
      style={{
        width: '100%',
        textAlign: 'left',
        padding: '0.75rem 0.875rem',
        border: '1px solid var(--color-border, #ccc)',
        borderRadius: 'var(--radius-sm, 4px)',
        background: 'var(--color-bg, transparent)',
        color: 'var(--color-text, inherit)',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.5rem',
      }}
    >
      <span style={{ display: 'flex', flexDirection: 'column' }}>
        <span style={{ fontWeight: 600 }}>{p.name}</span>
        <span style={{ color: 'var(--color-text-secondary, #666)', fontSize: '0.85rem' }}>
          {p.livingBrief || t('research.home.noBrief')}
        </span>
      </span>
      {/* "blank" is the absence of a template, not something to show. */}
      {kind ? <Pill data-testid="research-project-kind-pill">{t(kind)}</Pill> : null}
    </button>
  );
}
