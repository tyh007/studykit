/**
 * StudyKit v0.5 P7a — bring a project from the old literature hub into
 * Research (ADR-004).
 *
 * Writes canonical records with deterministic ids derived from the
 * legacy ids: running it again adds what is new and never duplicates or
 * overwrites what the user changed since. Highlights arrive as unchecked
 * excerpts and AI summaries stay AI text, so nothing counts in the
 * ledger until the user checks it.
 */

import {
  canonicaliseDoi,
  makeWorkIdFromIdentifiers,
  nowIso,
  type Evidence,
  type ResearchProject,
  type Work,
  type WorkAsset,
} from '../../domain/research';
import type { OutputDocument, OutputSection, OutputStatement } from '../../domain/output';
import type { AiMessage } from '../../domain/aiThread';
import type { LiteratureCustomField, LiteraturePaper, LiteratureProject } from '../../types';
import type { ResearchRepository } from './researchRepository';
import { LEGACY_AI_PROVIDER_ID } from './legacyIds';
import { importLegacyCanvases, type LegacyCanvasReport, type LegacyCanvasSource } from './importLegacyCanvas';
import type { CanvasRepository } from '../../repositories/canvas';

// ---------------------------------------------------------------------------
// Where legacy data comes from
// ---------------------------------------------------------------------------

export interface LegacyNote {
  readonly id: string;
  readonly paper_id: string;
  readonly content: string;
  readonly created_at?: string;
}

export interface LegacyAnnotation {
  readonly id: string;
  readonly paper_id: string;
  readonly page_number: number;
  readonly annotation_type: 'highlight' | 'ink' | 'underline' | string;
  readonly text_content?: string | null;
  readonly created_at?: string;
  readonly deleted_at?: string | null;
}

export interface LegacyRelation {
  readonly id: string;
  readonly source_paper_id: string;
  readonly target_paper_id: string;
  readonly relation_type: string;
  readonly description?: string | null;
}

/**
 * Read access to the hub. Projects and papers are always available;
 * the rest only where the hub's server data is reachable (sync
 * workspaces). Missing methods mean "not reachable here".
 */
export interface LegacyLiteratureSource {
  listProjects(): Promise<readonly LiteratureProject[]>;
  listPapers(projectId: string): Promise<readonly LiteraturePaper[]>;
  listNotes?(paperId: string): Promise<readonly LegacyNote[]>;
  listAnnotations?(paperId: string): Promise<readonly LegacyAnnotation[]>;
  listRelations?(paperId: string): Promise<readonly LegacyRelation[]>;
  listCustomFields?(projectId: string): Promise<readonly LiteratureCustomField[]>;
  /** Old canvases (P7b); sync workspaces only. */
  listCanvases?: LegacyCanvasSource['listCanvases'];
  getCanvasState?: LegacyCanvasSource['getCanvasState'];
}

// ---------------------------------------------------------------------------
// Ids (ADR-004)
// ---------------------------------------------------------------------------

export const legacyIds = {
  project: (id: string) => `lp_${id}`,
  asset: (paperId: string) => `lit_${paperId}`,
  excerpt: (annotationId: string) => `lit_ann_${annotationId}`,
  notesOutput: (projectId: string) => `lit_notes_${projectId}`,
  paperSection: (projectId: string, paperId: string) => `lit_sec_${projectId}_${paperId}`,
  relationsSection: (projectId: string) => `lit_sec_rel_${projectId}`,
  aiSummariesSection: (projectId: string) => `lit_sec_ai_${projectId}`,
  note: (noteId: string) => `lit_note_${noteId}`,
  relation: (relationId: string) => `lit_rel_${relationId}`,
  aiThread: (projectId: string) => `lit_ai_${projectId}`,
  aiSummary: (projectId: string, paperId: string) => `lit_sum_${projectId}_${paperId}`,
} as const;

export { LEGACY_AI_PROVIDER_ID };

const RELATION_VERB: Readonly<Record<string, string>> = {
  cites: 'cites',
  extends: 'extends',
  contradicts: 'contradicts',
  supports: 'supports',
  related: 'is related to',
  method: 'uses the same method as',
  dataset: 'uses the same data as',
};

const SUMMARY_FIELDS = ['background', 'theory', 'methodology', 'measures', 'results', 'implications', 'limitations'] as const;

/**
 * The words the import writes into the new records (names, headings,
 * notes), in the language the person chose. English unless the screen
 * passes its own.
 */
