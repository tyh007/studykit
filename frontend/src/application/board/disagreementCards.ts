/**
 * v0.6 W5 (plan §4.3, §4.6): disagreement cards. A disagreement is the
 * P5a record (kept in the research store and synced as in P5b): a
 * question, the positions on it with checked excerpts behind them, and
 * when settled, a written outcome that stays on record. On the board it
 * is a card; raised from the conversation, each side links back to the
 * message where it was put. Settling it can make a decision card in the
 * same step, which rests on the disagreement and its messages.
 */

import { disagreementRef, type CanvasObjectRef } from '../../domain/canvas';
import type { Decision } from '../../domain/conversation';
import type { Disagreement } from '../../domain/brainstorm';
import type { EntityContainer } from '../../domain/entityMeta';
import { confirmDecision, placeDisagreement, type ConversationDeps, type Spot } from '../conversation/conversationUseCases';
import { addPosition, linkDecision, openDisagreement, settleDisagreement } from '../research/disagreements';
import type { ResearchRepository } from '../research/researchRepository';
import type { Clash } from '../../features/conversation/status';

export interface DisagreementCardDeps {
  readonly board: ConversationDeps;
  readonly container: EntityContainer;
  readonly research: ResearchRepository;
  readonly projectId: string;
  readonly idFactory?: (prefix: string) => string;
}

function p5(deps: DisagreementCardDeps) {
  return { userId: deps.board.actor.userId, ...(deps.idFactory ? { idFactory: deps.idFactory } : {}) };
}

/** Two members seem to disagree: a disagreement with both views, each linked to its message, as a card. */
export async function raiseFromClash(
  deps: DisagreementCardDeps,
  input: { readonly clash: Clash; readonly names: Readonly<Record<string, string>>; readonly at: Spot },
): Promise<{ readonly disagreement: Disagreement; readonly card: CanvasObjectRef }> {
  const { clash } = input;
  const disagreement = await openDisagreement(deps.research, { projectId: deps.projectId, question: clash.text, fromMessages: clash.messageIds }, p5(deps));
  for (const side of clash.sides) {
    await addPosition(
      deps.research,
      { disagreementId: disagreement.id, stance: side.text, holder: input.names[side.userId] ?? '', holderId: side.userId, fromMessages: [side.messageId] },
      p5(deps),
    );
  }
  const card = await placeDisagreement(deps.board, deps.container, { disagreementId: disagreement.id, at: input.at, subject: clash.id, messageIds: clash.messageIds });
  return { disagreement, card };
}

/** A disagreement about a point (or none), raised on the board. */
export async function raiseDisagreement(
  deps: DisagreementCardDeps,
  input: { readonly question: string; readonly claimId?: string | null; readonly at: Spot },
): Promise<{ readonly disagreement: Disagreement; readonly card: CanvasObjectRef }> {
  const disagreement = await openDisagreement(deps.research, { projectId: deps.projectId, question: input.question, claimId: input.claimId ?? null }, p5(deps));
  const card = await placeDisagreement(deps.board, deps.container, { disagreementId: disagreement.id, at: input.at });
  return { disagreement, card };
}

/**
 * Settle with a written outcome; with `decide`, also make the decision
 * card (next to the disagreement), resting on it and on the messages its
 * views came from, with the members who held them as participants.
 */
export async function settleWithDecision(
  deps: DisagreementCardDeps,
  input: {
    readonly disagreementId: string;
    readonly summary: string;
    readonly positionId: string | null;
    readonly decide: boolean;
    /** Messages the disagreement and its views came from. */
    readonly messageIds: readonly string[];
    readonly participants: readonly string[];
    readonly at: { readonly x: number; readonly y: number };
  },
): Promise<{ readonly disagreement: Disagreement; readonly decision: Decision | null }> {
  const disagreement = await settleDisagreement(deps.research, { disagreementId: input.disagreementId, summary: input.summary, positionId: input.positionId }, p5(deps));
  if (!input.decide) return { disagreement, decision: null };
  const decision = await confirmDecision(deps.board, deps.container, {
    statement: input.summary,
    messageIds: [...new Set(input.messageIds)],
    cards: [disagreementRef(input.disagreementId)],
    participants: input.participants,
    at: input.at,
  });
  await linkDecision(deps.research, { disagreementId: input.disagreementId, decisionId: decision.id });
  return { disagreement: { ...disagreement, decisionId: decision.id }, decision };
}
