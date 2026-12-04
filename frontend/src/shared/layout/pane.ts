/**
 * Resizable panes (plan §3.5): the rules, without any UI.
 *
 * A pane has a width between `min` and `max`. Dragging its separator far
 * enough below `min` collapses it (when it may collapse); dragging back
 * out, or pressing Enter on the separator, opens it again at the width
 * it had. Double-click resets it. Width and collapsed state are kept per
 * device (local storage), so a refresh or reopen returns to them.
 */

import React from 'react';

export interface PaneSpec {
  /** Storage name, e.g. "board.drawer". */
  readonly id: string;
  readonly defaultWidth: number;
  readonly min: number;
  readonly max: number;
  readonly collapsible: boolean;
  /** With nothing saved, start collapsed when the window is at most this wide. */
  readonly collapsedAtOrBelow?: number;
}

export interface PaneLayout {
  readonly width: number;
  readonly collapsed: boolean;
}

/** How far below `min` a drag must go before the pane collapses (px). */
export const COLLAPSE_SLACK = 48;
/** Arrow keys on a separator; with Shift, the far step. */
export const KEY_STEP = 16;
export const KEY_STEP_FAR = 64;

export function clampWidth(spec: PaneSpec, width: number): number {
  return Math.round(Math.min(spec.max, Math.max(spec.min, width)));
}

export function defaultLayout(spec: PaneSpec, windowWidth?: number): PaneLayout {
  const narrow = spec.collapsedAtOrBelow !== undefined && windowWidth !== undefined && windowWidth <= spec.collapsedAtOrBelow;
  return { width: spec.defaultWidth, collapsed: spec.collapsible && narrow };
}

/**
 * The layout while dragging to `raw` px. Collapsing keeps the last open
 * width, so opening again returns to it.
 */
export function dragLayout(spec: PaneSpec, current: PaneLayout, raw: number): PaneLayout {
  if (spec.collapsible && raw < spec.min - COLLAPSE_SLACK) {
    return current.collapsed ? current : { width: current.width, collapsed: true };
  }
  const width = clampWidth(spec, raw);
  return !current.collapsed && current.width === width ? current : { width, collapsed: false };
}

/** Arrow keys: resize by `delta`, opening a collapsed pane. Never collapses (Enter does). */
export function nudgeLayout(spec: PaneSpec, current: PaneLayout, delta: number): PaneLayout {
  if (current.collapsed) return delta > 0 ? { width: current.width, collapsed: false } : current;
  const width = clampWidth(spec, current.width + delta);
  return width === current.width ? current : { width, collapsed: false };
}

export function toggleLayout(spec: PaneSpec, current: PaneLayout): PaneLayout {
  if (!spec.collapsible) return current;
  return { width: clampWidth(spec, current.width), collapsed: !current.collapsed };
}

// ---- Per-device storage -------------------------------------------------

const PREFIX = 'studykit.pane.';

export function readLayout(spec: PaneSpec, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): PaneLayout | null {
  try {
    const raw = storage?.getItem(PREFIX + spec.id);
    if (!raw) return null;
    const value = JSON.parse(raw) as { w?: unknown; c?: unknown };
    if (typeof value.w !== 'number' || !Number.isFinite(value.w)) return null;
    return { width: clampWidth(spec, value.w), collapsed: spec.collapsible && value.c === true };
  } catch {
    return null;
  }
}

export function writeLayout(spec: PaneSpec, layout: PaneLayout, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(PREFIX + spec.id, JSON.stringify({ w: layout.width, c: layout.collapsed }));
  } catch {
    // Not remembered on this device; the pane still works.
  }
}

/**
 * A pane's layout as React state, saved per device when a change is
 * final (`commit`), not on every pointer move. `initial` decides the
 * layout when nothing is saved yet.
 */
export function usePaneLayout(
  spec: PaneSpec,
  initial?: () => PaneLayout | null,
): readonly [PaneLayout, (next: PaneLayout, commit?: boolean) => void] {
  const [layout, setLayout] = React.useState<PaneLayout>(
    () => readLayout(spec) ?? initial?.() ?? defaultLayout(spec, typeof window === 'undefined' ? undefined : window.innerWidth),
  );
  const specRef = React.useRef(spec);
  specRef.current = spec;
  const update = React.useCallback((next: PaneLayout, commit = true) => {
    setLayout(next);
    if (commit) writeLayout(specRef.current, next);
  }, []);
  return [layout, update] as const;
}
