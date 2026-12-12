/**
 * W3: where the others are pointing on a shared board, each with their
 * name. A pointer that has not moved for a while fades away. Drawn over
 * the board and never in the way of it.
 */

import React from 'react';
import type { BoardPointers } from './content';
import { boardToScreen } from './viewport';
import type { BoardViewport } from '../../domain/board';

/** Not moved for this long: no longer shown. */
export const POINTER_SHOWN_MS = 10_000;
const HUES = 6;

function hueOf(userId: string): number {
  let h = 0;
  for (let i = 0; i < userId.length; i += 1) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
  return h % HUES;
}

export function OthersPointers(props: { readonly pointers: BoardPointers; readonly boardId: string; readonly viewport: BoardViewport }): React.ReactElement | null {
  const all = React.useSyncExternalStore(props.pointers.subscribe, props.pointers.get, props.pointers.get);
  // Look again now and then, so a still pointer fades.
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (all.length === 0) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 2000);
    return () => window.clearInterval(timer);
  }, [all.length]);
  const shown = all.filter((p) => p.boardId === props.boardId && Math.max(now, Date.now()) - p.at < POINTER_SHOWN_MS);
  if (shown.length === 0) return null;
  return (
    <div className="board-pointers" aria-hidden data-testid="board-pointers">
      {shown.map((p) => {
        const at = boardToScreen(props.viewport, { x: p.x, y: p.y });
        return (
          <div key={p.userId} className={`board-pointer is-hue-${hueOf(p.userId)}`} style={{ transform: `translate(${at.x}px, ${at.y}px)` }} data-testid="board-pointer">
            <svg width="14" height="18" viewBox="0 0 14 18" aria-hidden>
              <path d="M1 1L1 15L4.8 11.6L7.4 17L9.8 15.9L7.3 10.6L12.5 10.4Z" />
            </svg>
            {p.displayName && <span className="board-pointer__name">{p.displayName}</span>}
          </div>
        );
      })}
    </div>
  );
}
