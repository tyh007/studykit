/**
 * The project's sources, excerpts and points as the board shows them
 * (`features/board/content.ts`), kept current from the research
 * repository. Read-only: the board places these objects, it never
 * changes them.
 */

import React from 'react';
import type { Claim, ClaimEvidenceLink, Evidence, Work } from '../../domain/research';
import type { Disagreement, DisagreementPosition } from '../../domain/brainstorm';
import { knowledgeRef } from '../../domain/canvas';
import { buildArgument, type ArgumentCite } from '../../application/research/argument';
import type { ResearchRepository } from '../../application/research/researchRepository';
import { useResearchDeps } from '../../features/research/researchContext';
import type { OutputDocument, OutputSection, OutputStatement, StatementSupport } from '../../domain/output';
import type { StatementCitation } from '../../domain/citation';
import { stableSectionOrder } from '../../domain/output';
import {
  EMPTY_BOARD_CONTENT,
  type BoardDisagreement,
  type BoardOutput,
  type BoardArgumentCite,
  type BoardArgumentPoint,
  type BoardContent,
  type BoardExcerpt,
  type BoardGap,
  type BoardPoint,
  type BoardSource,
} from '../../features/board/content';

function toCite(c: ArgumentCite): BoardArgumentCite {
  return {
    id: c.linkId,
    excerptId: c.evidenceId,
    workId: c.workId,
    quote: c.quote.trim(),
    note: c.note,
    ...(c.pageNumber !== undefined ? { page: c.pageNumber } : {}),
  };
}

/** The argument as the outline lens shows it: the same view the argument editor builds. */
export function buildBoardArgument(
  claims: readonly Claim[],
  evidence: readonly Evidence[],
  links: readonly ClaimEvidenceLink[],
): BoardArgumentPoint[] {
  return buildArgument({ claims, evidence, links }).points.map((p) => ({
    id: p.claim.id,
    title: p.claim.title.trim() || p.reasoning,
    reasoning: p.reasoning,
    evidence: p.evidence.map(toCite),
    counter: p.counter.map(toCite),
    limits: p.limits.map(toCite),
    noCounter: p.noCounter,
    noLimits: p.noLimits,
    gaps: p.gaps,
  }));
}

const TITLE_MAX = 140;

function short(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t;
}

/**
 * What the research still lacks, for the gaps lens (plan §3.4): points
 * with no support, one source only, counter-evidence not answered or no
 * "why it holds"; excerpts not linked to any point; disagreements not
 * settled. Counts only what the argument counts (verified excerpts).
 */
export function buildResearchGaps(
  argument: readonly BoardArgumentPoint[],
  excerpts: readonly BoardExcerpt[],
  links: readonly ClaimEvidenceLink[],
  disagreements: readonly Disagreement[],
): BoardGap[] {
  const gaps: BoardGap[] = [];
  for (const p of argument) {
    const ref = knowledgeRef(p.id, 'claim');
    const title = short(p.title);
    const answered = p.reasoning.trim().length > 0;
    if (p.evidence.length === 0) gaps.push({ kind: 'no-support', ref, title });
    else if (new Set(p.evidence.map((c) => c.workId)).size < 2) gaps.push({ kind: 'single-source', ref, title });
    if (p.counter.length > 0 && !answered) gaps.push({ kind: 'contested', ref, title });
    else if (!answered) gaps.push({ kind: 'no-reasoning', ref, title });
  }
  const linked = new Set(links.map((l) => l.evidenceId));
  for (const e of excerpts) {
    if (!linked.has(e.id)) gaps.push({ kind: 'unconnected-excerpt', ref: knowledgeRef(e.id, 'evidence'), title: short(e.quote) });
  }
  for (const d of disagreements) {
    if (d.status !== 'open') continue;
    gaps.push({ kind: 'open-disagreement', ref: d.claimId ? knowledgeRef(d.claimId, 'claim') : null, title: short(d.question) });
  }
  return gaps;
}

