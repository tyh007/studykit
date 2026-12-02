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
} from '../../application/research/importLegacyLiterature';
import { Button } from '../../shared/ui/Button';
import { Surface } from '../../shared/ui/Surface';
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

const n = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

export function describeImport(r: LegacyImportReport): { brought: string; left: string | null } {
  const parts = [
    n(r.works.added + r.works.alreadyThere, 'paper'),
    r.excerpts ? `${n(r.excerpts, 'highlight')} as excerpts to check` : '',
    r.notes ? n(r.notes, 'note') : '',
    r.relations ? n(r.relations, 'link', 'links') + ' between papers' : '',
    r.aiSummaries ? n(r.aiSummaries, 'AI summary', 'AI summaries') + ' (in the AI panel, unchecked)' : '',
    r.canvas && r.canvas.canvases > 0 ? `${n(r.canvas.canvases, 'canvas', 'canvases')} onto the project canvas` : '',
  ].filter(Boolean);
  const left = [
    r.skipped.trashedPapers ? `${n(r.skipped.trashedPapers, 'paper')} in the trash` : '',
    r.skipped.highlightsWithoutText ? `${n(r.skipped.highlightsWithoutText, 'highlight')} with no text to quote` : '',
    r.skipped.drawings ? n(r.skipped.drawings, 'drawing') : '',
    r.canvas?.skipped.shapes ? `${n(r.canvas.skipped.shapes, 'shape')} drawn on a canvas` : '',
    r.canvas?.skipped.scenes ? `${n(r.canvas.skipped.scenes, 'saved canvas view')}` : '',
    r.canvas?.skipped.papersNotBroughtIn ? `${n(r.canvas.skipped.papersNotBroughtIn, 'paper')} on a canvas that ${r.canvas.skipped.papersNotBroughtIn === 1 ? 'was' : 'were'} in the trash` : '',
    r.canvasOff ? 'canvases (turn on the canvas to bring these)' : '',
    r.unavailable.length ? `${r.unavailable.join(', ')} (sign in to a sync workspace to bring these too)` : '',
  ].filter(Boolean);
  return { brought: `Brought in ${parts.join(', ')}.`, left: left.length ? `Left out: ${left.join('; ')}.` : null };
}

export function describeReadingListImport(r: ReadingListImportReport): string {
  const parts = [
    `${n(r.works.added + r.works.alreadyThere, 'reference')} as sources to read`,
    r.notes ? `${n(r.notes, 'note')} as writing` : '',
  ].filter(Boolean);
  return `Brought in ${parts.join(', ')}.${r.skippedUntitled ? ` Left out: ${n(r.skippedUntitled, 'reference')} with no title.` : ''}`;
}

interface Row {
  readonly key: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly bring: () => Promise<string>;
}

export function LegacyLiteratureImport(props: LegacyLiteratureImportProps): React.ReactElement | null {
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
      setError(e instanceof Error ? e.message.replace(/^\w+: /, '') : 'Could not bring that in.');
    } finally {
      setBusy(null);
    }
  };

  const projectRows: Row[] = entries.map((e) => ({
    key: `p:${e.legacyId}`,
    name: e.name,
    projectId: e.projectId,
    bring: async () => {
      const report = await importLegacyProject(repository, props.source, {
        legacyProjectId: e.legacyId,
        userId: props.userId,
        canvas: props.canvasRepository ?? null,
      });
      const text = describeImport(report);
      return `${text.brought}${text.left ? ` ${text.left}` : ''}`;
    },
  }));
  const listRows: Row[] = props.readingLists
    ? lists.map((l) => ({
        key: `r:${l.listId}`,
        name: l.name,
        projectId: l.projectId,
        bring: async () => describeReadingListImport(await importLegacyReadingList(repository, props.readingLists!, { readingListId: l.listId })),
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
                  Open
                </Button>
              ) : (
                <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => void run(row)} data-testid="legacy-import-bring">
                  {busy === row.key ? 'Bringing it in…' : 'Bring it in'}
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
      <h2 style={{ margin: '0 0 0.25rem 0', fontSize: '1rem' }}>From the old literature hub</h2>
      <p style={{ margin: '0 0 0.75rem 0', color: 'var(--color-text-secondary, #666)', fontSize: '0.9rem' }}>
        Bring a project in to keep working on it here. Your papers, notes and highlights come along; highlights and AI summaries arrive
        unchecked, so nothing counts until you check it.
      </p>
      {error ? (
        <p role="alert" style={{ color: 'var(--color-danger, #b00)', fontSize: '0.85rem' }}>
          {error}
        </p>
      ) : null}
      {projectRows.length > 0 ? renderRows(projectRows, 'legacy-import-project') : null}
      {listRows.length > 0 ? (
        <>
          <h3 style={{ margin: '1rem 0 0.25rem 0', fontSize: '0.9rem' }}>Reading lists</h3>
          <p style={{ margin: '0 0 0.5rem 0', color: 'var(--color-text-secondary, #666)', fontSize: '0.85rem' }}>
            Each list becomes a project of sources to read, with your notes on them.
          </p>
          {renderRows(listRows, 'legacy-import-reading-list')}
        </>
      ) : null}
    </Surface>
  );
}
