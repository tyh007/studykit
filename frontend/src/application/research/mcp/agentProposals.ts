/**
 * Points an outside agent proposed (`propose_point`, AI agent plan §5):
 * the researcher adds or drops each one. Adding runs the same use case
 * as writing the point by hand; either way the choice is an append-only
 * decision record, so the agent's limit on waiting proposals frees up.
 *
 * (Moved here from the v0.5 thinking-partner module when that was
 * removed: this was the only part still in use.)
 */

import type { AiDraftDecision, AiDraftProposal, AiMessage } from '../../../domain/aiThread';
import { nowIso } from '../../../domain/research';
import type { ResearchRepository } from '../researchRepository';
import { addPoint } from '../argument';
import { isPublished, type AiSyncPort } from '../aiSync';
import { AGENT_PROVIDER_ID } from './agentIds';

export interface DecideDeps {
  readonly idFactory?: (prefix: string) => string;
  /** The signed-in user's id, or 'local'. */
  readonly userId: string;
  /** Sends the decision to project members when the thread is shared. */
  readonly sync?: AiSyncPort;
}

/** A proposed point still waiting for the researcher. */
export interface PointProposal {
  readonly message: AiMessage;
  readonly draft: AiDraftProposal;
  /** Which agent proposed it (the thread's title). */
  readonly from: string;
}

/** Proposed points no one has added or dropped yet, oldest first. */
export async function listPointProposals(repository: ResearchRepository, projectId: string): Promise<PointProposal[]> {
  const out: PointProposal[] = [];
  for (const thread of await repository.listAiThreads({ projectId })) {
    const [messages, decisions] = await Promise.all([
      repository.listAiMessages({ threadId: thread.id }),
      repository.listAiDraftDecisions({ threadId: thread.id }),
    ]);
    const decided = new Set(decisions.map((d) => d.draftId));
    for (const message of messages) {
      if (message.provider?.id !== AGENT_PROVIDER_ID) continue;
      for (const draft of message.drafts) if (!decided.has(draft.draftId)) out.push({ message, draft, from: thread.title });
    }
  }
  return out.sort((a, b) => a.message.createdAt.localeCompare(b.message.createdAt));
}

/** Add or drop a proposal. Adding runs the canonical use case. */
export async function decideDraft(
  repository: ResearchRepository,
  input: { message: AiMessage; draftId: string; decision: AiDraftDecision['decision'] },
  deps: DecideDeps,
): Promise<AiDraftDecision> {
  const draft = input.message.drafts.find((d) => d.draftId === input.draftId);
  if (!draft) throw new Error(`decideDraft: draft ${input.draftId} not found.`);
  const earlier = await repository.listAiDraftDecisions({ threadId: input.message.threadId });
  if (earlier.some((d) => d.draftId === input.draftId)) throw new Error('decideDraft: this suggestion was already handled.');

  const resultRef: AiDraftDecision['resultRef'] =
    input.decision === 'applied' ? await AI_DRAFT_ACTIONS[draft.actionId](repository, draft, input.message) : null;
  const decision: AiDraftDecision = {
    id: deps.idFactory?.('dec') ?? `dec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
    projectId: input.message.projectId,
    threadId: input.message.threadId,
    messageId: input.message.id,
    draftId: input.draftId,
    decision: input.decision,
    decidedBy: deps.userId,
    decidedAt: nowIso(),
    resultRef,
  };
  await repository.transact(async (tx) => tx.appendAiDraftDecision(decision));
  const thread = await repository.getAiThread(input.message.threadId);
  if (deps.sync?.hasMembers && thread && isPublished(thread)) deps.sync.record({ kind: 'ai-draft-decided', payload: decision });
  return decision;
}

/** What adding a proposal does, by action. */
export const AI_DRAFT_ACTIONS: Readonly<
  Record<
    AiDraftProposal['actionId'],
    (repository: ResearchRepository, draft: AiDraftProposal, message: AiMessage) => Promise<AiDraftDecision['resultRef']>
  >
> = {
  'add-point': async (repository, draft, message) => {
    const claim = await addPoint(repository, {
      projectId: message.projectId,
      title: draft.args.title ?? draft.summary,
      aiDraftId: draft.draftId,
    });
    return { kind: 'claim', id: claim.id };
  },
};
