/**
 * StudyKit v0.5 P5 — disagreements.
 *
 * About a point (or free-standing). Positions state a view and hang
 * checked excerpts on it. Settling needs a written outcome, and a
 * position can only prevail if it has evidence. Settled disagreements
 * are kept as a record and can't be edited.
 *
 * (The v0.5 brainstorm use cases that lived beside these were removed:
 * ideas are cards on the board now. Old brainstorm records still sync
 * (`thinkingSync.ts`) and move to the board (`application/board/migrateToBoard.ts`).)
 */

import { nowIso } from '../../domain/research';
import type { Disagreement, DisagreementPosition, PositionCitation } from '../../domain/brainstorm';
import type { ResearchRepository } from './researchRepository';

export interface DisagreementDeps {
  readonly userId: string;
  readonly idFactory?: (prefix: string) => string;
}

function id(deps: DisagreementDeps, prefix: string): string {
  return deps.idFactory?.(prefix) ?? `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// ---------------------------------------------------------------------------
// Disagreements
// ---------------------------------------------------------------------------

async function requireOpen(repository: ResearchRepository, disagreementId: string): Promise<Disagreement> {
  const d = await repository.getDisagreement(disagreementId);
  if (!d) throw new Error(`disagreement ${disagreementId} not found.`);
  if (d.status === 'settled') throw new Error('This disagreement is settled and kept as a record. Open a new one to revisit it.');
  return d;
}

export async function openDisagreement(
  repository: ResearchRepository,
  input: { projectId: string; question: string; claimId?: string | null; fromMessages?: readonly string[] },
  deps: DisagreementDeps,
): Promise<Disagreement> {
  const question = input.question.trim();
  if (!question) throw new Error('openDisagreement: say what is in dispute.');
  let pointTitle: string | undefined;
  if (input.claimId) {
    const claim = await repository.getClaim(input.claimId);
    if (!claim || claim.projectId !== input.projectId) throw new Error('openDisagreement: unknown point.');
    pointTitle = claim.title;
  }
  const now = nowIso();
  const d: Disagreement = {
    id: id(deps, 'dis'),
    projectId: input.projectId,
    claimId: input.claimId ?? null,
    ...(pointTitle ? { pointTitle } : {}),
    question,
    ...(input.fromMessages?.length ? { fromMessages: [...input.fromMessages] } : {}),
    status: 'open',
    createdBy: deps.userId,
    createdAt: now,
    updatedAt: now,
  };
  await repository.transact(async (tx) => tx.putDisagreement(d));
  return d;
}

export async function addPosition(
  repository: ResearchRepository,
  input: { disagreementId: string; stance: string; holder?: string; holderId?: string; fromMessages?: readonly string[] },
  deps: DisagreementDeps,
): Promise<DisagreementPosition> {
  const d = await requireOpen(repository, input.disagreementId);
  const stance = input.stance.trim();
  if (!stance) throw new Error('addPosition: state the view in a sentence.');
  const now = nowIso();
  const p: DisagreementPosition = {
    id: id(deps, 'pos'),
    projectId: d.projectId,
    disagreementId: d.id,
    stance,
    evidenceIds: [],
    authorId: deps.userId,
    holder: input.holder?.trim() ?? '',
    ...(input.holderId ? { holderId: input.holderId } : {}),
    ...(input.fromMessages?.length ? { fromMessages: [...input.fromMessages] } : {}),
    createdAt: now,
    updatedAt: now,
  };
  await repository.transact(async (tx) => {
    tx.putDisagreementPosition(p);
    tx.putDisagreement({ ...d, updatedAt: now });
  });
  return p;
}

async function requirePosition(repository: ResearchRepository, positionId: string, disagreementId: string): Promise<DisagreementPosition> {
  const p = (await repository.listDisagreementPositions({ disagreementId })).find((x) => x.id === positionId);
  if (!p) throw new Error(`position ${positionId} not found.`);
  return p;
}

/** Back a position with a checked excerpt. */
export async function attachEvidence(
  repository: ResearchRepository,
  input: { disagreementId: string; positionId: string; evidenceId: string },
): Promise<void> {
  const d = await requireOpen(repository, input.disagreementId);
  const p = await requirePosition(repository, input.positionId, d.id);
  const e = await repository.getEvidence(input.evidenceId);
  if (!e || e.projectId !== d.projectId) throw new Error('attachEvidence: excerpt not found in this project.');
  if (e.status !== 'verified') throw new Error('attachEvidence: only checked excerpts can back a position.');
  if (p.evidenceIds.includes(e.id)) return;
  const work = await repository.getWork(e.workId);
  const citation: PositionCitation = {
    evidenceId: e.id,
    quote: e.exactQuote.slice(0, 4000),
    source: work?.title || 'Untitled source',
    ...(e.locator.pageNumber ? { pageNumber: e.locator.pageNumber } : {}),
  };
  const now = nowIso();
  await repository.transact(async (tx) => {
    tx.putDisagreementPosition({
      ...p,
      evidenceIds: [...p.evidenceIds, e.id],
      citations: [...(p.citations ?? []).filter((c) => c.evidenceId !== e.id), citation],
      updatedAt: now,
    });
    tx.putDisagreement({ ...d, updatedAt: now });
  });
}

export async function detachEvidence(
  repository: ResearchRepository,
  input: { disagreementId: string; positionId: string; evidenceId: string },
): Promise<void> {
  const d = await requireOpen(repository, input.disagreementId);
  const p = await requirePosition(repository, input.positionId, d.id);
  await repository.transact(async (tx) =>
    tx.putDisagreementPosition({
      ...p,
      evidenceIds: p.evidenceIds.filter((x) => x !== input.evidenceId),
      ...(p.citations ? { citations: p.citations.filter((c) => c.evidenceId !== input.evidenceId) } : {}),
      updatedAt: nowIso(),
    }),
  );
}

/** W5: the decision made when a settled disagreement was turned into one. Set once. */
export async function linkDecision(repository: ResearchRepository, input: { disagreementId: string; decisionId: string }): Promise<void> {
  const d = await repository.getDisagreement(input.disagreementId);
  if (!d) throw new Error(`disagreement ${input.disagreementId} not found.`);
  if (d.status !== 'settled') throw new Error('linkDecision: settle the disagreement first.');
  if (d.decisionId) return;
  await repository.transact(async (tx) => tx.putDisagreement({ ...d, decisionId: input.decisionId, updatedAt: nowIso() }));
}

/**
 * Settle with a written outcome. A position can only prevail if it is
 * backed by evidence; “neither / both in part” (null) needs only the
 * summary. Settled disagreements are a permanent record.
 */
export async function settleDisagreement(
  repository: ResearchRepository,
  input: { disagreementId: string; summary: string; positionId: string | null },
  deps: DisagreementDeps,
): Promise<Disagreement> {
  const d = await requireOpen(repository, input.disagreementId);
  const summary = input.summary.trim();
  if (!summary) throw new Error('settleDisagreement: write down what was decided and why.');
  const positions = await repository.listDisagreementPositions({ disagreementId: d.id });
  if (positions.length === 0) throw new Error('settleDisagreement: add at least one position first.');
  if (input.positionId) {
    const p = positions.find((x) => x.id === input.positionId);
    if (!p) throw new Error('settleDisagreement: unknown position.');
    if (p.evidenceIds.length === 0) throw new Error('settleDisagreement: a view can only prevail with evidence behind it.');
  }
  const now = nowIso();
  const settled: Disagreement = {
    ...d,
    status: 'settled',
    outcome: { summary, positionId: input.positionId, settledBy: deps.userId, settledAt: now },
    updatedAt: now,
  };
  await repository.transact(async (tx) => tx.putDisagreement(settled));
  return settled;
}
