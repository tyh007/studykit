/**
 * Relating an excerpt to a point by drawing a line on the board
 * (plan §3.2, §6, W2 "连线选关系 = 核实").
 *
 * The line is the relation: choosing "supports / contradicts / qualifies"
 * writes a real ClaimEvidenceLink, and — as with highlight → point in the
 * reader (`captureExcerpt`) — saying what a passage does for a point *is*
 * verifying it. A candidate excerpt with a complete locator becomes
 * verified in the same transaction, with the relation as its
 * interpretation when the reader wrote none.
 *
 * `undoRelate` takes the whole step back: the link and, if this step
 * verified the excerpt, the verification. Removing a relation later
 * (`unrelate`) only removes the link; the excerpt stays verified.
 */

import {
  isEvidenceReadyForVerification,
  nowIso,
  type ClaimEvidenceLink,
  type ClaimEvidenceRelation,
  type Evidence,
} from '../../domain/research';
import type { ResearchRepository } from './researchRepository';
import { relationInterpretation } from './researchUseCases';

export type RelateProblem = 'not-found' | 'other-project' | 'rejected' | 'locator-incomplete';

export class RelateError extends Error {
  constructor(readonly problem: RelateProblem) {
    super(`Cannot relate excerpt: ${problem}`);
    this.name = 'RelateError';
  }
}

export interface RelateInput {
  readonly projectId: string;
  readonly evidenceId: string;
  readonly claimId: string;
  readonly relation: ClaimEvidenceRelation;
  readonly idFactory?: () => string;
  readonly at?: string;
}

export interface RelateResult {
  readonly link: ClaimEvidenceLink;
  /** Whether this step created the link (false: the same relation was already there). */
  readonly created: boolean;
  /** The excerpt as it was, when this step verified it. */
  readonly verifiedFrom?: Evidence;
}

function newLinkId(idFactory?: () => string): string {
  return idFactory ? idFactory() : `l_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function relateExcerptToPoint(repository: ResearchRepository, input: RelateInput): Promise<RelateResult> {
  const [claim, evidence] = await Promise.all([repository.getClaim(input.claimId), repository.getEvidence(input.evidenceId)]);
  if (!claim || !evidence) throw new RelateError('not-found');
  if (claim.projectId !== input.projectId || evidence.projectId !== input.projectId) throw new RelateError('other-project');
  if (evidence.status === 'rejected') throw new RelateError('rejected');

  const existing = (await repository.listLinks({ projectId: input.projectId, claimId: claim.id, evidenceId: evidence.id })).find(
    (l) => l.relation === input.relation,
  );
  if (existing) return { link: existing, created: false };

  const at = input.at ?? nowIso();
  let verified: Evidence | null = null;
  if (evidence.status !== 'verified') {
    const next: Evidence = {
      ...evidence,
      userInterpretation: evidence.userInterpretation.trim() || relationInterpretation(input.relation, claim.title || claim.body),
      status: 'verified',
      updatedAt: at,
    };
    if (!isEvidenceReadyForVerification(next)) throw new RelateError('locator-incomplete');
    verified = next;
  }
  const link: ClaimEvidenceLink = {
    id: newLinkId(input.idFactory),
    projectId: input.projectId,
    claimId: claim.id,
    evidenceId: evidence.id,
    relation: input.relation,
    createdAt: at,
    updatedAt: at,
    authorType: 'user',
  };
  await repository.transact(async (tx) => {
    if (verified) tx.putEvidence(verified);
    tx.putLink(link);
  });
  return { link, created: true, ...(verified ? { verifiedFrom: evidence } : {}) };
}

/** Take a relate step back: its link and, if it verified the excerpt, that too. */
export async function undoRelate(repository: ResearchRepository, result: RelateResult): Promise<void> {
  if (!result.created) return;
  const current = result.verifiedFrom ? await repository.getEvidence(result.verifiedFrom.id) : null;
  // Only un-verify if nothing else now relies on the excerpt being verified.
  const others = result.verifiedFrom
    ? (await repository.listLinks({ projectId: result.link.projectId, evidenceId: result.link.evidenceId })).filter((l) => l.id !== result.link.id)
    : [];
  await repository.transact(async (tx) => {
    tx.deleteLink(result.link.id);
    if (result.verifiedFrom && current && others.length === 0) tx.putEvidence({ ...result.verifiedFrom, updatedAt: nowIso() });
  });
}

/** Remove a relation. The excerpt keeps its verification. */
export async function unrelate(repository: ResearchRepository, linkId: string): Promise<void> {
  await repository.transact(async (tx) => {
    tx.deleteLink(linkId);
  });
}
