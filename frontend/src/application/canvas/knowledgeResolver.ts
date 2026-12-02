/**
 * v0.5 — what a canvas card that points at a real object (a source, an
 * excerpt, a point, a study question) shows: its current text, and
 * whether it is gone. Used by canvas stores that don't read the objects'
 * tables themselves (the desktop store; the web store reads Dexie).
 */

import type { KnowledgeObjectKind } from '../../domain/repository';
import type { ResearchRepository } from '../research/researchRepository';
import type { StudyRepository } from '../study/studyRepository';

export interface ResolvedKnowledge {
  readonly body: string;
  /** Deleted, rejected or otherwise not there any more. */
  readonly missing: boolean;
}

export type KnowledgeResolver = (id: string, kind: KnowledgeObjectKind) => Promise<ResolvedKnowledge | null>;

export function createKnowledgeResolver(deps: {
  readonly research: Pick<ResearchRepository, 'getEvidence' | 'getClaim' | 'getWork'>;
  readonly study?: Pick<StudyRepository, 'getQuestion'> | null;
}): KnowledgeResolver {
  return async (id, kind) => {
    switch (kind) {
      case 'evidence': {
        const e = await deps.research.getEvidence(id);
        if (!e) return { body: '', missing: true };
        return { body: e.userInterpretation.trim() ? e.userInterpretation : e.exactQuote, missing: e.status === 'rejected' };
      }
      case 'claim': {
        const c = await deps.research.getClaim(id);
        if (!c) return { body: '', missing: true };
        return { body: c.body.trim() ? c.body : c.title, missing: false };
      }
      case 'source': {
        const w = await deps.research.getWork(id);
        if (!w) return { body: '', missing: true };
        return { body: [w.title, w.year ? `(${w.year})` : ''].filter(Boolean).join(' '), missing: false };
      }
      case 'question': {
        const q = deps.study ? await deps.study.getQuestion(id) : null;
        return q ? { body: q.body, missing: false } : null;
      }
      default:
        // Notes, concepts, tasks and outputs keep the text the card last had.
        return null;
    }
  };
}
