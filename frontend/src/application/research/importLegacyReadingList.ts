/**
 * v0.5 P7c — reading lists of the old literature hub, brought into
 * Research (ADR-004, reading-list row).
 *
 * A reading list was a named list of references (mostly from Zotero),
 * with an optional note per item. Its only screen was in the hub, which
 * is gone, so each list can be brought in as its own Research project:
 *
 *   reading list   → ResearchProject `lr_<id>`: name; description → question
 *   item           → Work (reused when the same DOI is already there),
 *                    unread; no file (the hub kept none for references)
 *   item note      → a paragraph in "Notes from the reading list", imported
 *
 * Deterministic ids, so running it again only adds what is new and never
 * overwrites what the user changed. Lists live on the sync server only.
 */

import {
  canonicaliseDoi,
  makeWorkIdFromIdentifiers,
  nowIso,
  type ResearchProject,
  type Work,
  type WorkIdentifiers,
} from '../../domain/research';
import type { OutputDocument, OutputSection, OutputStatement } from '../../domain/output';
import type { ResearchRepository } from './researchRepository';

export interface LegacyReadingList {
  readonly id: string;
  readonly name: string;
  readonly description?: string | null;
  readonly created_at?: string;
  readonly deleted_at?: string | null;
}

export interface LegacyReadingListItem {
  readonly item_id: string;
  readonly citation_item_id: string;
  readonly sort_order?: number;
  readonly notes?: string | null;
  readonly title?: string | null;
  readonly creators_json?: ReadonlyArray<{ firstName?: string; lastName?: string; name?: string; creatorType?: string }> | null;
  readonly issued_year?: number | null;
  readonly doi?: string | null;
  readonly item_type?: string | null;
  readonly publisher?: string | null;
}

export interface LegacyReadingListSource {
  listReadingLists(): Promise<readonly LegacyReadingList[]>;
  getReadingList(id: string): Promise<LegacyReadingList & { readonly items: readonly LegacyReadingListItem[] }>;
}

export const readingListIds = {
  project: (listId: string) => `lr_${listId}`,
  notesOutput: (listId: string) => `lr_notes_${listId}`,
  notesSection: (listId: string) => `lr_sec_${listId}`,
  note: (itemId: string) => `lr_note_${itemId}`,
};

export interface LegacyReadingListEntry {
  readonly listId: string;
  readonly name: string;
  /** The Research project it became, once brought in. */
  readonly projectId: string | null;
}

export interface ReadingListImportReport {
  readonly projectId: string;
  readonly works: { readonly added: number; readonly alreadyThere: number };
  readonly notes: number;
  /** References with no title, so nothing to make a source from. */
  readonly skippedUntitled: number;
}

/** The words the import writes into the new records, in the person's language. */
export interface ReadingListImportWords {
  readonly readingList: string;
  readonly notesTitle: string;
}

export const ENGLISH_READING_LIST_WORDS: ReadingListImportWords = {
  readingList: 'Reading list',
  notesTitle: 'Notes from the reading list',
};

export async function listLegacyReadingLists(repository: ResearchRepository, source: LegacyReadingListSource): Promise<LegacyReadingListEntry[]> {
  const lists = await source.listReadingLists();
  const out: LegacyReadingListEntry[] = [];
  for (const l of lists) {
    if (l.deleted_at) continue;
    const id = readingListIds.project(l.id);
    // No name: the screen shows its own "untitled".
    out.push({ listId: l.id, name: l.name?.trim() ?? '', projectId: (await repository.getProject(id)) ? id : null });
  }
  return out;
}

function authorsOf(item: LegacyReadingListItem): string[] {
  return (item.creators_json ?? [])
    .filter((c) => !c.creatorType || c.creatorType === 'author')
    .map((c) => c.name?.trim() || [c.lastName?.trim(), c.firstName?.trim()].filter(Boolean).join(', '))
    .filter((a) => a.length > 0)
    .slice(0, 100);
}

const iso = (value: string | undefined, fallback: string): string =>
  value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : fallback;

