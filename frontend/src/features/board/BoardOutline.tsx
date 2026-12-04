/**
 * The outline lens (plan §3.4): the argument as an indented list.
 * Points in argument order, each with what supports it, why it holds,
 * what is against it and its limits; then whatever else is on the board.
 * The board's layout never changes this order; moving a point here does.
 *
 * It is the board's keyboard and screen-reader view, so it is a tree
 * (WAI-ARIA tree pattern) with one tab stop:
 *   ↑ ↓ Home End     move between rows
 *   → ←              open / close a point, or go to its first part / back to it
 *   Enter            show it on the board (or open the argument to fill a gap)
 *   Alt + ↑ / ↓      move a point earlier / later in the argument
 * Every row's buttons repeat these for the mouse.
 */

import React from 'react';
import { useT, type Translate } from '../../shared/i18n';
import { Icon, type IconName } from '../../components/ui/Icons';
import { authorLine } from './ObjectCardBody';
import type { BoardArgumentCite, BoardArgumentPoint, BoardArgumentSlot, BoardSource } from './content';

/** A card on the board that is not part of the argument. */
export interface OutlineOther {
  readonly itemId: string;
  readonly icon: IconName;
  readonly label: string;
  readonly detail?: string;
}

export interface BoardOutlineProps {
  readonly loaded: boolean;
  readonly argument: readonly BoardArgumentPoint[];
  readonly others: readonly OutlineOther[];
  readonly sourcesById: ReadonlyMap<string, BoardSource>;
  readonly isPointOnBoard: (pointId: string) => boolean;
  /** Take focus when shown (the user switched to it), not when the board opens in it. */
  readonly autoFocus: boolean;
  readonly onShowPoint: (pointId: string) => void;
  readonly onShowExcerpt: (excerptId: string) => void;
  readonly onReadCite: (workId: string, page?: number) => void;
  readonly onShowItem: (itemId: string) => void;
  readonly onMovePoint?: (pointId: string, offset: -1 | 1) => Promise<void>;
  readonly onOpenArgument?: (pointId?: string) => void;
}

type Row =
  | { readonly kind: 'point'; readonly key: string; readonly level: 1; readonly point: BoardArgumentPoint; readonly index: number }
  | {
      readonly kind: 'part';
      readonly key: string;
      readonly level: 2;
      readonly parent: string;
      readonly point: BoardArgumentPoint;
      readonly slot: BoardArgumentSlot;
      readonly cite?: BoardArgumentCite;
    }
  | { readonly kind: 'others'; readonly key: string; readonly level: 1 }
  | { readonly kind: 'other'; readonly key: string; readonly level: 2; readonly parent: string; readonly other: OutlineOther };

const OTHERS_KEY = 'others';
/** Keep the focused row above the board's toolbar. */
const OUTLINE_BOTTOM_CLEARANCE = 72;
const SLOTS: readonly BoardArgumentSlot[] = ['evidence', 'reasoning', 'counter', 'limits'];
const SLOT_LABEL = {
  evidence: 'board.outline.slot.evidence',
  reasoning: 'board.outline.slot.reasoning',
  counter: 'board.outline.slot.counter',
  limits: 'board.outline.slot.limits',
} as const;

function partRows(point: BoardArgumentPoint): Row[] {
  const parent = `p:${point.id}`;
  const rows: Row[] = [];
  for (const slot of SLOTS) {
    const cites = slot === 'evidence' ? point.evidence : slot === 'counter' ? point.counter : slot === 'limits' ? point.limits : [];
    if (cites.length === 0) rows.push({ kind: 'part', key: `${parent}:${slot}`, level: 2, parent, point, slot });
    for (const cite of cites) rows.push({ kind: 'part', key: `${parent}:${slot}:${cite.id}`, level: 2, parent, point, slot, cite });
  }
  return rows;
}

function citeDetail(t: Translate, cite: BoardArgumentCite, source: BoardSource | undefined): string {
  const who = source ? authorLine(t, source) || source.title : '';
  if (cite.page === undefined) return who;
  return who ? t('board.excerpt.citation', { source: who, page: cite.page }) : t('board.page', { page: cite.page });
}