export interface LegacyImportWords {
  readonly importedProject: string;
  readonly notesTitle: string;
  readonly relationsSection: string;
  /** "A cites B" (without the closing full stop). */
  relation(a: string, kind: string, b: string): string;
  readonly fullStop: string;
  readonly summaryType: string;
  readonly summaryField: Readonly<Record<(typeof SUMMARY_FIELDS)[number], string>>;
  readonly summaryNote: string;
  readonly highlightNote: string;
  /** The section the AI summaries go in. */
  readonly aiSummariesSection: string;
}

export const ENGLISH_IMPORT_WORDS: LegacyImportWords = {
  importedProject: 'Imported project',
  notesTitle: 'Notes from the old literature hub',
  relationsSection: 'How the papers relate',
  relation: (a, kind, b) => `${a} ${RELATION_VERB[kind] ?? 'is related to'} ${b}`,
  fullStop: '.',
  summaryType: 'Type',
  summaryField: {
    background: 'Background',
    theory: 'Theory',
    methodology: 'Method',
    measures: 'Measures',
    results: 'Results',
    implications: 'Implications',
    limitations: 'Limitations',
  },
  summaryNote: 'Generated by AI in the old literature hub; not checked.',
  highlightNote: 'Highlighted in the old literature hub',
  aiSummariesSection: 'AI summaries from the old literature hub (not checked)',
};

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

export interface LegacyProjectEntry {
  readonly legacyId: string;
  readonly name: string;
  /** Already brought in: opening it goes to this Research project. */
  readonly projectId: string | null;
}

