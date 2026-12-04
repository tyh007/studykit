/**
 * The sources drawer (plan §3.1): the project's sources beside the
 * board. Drag one onto the board, or press Enter / click "Place" to put
 * it in the middle of the view. A source already on the board is not
 * placed twice; its button shows it instead.
 */

import React from 'react';
import type { CanvasObjectRef } from '../../domain/canvas';
import { useT } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';
import { BOARD_REF_MIME, encodeDraggedRef, sourceRef, type BoardContent } from './content';
import { authorLine } from './ObjectCardBody';

export interface SourcesDrawerProps {
  readonly content: BoardContent;
  /** Source ids that already have a card on the board. */
  readonly onBoard: ReadonlySet<string>;
  readonly excerptCount: (workId: string) => number;
  readonly onPlace: (ref: CanvasObjectRef) => void;
  readonly onShow: (ref: CanvasObjectRef) => void;
  readonly onAddSources?: () => void;
  readonly onClose: () => void;
}

export function SourcesDrawer(props: SourcesDrawerProps): React.ReactElement {
  const t = useT();
  const { content, onBoard } = props;
  const [query, setQuery] = React.useState('');
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle
    ? content.sources.filter((s) =>
        [s.title, s.venue ?? '', ...s.authors, s.year ? String(s.year) : ''].some((f) => f.toLocaleLowerCase().includes(needle)),
      )
    : content.sources;

  return (
    <aside id="board-drawer" className="board-drawer" aria-labelledby="board-drawer-title" data-board-ui="" data-testid="board-drawer">
      <header className="board-drawer__header">
        <h2 id="board-drawer-title" className="board-drawer__title">
          {t('board.drawer.title')}
        </h2>
        {props.onAddSources && (
          <button type="button" className="board__tool" onClick={props.onAddSources} title={t('board.drawer.add')} aria-label={t('board.drawer.add')}>
            <Icon name="add" size="sm" />
          </button>
        )}
        <button type="button" className="board__tool" onClick={props.onClose} title={t('board.drawer.close')} aria-label={t('board.drawer.close')}>
          <Icon name="close" size="sm" />
        </button>
      </header>

      {content.sources.length > 0 && (
        <label className="board-drawer__search">
          <Icon name="search" size="sm" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('board.drawer.search')}
            aria-label={t('board.drawer.search')}
            data-testid="board-drawer-search"
          />
        </label>
      )}

      {!content.loaded ? (
        <p className="board-drawer__hint" role="status">
          {t('board.drawer.loading')}
        </p>
      ) : content.sources.length === 0 ? (
        <div className="board-drawer__hint">
          <p>{t('board.drawer.empty')}</p>
          {props.onAddSources && (
            <button type="button" className="board-drawer__add" onClick={props.onAddSources}>
              <Icon name="upload" size="sm" />
              <span>{t('board.drawer.add')}</span>
            </button>
          )}
        </div>
      ) : shown.length === 0 ? (
        <p className="board-drawer__hint" role="status">
          {t('board.drawer.noMatch')}
        </p>
      ) : (
        <ul className="board-drawer__list" aria-label={t('board.drawer.title')}>
          {shown.map((source) => {
            const ref = sourceRef(source.id);
            const placed = onBoard.has(source.id);
            const count = props.excerptCount(source.id);
            return (
              <li key={source.id}>
                <div
                  className={`board-drawer__item${placed ? ' is-placed' : ''}`}
                  draggable
                  data-testid="board-drawer-item"
                  onDragStart={(e) => {
                    e.dataTransfer.setData(BOARD_REF_MIME, encodeDraggedRef(ref));
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                >
                  <Icon name="drag" size="sm" className="board-drawer__grip" />
                  <div className="board-drawer__text">
                    <p className="board-drawer__item-title">{source.title || t('board.source.untitled')}</p>
                    <p className="board-drawer__item-meta">
                      {[authorLine(t, source), count > 0 ? t('board.source.excerptCount', { count }) : ''].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="board-drawer__place"
                    onClick={() => (placed ? props.onShow(ref) : props.onPlace(ref))}
                    aria-label={t(placed ? 'board.drawer.showNamed' : 'board.drawer.placeNamed', { title: source.title || t('board.source.untitled') })}
                    data-testid="board-drawer-place"
                  >
                    {t(placed ? 'board.drawer.show' : 'board.drawer.place')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="board-drawer__footnote">{t('board.drawer.dragHint')}</p>
    </aside>
  );
}
