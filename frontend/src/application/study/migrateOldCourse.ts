/**
 * StudyKit v0.6 S4 — bring a course made before courses were boards
 * across to a course board (study plan §5 "原有数据").
 *
 *   - The course becomes a project of kind "course" (`proj_course_<id>`).
 *   - Each lecture becomes a row on the board: its slides (the lecture's
 *     PDF, as a source), the notes card (the lecture's title, then its
 *     notes as text, with the page each block was linked to), and its
 *     questions to the right.
 *   - A question becomes a question card: its page; on the back the
 *     latest answer written; an AI answer kept with it (shown as the
 *     AI's). "Uncertain" and "review later" become "see again"; there is
 *     no "understood" any more.
 *   - An old study canvas comes onto the board the same way research
 *     canvases did.
 *
 * Nothing old is changed or deleted. Ids are fixed per old record, so
 * running it again only adds what is missing (a lecture whose notes card
 * is there is done).
 */

import { itemIdFor, type BoardItem, type FreeCard } from '../../domain/board';
import { freeRef, knowledgeRef } from '../../domain/canvas';
import { newEntityMeta, type EntityContainer } from '../../domain/entityMeta';
import type { ResearchProject } from '../../domain/research';
import type { StudyAttempt, StudyFeedback, StudyQuestion } from '../../domain/study';
import { plainText } from '../../domain/text';
import { courseContainer, projectContainer } from '../../domain/workspace';
import type { Lecture, Module, NoteBlock } from '../../types';
import { DEFAULT_CARD_SIZE, ensureBoardIn, now, placeObject, topZ, type BoardDeps } from '../board/boardUseCases';
import { migrateToBoard, type LegacyCanvasSource } from '../board/migrateToBoard';
import type { ResearchRepository } from '../research/researchRepository';
import { importLocalPdf } from '../research/importLocalPdf';
import { NOTES_CARD_SIZE, pageTag } from './courseNotes';
import { loadReview, saveReview, withSeeAgain, type ReviewStore } from './courseReview';

/** Where the old course's things are read from. */
export interface OldCourseSource {
  lectures(moduleId: string): Promise<readonly Lecture[]>;
  /** The lecture's PDF, if it has one and it can still be read. */
  slides(lecture: Lecture): Promise<File | null>;
  notes(lecture: Lecture): Promise<readonly NoteBlock[]>;
  questions(moduleId: string): Promise<readonly StudyQuestion[]>;
  attempts(questionId: string): Promise<readonly StudyAttempt[]>;
  feedback(questionId: string): Promise<readonly StudyFeedback[]>;
  /** The old study canvases, if any. */
  readonly canvas?: LegacyCanvasSource | null;
}

export interface MigrateOldCourseInput {
  readonly module: Module;
  readonly research: ResearchRepository;
  readonly board: BoardDeps;
  readonly source: OldCourseSource;
  /** "See again" goes to the person's own review state. */
  readonly review: ReviewStore;
  readonly userId: string;
}

export interface MigrateOldCourseReport {
  readonly projectId: string;
  readonly lectures: number;
  readonly questions: number;
  /** Lectures whose PDF could not be read (their notes and questions still came). */
  readonly slidesMissing: number;
}

export function courseProjectIdFor(moduleId: string): string {
  return `proj_course_${moduleId}`;
}

const ROW_GAP = 80;
const COL_GAP = 40;
const SLIDES_SIZE = { w: 300, h: 220 } as const;

/** The words of a rich-text node, when its plain text was not kept. */
function textOf(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as { text?: unknown; content?: unknown; type?: unknown };
  if (typeof n.text === 'string') return n.text;
  if (!Array.isArray(n.content)) return '';
  const parts = n.content.map(textOf);
  const blocky = n.content.some((c) => c && typeof c === 'object' && Array.isArray((c as { content?: unknown }).content));
  return parts.join(blocky ? '\n' : '');
}

