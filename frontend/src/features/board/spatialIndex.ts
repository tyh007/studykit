/**
 * A uniform-grid spatial index for board cards (plan §7.5): which cards
 * are on screen, and which a selection rectangle touches, without
 * testing every card. Built once per board revision; cheap to rebuild.
 *
 * Results come back in the order the entries were given (for cards:
 * bottom to top), so callers can draw them as they are.
 */

import type { Bounds } from '../../domain/board';
import { intersects } from './viewport';

export interface IndexEntry {
  readonly id: string;
  readonly bounds: Bounds;
}

export interface SpatialIndex {
  /** Ids of entries whose bounds touch `rect`, in insertion order. */
  query(rect: Bounds): string[];
  /** The top-most entry containing the point, or null. */
  hit(x: number, y: number): string | null;
  readonly size: number;
}

/** Board units per grid cell: about one card plus its gap. */
export const DEFAULT_CELL_SIZE = 512;
/** A query spanning more cells than this just scans every entry. */
const MAX_CELLS_PER_QUERY = 4096;

export function createSpatialIndex(entries: readonly IndexEntry[], cellSize = DEFAULT_CELL_SIZE): SpatialIndex {
  const cells = new Map<string, number[]>();
  const cellRange = (r: Bounds) => ({
    x0: Math.floor(r.x / cellSize),
    y0: Math.floor(r.y / cellSize),
    x1: Math.floor((r.x + r.w) / cellSize),
    y1: Math.floor((r.y + r.h) / cellSize),
  });

  entries.forEach((entry, i) => {
    const { x0, y0, x1, y1 } = cellRange(entry.bounds);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const key = `${cx},${cy}`;
        const list = cells.get(key);
        if (list) list.push(i);
        else cells.set(key, [i]);
      }
    }
  });

  function query(rect: Bounds): string[] {
    const { x0, y0, x1, y1 } = cellRange(rect);
    const span = (x1 - x0 + 1) * (y1 - y0 + 1);
    let candidates: Iterable<number>;
    if (span > MAX_CELLS_PER_QUERY || span > cells.size * 4) {
      candidates = entries.keys();
    } else {
      const found = new Set<number>();
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          for (const i of cells.get(`${cx},${cy}`) ?? []) found.add(i);
        }
      }
      candidates = [...found].sort((a, b) => a - b);
    }
    const ids: string[] = [];
    for (const i of candidates) {
      const entry = entries[i]!;
      if (intersects(entry.bounds, rect)) ids.push(entry.id);
    }
    return ids;
  }

  function hit(x: number, y: number): string | null {
    const list = cells.get(`${Math.floor(x / cellSize)},${Math.floor(y / cellSize)}`) ?? [];
    for (let k = list.length - 1; k >= 0; k--) {
      const b = entries[list[k]!]!.bounds;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return entries[list[k]!]!.id;
    }
    return null;
  }

  return { query, hit, size: entries.length };
}
