/**
 * v0.5 P7b — canvases of the old literature hub, brought onto the
 * project's canvas (ADR-004, canvas row).
 *
 *   paper node            → the source it became (a Work), placed where it was
 *   text / note node      → a card with the same text
 *   question node         → a question card (prompt, then its text)
 *   group                 → a card with the group's name, at the group's corner
 *   line between two kept → a relation, already accepted: the user drew it
 *   shape, saved scene    → left out and counted
 *
 * A project can have had several old canvases; they are laid side by
 * side on the one canvas, each starting with a card naming it. Ids are
 * derived from the old ids, so running the import again adds only what
 * is new and leaves alone anything the user moved or edited since.
 */

import type { CanvasRepository } from '../../repositories/canvas';
import {
  freeRef,
  knowledgeRef,
  placementId,
  refKey,
  type CanvasObjectRef,
  type CanvasRelation,
  type CognitiveRole,
  type FreeNode,
  type ObjectPlacement,
  type RelationKind,
} from '../../domain/canvas';
import type { ContainerRef } from '../../domain/workspace';
import type { LiteratureCanvas, LiteratureCanvasEdge, LiteratureCanvasNode, LiteratureCanvasScene, LiteraturePaper } from '../../types';

export interface LegacyCanvasSource {
  listCanvases(legacyProjectId: string): Promise<readonly LiteratureCanvas[]>;
  getCanvasState(canvasId: string): Promise<{
    readonly nodes: readonly LiteratureCanvasNode[];
    readonly edges: readonly LiteratureCanvasEdge[];
    readonly scenes: readonly LiteratureCanvasScene[];
  }>;
}

export interface LegacyCanvasReport {
  readonly canvases: number;
  /** Cards added (text, notes, questions, group names, canvas titles). */
  readonly cards: number;
  /** Sources placed where their paper was. */
  readonly sources: number;
  /** Lines between them, kept as accepted relations. */
  readonly links: number;
  readonly skipped: {
    readonly shapes: number;
    readonly scenes: number;
    /** Paper nodes whose paper was in the trash, so isn't a source here. */
    readonly papersNotBroughtIn: number;
  };
}

export const legacyCanvasIds = {
  view: (projectId: string) => `canvas-${projectId}`,
  card: (nodeId: string) => `lit_cv_${nodeId}`,
  title: (canvasId: string) => `lit_cvt_${canvasId}`,
  relation: (edgeId: string) => `lit_cve_${edgeId}`,
};

const GAP = 300;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Old relation types onto the canvas's; the old name stays as the reason. */
function relationKindFor(edge: LiteratureCanvasEdge): { kind: RelationKind; rationale: string | null } {
  const type = str(edge.relation_type) || str(edge.content_json?.relation_type);
  const label = str(edge.label) || str(edge.content_json?.label);
  const direct: Record<string, RelationKind> = {
    supports: 'supports',
    contradicts: 'contradicts',
    extends: 'extends',
    cites: 'derived-from',
    qualifies: 'qualifies',
    explains: 'explains',
    causes: 'causes',
  };
  const kind = direct[type] ?? 'untyped';
  const reason = label || (kind === 'untyped' && type ? type.replace(/[_-]+/g, ' ') : '');
  return { kind, rationale: reason ? reason.slice(0, 500) : null };
}

function cardFor(node: LiteratureCanvasNode): { body: string; role: CognitiveRole } | null {
  const c = node.content_json ?? {};
  switch (node.node_type) {
    case 'text':
    case 'note': {
      const body = str(c.text);
      return body ? { body, role: 'free' } : null;
    }
    case 'question': {
      const body = [str(c.prompt), str(c.text)].filter(Boolean).join('\n\n');
      return body ? { body, role: 'question' } : null;
    }
    case 'group': {
      const label = str(c.label) || str(c.title);
      return label ? { body: label, role: 'concept' } : null;
    }
    default:
      return null;
  }
}