export function BoardOutline(props: BoardOutlineProps): React.ReactElement {
  const t = useT();
  const { argument, others } = props;
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(() => new Set());
  const [activeKey, setActiveKey] = React.useState<string | null>(null);
  const [announcement, setAnnouncement] = React.useState('');
  const treeRef = React.useRef<HTMLUListElement>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const focusWanted = React.useRef(props.autoFocus);

  const rows = React.useMemo(() => {
    const out: Row[] = [];
    argument.forEach((point, index) => {
      const key = `p:${point.id}`;
      out.push({ kind: 'point', key, level: 1, point, index });
      if (!closed.has(key)) out.push(...partRows(point));
    });
    if (others.length > 0) {
      out.push({ kind: 'others', key: OTHERS_KEY, level: 1 });
      if (!closed.has(OTHERS_KEY)) for (const other of others) out.push({ kind: 'other', key: `o:${other.itemId}`, level: 2, parent: OTHERS_KEY, other });
    }
    return out;
  }, [argument, others, closed]);

  // The active row, or the first one if it went away (a point deleted, a card removed).
  const active = rows.find((r) => r.key === activeKey) ?? rows[0] ?? null;

  // Move focus with the active row, but only while the outline has it (never steal focus).
  React.useEffect(() => {
    if (!active) return;
    const tree = treeRef.current;
    if (!tree) return;
    const inside = tree.contains(document.activeElement);
    if (!inside && !focusWanted.current) return;
    focusWanted.current = false;
    const row = tree.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(active.key)}"]`);
    if (!row) return;
    // Scroll only the outline itself: letting the browser do it can also slide the app's own layout sideways.
    row.focus({ preventScroll: true });
    const scroller = scrollRef.current;
    if (!scroller) return;
    const r = row.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    const margin = 24;
    if (r.top < box.top + margin) scroller.scrollTop -= box.top + margin - r.top;
    else if (r.bottom > box.bottom - OUTLINE_BOTTOM_CLEARANCE) scroller.scrollTop += r.bottom - (box.bottom - OUTLINE_BOTTOM_CLEARANCE);
  }, [active, rows]);

  const toggle = (key: string, open?: boolean) => {
    setClosed((prev) => {
      const isOpen = !prev.has(key);
      if (open === isOpen) return prev;
      const next = new Set(prev);
      if (isOpen) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const move = async (point: BoardArgumentPoint, index: number, offset: -1 | 1) => {
    if (!props.onMovePoint) return;
    const to = index + offset;
    if (to < 0 || to >= argument.length) return;
    setActiveKey(`p:${point.id}`);
    focusWanted.current = true;
    await props.onMovePoint(point.id, offset);
    setAnnouncement(t('board.outline.moved', { position: to + 1, count: argument.length }));
  };

  const activate = (row: Row) => {
    switch (row.kind) {
      case 'point':
        return props.onShowPoint(row.point.id);
      case 'part':
        if (row.cite) return props.onShowExcerpt(row.cite.excerptId);
        return props.onOpenArgument?.(row.point.id);
      case 'other':
        return props.onShowItem(row.other.itemId);
      case 'others':
        return toggle(row.key);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if (!active) return;
    const at = rows.indexOf(active);
    const go = (i: number) => {
      const row = rows[Math.max(0, Math.min(rows.length - 1, i))];
      if (row) setActiveKey(row.key);
    };
    const expandable = active.kind === 'point' || active.kind === 'others';
    const isOpen = expandable && !closed.has(active.key);
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      if (active.kind === 'point') void move(active.point, active.index, e.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        return go(at + 1);
      case 'ArrowUp':
        e.preventDefault();
        return go(at - 1);
      case 'Home':
        e.preventDefault();
        return go(0);
      case 'End':
        e.preventDefault();
        return go(rows.length - 1);
      case 'ArrowRight':
        e.preventDefault();
        if (expandable && !isOpen) return toggle(active.key, true);
        if (expandable) return go(at + 1);
        return;
      case 'ArrowLeft': {
        e.preventDefault();
        if (expandable && isOpen) return toggle(active.key, false);
        if (active.kind === 'part' || active.kind === 'other') setActiveKey(active.parent);
        return;
      }
      case 'Enter':
        e.preventDefault();
        return activate(active);
    }
  };

  if (!props.loaded) {
    return (
      <div className="board-outline">
        <p className="board-outline__status" role="status">
          {t('board.outline.loading')}
        </p>
      </div>
    );
  }

  const pointCount = argument.length;
  return (
    <div ref={scrollRef} className="board-outline" data-testid="board-outline">
      <div className="board-outline__inner">
        {pointCount === 0 && (
          <div className="board-outline__empty">
            <p>{t('board.outline.empty')}</p>
            {props.onOpenArgument && (
              <button type="button" className="board-outline__action" onClick={() => props.onOpenArgument?.()}>
                <Icon name="point" size="sm" />
                <span>{t('board.outline.startArgument')}</span>
              </button>
            )}
          </div>
        )}
        {rows.length > 0 && (
          <ul
            ref={treeRef}
            className="board-outline__tree"
            role="tree"
            aria-label={t('board.outline.label')}
            aria-describedby="board-outline-help"
            onKeyDown={onKeyDown}
          >
            {rows.map((row) => (
              <OutlineRow
                key={row.key}
                row={row}
                active={row === active}
                open={!closed.has(row.key)}
                pointCount={pointCount}
                sourcesById={props.sourcesById}
                onBoard={row.kind === 'point' ? props.isPointOnBoard(row.point.id) : true}
                canMove={Boolean(props.onMovePoint)}
                canFill={Boolean(props.onOpenArgument)}
                onFocusRow={() => setActiveKey(row.key)}
                onToggle={() => toggle(row.key)}
                onActivate={() => activate(row)}
                onMove={(offset) => row.kind === 'point' && void move(row.point, row.index, offset)}
                onRead={(cite) => props.onReadCite(cite.workId, cite.page)}
              />
            ))}
          </ul>
        )}
        <p id="board-outline-help" className="sk-visually-hidden">
          {t('board.outline.help')}
        </p>
        <p className="sk-visually-hidden" role="status" aria-live="polite">
          {announcement}
        </p>
      </div>
    </div>
  );
}

interface OutlineRowProps {
  readonly row: Row;
  readonly active: boolean;
  readonly open: boolean;
  readonly pointCount: number;
  readonly sourcesById: ReadonlyMap<string, BoardSource>;
  readonly onBoard: boolean;
  readonly canMove: boolean;
  readonly canFill: boolean;
  readonly onFocusRow: () => void;
  readonly onToggle: () => void;
  readonly onActivate: () => void;
  readonly onMove: (offset: -1 | 1) => void;
  readonly onRead: (cite: BoardArgumentCite) => void;
}

function OutlineRow({ row, active, open, pointCount, sourcesById, onBoard, canMove, canFill, onFocusRow, onToggle, onActivate, onMove, onRead }: OutlineRowProps): React.ReactElement {
  const t = useT();
  const common = {
    role: 'treeitem',
    'aria-level': row.level,
    tabIndex: active ? 0 : -1,
    'data-row-key': row.key,
    'data-testid': `board-outline-${row.kind}`,
    onFocus: onFocusRow,
  } as const;
  // Buttons inside a row are for the mouse; the keyboard has the same actions on the row.
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  if (row.kind === 'point') {
    const { point, index } = row;
    const missing = point.gaps.length;
    return (
      <li
        {...common}
        aria-expanded={open}
        className={`board-outline__row board-outline__row--point${active ? ' is-active' : ''}`}
        onClick={onFocusRow}
        onDoubleClick={onActivate}
      >
        <button type="button" tabIndex={-1} className="board-outline__twisty" onClick={(e) => (stop(e), onToggle())} aria-hidden>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size="sm" />
        </button>
        <span className="board-outline__number">{t('board.outline.number', { number: index + 1 })}</span>
        <span className="board-outline__text">
          <span className="board-outline__title">{point.title}</span>
          <span className={`board-outline__meta${missing > 0 ? ' is-gap' : ''}`}>
            {t('board.outline.gapCount', { count: missing })}
            {onBoard ? ` · ${t('board.palette.onBoard')}` : ''}
          </span>
        </span>
        <span className="board-outline__buttons">
          {canMove && (
            <>
              <button type="button" tabIndex={-1} className="board-outline__button" onClick={(e) => (stop(e), onMove(-1))} disabled={index === 0} title={t('board.outline.moveUp')} aria-label={t('board.outline.moveUp')}>
                <Icon name="arrowUp" size="sm" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                className="board-outline__button"
                onClick={(e) => (stop(e), onMove(1))}
                disabled={index === pointCount - 1}
                title={t('board.outline.moveDown')}
                aria-label={t('board.outline.moveDown')}
              >
                <Icon name="arrowDown" size="sm" />
              </button>
            </>
          )}
          <button
            type="button"
            tabIndex={-1}
            className="board-outline__button"
            onClick={(e) => (stop(e), onActivate())}
            title={t(onBoard ? 'board.outline.show' : 'board.outline.place')}
            aria-label={t(onBoard ? 'board.outline.show' : 'board.outline.place')}
          >
            <Icon name="board" size="sm" />
          </button>
        </span>
      </li>
    );
  }

  if (row.kind === 'part') {
    const { point, slot, cite } = row;
    const slotLabel = t(SLOT_LABEL[slot]);
    let body: React.ReactNode;
    let gap = false;
    if (cite) {
      body = (
        <>
          <span className="board-outline__quote">{cite.quote || cite.note}</span>
          <span className="board-outline__meta">{citeDetail(t, cite, sourcesById.get(cite.workId))}</span>
        </>
      );
    } else if (slot === 'reasoning' && point.reasoning) {
      body = <span className="board-outline__quote board-outline__quote--own">{point.reasoning}</span>;
    } else if (slot === 'counter' && point.noCounter) {
      body = <span className="board-outline__meta">{t('board.outline.noCounter')}</span>;
    } else if (slot === 'limits' && point.noLimits) {
      body = <span className="board-outline__meta">{t('board.outline.noLimits')}</span>;
    } else {
      gap = true;
      body = <span className="board-outline__meta is-gap">{t('board.outline.slotEmpty')}</span>;
    }
    return (
      <li {...common} className={`board-outline__row board-outline__row--part${gap ? ' is-gap' : ''}${active ? ' is-active' : ''}`} onClick={onFocusRow} onDoubleClick={onActivate}>
        <span className="board-outline__slot">{slotLabel}</span>
        <span className="board-outline__text">{body}</span>
        <span className="board-outline__buttons">
          {cite && (
            <>
              <button
                type="button"
                tabIndex={-1}
                className="board-outline__button"
                onClick={(e) => (stop(e), onRead(cite))}
                title={t('board.source.openAtPage', { page: cite.page ?? 1 })}
                aria-label={t('board.source.openAtPage', { page: cite.page ?? 1 })}
              >
                <Icon name="read" size="sm" />
              </button>
              <button type="button" tabIndex={-1} className="board-outline__button" onClick={(e) => (stop(e), onActivate())} title={t('board.outline.show')} aria-label={t('board.outline.show')}>
                <Icon name="board" size="sm" />
              </button>
            </>
          )}
          {!cite && canFill && (
            <button type="button" tabIndex={-1} className="board-outline__button board-outline__button--text" onClick={(e) => (stop(e), onActivate())}>
              {t(gap ? 'board.outline.fill' : 'board.outline.edit')}
            </button>
          )}
        </span>
      </li>
    );
  }

  if (row.kind === 'others') {
    return (
      <li {...common} aria-expanded={open} className={`board-outline__row board-outline__row--section${active ? ' is-active' : ''}`} onClick={() => (onFocusRow(), onToggle())}>
        <span className="board-outline__twisty" aria-hidden>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size="sm" />
        </span>
        <span className="board-outline__title">{t('board.outline.others')}</span>
      </li>
    );
  }

  const { other } = row;
  return (
    <li {...common} className={`board-outline__row board-outline__row--other${active ? ' is-active' : ''}`} onClick={onFocusRow} onDoubleClick={onActivate}>
      <Icon name={other.icon} size="sm" />
      <span className="board-outline__text">
        <span className="board-outline__quote">{other.label}</span>
        {other.detail && <span className="board-outline__meta">{other.detail}</span>}
      </span>
      <span className="board-outline__buttons">
        <button type="button" tabIndex={-1} className="board-outline__button" onClick={(e) => (stop(e), onActivate())} title={t('board.outline.show')} aria-label={t('board.outline.show')}>
          <Icon name="board" size="sm" />
        </button>
      </span>
    </li>
  );
}
