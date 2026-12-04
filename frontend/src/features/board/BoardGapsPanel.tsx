/**
 * The gaps lens's list (plan §3.4): everything still missing, most
 * pressing first, grouped by kind. Choosing a row shows its card on the
 * board (placing it first when it is not there), so the gap can be
 * filled right there — a line to a point, a reason, an answer.
 */

import React from 'react';
import type { CanvasObjectRef } from '../../domain/canvas';
import { useT, type MessageKey } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';
import { BOARD_GAP_ORDER, type BoardGap, type BoardGapKind } from './content';

export const GAP_LABEL: Record<BoardGapKind, MessageKey> = {
  'no-support': 'board.gaps.kind.no-support',
  'single-source': 'board.gaps.kind.single-source',
  contested: 'board.gaps.kind.contested',
  'no-reasoning': 'board.gaps.kind.no-reasoning',
  'unconnected-excerpt': 'board.gaps.kind.unconnected-excerpt',
  'open-disagreement': 'board.gaps.kind.open-disagreement',
  'open-question': 'board.gaps.kind.open-question',
};

export interface BoardGapsPanelProps {
  readonly loaded: boolean;
  readonly gaps: readonly BoardGap[];
  readonly isOnBoard: (ref: CanvasObjectRef) => boolean;
  readonly onShow: (ref: CanvasObjectRef) => void;
}

export function BoardGapsPanel(props: BoardGapsPanelProps): React.ReactElement {
  const t = useT();
  const headingId = React.useId();
  const groups = BOARD_GAP_ORDER.flatMap((kind) => {
    const list = props.gaps.filter((g) => g.kind === kind);
    return list.length > 0 ? [{ kind, list }] : [];
  });
  return (
    <aside className="board-gaps" aria-labelledby={headingId} data-board-ui="" data-testid="board-gaps">
      <h2 id={headingId} className="board-gaps__title">
        <Icon name="gap" size="sm" />
        {t('board.gaps.title', { count: props.gaps.length })}
      </h2>
      {!props.loaded ? null : groups.length === 0 ? (
        <p className="board-gaps__empty" data-testid="board-gaps-empty">
          {t('board.gaps.none')}
        </p>
      ) : (
        <>
          <p className="board-gaps__hint">{t('board.gaps.hint')}</p>
          {groups.map(({ kind, list }) => (
            <section key={kind} className={`board-gaps__group board-gaps__group--${kind}`} aria-label={t(GAP_LABEL[kind])}>
              <h3 className="board-gaps__kind">
                {t(GAP_LABEL[kind])}
                <span className="board-gaps__count">{list.length}</span>
              </h3>
              <ul className="board-gaps__list">
                {list.map((gap, i) => {
                  const onBoard = gap.ref ? props.isOnBoard(gap.ref) : false;
                  return (
                    <li key={`${kind}:${gap.ref?.id ?? i}`}>
                      {gap.ref ? (
                        <button
                          type="button"
                          className="board-gaps__row"
                          onClick={() => props.onShow(gap.ref!)}
                          data-testid="board-gap-row"
                        >
                          <span className="board-gaps__text">{gap.title}</span>
                          <span className="board-gaps__action">{t(onBoard ? 'board.gaps.show' : 'board.gaps.place')}</span>
                        </button>
                      ) : (
                        <p className="board-gaps__row is-static" data-testid="board-gap-row">
                          <span className="board-gaps__text">{gap.title}</span>
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}
    </aside>
  );
}
