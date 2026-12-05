/**
 * v0.6 W7 — the personal evidence library (plan §5A, §7.7; ADR-005 §5).
 *
 * Not a new store: it is every excerpt the user verified, in any of
 * their projects. Using one in another project makes a new excerpt
 * there (the same source, page, quote and reading) that records where it
 * came from and who verified it, so nothing has to be checked twice and
 * the provenance report counts it like any other excerpt. The source is
 * added to the project too, as its excerpts need it.
 */

import { nowIso, type Evidence, type Work } from '../../domain/research';
import type { ResearchRepository } from './researchRepository';

export interface LibraryExcerpt {
  /** The excerpt to reuse (the newest copy, if it was reused before). */
  readonly id: string;
  /** The first excerpt in its chain of reuses: the same excerpt everywhere. */
  readonly rootId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly workId: string;
  readonly workTitle: string;
  readonly quote: string;
  readonly reading: string;
  readonly page: number | null;
  readonly verifiedAt: string;
  /** Already in the current project (here first, or reused here). */
  readonly here: boolean;
}

const rootOf = (e: Evidence): string => e.reusedFrom?.evidenceId ?? e.id;

/**
 * Every excerpt the user verified in their other projects, newest first.
 * `userId` limits it to excerpts they wrote (or, on a device not signed
 * in, ones with no author).
 */
export async function listEvidenceLibrary(
  repository: ResearchRepository,
  input: { readonly projectId: string; readonly userId: string | null },
): Promise<LibraryExcerpt[]> {
  const projects = await repository.listProjects();
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const here = await repository.listEvidence({ projectId: input.projectId });
  const hereRoots = new Set(here.map(rootOf));
  const works = new Map<string, Work | null>();
  const byRoot = new Map<string, LibraryExcerpt>();
  for (const project of projects) {
    if (project.id === input.projectId) continue;
    const verified = await repository.listEvidence({ projectId: project.id, status: 'verified' });
    for (const e of verified) {
      if (e.createdBy !== undefined && input.userId !== null && e.createdBy !== input.userId) continue;
      if (!works.has(e.workId)) works.set(e.workId, await repository.getWork(e.workId));
      const work = works.get(e.workId);
      if (!work) continue;
      const root = rootOf(e);
      const item: LibraryExcerpt = {
        id: e.id,
        rootId: root,
        projectId: project.id,
        projectName: names.get(project.id) ?? '',
        workId: e.workId,
        workTitle: work.title,
        quote: e.exactQuote,
        reading: e.userInterpretation,
        page: e.locator.pageNumber ?? null,
        verifiedAt: e.updatedAt,
        here: hereRoots.has(root),
      };
      const seen = byRoot.get(root);
      if (!seen || seen.verifiedAt < item.verifiedAt) byRoot.set(root, item);
    }
  }
  return [...byRoot.values()].sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt));
}

/**
 * Use a verified excerpt from another project in `projectId`. Returns the
 * excerpt in this project: the one made now, or the one already here.
 */
export async function reuseEvidence(
  repository: ResearchRepository,
  input: { readonly evidenceId: string; readonly projectId: string; readonly idFactory?: () => string },
): Promise<Evidence> {
  const original = await repository.getEvidence(input.evidenceId);
  if (!original) throw new Error(`reuseEvidence: evidence ${input.evidenceId} not found.`);
  if (original.status !== 'verified') throw new Error('reuseEvidence: only a verified excerpt can be reused.');
  if (original.projectId === input.projectId) return original;
  const root = rootOf(original);
  const existing = (await repository.listEvidence({ projectId: input.projectId })).find((e) => rootOf(e) === root);
  if (existing) return existing;
  const work = await repository.getWork(original.workId);
  if (!work) throw new Error(`reuseEvidence: source ${original.workId} not found.`);

  const now = nowIso();
  const id = input.idFactory ? input.idFactory() : `e_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  const verifiedBy = original.updatedBy ?? original.createdBy;
  const copy: Evidence = {
    id,
    projectId: input.projectId,
    workId: original.workId,
    locator: original.locator,
    exactQuote: original.exactQuote,
    userInterpretation: original.userInterpretation,
    evidenceType: original.evidenceType,
    status: 'verified',
    ...(original.note ? { note: original.note } : {}),
    reusedFrom: {
      // The chain points at the first excerpt, so reuse never nests.
      projectId: original.reusedFrom?.projectId ?? original.projectId,
      evidenceId: root,
      ...(original.reusedFrom?.verifiedBy ? { verifiedBy: original.reusedFrom.verifiedBy } : verifiedBy ? { verifiedBy } : {}),
      verifiedAt: original.reusedFrom?.verifiedAt ?? original.updatedAt,
    },
    createdAt: now,
    updatedAt: now,
    authorType: 'user',
  };
  await repository.transact(async (tx) => {
    if (!work.projectIds.includes(input.projectId)) tx.putWork({ ...work, projectIds: [...work.projectIds, input.projectId], updatedAt: now });
    tx.putEvidence(copy);
  });
  return copy;
}
