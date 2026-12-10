/**
 * StudyKit v0.5 P7a — "From the old literature hub" on the Research home
 * page (ADR-004). Lists legacy projects; one click brings a project in
 * and says plainly what came across, what was left out and why.
 */

import React from 'react';
import { useResearchDeps } from './researchContext';
import {
  importLegacyProject,
  listLegacyProjects,
  type LegacyImportReport,
  type LegacyLiteratureSource,
  type LegacyProjectEntry,
  type LegacyImportWords,
} from '../../application/research/importLegacyLiterature';
import { Button } from '../../shared/ui/Button';
import { Surface } from '../../shared/ui/Surface';
import { getTranslator, useT, type MessageKey, type Translate, errorText } from '../../shared/i18n';
import type { CanvasRepository } from '../../repositories/canvas';
import {
  importLegacyReadingList,
  listLegacyReadingLists,
  type LegacyReadingListEntry,
  type LegacyReadingListSource,
  type ReadingListImportReport,
} from '../../application/research/importLegacyReadingList';

export interface LegacyLiteratureImportProps {
  readonly source: LegacyLiteratureSource;
  readonly userId: string;
  readonly onOpenProject: (projectId: string) => void;
  /** The project canvas's store, so old canvases can be laid out on it. */
  readonly canvasRepository?: CanvasRepository | null;
  /** Reading lists of the old hub (sync workspaces only). */
  readonly readingLists?: LegacyReadingListSource | null;
}

export function describeImport(r: LegacyImportReport, t: Translate = getTranslator().t): { brought: string; left: string | null } {
  const parts = [
    t('legacy.r.papers', { count: r.works.added + r.works.alreadyThere }),
    r.excerpts ? t('legacy.r.excerpts', { count: r.excerpts }) : '',
    r.notes ? t('legacy.r.notes', { count: r.notes }) : '',
    r.relations ? t('legacy.r.links', { count: r.relations }) : '',
    r.aiSummaries ? t('legacy.r.aiSummaries', { count: r.aiSummaries }) : '',
    r.canvas && r.canvas.canvases > 0 ? t('legacy.r.canvases', { count: r.canvas.canvases }) : '',
  ].filter(Boolean);
  const left = [
    r.skipped.trashedPapers ? t('legacy.l.trashed', { count: r.skipped.trashedPapers }) : '',
    r.skipped.highlightsWithoutText ? t('legacy.l.noText', { count: r.skipped.highlightsWithoutText }) : '',
    r.skipped.drawings ? t('legacy.l.drawings', { count: r.skipped.drawings }) : '',
    r.canvas?.skipped.shapes ? t('legacy.l.shapes', { count: r.canvas.skipped.shapes }) : '',
    r.canvas?.skipped.scenes ? t('legacy.l.scenes', { count: r.canvas.skipped.scenes }) : '',
    r.canvas?.skipped.papersNotBroughtIn ? t('legacy.l.canvasTrashed', { count: r.canvas.skipped.papersNotBroughtIn }) : '',
    r.canvasOff ? t('legacy.l.canvasOff') : '',
    r.unavailable.length ? t('legacy.l.unavailable', { what: r.unavailable.join(t('legacy.sep')) }) : '',
  ].filter(Boolean);
  return {
    brought: t('legacy.brought', { list: parts.join(t('legacy.sep')) }),
    left: left.length ? t('legacy.left', { list: left.join(t('legacy.sepStrong')) }) : null,
  };
}

export function describeReadingListImport(r: ReadingListImportReport, t: Translate = getTranslator().t): string {
  const parts = [
    t('legacy.r.toRead', { count: r.works.added + r.works.alreadyThere }),
    r.notes ? t('legacy.r.notesAsWriting', { count: r.notes }) : '',
  ].filter(Boolean);
  const brought = t('legacy.brought', { list: parts.join(t('legacy.sep')) });
  return r.skippedUntitled ? `${brought} ${t('legacy.l.untitled', { count: r.skippedUntitled })}` : brought;
}

interface Row {
  readonly key: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly bring: () => Promise<string>;
}

