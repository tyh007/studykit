/**
 * StudyKit v0.6 MCP — outside AI agents on the board and in the
 * conversation, with the same actions and the same two tiers as the
 * built-in AI (AI agent plan §2, §4):
 *
 *   - Done directly: make cards, rewrite cards the AI made, move and
 *     arrange, group and name areas, draw plain lines, put sources /
 *     excerpts / points on the board. Each call that changes the board is
 *     one undo step, written as the AI acting for the person on this
 *     device, named after the agent.
 *   - Only suggested: removing cards, relating an excerpt to a point.
 *     They appear in the board's conversation; a person confirms.
 *
 * After each call that changed or suggested something, a message from
 * the agent in the conversation says what it did, so every member sees
 * it and can take it back. read_conversation gives the agent the recent
 * shared messages, with names.
 */

import { readText } from '../../../domain/text';
import type { EntityContainer } from '../../../domain/entityMeta';
import { projectContainer } from '../../../domain/workspace';
import type { CanvasObjectRef } from '../../../domain/canvas';
import type { BoardRepository, BoardState } from '../../../repositories/board';
import type { BoardHistory } from '../../board/boardHistory';
import { hideUnrevealed } from '../../board/aloneZones';
import { userActor } from '../../../domain/entityMeta';
import { AI_TOOLS, newBoardToolSession, runBoardToolCall, type BoardToolSession, type Describe } from '../../conversation/aiTask';
import { postAgentMessage } from '../../conversation/conversationUseCases';
import type { ResearchRepository } from '../researchRepository';
import type { SourcePages } from '../sourceText';
import { AgentToolError } from './agentTools';

export interface BoardAgentDeps {
  readonly repository: BoardRepository;
  /** The board's undo history (shared with the board on screen, so ⌘Z works). */
  readonly historyFor: (container: EntityContainer) => BoardHistory;
  /** Names of people, for read_conversation. */
  readonly nameOf?: (userId: string) => string | null;
  /** A source's pages as text, for read_source (absent: not offered). */
  readonly readSource?: (workId: string, from: number, count: number) => Promise<SourcePages>;
}

export interface BoardAgentCall {
  readonly research: ResearchRepository;
  readonly board: BoardAgentDeps;
  readonly projectId: string;
  readonly agent: string;
  readonly userId: string;
  /** This agent session's tags and place for new cards, on this board. */
  readonly session: BoardToolSession;
}

export { newBoardToolSession, type BoardToolSession };

const MAX_MESSAGES = 40;

/** What each card is, in words, from the project's research records. */
async function describeFrom(research: ResearchRepository, projectId: string, state: BoardState): Promise<Describe> {
  const [claims, evidence, works, disagreements] = await Promise.all([
    research.listClaims({ projectId }),
    research.listEvidence({ projectId }),
    research.listWorks({ projectId }),
    research.listDisagreements({ projectId }),
  ]);
  const claimById = new Map(claims.map((c) => [c.id, c]));
  const evidenceById = new Map(evidence.map((e) => [e.id, e]));
  const workById = new Map(works.map((w) => [w.id, w]));
  const disagreementById = new Map(disagreements.map((d) => [d.id, d]));
  return (ref: CanvasObjectRef) => {
    if (ref.kind === 'free') {
      const card = state.freeCards.find((c) => c.id === ref.id);
      const text = card ? readText(card.text) : '';
      return card ? { label: text.slice(0, 80), text: `Card: ${text}` } : null;
    }
    if (ref.kind === 'decision') {
      const d = state.decisions.find((x) => x.id === ref.id);
      const text = d ? readText(d.statement) : '';
      return d ? { label: text.slice(0, 80), text: `Decision (${d.status}): ${text}` } : null;
    }
    if (ref.kind === 'disagreement') {
      const d = disagreementById.get(ref.id);
      return d ? { label: d.question.slice(0, 80), text: `Disagreement (${d.status}): ${d.question}` } : null;
    }
    switch (ref.objectKind) {
      case 'claim': {
        const c = claimById.get(ref.id);
        return c ? { label: c.title, text: `Point: ${c.title}` } : null;
      }
      case 'evidence': {
        const e = evidenceById.get(ref.id);
        if (!e) return null;
        const page = (e.locator as { pageNumber?: unknown }).pageNumber;
        const where = [workById.get(e.workId)?.title, typeof page === 'number' ? `p. ${page}` : null].filter(Boolean).join(', ');
        return { label: e.exactQuote.slice(0, 80), text: `Excerpt${where ? ` (${where})` : ''}${e.status === 'verified' ? '' : ' (unchecked)'}: “${e.exactQuote}”` };
      }
      case 'source': {
        const w = workById.get(ref.id);
        return w ? { label: w.title, text: `Source: ${w.title}${w.authors.length ? ` — ${w.authors.join(', ')}` : ''}${w.year ? ` (${w.year})` : ''}` } : null;
      }
      default:
        return null;
    }
  };
}