export async function importLegacyReadingList(
  repository: ResearchRepository,
  source: LegacyReadingListSource,
  input: {
    readonly readingListId: string;
    readonly now?: string;
    /** What the new records are called, in the person's language. */
    readonly words?: ReadingListImportWords;
  },
): Promise<ReadingListImportReport> {
  const now = input.now ?? nowIso();
  const words = input.words ?? ENGLISH_READING_LIST_WORDS;
  const list = await source.getReadingList(input.readingListId);
  const projectId = readingListIds.project(list.id);
  const existingProject = await repository.getProject(projectId);
  const projectRow: ResearchProject | null = existingProject
    ? null
    : {
        id: projectId,
        container: { workspaceId: null, mode: 'research', kind: 'project', id: projectId },
        name: list.name?.trim() || words.readingList,
        livingBrief: list.description?.trim() ?? '',
        kind: 'review',
        createdAt: iso(list.created_at, now),
        updatedAt: now,
        authorType: 'imported',
      };

  const items = [...list.items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const works: Work[] = [];
  const titleByItem = new Map<string, string>();
  let added = 0;
  let alreadyThere = 0;
  let skippedUntitled = 0;
  for (const item of items) {
    const title = item.title?.trim();
    if (!title) {
      skippedUntitled += 1;
      continue;
    }
    titleByItem.set(item.item_id, title);
    const authors = authorsOf(item);
    const doi = canonicaliseDoi(item.doi ?? null);
    const identifiers: WorkIdentifiers = doi ? { doi } : {};
    const year = item.issued_year ?? undefined;
    const workId = makeWorkIdFromIdentifiers(identifiers, title, authors, year);
    const existing = works.find((w) => w.id === workId) ?? (await repository.getWork(workId));
    if (existing) {
      if (!works.includes(existing)) alreadyThere += 1;
      const next = existing.projectIds.includes(projectId) ? existing : { ...existing, projectIds: [...existing.projectIds, projectId], updatedAt: now };
      const at = works.findIndex((w) => w.id === workId);
      if (at >= 0) works[at] = next;
      else works.push(next);
      continue;
    }
    added += 1;
    const at = { providerId: 'legacy-reading-list', at: now };
    works.push({
      id: workId,
      identifiers,
      title,
      authors,
      ...(year ? { year } : {}),
      metadataProvenance: { title: at, authors: at, ...(year ? { year: at } : {}), ...(doi ? { doi: at } : {}) },
      integrity: 'unknown',
      assetIds: [],
      projectIds: [projectId],
      readingStatus: 'unread',
      importance: 0,
      createdAt: now,
      updatedAt: now,
      authorType: 'imported',
    });
  }

  // Item notes → one piece of writing, one paragraph per note.
  const outputId = readingListIds.notesOutput(list.id);
  const sectionId = readingListIds.notesSection(list.id);
  const existingOutput = await repository.getOutput(outputId);
  const existingStatementIds = new Set(existingOutput ? (await repository.listOutputStatements({ outputId })).map((s) => s.id) : []);
  const hasSection = existingOutput ? (await repository.listOutputSections({ outputId })).some((s) => s.id === sectionId) : false;
  const statements: OutputStatement[] = [];
  items.forEach((item, order) => {
    const note = item.notes?.trim();
    const id = readingListIds.note(item.item_id);
    if (!note || existingStatementIds.has(id)) return;
    const title = titleByItem.get(item.item_id);
    statements.push({
      id,
      projectId,
      outputId,
      sectionId,
      body: (title ? `${title}: ${note}` : note).slice(0, 20_000),
      order,
      authorType: 'imported',
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      origin: { kind: 'imported' },
    });
  });
  const outputRow: OutputDocument | null =
    !existingOutput && statements.length > 0
      ? { id: outputId, projectId, title: words.notesTitle, status: 'draft', authorType: 'imported', createdAt: now, updatedAt: now }
      : null;
  const sectionRow: OutputSection | null =
    !hasSection && statements.length > 0
      ? { id: sectionId, projectId, outputId, title: list.name?.trim() || words.readingList, order: 0, createdAt: now, updatedAt: now }
      : null;

  await repository.transact(async (tx) => {
    if (projectRow) tx.putProject(projectRow);
    for (const w of works) tx.putWork(w);
    if (outputRow) tx.putOutput(outputRow);
    if (sectionRow) tx.putOutputSection(sectionRow);
    for (const s of statements) tx.putOutputStatement(s);
  });

  return { projectId, works: { added, alreadyThere }, notes: statements.length, skippedUntitled };
}