export async function listLegacyProjects(repository: ResearchRepository, source: LegacyLiteratureSource): Promise<LegacyProjectEntry[]> {
  const projects = await source.listProjects();
  const out: LegacyProjectEntry[] = [];
  for (const p of projects) {
    if ((p as { deleted_at?: string }).deleted_at) continue;
    const id = legacyIds.project(p.id);
    // No name: the screen shows its own "untitled".
    out.push({ legacyId: p.id, name: p.name?.trim() ?? '', projectId: (await repository.getProject(id)) ? id : null });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export interface LegacyImportReport {
  readonly projectId: string;
  readonly works: { readonly added: number; readonly alreadyThere: number };
  readonly excerpts: number;
  readonly notes: number;
  readonly relations: number;
  readonly aiSummaries: number;
  readonly skipped: {
    readonly trashedPapers: number;
    readonly highlightsWithoutText: number;
    readonly drawings: number;
  };
  /** Old canvases laid out on the project's canvas; null when they couldn't be reached. */
  readonly canvas: LegacyCanvasReport | null;
  /** The hub has canvases to give, but the canvas is off in this workspace. */
  readonly canvasOff: boolean;
  /** What the hub couldn't provide here (e.g. notes in a local workspace). */
  readonly unavailable: readonly ('notes' | 'highlights' | 'relations' | 'summary columns' | 'canvases')[];
}

function splitAuthors(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/;|\s+and\s+|\n/)
    .map((a) => a.trim())
    .filter((a) => a.length > 0)
    .slice(0, 100);
}

function titleOf(paper: LiteraturePaper): string {
  const t = paper.title?.trim();
  if (t) return t;
  return paper.file_name.replace(/\.pdf$/i, '').trim() || 'Untitled paper';
}

function iso(value: string | undefined, fallback: string): string {
  return value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : fallback;
}

function summaryBody(paper: LiteraturePaper, title: string, fieldNames: ReadonlyMap<string, string>, words: LegacyImportWords): string | null {
  const data = paper.extracted_data;
  if (!data) return null;
  const lines: string[] = [];
  if (data.paperType?.trim()) lines.push(`${words.summaryType}: ${data.paperType.trim()}`);
  for (const key of SUMMARY_FIELDS) {
    const value = (data as unknown as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) lines.push(`${words.summaryField[key]}: ${value.trim()}`);
  }
  for (const [key, value] of Object.entries(data.customFields ?? {})) {
    if (typeof value === 'string' && value.trim()) lines.push(`${fieldNames.get(key) ?? key}: ${value.trim()}`);
  }
  if (lines.length === 0) return null;
  return [`${title}`, '', ...lines, '', words.summaryNote].join('\n').slice(0, 60_000);
}

/** The Work a legacy paper becomes (same rule as everywhere else: DOI, else title/authors/year). */
export function legacyWorkId(paper: LiteraturePaper): string {
  const doi = canonicaliseDoi(paper.doi ?? null);
  return makeWorkIdFromIdentifiers(doi ? { doi } : {}, titleOf(paper), splitAuthors(paper.authors), paper.year);
}

export async function importLegacyProject(
  repository: ResearchRepository,
  source: LegacyLiteratureSource,
  input: {
    readonly legacyProjectId: string;
    readonly userId: string;
    readonly now?: string;
    /** The project canvas's store. Without it, old canvases are reported as unavailable. */
    readonly canvas?: CanvasRepository | null;
    /** What the new records are called, in the person's language. */
    readonly words?: LegacyImportWords;
  },
): Promise<LegacyImportReport> {
  const now = input.now ?? nowIso();
  const words = input.words ?? ENGLISH_IMPORT_WORDS;
  const legacy = (await source.listProjects()).find((p) => p.id === input.legacyProjectId);
  if (!legacy) throw new Error('importLegacyProject: that project is no longer in the old literature hub.');
  const projectId = legacyIds.project(legacy.id);
  const papers = await source.listPapers(legacy.id);
  const live = papers.filter((p) => !p.in_trash && !p.deleted_at);
  const unavailable: LegacyImportReport['unavailable'][number][] = [];
  if (!source.listNotes) unavailable.push('notes');
  if (!source.listAnnotations) unavailable.push('highlights');
  if (!source.listRelations) unavailable.push('relations');
  if (!source.listCustomFields) unavailable.push('summary columns');
  const canvasSource = source.listCanvases && source.getCanvasState ? { listCanvases: source.listCanvases, getCanvasState: source.getCanvasState } : null;
  if (!canvasSource) unavailable.push('canvases');

  const [existingProject, customFields] = await Promise.all([
    repository.getProject(projectId),
    source.listCustomFields ? source.listCustomFields(legacy.id).catch(() => []) : Promise.resolve([]),
  ]);
  const fieldNames = new Map(customFields.flatMap((f) => [[f.id, f.name] as const, [f.name, f.name] as const]));

  const projectRow: ResearchProject | null = existingProject
    ? null
    : {
        id: projectId,
        container: { workspaceId: null, mode: 'research', kind: 'project', id: projectId },
        name: legacy.name || words.importedProject,
        livingBrief: legacy.description?.trim() ?? '',
        kind: 'review',
        createdAt: iso(legacy.created_at, now),
        updatedAt: now,
        authorType: 'imported',
      };

  // Papers → Works + linked files.
  const works: Work[] = [];
  const assets: WorkAsset[] = [];
  const workByPaper = new Map<string, { work: Work; title: string }>();
  let added = 0;
  let alreadyThere = 0;
  for (const paper of live) {
    const title = titleOf(paper);
    const authors = splitAuthors(paper.authors);
    const doi = canonicaliseDoi(paper.doi ?? null);
    const identifiers = doi ? { doi } : {};
    const workId = makeWorkIdFromIdentifiers(identifiers, title, authors, paper.year);
    const assetId = legacyIds.asset(paper.id);
    const existing = workByPaper.get(paper.id)?.work ?? works.find((w) => w.id === workId) ?? (await repository.getWork(workId));
    let work: Work;
    if (existing) {
      alreadyThere += 1;
      work = {
        ...existing,
        projectIds: existing.projectIds.includes(projectId) ? existing.projectIds : [...existing.projectIds, projectId],
        assetIds: existing.assetIds.includes(assetId) ? existing.assetIds : [...existing.assetIds, assetId],
        updatedAt: now,
      };
    } else {
      added += 1;
      const at = { providerId: 'legacy-literature', at: now };
      work = {
        id: workId,
        identifiers,
        title,
        authors,
        ...(paper.year ? { year: paper.year } : {}),
        ...(paper.journal?.trim() ? { venue: paper.journal.trim() } : {}),
        ...(paper.abstract?.trim() ? { abstract: paper.abstract.trim() } : {}),
        metadataProvenance: {
          title: at,
          authors: at,
          ...(paper.year ? { year: at } : {}),
          ...(paper.journal?.trim() ? { venue: at } : {}),
          ...(doi ? { doi: at } : {}),
        },
        integrity: 'unknown',
        assetIds: [assetId],
        projectIds: [projectId],
        readingStatus: paper.reading_status ?? 'unread',
        importance: Math.max(0, Math.min(5, Math.round(paper.importance ?? 0))),
        createdAt: iso(paper.created_at, now),
        updatedAt: now,
        authorType: 'imported',
      };
    }
    const at = works.findIndex((w) => w.id === work.id);
    if (at >= 0) works[at] = work;
    else works.push(work);
    if (!(await repository.listWorkAssetsForWork(work.id)).some((a) => a.id === assetId)) {
      assets.push({ id: assetId, workId: work.id, kind: 'linked-file', ref: paper.id, createdAt: now });
    }
    workByPaper.set(paper.id, { work, title });
  }

  // Highlights → unchecked excerpts.
  const evidence: Evidence[] = [];
  let highlightsWithoutText = 0;
  let drawings = 0;
  if (source.listAnnotations) {
    const existingIds = new Set((await repository.listEvidence({ projectId })).map((e) => e.id));
    for (const paper of live) {
      const target = workByPaper.get(paper.id)!;
      for (const a of await source.listAnnotations(paper.id).catch(() => [])) {
        if (a.deleted_at) continue;
        if (a.annotation_type === 'ink') {
          drawings += 1;
          continue;
        }
        const quote = a.text_content?.trim();
        if (!quote) {
          highlightsWithoutText += 1;
          continue;
        }
        const id = legacyIds.excerpt(a.id);
        if (existingIds.has(id)) continue;
        const created = iso(a.created_at, now);
        evidence.push({
          id,
          projectId,
          workId: target.work.id,
          locator: {
            kind: 'paper-page',
            workId: target.work.id,
            assetId: legacyIds.asset(paper.id),
            pageNumber: Math.max(1, Math.round(a.page_number)),
            capturedAt: created,
          },
          exactQuote: quote.slice(0, 4000),
          userInterpretation: '',
          evidenceType: 'finding',
          status: 'candidate',
          note: words.highlightNote,
          createdAt: created,
          updatedAt: now,
          authorType: 'imported',
        });
      }
    }
  }

  // Notes and relations → one piece of writing.
  const outputId = legacyIds.notesOutput(legacy.id);
  const existingOutput = await repository.getOutput(outputId);
  const existingStatementIds = new Set(
    existingOutput ? (await repository.listOutputStatements({ outputId })).map((s) => s.id) : [],
  );
  const existingSectionIds = new Set(existingOutput ? (await repository.listOutputSections({ outputId })).map((s) => s.id) : []);
  const sections: OutputSection[] = [];
  const statements: OutputStatement[] = [];
  const addStatement = (sectionId: string, sectionTitle: string, order: number, id: string, body: string): void => {
    if (existingStatementIds.has(id) || statements.some((s) => s.id === id)) return;
    if (!existingSectionIds.has(sectionId) && !sections.some((s) => s.id === sectionId)) {
      sections.push({ id: sectionId, projectId, outputId, title: sectionTitle.slice(0, 300), order: existingSectionIds.size + sections.length, createdAt: now, updatedAt: now });
    }
    statements.push({
      id,
      projectId,
      outputId,
      sectionId,
      body: body.slice(0, 20_000),
      order,
      authorType: 'imported',
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      origin: { kind: 'imported' },
    });
  };
  let notes = 0;
  if (source.listNotes) {
    for (const paper of live) {
      const { title } = workByPaper.get(paper.id)!;
      const list = await source.listNotes(paper.id).catch(() => []);
      list.forEach((n, i) => {
        if (!n.content?.trim()) return;
        const before = statements.length;
        addStatement(legacyIds.paperSection(legacy.id, paper.id), title, i, legacyIds.note(n.id), n.content.trim());
        if (statements.length > before) notes += 1;
      });
    }
  }
  let relations = 0;
  if (source.listRelations) {
    const seen = new Set<string>();
    let order = 0;
    for (const paper of live) {
      for (const r of await source.listRelations(paper.id).catch(() => [])) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        const a = workByPaper.get(r.source_paper_id);
        const b = workByPaper.get(r.target_paper_id);
        if (!a || !b) continue;
        const sentence = `${words.relation(a.title, r.relation_type, b.title)}${r.description?.trim() ? `: ${r.description.trim()}` : words.fullStop}`;
        const before = statements.length;
        addStatement(legacyIds.relationsSection(legacy.id), words.relationsSection, order++, legacyIds.relation(r.id), sentence);
        if (statements.length > before) relations += 1;
      }
    }
  }
  // AI summaries → a section of their own in the notes, brought in and
  // marked as the AI's words (the provenance report counts them so). They used to go into a
  // conversation, which no screen shows any more.
  let summaryOrder = 0;
  let aiSummaries = 0;
  for (const paper of live) {
    const { title } = workByPaper.get(paper.id)!;
    const body = summaryBody(paper, title, fieldNames, words);
    if (!body) continue;
    const before = statements.length;
    addStatement(legacyIds.aiSummariesSection(legacy.id), words.aiSummariesSection, summaryOrder++, legacyIds.aiSummary(legacy.id, paper.id), body);
    if (statements.length > before) {
      const at = iso(paper.processed_at ?? paper.updated_at, now);
      const last = statements[statements.length - 1]!;
      // Brought in (authorType), and the old hub's AI words (origin): never counted as the author's own.
      statements[statements.length - 1] = { ...last, origin: legacySummaryOrigin(last.body, at, now) };
      aiSummaries += 1;
    }
  }

  const outputRow: OutputDocument | null =
    !existingOutput && statements.length > 0
      ? { id: outputId, projectId, title: words.notesTitle, status: 'draft', authorType: 'imported', createdAt: now, updatedAt: now }
      : null;

  await repository.transact(async (tx) => {
    if (projectRow) tx.putProject(projectRow);
    for (const w of works) tx.putWork(w);
    for (const a of assets) tx.putWorkAsset(a);
    for (const e of evidence) tx.putEvidence(e);
    if (outputRow) tx.putOutput(outputRow);
    for (const s of sections) tx.putOutputSection(s);
    for (const s of statements) tx.putOutputStatement(s);
  });

  // Canvases go to the canvas's own store, after the project exists.
  const canvas =
    canvasSource && input.canvas
      ? await importLegacyCanvases(input.canvas, {
          source: canvasSource,
          legacyProjectId: legacy.id,
          projectId,
          papers,
          workIdForPaper: (paper) => workByPaper.get(paper.id)?.work.id ?? legacyWorkId(paper),
          now,
        })
      : null;

  return {
    projectId,
    works: { added, alreadyThere },
    excerpts: evidence.length,
    notes,
    relations,
    aiSummaries,
    skipped: { trashedPapers: papers.length - live.length, highlightsWithoutText, drawings },
    canvas,
    canvasOff: Boolean(canvasSource) && !input.canvas,
    unavailable,
  };
}

