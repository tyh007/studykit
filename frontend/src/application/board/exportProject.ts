/**
 * v0.6 W2 (plan §7.0): everything a project holds, as one versioned
 * JSON file the user can keep, read or move elsewhere.
 *
 *   format, version   so a later version can read an older file
 *   board             the board, its cards, lines, groups, snapshots
 *   conversation      messages, marks, what happened to AI drafts,
 *                     decisions, judgements on the status
 *   skills, memory    skills also as plain text (`text`), readable
 *                     without StudyKit
 *   research          sources, excerpts, points, the links between
 *                     them, brainstorms and ideas
 *
 * Another member's private records are left out; one's own are kept.
 */

import type { Brainstorm, Idea } from '../../domain/brainstorm';
import type { EntityContainer } from '../../domain/entityMeta';
import type { Claim, ClaimEvidenceLink, Evidence, Work } from '../../domain/research';
import { skillAsText } from '../../domain/skills';
import { readText } from '../../domain/text';
import type { BoardRepository } from '../../repositories/board';

export const EXPORT_FORMAT = 'studykit-project';
export const EXPORT_VERSION = 1;

export interface ExportResearchSource {
  listWorks(query: { readonly projectId: string }): Promise<Work[]>;
  listEvidence(query: { readonly projectId: string }): Promise<Evidence[]>;
  listClaims(query: { readonly projectId: string }): Promise<Claim[]>;
  listLinks(query: { readonly projectId: string }): Promise<ClaimEvidenceLink[]>;
  listBrainstorms(query: { readonly projectId: string }): Promise<Brainstorm[]>;
  listIdeas(query: { readonly projectId: string }): Promise<Idea[]>;
}

export interface ProjectExport {
  readonly format: typeof EXPORT_FORMAT;
  readonly version: typeof EXPORT_VERSION;
  readonly exportedAt: string;
  readonly exportedBy: string;
  readonly container: EntityContainer;
  readonly board: Record<string, unknown>;
  readonly conversation: Record<string, unknown>;
  readonly skills: readonly unknown[];
  readonly memories: readonly unknown[];
  readonly research: Record<string, unknown> | null;
}

interface Owned {
  readonly visibility?: string;
  readonly createdBy?: { readonly userId?: string };
}

export async function exportProject(input: {
  readonly board: BoardRepository;
  readonly research?: ExportResearchSource | null;
  readonly container: EntityContainer;
  readonly userId: string;
  readonly now?: () => string;
}): Promise<ProjectExport> {
  const mine = <T>(list: readonly T[]): T[] =>
    list.filter((r) => {
      const o = r as Owned;
      return o.visibility !== 'private' || o.createdBy?.userId === input.userId;
    });
  const s = await input.board.load(input.container);
  let research: ProjectExport['research'] = null;
  if (input.research && input.container.kind === 'project') {
    const projectId = input.container.id;
    const r = input.research;
    const [works, excerpts, points, links, brainstorms, ideas] = await Promise.all([
      r.listWorks({ projectId }),
      r.listEvidence({ projectId }),
      r.listClaims({ projectId }),
      r.listLinks({ projectId }),
      r.listBrainstorms({ projectId }),
      r.listIdeas({ projectId }),
    ]);
    research = {
      sources: mine(works),
      excerpts: mine(excerpts),
      points: mine(points),
      links: mine(links),
      brainstorms,
      // Unrevealed brainwriting: only one's own ideas.
      ideas: ideas.filter((i) => {
        const b = brainstorms.find((x) => x.id === i.brainstormId);
        return !(b?.mode === 'group' && !b.revealedAt) || i.authorId === input.userId;
      }),
    };
  }
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: input.now?.() ?? new Date().toISOString(),
    exportedBy: input.userId,
    container: input.container,
    board: {
      board: s.board,
      items: mine(s.items),
      freeCards: mine(s.freeCards),
      groups: mine(s.groups),
      links: mine(s.links),
      snapshots: mine(s.snapshots),
    },
    conversation: {
      conversation: s.conversation,
      messages: mine(s.messages),
      marks: mine(s.marks),
      draftOutcomes: mine(s.draftOutcomes),
      verdicts: mine(s.verdicts),
      decisions: mine(s.decisions),
    },
    skills: mine(s.skills).map((skill) => ({ ...skill, text: skillAsText({ ...skill, instructions: readText(skill.instructions) }) })),
    memories: mine(s.memories),
    research,
  };
}

/** A file name for the export: the project name, made safe, and the date. */
export function exportFileName(title: string, at: string): string {
  const safe = title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'project';
  return `${safe}-${at.slice(0, 10)}.studykit.json`;
}
