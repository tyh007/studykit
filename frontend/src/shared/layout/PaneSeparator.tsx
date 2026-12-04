/**
 * The bar between two panes (plan §3.5). Drag to resize; drag far enough
 * to collapse, and back out to open; double-click to reset. From the
 * keyboard it is a focusable separator: ←/→ resize, Home/End go to the
 * narrowest and widest, Enter collapses or opens.
 *
 * Controlled: the owner keeps the layout (in `usePaneLayout`, or its own
 * state) and gets every change; `commit` is false while a drag is still
 * moving, so storage is written once at the end.
 */

import React from 'react';
import { useT } from '../i18n';
import { defaultLayout, dragLayout, KEY_STEP, KEY_STEP_FAR, nudgeLayout, toggleLayout, type PaneLayout, type PaneSpec } from './pane';
import './pane.css';

export interface PaneSeparatorProps {
  readonly spec: PaneSpec;
  readonly layout: PaneLayout;
  readonly onLayout: (next: PaneLayout, commit: boolean) => void;
  /** Which side of the bar the pane is on: dragging towards it makes it narrower. */
  readonly paneSide: 'left' | 'right';
  /** The pane's name, e.g. "Sources". */
  readonly name: string;
  /** Id of the pane element, when it is in the page. */
  readonly controls?: string;
  readonly className?: string;
  /** Placement, for a bar laid over an edge. */
  readonly style?: React.CSSProperties;
  readonly testId?: string;
}

export function PaneSeparator(props: PaneSeparatorProps): React.ReactElement {
  const t = useT();
  const { spec, layout, onLayout, paneSide } = props;
  const [dragging, setDragging] = React.useState(false);
  const drag = React.useRef<{ pointerId: number; startX: number; startWidth: number; origin: PaneLayout; last: PaneLayout } | null>(null);
  const sign = paneSide === 'left' ? 1 : -1;

  // Taken away mid-drag (its pane closed or moved): keep where the drag got to.
  const onLayoutRef = React.useRef(onLayout);
  onLayoutRef.current = onLayout;
  React.useEffect(() => () => {
    const d = drag.current;
    if (d) onLayoutRef.current(d.last, true);
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Dragging still works while the pointer stays over the bar.
    }
    drag.current = { pointerId: e.pointerId, startX: e.clientX, startWidth: layout.collapsed ? 0 : layout.width, origin: layout, last: layout };
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    let next = dragLayout(spec, d.last, d.startWidth + sign * (e.clientX - d.startX));
    // Collapsed by this drag: reopening returns to the width it had before the drag.
    if (next.collapsed && !d.last.collapsed) next = { width: d.origin.width, collapsed: true };
    if (next === d.last) return;
    d.last = next;
    onLayout(next, false);
  };
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    onLayout(d.last, true);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? KEY_STEP_FAR : KEY_STEP;
    let next: PaneLayout | null = null;
    switch (e.key) {
      case 'ArrowLeft':
        next = nudgeLayout(spec, layout, -sign * step);
        break;
      case 'ArrowRight':
        next = nudgeLayout(spec, layout, sign * step);
        break;
      case 'Home':
        next = { width: spec.min, collapsed: false };
        break;
      case 'End':
        next = { width: spec.max, collapsed: false };
        break;
      case 'Enter':
      case ' ':
        next = toggleLayout(spec, layout);
        break;
      default:
        return;
    }
    e.preventDefault();
    if (next !== layout) onLayout(next, true);
  };

  return (
    <div
      className={`pane-separator pane-separator--pane-${paneSide}${layout.collapsed ? ' is-collapsed' : ''}${dragging ? ' is-dragging' : ''}${props.className ? ` ${props.className}` : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('pane.resize', { name: props.name })}
      aria-valuenow={layout.collapsed ? 0 : layout.width}
      aria-valuemin={spec.collapsible ? 0 : spec.min}
      aria-valuemax={spec.max}
      {...(layout.collapsed ? { 'aria-valuetext': t('pane.collapsed', { name: props.name }) } : {})}
      {...(props.controls ? { 'aria-controls': props.controls } : {})}
      title={t(spec.collapsible ? 'pane.hint' : 'pane.hintFixed')}
      tabIndex={0}
      style={props.style}
      data-testid={props.testId}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onLayout(defaultLayout(spec), true)}
      onKeyDown={onKeyDown}
    />
  );
}
