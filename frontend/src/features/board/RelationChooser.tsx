/**
 * "What does this excerpt do for the point?" — shown where a line
 * between an excerpt and a point is drawn, or on a selected relation
 * line to change or remove it (plan §6: a line between them needs a
 * relation; position alone never means anything).
 *
 * Keys: 1 / 2 / 3 pick, Esc cancels, Tab moves between the buttons.
 */

import React from 'react';
import { useT, type MessageKey } from '../../shared/i18n';
import { BOARD_RELATION_KINDS, type BoardRelationKind } from './content';
import { RELATION_KEYS } from './relations';

export const RELATION_LABEL: Record<BoardRelationKind, MessageKey> = {
  supports: 'board.relation.supports',
  contradicts: 'board.relation.contradicts',
  qualifies: 'board.relation.qualifies',
};

export interface RelationChooserProps {
  /** Where to show it, in pixels within the board. */
  readonly x: number;
  readonly y: number;
  /** Open above (x, y) rather than below, to stay in view. */
  readonly above?: boolean;
  /** The relation the line has now; absent for a new line. */
  readonly current?: BoardRelationKind;
  readonly busy?: boolean;
  readonly onPick: (relation: BoardRelationKind) => void;
  readonly onCancel: () => void;
  /** Offered for an existing relation. */
  readonly onRemove?: () => void;
  /** The question, when it is not about a point yet. */
  readonly question?: string;
  /** A line under the question, e.g. that the card will become a point. */
  readonly note?: string;
}

export function RelationChooser(props: RelationChooserProps): React.ReactElement {
  const t = useT();
  const ref = React.useRef<HTMLDivElement>(null);
  const headingId = React.useId();
  React.useEffect(() => {
    const first = ref.current?.querySelector<HTMLButtonElement>(props.current ? '[aria-pressed="true"]' : 'button');
    first?.focus({ preventScroll: true });
    // Only when it appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={ref}
      className={`board-relation${props.above ? ' board-relation--above' : ''}`}
      role="dialog"
      aria-labelledby={headingId}
      data-board-ui=""
      data-testid="board-relation-chooser"
      style={{ left: props.x, top: props.y }}
      onKeyDown={(e) => {
        e.stopPropagation();
        const picked = RELATION_KEYS[e.key];
        if (picked && !props.busy) {
          e.preventDefault();
          props.onPick(picked);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          props.onCancel();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <p id={headingId} className="board-relation__title">
        {props.question ?? t(props.current ? 'board.relation.change' : 'board.relation.ask')}
      </p>
      {props.note && (
        <p className="board-relation__note" data-testid="board-relation-note">
          {props.note}
        </p>
      )}
      <div className="board-relation__options">
        {BOARD_RELATION_KINDS.map((kind, i) => (
          <button
            key={kind}
            type="button"
            className={`board-relation__option board-relation__option--${kind}`}
            aria-pressed={props.current === kind}
            aria-keyshortcuts={String(i + 1)}
            disabled={props.busy}
            onClick={() => props.onPick(kind)}
            data-testid={`board-relation-${kind}`}
          >
            <kbd aria-hidden>{i + 1}</kbd>
            {t(RELATION_LABEL[kind])}
          </button>
        ))}
      </div>
      <div className="board-relation__footer">
        {props.onRemove && (
          <button type="button" className="board-relation__remove" disabled={props.busy} onClick={props.onRemove} data-testid="board-relation-remove">
            {t('board.relation.remove')}
          </button>
        )}
        <button type="button" className="board-relation__cancel" onClick={props.onCancel} data-testid="board-relation-cancel">
          {t(props.current ? 'board.relation.close' : 'board.relation.cancel')}
        </button>
      </div>
    </div>
  );
}

/** How long "Linked … · Undo" stays, not counting time with the pointer or focus on it. */
export const NOTICE_MS = 10_000;

/** "Linked as support · Undo", after a relation is made or removed. */
export function RelationNotice(props: { text: string; onUndo?: () => void; onDismiss: () => void }): React.ReactElement {
  const t = useT();
  const { onDismiss } = props;
  const [held, setHeld] = React.useState(false);
  React.useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(onDismiss, NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [onDismiss, props.text, held]);
  return (
    <div
      className="board-notice"
      role="status"
      data-board-ui=""
      data-testid="board-relation-notice"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span>{props.text}</span>
      {props.onUndo && (
        <button type="button" className="board-notice__undo" onClick={props.onUndo} data-testid="board-relation-undo">
          {t('board.relation.undo')}
        </button>
      )}
    </div>
  );
}
