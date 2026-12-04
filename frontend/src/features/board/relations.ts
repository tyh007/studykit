/**
 * Lines that mean something (plan §6): between an excerpt card and a
 * point card, a line is a relation — supports, contradicts or qualifies
 * — and choosing one is required. Pure helpers; the board view draws.
 */

import type { CanvasObjectRef } from '../../domain/canvas';
import type { BoardRelation, BoardRelationKind } from './content';

export interface RelationPair {
  readonly excerptId: string;
  readonly pointId: string;
}

/** The excerpt and the point, when the two cards are one of each. */
export function relationPair(a: CanvasObjectRef, b: CanvasObjectRef): RelationPair | null {
  if (a.kind !== 'knowledge' || b.kind !== 'knowledge') return null;
  if (a.objectKind === 'evidence' && b.objectKind === 'claim') return { excerptId: a.id, pointId: b.id };
  if (a.objectKind === 'claim' && b.objectKind === 'evidence') return { excerptId: b.id, pointId: a.id };
  return null;
}

/** Relation lines share the link selection; their ids carry this prefix. */
const PREFIX = 'rel:';

export function relationLineId(relationId: string): string {
  return PREFIX + relationId;
}

/** The relation behind a selected line, or null for a plain line. */
export function relationIdOfLine(lineId: string | null): string | null {
  return lineId?.startsWith(PREFIX) ? lineId.slice(PREFIX.length) : null;
}

export function pairKey(pair: RelationPair): string {
  return `${pair.excerptId}\u0000${pair.pointId}`;
}

/** Relations by excerpt–point pair. A pair can hold more than one (e.g. supports and qualifies). */
export function relationsByPair(relations: readonly BoardRelation[]): Map<string, BoardRelation[]> {
  const out = new Map<string, BoardRelation[]>();
  for (const r of relations) {
    const key = pairKey(r);
    const list = out.get(key);
    if (list) list.push(r);
    else out.set(key, [r]);
  }
  return out;
}

/** Keys 1 / 2 / 3 in the chooser. */
export const RELATION_KEYS: Readonly<Record<string, BoardRelationKind>> = { '1': 'supports', '2': 'contradicts', '3': 'qualifies' };