/** One note block as a line of text (lists keep their dash; the page it was linked to, as a tag). */
export function noteBlocksToText(blocks: readonly NoteBlock[]): string {
  const lines: string[] = [];
  let lastPage: number | undefined;
  for (const b of [...blocks].filter((x) => !x.deleted_at).sort((a, c) => a.sort_order - c.sort_order)) {
    const text = (b.content_json?.plain_text || textOf(b.content_json)).trim();
    if (!text) continue;
    const m = /:page:(\d+)$/.exec(b.linked_source_page_id ?? '');
    const page = m ? Number(m[1]) : undefined;
    const tag = page !== undefined && page !== lastPage ? pageTag(page) : '';
    if (page !== undefined) lastPage = page;
    const body = b.block_type === 'list' ? text.split('\n').map((l) => `- ${l}`).join('\n') : text;
    lines.push(tag + body);
  }
  return lines.join('\n');
}

/** The latest of each kind of thing: the answer written last, the AI answer kept last. */
function latest<T extends { readonly updatedAt: string }>(list: readonly T[]): T | null {
  return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
}

function pageOf(q: StudyQuestion): number | undefined {
  return q.locator?.pageNumber ?? q.locator?.slideIndex ?? undefined;
}

export async function migrateOldCourse(input: MigrateOldCourseInput): Promise<MigrateOldCourseReport> {
  const { module, research, board, source } = input;
  const projectId = courseProjectIdFor(module.id);
  const container: EntityContainer = projectContainer(null, projectId);

  // The course.
  if (!(await research.getProject(projectId))) {
    const at = new Date().toISOString();
    const project: ResearchProject = {
      id: projectId,
      container: { workspaceId: null, mode: 'research', kind: 'project', id: projectId },
      name: module.title,
      livingBrief: '',
      kind: 'course',
      createdAt: module.created_at || at,
      updatedAt: at,
      authorType: 'imported',
    };
    await research.transact(async (tx) => tx.putProject(project));
  }

  const state = await board.repository.load(container);
  const have = new Set(state.freeCards.map((c) => c.id));
  const lectures = [...(await source.lectures(module.id))]
    .filter((l) => !l.deleted_at)
    .sort((a, b) => a.sort_order - b.sort_order || (a.lecture_date ?? '').localeCompare(b.lecture_date ?? ''));
  // Archived questions were put away by the person; they stay behind.
  const questions = [...(await source.questions(module.id))]
    .filter((q) => q.status !== 'archived')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  let review = loadReview(input.review, input.userId, projectId);

  // Rows below what is on the board already.
  let y = state.items.reduce((most, i) => Math.max(most, i.y + i.h + ROW_GAP), 0);
  let slidesMissing = 0;
  let questionCount = 0;
  let lectureCount = 0;

  const rows: { readonly lecture: Lecture | null; readonly questions: StudyQuestion[] }[] = lectures.map((lecture) => ({
    lecture,
    questions: questions.filter((q) => q.locator?.lectureId === lecture.id),
  }));
  const placed = new Set(rows.flatMap((r) => r.questions.map((q) => q.id)));
  const loose = questions.filter((q) => !placed.has(q.id));
  if (loose.length > 0) rows.push({ lecture: null, questions: loose });

  for (const row of rows) {
    const notesId = row.lecture ? `fc_lecture_${row.lecture.id}` : null;
    const lectureDone = notesId ? have.has(notesId) : false;
    let workId: string | null = null;
    let x = 0;

    if (row.lecture && !lectureDone) {
      lectureCount += 1;
      const file = await source.slides(row.lecture).catch(() => null);
      if (file) {
        try {
          const { work } = await importLocalPdf(research, { projectId, file });
          workId = work.id;
          if (row.lecture.title.trim()) {
            await research.transact(async (tx) => tx.putWork({ ...work, title: row.lecture!.title.trim() }));
          }
          await placeObject(board, container, knowledgeRef(work.id, 'source'), { x, y, ...SLIDES_SIZE });
        } catch {
          slidesMissing += 1;
        }
      } else if (row.lecture.active_source_document_id) {
        slidesMissing += 1;
      }
      x += SLIDES_SIZE.w + COL_GAP;
      const notes = noteBlocksToText(await source.notes(row.lecture).catch(() => []));
      const text = [row.lecture.title.trim(), notes].filter(Boolean).join('\n');
      await board.repository.transact(container, (tx) => {
        ensureBoardIn(tx, board, container);
        const stamp = now(board);
        const card: FreeCard = {
          ...newEntityMeta({ id: notesId!, container, actor: board.actor, now: stamp }),
          text: plainText(text),
          hintRole: 'free',
          ...(workId ? { notesFor: workId } : {}),
        };
        const ref = freeRef(card.id);
        const item: BoardItem = {
          ...newEntityMeta({ id: itemIdFor(container, ref), container, actor: board.actor, now: stamp }),
          ref,
          x,
          y,
          ...NOTES_CARD_SIZE,
          z: topZ(tx) + 1,
          collapsed: false,
          excerptsDocked: true,
        };
        tx.save('free_card', card);
        tx.save('item', item);
      });
      x += NOTES_CARD_SIZE.w + COL_GAP;
    } else {
      x += SLIDES_SIZE.w + COL_GAP + NOTES_CARD_SIZE.w + COL_GAP;
      // A lecture already brought across: its slides are the source its notes name.
      if (notesId) workId = state.freeCards.find((c) => c.id === notesId)?.notesFor ?? null;
    }

    let rowHeight = Math.max(SLIDES_SIZE.h, NOTES_CARD_SIZE.h);
    let n = 0;
    for (const q of row.questions) {
      const id = `fc_q_${q.id}`;
      if (have.has(id) || !q.body.trim()) continue;
      const [attempts, feedback] = await Promise.all([source.attempts(q.id), source.feedback(q.id)]);
      const answer = latest(attempts.filter((a) => a.body.trim()));
      const ai = latest(feedback.filter((f) => f.authorType === 'ai' && f.body.trim()));
      const page = pageOf(q);
      const qy = y + n * (DEFAULT_CARD_SIZE.h + 16);
      await board.repository.transact(container, (tx) => {
        ensureBoardIn(tx, board, container);
        const stamp = now(board);
        const card: FreeCard = {
          ...newEntityMeta({ id, container, actor: board.actor, now: stamp }),
          createdAt: q.createdAt,
          text: plainText(q.body.trim()),
          hintRole: 'question',
          mark: 'question',
          ...(workId ? { at: { workId, ...(page !== undefined ? { page } : {}) } } : {}),
          ...(answer ? { answer: plainText(answer.body.trim()) } : {}),
          ...(ai ? { aiAnswer: plainText(ai.body.trim()) } : {}),
        };
        const ref = freeRef(card.id);
        tx.save('free_card', card);
        tx.save('item', {
          ...newEntityMeta({ id: itemIdFor(container, ref), container, actor: board.actor, now: stamp }),
          ref,
          x,
          y: qy,
          ...DEFAULT_CARD_SIZE,
          z: topZ(tx) + 1,
          collapsed: false,
          excerptsDocked: true,
        });
      });
      if (q.review === 'uncertain' || q.review === 'review-later') review = withSeeAgain(review, id, true);
      questionCount += 1;
      n += 1;
      rowHeight = Math.max(rowHeight, n * (DEFAULT_CARD_SIZE.h + 16));
    }
    if (!lectureDone || n > 0) y += rowHeight + ROW_GAP;
  }

  saveReview(input.review, input.userId, projectId, review);

  // The old study canvases, read from the old course and put on the new board.
  if (source.canvas) {
    const old = courseContainer(null, module.id);
    const canvas = source.canvas;
    await migrateToBoard(board, container, {
      canvas: {
        listViewsForContainer: () => canvas.listViewsForContainer(old),
        getViewSnapshot: (viewId) => canvas.getViewSnapshot(viewId),
      },
    }).catch(() => undefined);
  }

  return { projectId, lectures: lectureCount, questions: questionCount, slidesMissing };
}
