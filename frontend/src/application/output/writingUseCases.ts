/**
 * v0.6 W4 (plan §3.1, §7.6): writing on the board.
 *
 *   - compose a draft from chosen points (the "write it up" action on a
 *     selection): one section per point, a paragraph per filled part,
 *     every cited excerpt attached so each citation opens its page;
 *   - insert, move and remove one paragraph without touching the others.
 *     Several people write the same text, each holding the lock of the
 *     paragraph they change: an edit that rewrote every paragraph's
 *     order would collide with all of them. A new paragraph takes an
 *     order between its neighbours; a move swaps two paragraphs;
 *   - say who looks after a section (a hint for dividing the work).
 *
 * Where each paragraph came from (`origin`, P6a) is set here once and
 * never changed afterwards.
 */

import { nowIso, stableSectionOrder, stableStatementOrder, type OutputDocument, type OutputSection, type OutputStatement, type StatementSupport } from '../../domain/output';
import type { StatementOrigin } from '../../domain/provenance';
import type { ResearchRepository } from '../research/researchRepository';
import { buildArgument, composePoint, ENGLISH_COMPOSE_PHRASES, type ComposePhrases } from '../research/argument';

export interface WritingDeps {
  readonly clock?: () => string;
  readonly idFactory?: (prefix: string) => string;
}