/** An imported summary is the old hub's AI text, kept word for word. */
function legacySummaryOrigin(body: string, draftedAt: string, acceptedAt: string): OutputStatement['origin'] {
  return { kind: 'ai', provider: LEGACY_AI_PROVIDER_ID, model: 'old literature hub', draftedAt, acceptedAt, aiText: body };
}

/**
 * Projects brought in before 2026-12-10 have their AI summaries in a
 * conversation no screen shows. Copy each into the notes' AI-summaries
 * section (same ids, so running it again adds nothing) and archive the
 * conversation. Nothing is deleted. Returns how many were moved.
 */
export async function moveLegacyAiSummaries(
  repository: ResearchRepository,
  projectId: string,
  words: LegacyImportWords = ENGLISH_IMPORT_WORDS,
  now: string = nowIso(),
): Promise<number> {
  const prefix = legacyIds.aiThread('');
  const threads = (await repository.listAiThreads({ projectId })).filter((t) => t.id.startsWith(prefix) && t.archivedAt === null);
  let moved = 0;
  for (const thread of threads) {
    const legacyId = thread.id.slice(prefix.length);
    const messages: AiMessage[] = (await repository.listAiMessages({ threadId: thread.id })).filter((m) => m.provider?.id === LEGACY_AI_PROVIDER_ID);
    const outputId = legacyIds.notesOutput(legacyId);
    const sectionId = legacyIds.aiSummariesSection(legacyId);
    const [output, sections, existing] = await Promise.all([
      repository.getOutput(outputId),
      repository.listOutputSections({ outputId }),
      repository.listOutputStatements({ outputId }),
    ]);
    const have = new Set(existing.map((s) => s.id));
    const fresh = messages.filter((m) => !have.has(m.id));
    await repository.transact(async (tx) => {
      if (fresh.length > 0) {
        if (!output) tx.putOutput({ id: outputId, projectId, title: words.notesTitle, status: 'draft', authorType: 'imported', createdAt: now, updatedAt: now });
        if (!sections.some((s) => s.id === sectionId)) {
          tx.putOutputSection({ id: sectionId, projectId, outputId, title: words.aiSummariesSection.slice(0, 300), order: sections.length, createdAt: now, updatedAt: now });
        }
        fresh.forEach((m, i) => {
          const body = m.body.slice(0, 20_000);
          tx.putOutputStatement({
            id: m.id,
            projectId,
            outputId,
            sectionId,
            body,
            order: i,
            authorType: 'imported',
            status: 'draft',
            createdAt: now,
            updatedAt: now,
            origin: legacySummaryOrigin(body, m.createdAt, now),
          });
        });
      }
      tx.putAiThread({ ...thread, archivedAt: now, updatedAt: now });
    });
    moved += fresh.length;
  }
  return moved;
}