/** The project's writing as its cards show it (W4). */
export interface BoardWritingInput {
  readonly outputs: readonly OutputDocument[];
  readonly sections: readonly OutputSection[];
  readonly statements: readonly OutputStatement[];
  readonly supports: readonly StatementSupport[];
  readonly citations: readonly StatementCitation[];
}

export function buildBoardOutputs(input: BoardWritingInput): Map<string, BoardOutput> {
  const sourced = new Set([...input.supports.map((s) => s.statementId), ...input.citations.map((c) => c.statementId)]);
  const out = new Map<string, BoardOutput>();
  for (const o of input.outputs) {
    const paragraphs = input.statements.filter((s) => s.outputId === o.id);
    const latest = [o, ...input.sections.filter((s) => s.outputId === o.id), ...paragraphs].reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
    out.set(o.id, {
      id: o.id,
      title: o.title,
      sections: stableSectionOrder(input.sections.filter((s) => s.outputId === o.id)).map((s) => ({ id: s.id, title: s.title, ...(s.owner ? { owner: s.owner } : {}) })),
      paragraphs: paragraphs.length,
      backed: paragraphs.filter((p) => sourced.has(p.id)).length,
      words: paragraphs.reduce((n, p) => n + (p.body.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0),
      updatedAt: latest.updatedAt,
      ...(latest.updatedBy ? { updatedBy: latest.updatedBy } : {}),
    });
  }
  return out;
}

/** Disagreements as their cards show them (W5). */
export function buildBoardDisagreements(disagreements: readonly Disagreement[], positions: readonly DisagreementPosition[]): Map<string, BoardDisagreement> {
  const byDisagreement = new Map<string, DisagreementPosition[]>();
  for (const p of [...positions].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
    byDisagreement.set(p.disagreementId, [...(byDisagreement.get(p.disagreementId) ?? []), p]);
  }
  const out = new Map<string, BoardDisagreement>();
  for (const d of disagreements) {
    out.set(d.id, {
      id: d.id,
      question: d.question,
      ...(d.pointTitle ? { pointTitle: d.pointTitle } : {}),
      claimId: d.claimId,
      status: d.status,
      createdBy: d.createdBy,
      createdAt: d.createdAt,
      ...(d.fromMessages ? { fromMessages: d.fromMessages } : {}),
      ...(d.outcome ? { outcome: d.outcome } : {}),
      ...(d.decisionId ? { decisionId: d.decisionId } : {}),
      positions: (byDisagreement.get(d.id) ?? []).map((p) => ({
        id: p.id,
        stance: p.stance,
        holder: p.holder,
        ...(p.holderId ? { holderId: p.holderId } : {}),
        authorId: p.authorId,
        ...(p.fromMessages ? { fromMessages: p.fromMessages } : {}),
        evidence: p.evidenceIds.map((id) => {
          const c = p.citations?.find((x) => x.evidenceId === id);
          return { evidenceId: id, quote: c?.quote ?? '', source: c?.source ?? '', ...(c?.pageNumber ? { page: c.pageNumber } : {}) };
        }),
      })),
    });
  }
  return out;
}

export function buildBoardContent(
  works: readonly Work[],
  evidence: readonly Evidence[],
  claims: readonly Claim[],
  links: readonly ClaimEvidenceLink[] = [],
  disagreements: readonly Disagreement[] = [],
  writing?: BoardWritingInput,
  positions?: readonly DisagreementPosition[],
): BoardContent {
  const sources: BoardSource[] = works
    .map((w) => ({
      id: w.id,
      title: w.title,
      authors: w.authors,
      ...(w.year !== undefined ? { year: w.year } : {}),
      ...(w.venue ? { venue: w.venue } : {}),
      readable: w.assetIds.length > 0,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));

  const excerpts: BoardExcerpt[] = evidence
    .filter((e) => e.status !== 'rejected')
    .map((e) => ({
      id: e.id,
      workId: e.workId,
      quote: e.exactQuote.trim(),
      note: e.userInterpretation.trim(),
      ...(e.locator.pageNumber !== undefined ? { page: e.locator.pageNumber } : {}),
      verified: e.status === 'verified',
      ...(e.reusedFrom ? { reusedFrom: e.reusedFrom.projectId } : {}),
      createdAt: e.createdAt,
      start: e.locator.start ?? 0,
    }))
    .sort((a, b) => (a.page ?? Infinity) - (b.page ?? Infinity) || a.start - b.start || a.createdAt.localeCompare(b.createdAt))
    .map(({ createdAt: _c, start: _s, ...excerpt }) => excerpt);

  const excerptsByWork = new Map<string, BoardExcerpt[]>();
  for (const e of excerpts) {
    const list = excerptsByWork.get(e.workId);
    if (list) list.push(e);
    else excerptsByWork.set(e.workId, [e]);
  }

  const points: BoardPoint[] = claims.map((c) => ({ id: c.id, title: c.title.trim() || c.body.trim(), body: c.body.trim() }));

  const argument = buildBoardArgument(claims, evidence, links);
  return {
    loaded: true,
    sources,
    sourcesById: new Map(sources.map((s) => [s.id, s])),
    excerptsByWork,
    excerptsById: new Map(excerpts.map((e) => [e.id, e])),
    pointsById: new Map(points.map((p) => [p.id, p])),
    argument,
    gaps: buildResearchGaps(argument, excerpts, links, disagreements),
    relations: links.map((l) => ({ id: l.id, pointId: l.claimId, excerptId: l.evidenceId, relation: l.relation })),
    ...(writing ? { outputsById: buildBoardOutputs(writing) } : {}),
    ...(positions ? { disagreementsById: buildBoardDisagreements(disagreements, positions) } : {}),
  };
}

async function readContent(repository: ResearchRepository, projectId: string): Promise<BoardContent> {
  const [works, evidence, claims, links, disagreements, outputs, statements, supports, citations] = await Promise.all([
    repository.listWorks({ projectId }),
    repository.listEvidence({ projectId }),
    repository.listClaims({ projectId }),
    repository.listLinks({ projectId }),
    repository.listDisagreements({ projectId }),
    repository.listOutputs({ projectId }),
    repository.listOutputStatements({ projectId }),
    repository.listStatementSupports({ projectId }),
    repository.listStatementCitations({ projectId }),
  ]);
  const [sections, positions] = await Promise.all([
    Promise.all(outputs.map((o) => repository.listOutputSections({ outputId: o.id }))).then((x) => x.flat()),
    disagreements.length > 0 ? repository.listDisagreementPositions({ projectId }) : Promise.resolve([]),
  ]);
  return buildBoardContent(works, evidence, claims, links, disagreements, { outputs, sections, statements, supports, citations }, positions);
}

/** Live board content for a project; re-read after every research commit. */
export function useBoardResearchContent(projectId: string): BoardContent {
  const { repository } = useResearchDeps();
  const [content, setContent] = React.useState<BoardContent>(EMPTY_BOARD_CONTENT);
  React.useEffect(() => {
    let live = true;
    let reading = false;
    let again = false;
    const refresh = async (): Promise<void> => {
      // Commits can arrive in bursts; read once more after the current read, not once per commit.
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        do {
          again = false;
          const next = await readContent(repository, projectId);
          if (live) setContent(next);
        } while (again && live);
      } catch {
        if (live) setContent((prev) => (prev.loaded ? prev : { ...EMPTY_BOARD_CONTENT, loaded: true }));
      } finally {
        reading = false;
      }
    };
    setContent(EMPTY_BOARD_CONTENT);
    void refresh();
    const off = repository.subscribe(() => void refresh());
    return () => {
      live = false;
      off();
    };
  }, [repository, projectId]);
  return content;
}