function newId(deps: WritingDeps | undefined, prefix: string): string {
  if (deps?.idFactory) return deps.idFactory(prefix);
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

const now = (deps: WritingDeps | undefined): string => deps?.clock?.() ?? nowIso();

export class WritingError extends Error {
  constructor(readonly problem: 'no-points' | 'not-found' | 'empty') {
    super(`writing: ${problem}`);
    this.name = 'WritingError';
  }
}

export interface ComposeFromPointsInput {
  readonly projectId: string;
  /** In any order: the draft follows the argument's order. */
  readonly pointIds: readonly string[];
  readonly title: string;
  readonly phrases?: ComposePhrases;
}

export interface ComposeFromPointsResult {
  readonly output: OutputDocument;
  readonly sections: number;
  readonly paragraphs: number;
  readonly citations: number;
}

/**
 * A draft from some of the project's points. Unlike the v0.5 write-up of
 * the whole argument it does not wait for every slot to be filled: what
 * is missing shows in the draft's audit and the gaps lens.
 */
export async function composeFromPoints(
  repository: ResearchRepository,
  input: ComposeFromPointsInput,
  deps?: WritingDeps,
): Promise<ComposeFromPointsResult> {
  const wanted = new Set(input.pointIds);
  const [claims, evidence, links, works] = await Promise.all([
    repository.listClaims({ projectId: input.projectId }),
    repository.listEvidence({ projectId: input.projectId }),
    repository.listLinks({ projectId: input.projectId }),
    repository.listWorks({ projectId: input.projectId }),
  ]);
  const view = buildArgument({ claims: claims.filter((c) => wanted.has(c.id)), evidence, links, works });
  if (view.points.length === 0) throw new WritingError('no-points');

  const at = now(deps);
  const title = input.title.trim() || view.points[0]!.claim.title;
  const output: OutputDocument = {
    id: newId(deps, 'out'),
    projectId: input.projectId,
    title,
    status: 'draft',
    authorType: 'user',
    createdAt: at,
    updatedAt: at,
  };
  const sections: OutputSection[] = [];
  const statements: OutputStatement[] = [];
  const supports: StatementSupport[] = [];
  view.points.forEach((point, si) => {
    const section: OutputSection = {
      id: newId(deps, 'osec'),
      projectId: input.projectId,
      outputId: output.id,
      title: point.claim.title.trim() || title,
      order: si,
      createdAt: at,
      updatedAt: at,
    };
    sections.push(section);
    composePoint(point, input.phrases ?? ENGLISH_COMPOSE_PHRASES).forEach((para, pi) => {
      if (!para.body.trim()) return;
      const statement: OutputStatement = {
        id: newId(deps, 'ost'),
        projectId: input.projectId,
        outputId: output.id,
        sectionId: section.id,
        body: para.body,
        // From 1, so a paragraph can go before the first without renumbering.
        order: pi + 1,
        authorType: 'user',
        status: 'draft',
        createdAt: at,
        updatedAt: at,
        origin: {
          kind: 'argument',
          claimId: point.claim.id,
          ...(point.claim.authorType === 'ai' || point.claim.aiSuggested ? { pointFromAi: true } : {}),
        },
      };
      statements.push(statement);
      for (const cite of para.cites) {
        supports.push({
          id: newId(deps, 'sup'),
          projectId: input.projectId,
          outputId: output.id,
          statementId: statement.id,
          ref: { kind: 'evidence', id: cite.evidenceId },
          relation: para.relation,
          authorType: 'user',
          createdAt: at,
          updatedAt: at,
        });
      }
    });
  });

  await repository.transact(async (tx) => {
    tx.putOutput(output);
    for (const s of sections) tx.putOutputSection(s);
    for (const s of statements) tx.putOutputStatement(s);
    for (const s of supports) tx.putStatementSupport(s);
  });
  return { output, sections: sections.length, paragraphs: statements.length, citations: supports.length };
}

/**
 * An order between `before` and `after` (either may be missing), or null
 * when there is no room (orders never go below 0, and two equal orders
 * leave nothing between them).
 */
export function orderBetween(before: number | undefined, after: number | undefined): number | null {
  if (before === undefined) {
    if (after === undefined) return 1;
    return after > 0 ? after / 2 : null;
  }
  if (after === undefined) return Math.floor(before) + 1;
  return after > before ? (before + after) / 2 : null;
}

export interface InsertParagraphInput {
  readonly sectionId: string;
  /** The paragraph it follows; null for the start of the section. */
  readonly after: string | null;
  readonly body: string;
  readonly origin?: StatementOrigin;
}

export async function insertParagraph(repository: ResearchRepository, input: InsertParagraphInput, deps?: WritingDeps): Promise<OutputStatement> {
  const body = input.body.trim();
  if (!body) throw new WritingError('empty');
  const section = await repository.getOutputSection(input.sectionId);
  if (!section) throw new WritingError('not-found');
  const list = stableStatementOrder(await repository.listOutputStatements({ sectionId: section.id }));
  const i = input.after === null ? -1 : list.findIndex((s) => s.id === input.after);
  if (input.after !== null && i === -1) throw new WritingError('not-found');
  const order = orderBetween(i >= 0 ? list[i]!.order : undefined, list[i + 1]?.order);
  const at = now(deps);
  const statement: OutputStatement = {
    id: newId(deps, 'ost'),
    projectId: section.projectId,
    outputId: section.outputId,
    sectionId: section.id,
    body,
    order: order ?? i + 2,
    authorType: 'user',
    status: 'draft',
    createdAt: at,
    updatedAt: at,
    origin: input.origin ?? { kind: 'written' },
  };
  await repository.transact(async (tx) => {
    tx.putOutputStatement(statement);
    if (order !== null) return;
    // No room (an older text numbered from 0, or equal orders): number the
    // section 1, 2, 3… once. Only paragraphs whose number changes are written.
    const next = [...list.slice(0, i + 1), statement, ...list.slice(i + 1)];
    next.forEach((s, n) => {
      if (s.id !== statement.id && s.order !== n + 1) tx.putOutputStatement({ ...s, order: n + 1, updatedAt: at });
    });
  });
  return statement;
}

/** The paragraph a move would swap with, or null at either end. */
export function moveNeighbour(statements: readonly OutputStatement[], statementId: string, offset: -1 | 1): OutputStatement | null {
  const target = statements.find((s) => s.id === statementId);
  if (!target) return null;
  const list = stableStatementOrder(statements.filter((s) => s.sectionId === target.sectionId));
  const i = list.findIndex((s) => s.id === statementId);
  return list[i + offset] ?? null;
}

/** Swap a paragraph with the one before or after it; only those two change. */
export async function moveParagraph(repository: ResearchRepository, input: { readonly statementId: string; readonly offset: -1 | 1 }, deps?: WritingDeps): Promise<void> {
  const target = await repository.getOutputStatement(input.statementId);
  if (!target) throw new WritingError('not-found');
  const all = await repository.listOutputStatements({ sectionId: target.sectionId });
  const other = moveNeighbour(all, target.id, input.offset);
  if (!other) return;
  const at = now(deps);
  // Equal orders (ties broken by date) would not swap: spread them first.
  const [a, b] = target.order === other.order ? (input.offset === 1 ? [other.order + 0.5, other.order] : [other.order, other.order + 0.5]) : [other.order, target.order];
  await repository.transact(async (tx) => {
    tx.putOutputStatement({ ...target, order: a, updatedAt: at });
    tx.putOutputStatement({ ...other, order: b, updatedAt: at });
  });
}

/** Who looks after a section; null clears it. */
export async function setSectionOwner(repository: ResearchRepository, input: { readonly sectionId: string; readonly owner: string | null }, deps?: WritingDeps): Promise<OutputSection> {
  const section = await repository.getOutputSection(input.sectionId);
  if (!section) throw new WritingError('not-found');
  const { owner: _previous, ...rest } = section;
  const next: OutputSection = { ...rest, ...(input.owner ? { owner: input.owner } : {}), updatedAt: now(deps) };
  await repository.transact(async (tx) => {
    tx.putOutputSection(next);
  });
  return next;
}

/** Sections in order, each with its paragraphs in order. */
export function documentOutline(
  sections: readonly OutputSection[],
  statements: readonly OutputStatement[],
): { readonly section: OutputSection; readonly paragraphs: readonly OutputStatement[] }[] {
  return stableSectionOrder(sections).map((section) => ({
    section,
    paragraphs: stableStatementOrder(statements.filter((s) => s.sectionId === section.id)),
  }));
}

export async function renameSection(repository: ResearchRepository, input: { readonly sectionId: string; readonly title: string }, deps?: WritingDeps): Promise<void> {
  const title = input.title.trim();
  if (!title) throw new WritingError('empty');
  const section = await repository.getOutputSection(input.sectionId);
  if (!section) throw new WritingError('not-found');
  if (section.title === title) return;
  await repository.transact(async (tx) => {
    tx.putOutputSection({ ...section, title, updatedAt: now(deps) });
  });
}