export async function importLegacyCanvases(
  canvas: CanvasRepository,
  input: {
    readonly source: LegacyCanvasSource;
    readonly legacyProjectId: string;
    readonly projectId: string;
    /** Every paper of the legacy project; only those not trashed became sources. */
    readonly papers: readonly LiteraturePaper[];
    readonly workIdForPaper: (paper: LiteraturePaper) => string;
    readonly now: string;
  },
): Promise<LegacyCanvasReport> {
  const listed = [...(await input.source.listCanvases(input.legacyProjectId))].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const report = { canvases: 0, cards: 0, sources: 0, links: 0, skipped: { shapes: 0, scenes: 0, papersNotBroughtIn: 0 } };
  // An empty canvas has nothing to bring.
  const canvases: { old: LiteratureCanvas; state: Awaited<ReturnType<LegacyCanvasSource['getCanvasState']>> }[] = [];
  for (const old of listed) {
    const state = await input.source.getCanvasState(old.id);
    if (state.nodes.length > 0) canvases.push({ old, state });
  }
  report.canvases = canvases.length;
  if (canvases.length === 0) return report;

  const viewId = legacyCanvasIds.view(input.projectId);
  const container: ContainerRef = { workspaceId: null, mode: 'research', kind: 'project', id: input.projectId };
  const snapshot = await canvas.getViewSnapshot(viewId);
  const viewExists = snapshot.view.id === viewId;
  const havePlacement = new Set(snapshot.placements.map((p) => p.id));
  const haveRelation = new Set(snapshot.relations.map((r) => r.id));
  const papers = new Map(input.papers.map((p) => [p.id, p]));
  const now = input.now;

  const freeNodes: FreeNode[] = [];
  const placements: ObjectPlacement[] = [];
  const relations: CanvasRelation[] = [];
  const place = (ref: CanvasObjectRef, x: number, y: number, width = 240, height = 120): boolean => {
    const id = placementId(viewId, ref);
    if (havePlacement.has(id)) return false;
    havePlacement.add(id);
    placements.push({ id, viewId, ref, x, y, width, height, collapsed: false, focus: false, missing: false, updatedAt: now });
    return true;
  };
  const card = (id: string, body: string, role: CognitiveRole, x: number, y: number, w?: number, h?: number): void => {
    if (place(freeRef(id), x, y, w, h)) {
      freeNodes.push({ id, container, viewId, body: body.slice(0, 20_000), hintRole: role, createdAt: now, updatedAt: now, authorType: 'user' });
      report.cards += 1;
    }
  };

  let left = 0;
  for (const { old, state } of canvases) {
    report.skipped.scenes += state.scenes.length;
    const nodes = state.nodes;
    const minX = nodes.length > 0 ? Math.min(...nodes.map((n) => num(n.x, 0))) : 0;
    const minY = nodes.length > 0 ? Math.min(...nodes.map((n) => num(n.y, 0))) : 0;
    const maxX = nodes.length > 0 ? Math.max(...nodes.map((n) => num(n.x, 0) + num(n.width, 240))) : 240;
    const dx = left - minX;
    const dy = 120 - minY;
    if (canvases.length > 1) card(legacyCanvasIds.title(old.id), `From the old canvas “${old.title || 'Untitled canvas'}”`, 'free', left, 0, 320, 60);

    const refByNode = new Map<string, CanvasObjectRef>();
    for (const node of nodes) {
      const x = Math.round(num(node.x, 0) + dx);
      const y = Math.round(num(node.y, 0) + dy);
      const w = Math.max(120, Math.round(num(node.width, 240)));
      const h = Math.max(60, Math.round(num(node.height, 120)));
      if (node.node_type === 'shape') {
        report.skipped.shapes += 1;
        continue;
      }
      if (node.node_type === 'paper') {
        const paper = node.ref_id ? papers.get(node.ref_id) : undefined;
        if (!paper || paper.in_trash || paper.deleted_at) {
          report.skipped.papersNotBroughtIn += 1;
          continue;
        }
        const ref = knowledgeRef(input.workIdForPaper(paper), 'source');
        refByNode.set(node.id, ref);
        if (place(ref, x, y, w, h)) report.sources += 1;
        continue;
      }
      const c = cardFor(node);
      if (!c) continue;
      const id = legacyCanvasIds.card(node.id);
      // A group's name sits at its top-left corner; its members keep their places.
      if (node.node_type === 'group') card(id, c.body, c.role, x, y - 70, Math.min(w, 360), 60);
      else card(id, c.body, c.role, x, y, w, h);
      refByNode.set(node.id, freeRef(id));
    }

    for (const edge of state.edges) {
      const from = refByNode.get(edge.source_node_id);
      const to = refByNode.get(edge.target_node_id);
      if (!from || !to || refKey(from) === refKey(to)) continue;
      const id = legacyCanvasIds.relation(edge.id);
      if (haveRelation.has(id)) continue;
      haveRelation.add(id);
      const { kind, rationale } = relationKindFor(edge);
      relations.push({ id, viewId, from, to, kind, confidence: 1, authorType: 'user', status: 'accepted', originDraftId: null, rationale, createdAt: now, updatedAt: now });
      report.links += 1;
    }
    left += Math.max(0, maxX - minX) + GAP;
  }

  if (freeNodes.length === 0 && placements.length === 0 && relations.length === 0 && viewExists) return report;
  await canvas.transact((tx) => {
    if (!viewExists) {
      tx.putView({ id: viewId, container, title: 'Canvas', mode: 'spatial', viewport: { x: 0, y: 0, zoom: 0.8 }, createdAt: now, updatedAt: now });
    }
    for (const n of freeNodes) tx.putFreeNode(n);
    for (const p of placements) tx.putPlacement(p);
    for (const r of relations) tx.putRelation(r);
  });
  return report;
}
