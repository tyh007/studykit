/**
 * v0.5 P7a — mapping tests for the old literature hub (ADR-004). These
 * are the gate before any legacy code is deleted: every kind of legacy
 * data is either mapped as the ADR says or reported as left out.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryResearchRepository } from './researchRepository';
import { ENGLISH_IMPORT_WORDS, importLegacyProject, legacyIds, moveLegacyAiSummaries, listLegacyProjects, type LegacyLiteratureSource } from './importLegacyLiterature';
import { buildLedger } from './ledger';
import { loadProvenanceReport } from './provenanceReport';
import type { LiteratureCanvasEdge, LiteratureCanvasNode, LiteraturePaper, LiteratureProject } from '../../types';
import { MemoryCanvasRepository } from '../../repositories/memoryCanvasRepository';
import { makeWork } from '../../domain/__fixtures__/domain-fixtures';

const T = '2025-03-01T10:00:00.000Z';
const project: LiteratureProject = { id: 'L1', workspace_id: 'ws', name: 'Sleep review', description: 'What does sleep do for memory?', created_at: T, updated_at: T };

function paper(over: Partial<LiteraturePaper>): LiteraturePaper {
  return {
    id: 'P1',
    project_id: 'L1',
    workspace_id: 'ws',
    file_name: 'walker.pdf',
    file_size: 1,
    file_type: 'application/pdf',
    uploaded_at: T,
    processing_status: 'completed',
    in_trash: false,
    created_at: T,
    updated_at: T,
    ...over,
  };
}

const papers: LiteraturePaper[] = [
  paper({
    id: 'P1',
    title: 'Sleep-dependent learning',
    authors: 'Walker, M.; Stickgold, R.',
    year: 2004,
    journal: 'Neuron',
    doi: 'https://doi.org/10.1016/J.NEURON.2004.09.012',
    abstract: 'Sleep helps.',
    reading_status: 'read',
    importance: 4,
    extracted_data: {
      background: 'Memory consolidation.',
      theory: '',
      methodology: 'Lab study',
      measures: '',
      results: 'Recall +20%',
      implications: '',
      limitations: 'Students only',
      customFields: { 'cf-1': 'Young adults' },
    },
  }),
  paper({ id: 'P2', title: '', file_name: 'naps-2010.pdf', authors: 'Mednick, S.' }),
  paper({ id: 'P3', title: 'Old draft', in_trash: true }),
];

function fullSource(over: Partial<LegacyLiteratureSource> = {}): LegacyLiteratureSource {
  return {
    listProjects: async () => [project, { ...project, id: 'L2', name: 'Gone', deleted_at: T } as LiteratureProject],
    listPapers: async () => papers,
    listNotes: async (paperId) => (paperId === 'P1' ? [{ id: 'N1', paper_id: 'P1', content: 'Key paper for chapter 2.' }, { id: 'N2', paper_id: 'P1', content: '  ' }] : []),
    listAnnotations: async (paperId) =>
      paperId === 'P1'
        ? [
            { id: 'A1', paper_id: 'P1', page_number: 11, annotation_type: 'highlight', text_content: 'Recall improved after sleep.' },
            { id: 'A2', paper_id: 'P1', page_number: 12, annotation_type: 'highlight', text_content: null },
            { id: 'A3', paper_id: 'P1', page_number: 12, annotation_type: 'ink' },
            { id: 'A4', paper_id: 'P1', page_number: 13, annotation_type: 'underline', text_content: 'Gone', deleted_at: T },
          ]
        : [],
    listRelations: async (paperId) => [
      // Listed from both papers: imported once.
      { id: 'R1', source_paper_id: 'P2', target_paper_id: 'P1', relation_type: 'extends', description: 'naps instead of nights' },
      ...(paperId === 'P1' ? [{ id: 'R2', source_paper_id: 'P1', target_paper_id: 'OTHER', relation_type: 'cites' }] : []),
    ],
    listCustomFields: async () => [{ id: 'cf-1', project_id: 'L1', workspace_id: 'ws', name: 'Sample', created_at: T }],
    ...over,
  };
}

let repo: MemoryResearchRepository;
beforeEach(() => {
  repo = new MemoryResearchRepository();
});

describe('legacy literature mapping (ADR-004)', () => {
  it('lists legacy projects, minus deleted ones, and knows which were brought in', async () => {
    expect(await listLegacyProjects(repo, fullSource())).toEqual([{ legacyId: 'L1', name: 'Sleep review', projectId: null }]);
    await importLegacyProject(repo, fullSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T });
    expect(await listLegacyProjects(repo, fullSource())).toEqual([{ legacyId: 'L1', name: 'Sleep review', projectId: 'lp_L1' }]);
  });

  it('maps every kind of legacy data as the ADR says', async () => {
    const report = await importLegacyProject(repo, fullSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T });
    expect(report).toEqual({
      projectId: 'lp_L1',
      works: { added: 2, alreadyThere: 0 },
      excerpts: 1,
      notes: 1,
      relations: 1,
      aiSummaries: 1,
      skipped: { trashedPapers: 1, highlightsWithoutText: 1, drawings: 1 },
      canvas: null,
      canvasOff: false,
      unavailable: ['canvases'],
    });

    // Project
    expect(await repo.getProject('lp_L1')).toMatchObject({ name: 'Sleep review', livingBrief: 'What does sleep do for memory?', kind: 'review', authorType: 'imported' });

    // Papers → Works with a linked file that opens the old PDF
    const works = await repo.listWorks({ projectId: 'lp_L1' });
    const walker = works.find((w) => w.title === 'Sleep-dependent learning')!;
    expect(walker).toMatchObject({
      authors: ['Walker, M.', 'Stickgold, R.'],
      year: 2004,
      venue: 'Neuron',
      identifiers: { doi: '10.1016/j.neuron.2004.09.012' },
      abstract: 'Sleep helps.',
      readingStatus: 'read',
      importance: 4,
      authorType: 'imported',
    });
    expect(await repo.listWorkAssetsForWork(walker.id)).toEqual([expect.objectContaining({ id: 'lit_P1', kind: 'linked-file', ref: 'P1' })]);
    expect(works.find((w) => w.title === 'naps-2010')).toBeDefined(); // file name when there was no title

    // Highlights → unchecked excerpts at the right page; they back nothing yet
    const [excerpt] = await repo.listEvidence({ projectId: 'lp_L1' });
    expect(excerpt).toMatchObject({
      id: 'lit_ann_A1',
      status: 'candidate',
      exactQuote: 'Recall improved after sleep.',
      userInterpretation: '',
      authorType: 'imported',
      locator: { kind: 'paper-page', assetId: 'lit_P1', pageNumber: 11 },
    });
    const ledger = buildLedger({ claims: [], evidence: await repo.listEvidence({ projectId: 'lp_L1' }), links: [] });
    expect(ledger.supportedCount).toBe(0);

    // Notes and relations → writing marked as imported
    const all = await repo.listOutputStatements({ outputId: legacyIds.notesOutput('L1') });
    const statements = all.filter((s) => s.sectionId !== legacyIds.aiSummariesSection('L1'));
    expect(statements.map((s) => s.body).sort()).toEqual(['Key paper for chapter 2.', 'naps-2010 extends Sleep-dependent learning: naps instead of nights'].sort());
    expect(statements.every((s) => s.origin?.kind === 'imported' && s.authorType === 'imported')).toBe(true);
    const sections = await repo.listOutputSections({ outputId: legacyIds.notesOutput('L1') });
    expect(sections.map((s) => s.title).sort()).toEqual(['AI summaries from the old literature hub (not checked)', 'How the papers relate', 'Sleep-dependent learning']);

    // AI summaries → a section of the notes, marked as the AI's words; custom columns by name; no conversation
    expect(await repo.listAiThreads({ projectId: 'lp_L1' })).toEqual([]);
    const [summary] = all.filter((s) => s.sectionId === legacyIds.aiSummariesSection('L1'));
    expect(summary).toMatchObject({ authorType: 'imported', origin: { kind: 'ai', provider: 'legacy-hub' } });
    expect(summary!.body).toContain('Method: Lab study');
    expect(summary!.body).toContain('Sample: Young adults');
    expect(summary!.body).toContain('not checked');
    expect(summary!.body).not.toContain('Theory:');

    // The provenance report counts notes as imported and the summary as the AI's words, never as the author's own
    const report2 = await loadProvenanceReport(repo, legacyIds.notesOutput('L1'));
    expect(report2.bySource).toMatchObject({ imported: 2, 'ai-verbatim': 1, own: 0 });
  });

  it('writes names, headings and notes in the words it is given', async () => {
    const zh = {
      ...ENGLISH_IMPORT_WORDS,
      relationsSection: '文献之间的关系',
      relation: (a: string, kind: string, b: string) => `${a} ${kind === 'extends' ? '延伸了' : '与'} ${b}`,
      fullStop: '。',
      summaryField: { ...ENGLISH_IMPORT_WORDS.summaryField, methodology: '方法' },
      summaryNote: '未核对。',
      highlightNote: '旧高亮',
      aiSummariesSection: '旧 AI 摘要',
    };
    await importLegacyProject(repo, fullSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T, words: zh });
    const sections = await repo.listOutputSections({ outputId: legacyIds.notesOutput('L1') });
    expect(sections.map((s) => s.title)).toContain('文献之间的关系');
    const statements = await repo.listOutputStatements({ outputId: legacyIds.notesOutput('L1') });
    expect(statements.map((s) => s.body)).toContain('naps-2010 延伸了 Sleep-dependent learning: naps instead of nights');
    expect((await repo.listEvidence({ projectId: 'lp_L1' }))[0]!.note).toBe('旧高亮');
    expect(sections.map((s) => s.title)).toContain('旧 AI 摘要');
    const summary = statements.find((s) => s.sectionId === legacyIds.aiSummariesSection('L1'));
    expect(summary!.body).toContain('方法: Lab study');
    expect(summary!.body).toContain('未核对。');
  });

  it('summaries brought in earlier (in a hidden conversation) move into the notes once; nothing is deleted', async () => {
    const now = T;
    const thread = { id: legacyIds.aiThread('L1'), projectId: 'lp_L1', title: 'AI summaries from the old literature hub', visibility: 'private' as const, createdBy: 'u-1', createdAt: now, updatedAt: now, archivedAt: null };
    const message = { id: legacyIds.aiSummary('L1', 'P1'), threadId: thread.id, projectId: 'lp_L1', role: 'assistant' as const, authorId: 'u-1', body: 'Sleep-dependent learning\n\nMethod: Lab study', context: [], drafts: [], provider: { id: 'legacy-hub', model: 'old literature hub' }, status: 'complete' as const, createdAt: now };
    await repo.transact(async (tx) => {
      tx.putAiThread(thread);
      tx.appendAiMessage(message);
    });
    expect(await moveLegacyAiSummaries(repo, 'lp_L1', ENGLISH_IMPORT_WORDS, now)).toBe(1);
    const [moved] = await repo.listOutputStatements({ outputId: legacyIds.notesOutput('L1') });
    expect(moved).toMatchObject({ id: message.id, body: message.body, authorType: 'imported', origin: { kind: 'ai' }, sectionId: legacyIds.aiSummariesSection('L1') });
    expect((await repo.getAiThread(thread.id))?.archivedAt).toBe(now);
    expect(await repo.listAiMessages({ threadId: thread.id })).toHaveLength(1);
    expect(await moveLegacyAiSummaries(repo, 'lp_L1', ENGLISH_IMPORT_WORDS, now)).toBe(0);
  });

  it('can run again: adds only what is new and never overwrites what the user changed', async () => {
    await importLegacyProject(repo, fullSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T });
    const [statement] = await repo.listOutputStatements({ outputId: legacyIds.notesOutput('L1') });
    await repo.transact(async (tx) => tx.putOutputStatement({ ...statement!, body: 'Edited by me.' }));
    const again = await importLegacyProject(repo, fullSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T });
    expect(again).toMatchObject({ works: { added: 0, alreadyThere: 2 }, excerpts: 0, notes: 0, relations: 0, aiSummaries: 0 });
    expect((await repo.listOutputStatements({ outputId: legacyIds.notesOutput('L1') })).map((s) => s.body)).toContain('Edited by me.');
    expect(await repo.listEvidence({ projectId: 'lp_L1' })).toHaveLength(1);
  });

  it('reuses a Work the user already has (same DOI) without touching its fields', async () => {
    const mine = makeWork({ id: 'w-mine', title: 'My title', identifiers: { doi: '10.1016/j.neuron.2004.09.012' }, projectIds: ['p-other'], readingStatus: 'unread' });
    const { makeWorkIdFromIdentifiers } = await import('../../domain/research');
    const id = makeWorkIdFromIdentifiers({ doi: '10.1016/j.neuron.2004.09.012' }, 'Sleep-dependent learning', ['Walker, M.', 'Stickgold, R.'], 2004);
    await repo.transact(async (tx) => tx.putWork({ ...mine, id }));
    const report = await importLegacyProject(repo, fullSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T });
    expect(report.works).toEqual({ added: 1, alreadyThere: 1 });
    expect(await repo.getWork(id)).toMatchObject({ title: 'My title', readingStatus: 'unread', projectIds: ['p-other', 'lp_L1'] });
  });

  it('in a local workspace brings papers and says what it could not reach', async () => {
    const local: LegacyLiteratureSource = { listProjects: fullSource().listProjects, listPapers: fullSource().listPapers };
    const report = await importLegacyProject(repo, local, { legacyProjectId: 'L1', userId: 'u-1', now: T });
    expect(report).toMatchObject({ works: { added: 2 }, excerpts: 0, notes: 0, aiSummaries: 1, unavailable: ['notes', 'highlights', 'relations', 'summary columns', 'canvases'] });
    // Only the AI summaries came through: the notes hold just that section.
    const left = await repo.listOutputStatements({ outputId: legacyIds.notesOutput('L1') });
    expect(new Set(left.map((s) => s.sectionId))).toEqual(new Set([legacyIds.aiSummariesSection('L1')]));
  });

  describe('old canvases (P7b)', () => {
    const N = (over: Partial<LiteratureCanvasNode>): LiteratureCanvasNode => ({
      id: 'n',
      canvas_id: 'C1',
      node_type: 'text',
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      z_index: 0,
      content_json: {},
      style_json: {},
      created_at: T,
      updated_at: T,
      ...over,
    });
    const E = (over: Partial<LiteratureCanvasEdge>): LiteratureCanvasEdge => ({
      id: 'e',
      canvas_id: 'C1',
      source_node_id: 'a',
      target_node_id: 'b',
      edge_type: 'canvas',
      content_json: {},
      style_json: {},
      created_at: T,
      updated_at: T,
      ...over,
    });
    const canvasSource = (): LegacyLiteratureSource =>
      fullSource({
        listCanvases: async () => [{ id: 'C1', project_id: 'L1', workspace_id: 'ws', title: 'Map', viewport_json: {}, settings_json: {}, created_at: T, updated_at: T }],
        getCanvasState: async () => ({
          nodes: [
            N({ id: 'np1', node_type: 'paper', ref_type: 'paper', ref_id: 'P1', x: 100, y: 50 }),
            N({ id: 'np2', node_type: 'paper', ref_type: 'paper', ref_id: 'P2', x: 500, y: 50 }),
            N({ id: 'np3', node_type: 'paper', ref_type: 'paper', ref_id: 'P3', x: 900, y: 50 }),
            N({ id: 'nq', node_type: 'question', content_json: { prompt: 'Do naps count?', text: 'Check Mednick.' }, x: 100, y: 400 }),
            N({ id: 'nt', node_type: 'text', content_json: { text: 'Big picture' }, x: 500, y: 400 }),
            N({ id: 'ng', node_type: 'group', content_json: { label: 'Sleep studies', child_node_ids: ['np1', 'np2'] }, x: 80, y: 20, width: 800 }),
            N({ id: 'ns', node_type: 'shape', x: 0, y: 0 }),
          ],
          edges: [
            E({ id: 'E1', source_node_id: 'np2', target_node_id: 'np1', edge_type: 'paper_relation', relation_type: 'extends' }),
            E({ id: 'E2', source_node_id: 'nq', target_node_id: 'np2', relation_type: 'method', label: 'same method' }),
            E({ id: 'E3', source_node_id: 'nt', target_node_id: 'np3' }), // trashed paper: dropped
          ],
          scenes: [{ id: 'S1', canvas_id: 'C1', name: 'Overview', viewport_json: { x: 0, y: 0, zoom: 1 }, sort_order: 0, created_at: T, updated_at: T }],
        }),
      });

    it('lays an old canvas out on the project canvas, sources where the papers were', async () => {
      const canvas = new MemoryCanvasRepository();
      const report = await importLegacyProject(repo, canvasSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T, canvas });
      expect(report.canvas).toEqual({ canvases: 1, cards: 3, sources: 2, links: 2, skipped: { shapes: 1, scenes: 1, papersNotBroughtIn: 1 } });
      expect(report.unavailable).toEqual([]);

      const snap = await canvas.getViewSnapshot('canvas-lp_L1');
      expect(snap.view).toMatchObject({ id: 'canvas-lp_L1', container: { mode: 'research', kind: 'project', id: 'lp_L1' } });
      const works = await repo.listWorks({ projectId: 'lp_L1' });
      const walker = works.find((w) => w.title === 'Sleep-dependent learning')!;
      const naps = works.find((w) => w.title === 'naps-2010')!;
      const walkerCard = snap.placements.find((p) => p.ref.id === walker.id)!;
      expect(walkerCard.ref).toEqual({ kind: 'knowledge', id: walker.id, objectKind: 'source' });
      // Relative layout is kept (only shifted as a whole).
      const napsCard = snap.placements.find((p) => p.ref.id === naps.id)!;
      expect(napsCard.x - walkerCard.x).toBe(400);
      expect(snap.freeNodes.map((n) => [n.body, n.hintRole]).sort()).toEqual([
        ['Big picture', 'free'],
        ['Do naps count?\n\nCheck Mednick.', 'question'],
        ['Sleep studies', 'concept'],
      ]);
      expect(snap.relations.map((r) => [r.kind, r.status, r.authorType, r.rationale]).sort()).toEqual([
        ['extends', 'accepted', 'user', null],
        ['untyped', 'accepted', 'user', 'same method'],
      ]);
      const extendsRel = snap.relations.find((r) => r.kind === 'extends')!;
      expect([extendsRel.from.id, extendsRel.to.id]).toEqual([naps.id, walker.id]);
    });

    it('runs again without duplicating, and leaves what the user moved where it is', async () => {
      const canvas = new MemoryCanvasRepository();
      await importLegacyProject(repo, canvasSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T, canvas });
      const before = await canvas.getViewSnapshot('canvas-lp_L1');
      const moved = { ...before.placements[0]!, x: 9999 };
      await canvas.transact((tx) => tx.putPlacement(moved));
      const again = await importLegacyProject(repo, canvasSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T, canvas });
      expect(again.canvas).toMatchObject({ cards: 0, sources: 0, links: 0 });
      const after = await canvas.getViewSnapshot('canvas-lp_L1');
      expect(after.placements).toHaveLength(before.placements.length);
      expect(after.relations).toHaveLength(before.relations.length);
      expect(after.placements.find((p) => p.id === moved.id)!.x).toBe(9999);
    });

    it('says when the canvas is off here instead of dropping canvases silently', async () => {
      const report = await importLegacyProject(repo, canvasSource(), { legacyProjectId: 'L1', userId: 'u-1', now: T });
      expect(report).toMatchObject({ canvas: null, canvasOff: true, unavailable: [] });
    });
  });
});
