import { describe, expect, it, vi } from 'vitest';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { MemoryResearchRepository } from '../research/researchRepository';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { readText } from '../../domain/text';
import type { Lecture, Module, NoteBlock } from '../../types';
import type { StudyAttempt, StudyFeedback, StudyQuestion } from '../../domain/study';
import type { BoardDeps } from '../board/boardUseCases';
import type { ReviewStore } from './courseReview';
import { loadReview } from './courseReview';
import { courseProjectIdFor, migrateOldCourse, noteBlocksToText, type OldCourseSource } from './migrateOldCourse';

// The PDF itself is not read here: importing it gives a source named after the file.
vi.mock('../research/importLocalPdf', () => ({
  importLocalPdf: async (repo: MemoryResearchRepository, input: { projectId: string; file: File }) => {
    const at = '2026-12-08T00:00:00Z';
    const work = {
      id: `work_${input.file.name}`,
      identifiers: {},
      title: input.file.name,
      authors: [],
      metadataProvenance: {},
      projectIds: [input.projectId],
      assetIds: [],
      createdAt: at,
      updatedAt: at,
    };
    await repo.transact(async (tx) => tx.putWork(work as never));
    return { work };
  },
}));

const MODULE = { id: 'm1', title: 'Cognitive psychology', created_at: '2026-09-01T00:00:00Z' } as Module;
const lecture = (id: string, title: string, sort: number, doc?: string) =>
  ({ id, module_id: 'm1', title, sort_order: sort, ...(doc ? { active_source_document_id: doc } : {}) }) as Lecture;
const block = (id: string, text: string, sort: number, extra: Partial<NoteBlock> = {}) =>
  ({ id, sort_order: sort, block_type: 'paragraph', content_json: { plain_text: text }, ...extra }) as unknown as NoteBlock;
const question = (id: string, body: string, lectureId: string | null, extra: Partial<StudyQuestion> = {}) =>
  ({
    id,
    body,
    locator: lectureId ? { kind: 'page', lectureId, pageNumber: 4, capturedAt: '' } : null,
    status: 'open',
    review: 'unreviewed',
    createdAt: `2026-10-0${id.slice(-1)}T00:00:00Z`,
    updatedAt: '',
    authorType: 'user',
    ...extra,
  }) as StudyQuestion;

