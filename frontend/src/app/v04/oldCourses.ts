/**
 * v0.6 S4 — where an old course's things are read from, for bringing it
 * across to a course board (`migrateOldCourse`). Read only.
 *
 *   - lectures: the data gateway (the server, or the local workspace);
 *   - a lecture's PDF: the desktop's asset store, or the server's uploads;
 *   - notes: this device's database first, then the server (as the old
 *     note editor reads them);
 *   - questions, answers and AI answers: the study repository;
 *   - old study canvases: the canvas store.
 */

import React from 'react';
import { getAuthToken, getDataApi, sourceDocumentsApi } from '../../application/dataApi';
import { db } from '../../lib/db';
import type { Lecture, Module, NoteBlock } from '../../types';
import type { StudyRepository } from '../../application/study/studyRepository';
import type { SourceAssetBridge } from '../../application/assets/sourceAssetBridge';
import type { CanvasRepository } from '../../repositories/canvas';
import { migrateOldCourse, type MigrateOldCourseReport, type OldCourseSource } from '../../application/study/migrateOldCourse';
import type { ReviewStore } from '../../application/study/courseReview';
import { useStudyDepsOptional } from '../../features/study/studyContext';
import { useResearchDeps } from '../../features/research/researchContext';
import { useCurrentUserId } from '../../lib/auth';
import { userActor } from '../../domain/entityMeta';
import { useBoardRepository } from './boardWiring';
import { useCanvasRepositoryFromRuntime } from './canvasWiringContext';

function apiBase(): string {
  const env = (typeof window !== 'undefined' ? (window as { __ENV?: { VITE_API_URL?: string } }).__ENV?.VITE_API_URL : undefined) ?? import.meta.env.VITE_API_URL;
  return env || '';
}

async function lectureSlides(lecture: Lecture, assets?: SourceAssetBridge): Promise<File | null> {
  if (!lecture.active_source_document_id) return null;
  const doc = await sourceDocumentsApi.get(lecture.active_source_document_id);
  if (!doc?.storage_key) return null;
  const name = doc.original_filename || `${lecture.title || 'slides'}.pdf`;
  if (assets) {
    const blob = await assets.getBlob(doc.storage_key);
    return blob ? new File([blob], name, { type: 'application/pdf' }) : null;
  }
  const res = await fetch(`${apiBase()}/uploads/${doc.storage_key}`);
  if (!res.ok) return null;
  return new File([await res.blob()], name, { type: 'application/pdf' });
}

async function lectureNotes(lecture: Lecture): Promise<NoteBlock[]> {
  const local = await db.noteBlocks.where('lecture_id').equals(lecture.id).toArray().catch(() => [] as NoteBlock[]);
  const byId = new Map(local.map((b) => [b.id, b]));
  const token = getAuthToken();
  if (token && getDataApi().flavour === 'sync') {
    try {
      const res = await fetch(`${apiBase()}/api/note-blocks?lecture_id=${encodeURIComponent(lecture.id)}`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        for (const b of (await res.json()) as NoteBlock[]) {
          const mine = byId.get(b.id);
          // This device's copy is the newer one unless the server's says otherwise.
          if (!mine || (b.updated_at ?? '') > (mine.updated_at ?? '')) byId.set(b.id, b);
        }
      }
    } catch {
      /* offline: this device's notes */
    }
  }
  // Cornell cues, summaries and annotations were side notes, not the notes themselves.
  return [...byId.values()].filter((b) => b.block_type !== 'cue' && b.block_type !== 'summary' && b.block_type !== 'annotation');
}

export function oldCourseSource(input: {
  readonly study: StudyRepository;
  readonly assets?: SourceAssetBridge;
  readonly canvas?: CanvasRepository | null;
}): OldCourseSource {
  return {
    lectures: (moduleId) => getDataApi().lectures.list(moduleId),
    slides: (lecture) => lectureSlides(lecture, input.assets),
    notes: (lecture) => lectureNotes(lecture),
    questions: (moduleId) => input.study.listQuestions({ containerId: moduleId }),
    attempts: (questionId) => input.study.listAttemptsForQuestion(questionId),
    feedback: (questionId) => input.study.listFeedbackForQuestion(questionId),
    ...(input.canvas ? { canvas: input.canvas } : {}),
  };
}

const localReviewStore: ReviewStore = {
  get: (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  },
};

/** Bring an old course across; null when the stores are not ready. */
export function useBringCourseAcross(): ((module: Module) => Promise<MigrateOldCourseReport>) | null {
  const study = useStudyDepsOptional();
  const research = useResearchDeps();
  const board = useBoardRepository();
  const canvas = useCanvasRepositoryFromRuntime();
  const userId = useCurrentUserId();
  return React.useMemo(() => {
    if (!study || !board) return null;
    return (module: Module) =>
      migrateOldCourse({
        module,
        research: research.repository,
        board: { repository: board, actor: userActor(userId) },
        source: oldCourseSource({ study: study.repository, ...(study.sourceAssets ? { assets: study.sourceAssets } : {}), canvas }),
        review: localReviewStore,
        userId,
      });
  }, [study, board, research.repository, canvas, userId]);
}
