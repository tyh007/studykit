/**
 * What can be done with what is selected on the board, where it can be
 * seen (docs/discoverability_plan_cn.md P1): a small bar above the
 * selection, and the same list in a right-click menu. Every action also
 * has its key; the bar shows it in the tooltip, the menu beside the name.
 */

import React from 'react';
import { Icon, type IconName } from '../../components/ui/Icons';

export interface BoardActionChoice {
  readonly id: string;
  readonly label: string;
  readonly current?: boolean;
  readonly run: () => void;
}

export interface BoardAction {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly shortcut?: string;
  readonly danger?: boolean;
  /** A choice of several (e.g. the card's mark): shown as a short list. */
  readonly choices?: readonly BoardActionChoice[];
  readonly run?: () => void;
}

const withKey = (a: BoardAction): string => (a.shortcut ? `${a.label} (${a.shortcut})` : a.label);

/** The bar above the selection. `at` is the middle of the selection's top edge, in the board's own pixels. */
export function SelectionBar(props: {
  readonly actions: readonly BoardAction[];
  readonly at: { readonly x: number; readonly y: number };
  readonly label: string;
  readonly onDone: () => void;
}): React.ReactElement | null {
  const [open, setOpen] = React.useState<string | null>(null);
  if (props.actions.length === 0) return null;
  const chosen = props.actions.find((a) => a.id === open);
  return (
    <div
      className="board-selection-bar"
      role="toolbar"
      aria-label={props.label}
      style={{ left: props.at.x, top: props.at.y }}
      data-board-ui=""
      data-testid="board-selection-bar"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          if (open) setOpen(null);
          else props.onDone();
        }
      }}
    >
      {props.actions.map((a) => (
        <button
          key={a.id}
          type="button"
          className={`board-selection-bar__button${a.danger ? ' is-danger' : ''}${open === a.id ? ' is-open' : ''}`}
          title={withKey(a)}
          aria-label={a.label}
          {...(a.choices ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': open === a.id } : {})}
          onClick={() => {
            if (a.choices) return setOpen((v) => (v === a.id ? null : a.id));
            a.run?.();
            props.onDone();
          }}
          data-testid={`board-action-${a.id}`}
        >
          <Icon name={a.icon} size="sm" />
        </button>
      ))}
      {chosen?.choices && (
        <div className="board-selection-bar__choices" role="menu" aria-label={chosen.label}>
          {chosen.choices.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitemradio"
              aria-checked={c.current === true}
              onClick={() => {
                c.run();
                setOpen(null);
                props.onDone();
              }}
              data-testid={`board-action-${chosen.id}-${c.id}`}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The right-click menu: the same actions with their names and keys. `at` is in the board's own pixels. */
export function BoardContextMenu(props: {
  readonly actions: readonly BoardAction[];
  /** Where it opens (board pixels); or, from a toolbar button, above the button's end. */
  readonly at?: { readonly x: number; readonly y: number };
  readonly placement?: 'above-end';
  readonly label: string;
  readonly onClose: () => void;
}): React.ReactElement | null {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const { onClose } = props;
  React.useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    // Opened from a button, the button is part of it: pressing it again toggles, not closes and reopens.
    const within = props.placement ? ref.current?.parentElement : ref.current;
    const outside = (e: MouseEvent): void => {
      if (!within?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [onClose, props.placement]);
  if (props.actions.length === 0) return null;
  const run = (fn: (() => void) | undefined): void => {
    onClose();
    fn?.();
  };
  return (
    <div
      ref={ref}
      className={`board-context-menu${props.placement ? ` board-context-menu--${props.placement}` : ''}`}
      role="menu"
      aria-label={props.label}
      style={props.at ? { left: props.at.x, top: props.at.y } : undefined}
      data-board-ui=""
      data-testid="board-context-menu"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') return onClose();
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }}
    >
      {props.actions.map((a) =>
        a.choices ? (
          <div key={a.id} className="board-context-menu__group" role="group" aria-label={a.label}>
            <span className="board-context-menu__heading">
              <Icon name={a.icon} size="sm" />
              {a.label}
            </span>
            {a.choices.map((c) => (
              <button
                key={c.id}
                type="button"
                role="menuitemradio"
                aria-checked={c.current === true}
                className="board-context-menu__choice"
                onClick={() => run(c.run)}
                data-testid={`board-menu-${a.id}-${c.id}`}
              >
                <span className="board-context-menu__check" aria-hidden>
                  {c.current ? <Icon name="check" size="sm" /> : null}
                </span>
                {c.label}
              </button>
            ))}
          </div>
        ) : (
          <button
            key={a.id}
            type="button"
            role="menuitem"
            className={a.danger ? 'is-danger' : undefined}
            onClick={() => run(a.run)}
            data-testid={`board-menu-${a.id}`}
          >
            <Icon name={a.icon} size="sm" />
            <span className="board-context-menu__label">{a.label}</span>
            {a.shortcut && <kbd className="board-context-menu__key">{a.shortcut}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}