function setup() {
  const research = new MemoryResearchRepository();
  const boardRepository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const board: BoardDeps = { repository: boardRepository, actor: userActor('u-me'), newId: (p) => `${p}_${++n}` };
  const map = new Map<string, string>();
  const review: ReviewStore = { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
  const source: OldCourseSource = {
    lectures: async () => [lecture('l2', 'Lecture 2: Attention', 2), lecture('l1', 'Lecture 1: Working memory', 1, 'doc1')],
    slides: async (l) => (l.id === 'l1' ? new File(['%PDF'], 'lec1.pdf', { type: 'application/pdf' }) : null),
    notes: async (l) =>
      l.id === 'l1'
        ? [
            block('b2', 'Chunks\nRehearsal', 2, { block_type: 'list', linked_source_page_id: 'doc1:page:3' }),
            block('b1', 'Capacity is about four.', 1, { linked_source_page_id: 'doc1:page:3' }),
            block('b3', 'Gone', 3, { deleted_at: 'x' }),
          ]
        : [],
    questions: async () => [
      question('q1', 'Why four, not seven?', 'l1', { review: 'uncertain' }),
      question('q2', 'Is attention a filter?', 'l2', { review: 'understood' }),
      question('q3', 'Old idea', null),
      question('q4', 'Put away', 'l1', { status: 'archived' }),
    ],
    attempts: async (id) =>
      id === 'q1'
        ? ([
            { id: 'a1', questionId: 'q1', body: 'Old try', updatedAt: '2026-10-01' },
            { id: 'a2', questionId: 'q1', body: 'Chunks, not items.', updatedAt: '2026-10-05' },
          ] as StudyAttempt[])
        : [],
    feedback: async (id) =>
      id === 'q1' ? ([{ id: 'f1', questionId: 'q1', body: 'Cowan (2001) puts it at about four chunks.', authorType: 'ai', updatedAt: '2026-10-06' }] as StudyFeedback[]) : [],
  };
  return { research, boardRepository, board, review, source };
}

describe('bringing an old course across (S4)', () => {
  it('notes as text: in order, lists keep their dashes, the page they were linked to, deleted blocks left out', () => {
    expect(
      noteBlocksToText([
        { id: 'b2', sort_order: 2, block_type: 'list', content_json: { plain_text: 'A\nB' }, linked_source_page_id: 'd:page:3' } as unknown as NoteBlock,
        { id: 'b1', sort_order: 1, block_type: 'paragraph', content_json: { plain_text: 'Intro' } } as unknown as NoteBlock,
      ]),
    ).toBe('Intro\n[p.3] - A\n- B');
    // Words kept only in the rich text.
    const rich = { type: 'paragraph', plain_text: '', content: [{ type: 'text', text: 'Only ' }, { type: 'text', text: 'here' }] };
    expect(noteBlocksToText([{ id: 'r', sort_order: 1, block_type: 'paragraph', content_json: rich } as unknown as NoteBlock])).toBe('Only here');
  });

  it('a course board: each lecture a row of slides, notes and questions; answers and "see again" kept', async () => {
    const { research, boardRepository, board, review, source } = setup();
    const report = await migrateOldCourse({ module: MODULE, research, board, source, review, userId: 'u-me' });
    expect(report).toEqual({ projectId: courseProjectIdFor('m1'), lectures: 2, questions: 3, slidesMissing: 0 });

    const project = await research.getProject(report.projectId);
    expect(project).toMatchObject({ name: 'Cognitive psychology', kind: 'course' });
    expect((await research.getWork('work_lec1.pdf'))?.title).toBe('Lecture 1: Working memory');

    const C = projectContainer(null, report.projectId);
    const state = await boardRepository.load(C);
    const notes = state.freeCards.find((c) => c.id === 'fc_lecture_l1')!;
    expect(notes.notesFor).toBe('work_lec1.pdf');
    expect(readText(notes.text)).toBe('Lecture 1: Working memory\n[p.3] Capacity is about four.\n- Chunks\n- Rehearsal');
    expect(readText(state.freeCards.find((c) => c.id === 'fc_lecture_l2')!.text)).toBe('Lecture 2: Attention');

    const q1 = state.freeCards.find((c) => c.id === 'fc_q_q1')!;
    expect(q1).toMatchObject({ mark: 'question', at: { workId: 'work_lec1.pdf', page: 4 } });
    expect(readText(q1.answer!)).toBe('Chunks, not items.');
    expect(readText(q1.aiAnswer!)).toBe('Cowan (2001) puts it at about four chunks.');
    expect(state.freeCards.find((c) => c.id === 'fc_q_q2')!.at).toBeUndefined();
    expect(state.freeCards.some((c) => c.id === 'fc_q_q4')).toBe(false);

    // Rows: lecture 1 above lecture 2; the loose question below both.
    const y = (cardId: string) => state.items.find((i) => i.ref.kind === 'free' && i.ref.id === cardId)!.y;
    expect(y('fc_lecture_l1')).toBeLessThan(y('fc_lecture_l2'));
    expect(y('fc_lecture_l2')).toBeLessThan(y('fc_q_q3'));

    expect(loadReview(review, 'u-me', report.projectId).seeAgain).toEqual(['fc_q_q1']);
  });

  it('running it again adds nothing twice', async () => {
    const { research, boardRepository, board, review, source } = setup();
    await migrateOldCourse({ module: MODULE, research, board, source, review, userId: 'u-me' });
    const C = projectContainer(null, courseProjectIdFor('m1'));
    const before = (await boardRepository.load(C)).items.length;
    const again = await migrateOldCourse({ module: MODULE, research, board, source, review, userId: 'u-me' });
    expect(again).toMatchObject({ lectures: 0, questions: 0 });
    expect((await boardRepository.load(C)).items).toHaveLength(before);
  });
});