export function LegacyLiteratureImport(props: LegacyLiteratureImportProps): React.ReactElement | null {
  const t = useT();
  const { repository } = useResearchDeps();
  const [entries, setEntries] = React.useState<readonly LegacyProjectEntry[]>([]);
  const [lists, setLists] = React.useState<readonly LegacyReadingListEntry[]>([]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [reports, setReports] = React.useState<Readonly<Record<string, string>>>({});
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(() => {
    void listLegacyProjects(repository, props.source)
      .then(setEntries)
      .catch(() => setEntries([])); // No hub here: show nothing.
    if (props.readingLists) {
      void listLegacyReadingLists(repository, props.readingLists)
        .then(setLists)
        .catch(() => setLists([]));
    } else {
      setLists([]);
    }
  }, [repository, props.source, props.readingLists]);
  React.useEffect(refresh, [refresh]);

  if (entries.length === 0 && lists.length === 0) return null;

  const run = async (row: Row): Promise<void> => {
    setBusy(row.key);
    setError(null);
    try {
      const text = await row.bring();
      setReports((r) => ({ ...r, [row.key]: text }));
      refresh();
    } catch (e) {
      setError(errorText(e, t('legacy.failed')));
    } finally {
      setBusy(null);
    }
  };

  const projectRows: Row[] = entries.map((e) => ({
    key: `p:${e.legacyId}`,
    name: e.name || t('legacy.untitledProject'),
    projectId: e.projectId,
    bring: async () => {
      const report = await importLegacyProject(repository, props.source, {
        legacyProjectId: e.legacyId,
        userId: props.userId,
        canvas: props.canvasRepository ?? null,
        words: importWords(t),
      });
      const text = describeImport(report, t);
      return `${text.brought}${text.left ? ` ${text.left}` : ''}`;
    },
  }));
  const listRows: Row[] = props.readingLists
    ? lists.map((l) => ({
        key: `r:${l.listId}`,
        name: l.name || t('legacy.untitledList'),
        projectId: l.projectId,
        bring: async () =>
          describeReadingListImport(
            await importLegacyReadingList(repository, props.readingLists!, {
              readingListId: l.listId,
              words: { readingList: t('legacy.w.readingList'), notesTitle: t('legacy.w.listNotesTitle') },
            }),
            t,
          ),
      }))
    : [];

  const renderRows = (rows: readonly Row[], testId: string): React.ReactElement => (
    <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.5rem' }}>
      {rows.map((row) => {
        const text = reports[row.key];
        return (
          <li key={row.key} data-testid={testId} style={{ display: 'grid', gap: '0.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', justifyContent: 'space-between' }}>
              <span>{row.name}</span>
              {row.projectId ? (
                <Button variant="secondary" size="sm" onClick={() => props.onOpenProject(row.projectId!)} data-testid="legacy-import-open">
                  {t('legacy.open')}
                </Button>
              ) : (
                <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => void run(row)} data-testid="legacy-import-bring">
                  {busy === row.key ? t('legacy.bringing') : t('legacy.bring')}
                </Button>
              )}
            </div>
            {text ? (
              <p data-testid="legacy-import-report" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--color-text-secondary, #666)' }}>
                {text}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );

  return (
    <Surface level="sunken" data-testid="legacy-import" style={{ padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
      <h2 style={{ margin: '0 0 0.25rem 0', fontSize: '1rem' }}>{t('legacy.title')}</h2>
      <p style={{ margin: '0 0 0.75rem 0', color: 'var(--color-text-secondary, #666)', fontSize: '0.9rem' }}>
        {t('legacy.lede')}
      </p>
      {error ? (
        <p role="alert" style={{ color: 'var(--color-danger, #b00)', fontSize: '0.85rem' }}>
          {error}
        </p>
      ) : null}
      {projectRows.length > 0 ? renderRows(projectRows, 'legacy-import-project') : null}
      {listRows.length > 0 ? (
        <>
          <h3 style={{ margin: '1rem 0 0.25rem 0', fontSize: '0.9rem' }}>{t('legacy.lists')}</h3>
          <p style={{ margin: '0 0 0.5rem 0', color: 'var(--color-text-secondary, #666)', fontSize: '0.85rem' }}>
            {t('legacy.listsLede')}
          </p>
          {renderRows(listRows, 'legacy-import-reading-list')}
        </>
      ) : null}
    </Surface>
  );
}

const RELATION_KEY: Readonly<Record<string, MessageKey>> = {
  cites: 'legacy.w.rel.cites',
  extends: 'legacy.w.rel.extends',
  contradicts: 'legacy.w.rel.contradicts',
  supports: 'legacy.w.rel.supports',
  related: 'legacy.w.rel.related',
  method: 'legacy.w.rel.method',
  dataset: 'legacy.w.rel.dataset',
};

/** What the imported records are called, in the interface language. */
function importWords(t: Translate): LegacyImportWords {
  return {
    importedProject: t('legacy.w.importedProject'),
    notesTitle: t('legacy.w.notesTitle'),
    relationsSection: t('legacy.w.relationsSection'),
    relation: (a, kind, b) => t(RELATION_KEY[kind] ?? 'legacy.w.rel.related', { a, b }),
    fullStop: t('legacy.w.fullStop'),
    summaryType: t('legacy.w.type'),
    summaryField: {
      background: t('legacy.w.background'),
      theory: t('legacy.w.theory'),
      methodology: t('legacy.w.methodology'),
      measures: t('legacy.w.measures'),
      results: t('legacy.w.results'),
      implications: t('legacy.w.implications'),
      limitations: t('legacy.w.limitations'),
    },
    summaryNote: t('legacy.w.summaryNote'),
    highlightNote: t('legacy.w.highlightNote'),
    aiThreadTitle: t('legacy.w.aiThreadTitle'),
  };
}
