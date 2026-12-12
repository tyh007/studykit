import { describe, expect, it } from 'vitest';
import {
  boardToScreen,
  edgePoint,
  fitBounds,
  openSpot,
  panBy,
  rectFromPoints,
  revealBounds,
  revealBoundsBeside,
  screenToBoard,
  unionBounds,
  visibleBounds,
  zoomAt,
  MAX_ZOOM,
  MIN_ZOOM,
} from './viewport';
import { createSpatialIndex } from './spatialIndex';

const SIZE = { width: 1000, height: 600 };

describe('viewport', () => {
  it('converts between screen and board both ways', () => {
    const v = { x: 100, y: -50, zoom: 2 };
    const board = screenToBoard(v, { x: 40, y: 60 });
    expect(board).toEqual({ x: 120, y: -20 });
    expect(boardToScreen(v, board)).toEqual({ x: 40, y: 60 });
  });

  it('zooming keeps the point under the pointer still', () => {
    const v = { x: 10, y: 20, zoom: 1 };
    const pointer = { x: 300, y: 200 };
    const before = screenToBoard(v, pointer);
    const zoomed = zoomAt(v, pointer, 2.5);
    expect(zoomed.zoom).toBe(2.5);
    const after = screenToBoard(zoomed, pointer);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('zoom stays within the interface limits', () => {
    const v = { x: 0, y: 0, zoom: 1 };
    expect(zoomAt(v, { x: 0, y: 0 }, 100).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(v, { x: 0, y: 0 }, 0).zoom).toBe(MIN_ZOOM);
    expect(zoomAt(v, { x: 0, y: 0 }, Number.NaN).zoom).toBe(1);
  });

  it('dragging the background moves the board with the pointer', () => {
    const v = { x: 0, y: 0, zoom: 2 };
    const moved = panBy(v, 100, -40);
    expect(boardToScreen(moved, screenToBoard(v, { x: 0, y: 0 }))).toEqual({ x: 100, y: -40 });
  });

  it('fit shows everything, centred, and never zooms past 100%', () => {
    const small = { x: 0, y: 0, w: 100, h: 50 };
    expect(fitBounds(small, SIZE).zoom).toBe(1);
    const wide = { x: -2000, y: 0, w: 4000, h: 500 };
    const v = fitBounds(wide, SIZE);
    const view = visibleBounds(v, SIZE);
    expect(view.x).toBeLessThanOrEqual(wide.x);
    expect(view.x + view.w).toBeGreaterThanOrEqual(wide.x + wide.w);
    expect(view.x + view.w / 2).toBeCloseTo(0);
  });

  it('reveal scrolls only as far as needed, and not at all when visible', () => {
    const v = { x: 0, y: 0, zoom: 1 };
    expect(revealBounds(v, SIZE, { x: 100, y: 100, w: 200, h: 100 })).toBe(v);
    const right = revealBounds(v, SIZE, { x: 1100, y: 100, w: 200, h: 100 });
    expect(right.x).toBe(1100 + 200 + 32 - 1000);
    expect(right.y).toBe(0);
  });

  it('reveal beside a panel keeps the card out from under it', () => {
    const v = { x: 0, y: 0, zoom: 1 };
    // Visible to a full view, but under a 300 px panel on the left.
    const under = revealBoundsBeside(v, SIZE, { x: 100, y: 100, w: 200, h: 100 }, 300);
    expect(under.x).toBe(100 - 32 - 300);
    // Already clear of it: nothing moves.
    expect(revealBoundsBeside(v, SIZE, { x: 400, y: 100, w: 200, h: 100 }, 300)).toBe(v);
    expect(revealBoundsBeside(v, SIZE, { x: 100, y: 100, w: 200, h: 100 }, 0)).toBe(v);
  });

  it('builds rectangles and unions', () => {
    expect(rectFromPoints({ x: 10, y: 50 }, { x: 0, y: 20 })).toEqual({ x: 0, y: 20, w: 10, h: 30 });
    expect(unionBounds([])).toBeNull();
    expect(unionBounds([{ x: 0, y: 0, w: 10, h: 10 }, { x: -5, y: 20, w: 5, h: 5 }])).toEqual({ x: -5, y: 0, w: 15, h: 25 });
  });

  it('lines leave a card at its edge', () => {
    const card = { x: 0, y: 0, w: 200, h: 100 };
    expect(edgePoint(card, { x: 500, y: 50 })).toEqual({ x: 200, y: 50 });
    expect(edgePoint(card, { x: 100, y: -300 })).toEqual({ x: 100, y: 0 });
    expect(edgePoint(card, { x: 100, y: 50 })).toEqual({ x: 100, y: 50 });
  });
});

describe('spatial index', () => {
  const cards = Array.from({ length: 400 }, (_, i) => ({
    id: `c${i}`,
    bounds: { x: (i % 20) * 300, y: Math.floor(i / 20) * 200, w: 240, h: 120 },
  }));
  const index = createSpatialIndex(cards);
  const brute = (r: { x: number; y: number; w: number; h: number }) =>
    cards.filter((c) => c.bounds.x <= r.x + r.w && r.x <= c.bounds.x + c.bounds.w && c.bounds.y <= r.y + r.h && r.y <= c.bounds.y + c.bounds.h).map((c) => c.id);

  it('finds the same cards as testing every card, in the order given', () => {
    for (const r of [
      { x: 0, y: 0, w: 1000, h: 600 },
      { x: 250, y: 130, w: 40, h: 40 },
      { x: -500, y: -500, w: 100, h: 100 },
      { x: 2900, y: 1900, w: 3000, h: 3000 },
      { x: -1e6, y: -1e6, w: 2e6, h: 2e6 },
    ]) {
      expect(index.query(r)).toEqual(brute(r));
    }
  });

  it('a card spanning several cells comes back once', () => {
    const big = createSpatialIndex([{ id: 'big', bounds: { x: -10, y: -10, w: 3000, h: 3000 } }]);
    expect(big.query({ x: 0, y: 0, w: 2000, h: 2000 })).toEqual(['big']);
  });

  it('hit returns the top-most card under a point', () => {
    const stacked = createSpatialIndex([
      { id: 'under', bounds: { x: 0, y: 0, w: 100, h: 100 } },
      { id: 'over', bounds: { x: 50, y: 50, w: 100, h: 100 } },
    ]);
    expect(stacked.hit(75, 75)).toBe('over');
    expect(stacked.hit(10, 10)).toBe('under');
    expect(stacked.hit(500, 500)).toBeNull();
  });
});

describe('reading card size', () => {
  it('is a full page when there is room, fits a smaller view, and has a floor', async () => {
    const { readingCardSize } = await import('./content');
    expect(readingCardSize({ width: 1600, height: 1200 })).toEqual({ w: 700, h: 860 });
    expect(readingCardSize({ width: 520, height: 467 })).toEqual({ w: 456, h: 355 });
    expect(readingCardSize({ width: 200, height: 150 })).toEqual({ w: 360, h: 320 });
  });

  it('a course card opened under the floating conversation fits the part still showing', async () => {
    const { readingCardSize, uncoveredSize } = await import('./content');
    const view = { width: 1100, height: 900 };
    expect(uncoveredSize(view, 340)).toEqual({ width: 760, height: 900 });
    expect(readingCardSize(uncoveredSize(view, 340), 32, { w: 1180, h: 860 }).w).toBe(696);
    // Too little left: the whole view, rather than a card too narrow to use.
    expect(uncoveredSize({ width: 700, height: 900 }, 340)).toEqual({ width: 700, height: 900 });
    expect(uncoveredSize(view, 0)).toEqual(view);
  });
});

describe('openSpot: where a new card goes without covering others', () => {
  const size = { w: 100, h: 50 };
  const overlaps = (p: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }) =>
    p.x < b.x + b.w && b.x < p.x + size.w && p.y < b.y + b.h && b.y < p.y + size.h;

  it('keeps the preferred spot when it is clear', () => {
    expect(openSpot([{ x: 500, y: 500, w: 100, h: 100 }], size, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  });

  it('moves to the nearest clear spot, keeping a gap, when the preferred one is taken', () => {
    const taken = [{ x: -50, y: -50, w: 300, h: 200 }];
    const spot = openSpot(taken, size, { x: 0, y: 0 }, 24);
    expect(overlaps(spot, { x: -74, y: -74, w: 348, h: 248 })).toBe(false);
    // Nearest: just above or below or beside, not far away.
    expect(Math.hypot(spot.x, spot.y)).toBeLessThan(300);
  });

  it('goes beside everything when the board round the spot is full', () => {
    const taken = [{ x: -10000, y: -10000, w: 20000, h: 20000 }];
    expect(openSpot(taken, size, { x: 0, y: 0 }, 24)).toEqual({ x: 10024, y: -10000 });
  });
});
