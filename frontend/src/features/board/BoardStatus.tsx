/**
 * StudyKit v0.6 — the board status area (AI agent plan §3): a small box
 * on the board, which can be moved and folded, where the AI writes what
 * it sees. Only describes; each line shows the cards it is about. The
 * person can refresh it, switch it off, and set rules for what goes here.
 */

import React from 'react';
import type { CanvasObjectRef } from '../../domain/canvas';
import type { BoardStatusItem } from '../../application/board/boardStatus';
import { useI18n } from '../../shared/i18n';

export interface BoardStatusProps {
  readonly on: boolean;
  readonly onSwitch: (on: boolean) => void;
  readonly items: readonly BoardStatusItem[] | null;
  readonly at: string | null;
  readonly tokens: number;
  readonly busy: boolean;
  readonly failed: string | null;
  /** True when the board changed since it was read. */
  readonly stale: boolean;
  readonly onRefresh: () => void;
  readonly onShow: (ref: CanvasObjectRef) => void;
  /** A line about the project's memory, when it was tidied. */
  readonly memoryLine?: string | null;
  readonly rules: readonly string[];
  readonly onRules: (rules: string[]) => void;
  /** Room to leave on the right (something drawn over the board there). */
  readonly rightInset?: number;
}

const POSITION_KEY = 'studykit.boardStatus.position.v1';
const FOLDED_KEY = 'studykit.boardStatus.folded.v1';

function readPosition(): { x: number; y: number } | null {
  try {
    const p = JSON.parse(localStorage.getItem(POSITION_KEY) ?? 'null') as { x?: unknown; y?: unknown } | null;
    return p && typeof p.x === 'number' && typeof p.y === 'number' ? { x: p.x, y: p.y } : null;
  } catch {
    return null;
  }
}

export function BoardStatus(props: BoardStatusProps): React.ReactElement {
  const { t, format } = useI18n();
  const box = React.useRef<HTMLElement | null>(null);
  const [position, setPosition] = React.useState(readPosition);
  const [folded, setFolded] = React.useState(() => {
    try {
      return localStorage.getItem(FOLDED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [editingRules, setEditingRules] = React.useState<string | null>(null);
  const fold = (next: boolean) => {
    setFolded(next);
    try {
      localStorage.setItem(FOLDED_KEY, next ? '1' : '0');
    } catch {
      // Not remembered.
    }
  };

  // Move it by its title bar, within the board.
  const startDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const el = box.current;
    const host = el?.offsetParent as HTMLElement | null;
    if (!el || !host) return;
    const start = { x: e.clientX, y: e.clientY, left: el.offsetLeft, top: el.offsetTop };
    let last: { x: number; y: number } | null = null;
    const move = (ev: PointerEvent) => {
      const x = Math.max(0, Math.min(host.clientWidth - el.offsetWidth, start.left + ev.clientX - start.x));
      const y = Math.max(0, Math.min(host.clientHeight - 40, start.top + ev.clientY - start.y));
      last = { x, y };
      setPosition(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (last) {
        try {
          localStorage.setItem(POSITION_KEY, JSON.stringify(last));
        } catch {
          // Not remembered.
        }
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const style: React.CSSProperties = position ? { left: position.x, top: position.y, right: 'auto' } : { right: 12 + (props.rightInset ?? 0) };
  return (
    <section ref={box} className={`board-status${folded ? ' is-folded' : ''}`} style={style} aria-label={t('board.status.title')} data-board-ui="" data-testid="board-status">
      <header className="board-status__head" onPointerDown={startDrag}>
        <h2 className="board-status__title">{t('board.status.title')}</h2>
        {props.on && !folded && (
          <button type="button" className="board-status__link" onClick={props.onRefresh} disabled={props.busy} aria-busy={props.busy} data-testid="board-status-refresh">
            {t(props.busy ? 'board.status.reading' : 'board.status.refresh')}
          </button>
        )}
        <button type="button" className="board-status__link" onClick={() => fold(!folded)} aria-expanded={!folded} data-testid="board-status-fold">
          {t(folded ? 'board.status.unfold' : 'board.status.fold')}
        </button>
      </header>
      {!folded && (
        <div className="board-status__body">
          {!props.on ? (
            <p className="board-status__note">
              {t('board.status.off')}{' '}
              <button type="button" className="board-status__link" onClick={() => props.onSwitch(true)} data-testid="board-status-on">
                {t('board.status.turnOn')}
              </button>
            </p>
          ) : props.items === null ? (
            <p className="board-status__note">{t(props.busy ? 'board.status.reading' : 'board.status.notYet')}</p>
          ) : props.items.length === 0 ? (
            <p className="board-status__note">{t('board.status.nothing')}</p>
          ) : (
            <ul className="board-status__items">
              {props.items.map((item, i) => (
                <li key={i}>
                  {item.refs.length > 0 ? (
                    <button type="button" className="board-status__item" onClick={() => props.onShow(item.refs[0]!)} data-testid="board-status-item">
                      {item.text}
                    </button>
                  ) : (
                    <span className="board-status__item" data-testid="board-status-item">
                      {item.text}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {props.failed && <p className="board-status__note" role="alert">{t('board.status.failed', { message: props.failed })}</p>}
          {props.memoryLine && <p className="board-status__note">{props.memoryLine}</p>}
          {props.on && props.at && (
            <p className="board-status__meta">
              {t(props.stale ? 'board.status.atStale' : 'board.status.at', { time: format.dateTime(props.at), tokens: props.tokens })}
            </p>
          )}
          {editingRules !== null ? (
            <form
              className="board-status__rules"
              onSubmit={(e) => {
                e.preventDefault();
                props.onRules(editingRules.split('\n').map((r) => r.trim()).filter(Boolean).slice(0, 10));
                setEditingRules(null);
              }}
            >
              <textarea
                value={editingRules}
                onChange={(e) => setEditingRules(e.target.value)}
                rows={3}
                aria-label={t('board.status.rules')}
                placeholder={t('board.status.rules.placeholder')}
                data-testid="board-status-rules-input"
              />
              <div className="board-status__row">
                <button type="submit" className="board-status__link" data-testid="board-status-rules-save">
                  {t('board.status.rules.save')}
                </button>
                <button type="button" className="board-status__link" onClick={() => setEditingRules(null)}>
                  {t('board.status.rules.cancel')}
                </button>
              </div>
            </form>
          ) : (
            <p className="board-status__row">
              <button type="button" className="board-status__link" onClick={() => setEditingRules(props.rules.join('\n'))} data-testid="board-status-rules">
                {props.rules.length ? t('board.status.rules.count', { count: props.rules.length }) : t('board.status.rules')}
              </button>
              {props.on && (
                <button type="button" className="board-status__link" onClick={() => props.onSwitch(false)} data-testid="board-status-off">
                  {t('board.status.turnOff')}
                </button>
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