export async function callBoardTool(call: BoardAgentCall, name: string, args: Record<string, unknown>): Promise<unknown> {
  const container = projectContainer(null, call.projectId);
  const person = { repository: call.board.repository, actor: userActor(call.userId) };
  const state = hideUnrevealed(await call.board.repository.load(container), call.userId).state;
  const describe = await describeFrom(call.research, call.projectId, state);
  const { projectId: _projectId, ...rest } = args;
  const out = await runBoardToolCall(
    { board: person, history: call.board.historyFor(container), describe, research: { repository: call.research, projectId: call.projectId, ...(call.board.readSource ? { readSource: call.board.readSource } : {}) } },
    container,
    call.session,
    call.agent,
    { name, arguments: rest },
  );
  if (!out.ok) throw new AgentToolError(out.text);
  if (out.actions || out.suggestions.length > 0) {
    const note = typeof args.note === 'string' ? args.note : '';
    await postAgentMessage({ repository: call.board.repository, actor: userActor(call.userId) }, container, {
      agent: call.agent,
      note,
      ...(out.actions ? { actions: out.actions } : {}),
      suggestions: out.suggestions,
    });
  }
  return { result: out.text, ...(out.suggestions.length ? { suggested: out.suggestions.length, note: 'Suggestions wait in the board’s conversation until a person confirms them.' } : {}) };
}

export async function readConversation(call: Omit<BoardAgentCall, 'session'>, args: Record<string, unknown>): Promise<unknown> {
  const container = projectContainer(null, call.projectId);
  const state = hideUnrevealed(await call.board.repository.load(container), call.userId).state;
  const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(MAX_MESSAGES, Math.floor(args.limit)) : 20;
  const shared = state.messages
    .filter((m) => m.visibility === 'shared' && readText(m.body).trim())
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-limit);
  const who = (m: (typeof shared)[number]): string => {
    if (m.ai?.agent) return `${m.ai.agent} (AI agent)`;
    if (m.ai || m.createdBy.kind === 'ai') return 'AI';
    const name = call.board.nameOf?.(m.createdBy.userId);
    return m.createdBy.userId === call.userId ? `${name ?? 'the researcher'} (on this device)` : name ?? 'a member';
  };
  return {
    messages: shared.map((m) => ({ at: m.createdAt, from: who(m), text: readText(m.body).slice(0, 2_000) })),
    note: 'The shared conversation beside the board, oldest first.',
  };
}

const projectIdProp = { projectId: { type: 'string', description: 'From list_projects.' } };
const noteProp = { note: { type: 'string', description: 'Optional: one line for the people on the board about what you did.' } };

/** The board tools as MCP tools: the built-in AI's tools, each with projectId. */
export const BOARD_AGENT_TOOLS = AI_TOOLS.map((t) => {
  const params = t.parameters as { properties?: Record<string, unknown>; required?: string[] };
  const readOnly = t.name === 'read_board' || t.name === 'search_project';
  return {
    name: t.name,
    description: t.description,
    readOnly,
    inputSchema: {
      ...params,
      type: 'object',
      properties: { ...projectIdProp, ...(params.properties ?? {}), ...(readOnly ? {} : noteProp) },
      required: ['projectId', ...(params.required ?? [])],
    },
  };
});

export const READ_CONVERSATION_TOOL = {
  name: 'read_conversation',
  description: "The recent shared messages in the conversation beside the project's board, with who wrote each.",
  readOnly: true,
  inputSchema: { type: 'object', properties: { ...projectIdProp, limit: { type: 'integer', minimum: 1, maximum: MAX_MESSAGES } }, required: ['projectId'] },
};
