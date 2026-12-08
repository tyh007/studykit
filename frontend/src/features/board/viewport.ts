/**
 * Board viewport geometry (plan §7.5): the board is drawn by one CSS
 * transform, so every conversion between the screen and the board is
 * here, in plain functions.
 *
 * A viewport `{ x, y, zoom }` means: the board point (x, y) sits at the
 * top-left corner of the visible area, and one board unit is `zoom`
 * screen pixels. So
 *
 *   screen = (board - viewport) * zoom
 *   board  = screen / zoom + viewport
 */

import type { Bounds, BoardViewport } from '../../domain/board';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Interface limits; storage accepts a little more (0.05–8). */
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
/** One zoom step (buttons, keyboard): each press multiplies or divides by this. */
export const ZOOM_STEP = 1.2;

export const DEFAULT_VIEWPORT: BoardViewport = { x: 0, y: 0, zoom: 1 };

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function screenToBoard(viewport: BoardViewport, screen: Point): Point {
  return { x: screen.x / viewport.zoom + viewport.x, y: screen.y / viewport.zoom + viewport.y };
}

export function boardToScreen(viewport: BoardViewport, board: Point): Point {
  return { x: (board.x - viewport.x) * viewport.zoom, y: (board.y - viewport.y) * viewport.zoom };
}

/** Move the view by a screen distance (dragging the background, scrolling). */
export function panBy(viewport: BoardViewport, dx: number, dy: number): BoardViewport {
  return { ...viewport, x: viewport.x - dx / viewport.zoom, y: viewport.y - dy / viewport.zoom };
}

/** Change zoom so the board point under `screen` stays under it. */
export function zoomAt(viewport: BoardViewport, screen: Point, zoom: number): BoardViewport {
  const next = clampZoom(zoom);
  const anchor = screenToBoard(viewport, screen);
  return { x: anchor.x - screen.x / next, y: anchor.y - screen.y / next, zoom: next };
}

/** The part of the board currently on screen. */
export function visibleBounds(viewport: BoardViewport, size: Size): Bounds {
  return { x: viewport.x, y: viewport.y, w: size.width / viewport.zoom, h: size.height / viewport.zoom };
}

/** A view that shows all of `bounds` with `padding` screen pixels round it, no closer than 100%. */
export function fitBounds(bounds: Bounds, size: Size, padding = 48): BoardViewport {
  const availableW = Math.max(1, size.width - padding * 2);
  const availableH = Math.max(1, size.height - padding * 2);
  const zoom = clampZoom(Math.min(1, availableW / bounds.w, availableH / bounds.h));
  return {
    x: bounds.x + bounds.w / 2 - size.width / 2 / zoom,
    y: bounds.y + bounds.h / 2 - size.height / 2 / zoom,
    zoom,
  };
}

/** The smallest view change that brings `bounds` fully on screen; unchanged if it already is. */
export function revealBounds(viewport: BoardViewport, size: Size, bounds: Bounds, margin = 32): BoardViewport {
  const view = visibleBounds(viewport, size);
  const m = margin / viewport.zoom;
  let { x, y } = viewport;
  if (bounds.w + 2 * m > view.w) x = bounds.x + bounds.w / 2 - view.w / 2;
  else if (bounds.x - m < view.x) x = bounds.x - m;
  else if (bounds.x + bounds.w + m > view.x + view.w) x = bounds.x + bounds.w + m - view.w;
  if (bounds.h + 2 * m > view.h) y = bounds.y + bounds.h / 2 - view.h / 2;
  else if (bounds.y - m < view.y) y = bounds.y - m;
  else if (bounds.y + bounds.h + m > view.y + view.h) y = bounds.y + bounds.h + m - view.h;
  return x === viewport.x && y === viewport.y ? viewport : { ...viewport, x, y };
}

/**
 * {@link revealBounds} for a view whose left `inset` pixels are covered
 * (by a panel over the board): the bounds end up in the part still seen.
 */
export function revealBoundsBeside(viewport: BoardViewport, size: Size, bounds: Bounds, inset: number, margin = 32): BoardViewport {
  if (inset <= 0) return revealBounds(viewport, size, bounds, margin);
  const shift = inset / viewport.zoom;
  const moved = revealBounds({ ...viewport, x: viewport.x + shift }, { ...size, width: size.width - inset }, bounds, margin);
  const x = moved.x - shift;
  return x === viewport.x && moved.y === viewport.y ? viewport : { ...moved, x };
}

/** The rectangle between two corners, whichever way it was dragged. */
export function rectFromPoints(a: Point, b: Point): Bounds {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function intersects(a: Bounds, b: Bounds): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

export function grow(bounds: Bounds, by: number): Bounds {
  return { x: bounds.x - by, y: bounds.y - by, w: bounds.w + 2 * by, h: bounds.h + 2 * by };
}

/**
 * Where to put a new card of `size` so it covers nothing already on the
 * board: the free spot nearest `preferred` (its top-left corner), keeping
 * `gap` clear round other things. Searches a grid of `step` out to
 * `rings` steps; past that, beside everything.
 */
export function openSpot(taken: readonly Bounds[], size: { readonly w: number; readonly h: number }, preferred: Point, gap = 24, step = 40, rings = 30): Point {
  const blocked = taken.map((b) => grow(b, gap));
  const free = (x: number, y: number) => {
    const r = { x, y, w: size.w, h: size.h };
    return !blocked.some((b) => r.x < b.x + b.w && b.x < r.x + r.w && r.y < b.y + b.h && b.y < r.y + r.h);
  };
  if (free(preferred.x, preferred.y)) return preferred;
  const offsets: Array<readonly [number, number]> = [];
  for (let i = -rings; i <= rings; i++) for (let j = -rings; j <= rings; j++) if (i || j) offsets.push([i * step, j * step]);
  offsets.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
  for (const [dx, dy] of offsets) if (free(preferred.x + dx, preferred.y + dy)) return { x: preferred.x + dx, y: preferred.y + dy };
  const all = unionBounds(taken);
  return all ? { x: all.x + all.w + gap, y: all.y } : preferred;
}

/** Bounds round a set of rectangles; null for none. */
export function unionBounds(rects: Iterable<Bounds>): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  return minX === Infinity ? null : { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function center(bounds: Bounds): Point {
  return { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
}

/**
 * Where the line from the centre of `bounds` towards `toward` leaves the
 * rectangle; used so lines meet card edges instead of disappearing under
 * the cards.
 */
export function edgePoint(bounds: Bounds, toward: Point): Point {
  const c = center(bounds);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const sx = dx === 0 ? Infinity : bounds.w / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : bounds.h / 2 / Math.abs(dy);
  const s = Math.min(sx, sy, 1);
  return { x: c.x + dx * s, y: c.y + dy * s };
}
