/**
 * The sources drawer (plan §3.1): the project's sources beside the
 * board. Drag one onto the board, or press Enter / click "Place" to put
 * it in the middle of the view. A source already on the board is not
 * placed twice; its button shows it instead.
 *
 * W7: a second tab, "My evidence library", lists excerpts the user
 * verified in their other projects; "Use here" brings one into this
 * project (keeping its verification) and onto the board.
 */

import React from 'react';
import type { CanvasObjectRef } from '../../domain/canvas';
import { useT } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';
import { BOARD_REF_MIME, LIBRARY_EXCERPT_MIME, encodeDraggedRef, sourceRef, type BoardContent, type BoardLibraryExcerpt, type EvidenceLibraryOps } from './content';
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
  /** W7: the user's evidence library; no tab without it. */
  readonly library?: EvidenceLibraryOps;
  /** W7: changes when an excerpt was brought in by dragging, so the list shows it as here. */
  readonly libraryVersion?: number;
  /** W7: bring a library excerpt into this project and show it on the board. */
  readonly onUseExcerpt?: (id: string) => Promise<void>;
}

type Tab = 'sources' | 'library';

export function SourcesDrawer(props: SourcesDrawerProps): React.ReactElement {
  const t = useT();
  const { content } = props;
  const [query, setQuery] = React.useState('');
  const [tab, setTab] = React.useState<Tab>('sources');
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

      {props.library && (
        <div className="board-drawer__tabs" role="tablist" aria-label={t('board.drawer.title')}>
          {(['sources', 'library'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`board-drawer__tab${tab === key ? ' is-active' : ''}`}
              onClick={() => setTab(key)}
              data-testid={`board-drawer-tab-${key}`}
            >
              {t(key === 'sources' ? 'board.drawer.tabSources' : 'board.drawer.tabLibrary')}
            </button>
          ))}
        </div>
      )}

      {tab === 'library' && props.library ? (
        <LibraryList library={props.library} onUse={props.onUseExcerpt} version={props.libraryVersion ?? 0} />
      ) : (
        <SourcesList {...props} query={query} setQuery={setQuery} needle={needle} shown={shown} />
      )}
    </aside>
  );
}

function SourcesList(
  props: SourcesDrawerProps & { query: string; setQuery: (q: string) => void; needle: string; shown: BoardContent['sources'] },
): React.ReactElement {
  const t = useT();
  const { content, onBoard, query, setQuery, shown } = props;
  return (
    <>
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
    </>
  );
}

function LibraryList(props: { library: EvidenceLibraryOps; onUse?: ((id: string) => Promise<void>) | undefined; version: number }): React.ReactElement {
  const t = useT();
  const [items, setItems] = React.useState<readonly BoardLibraryExcerpt[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const { library, version } = props;
  const reload = React.useCallback(() => {
    setFailed(false);
    library
      .load()
      .then(setItems)
      .catch(() => setFailed(true));
    // `version`: reload after an excerpt is dragged onto the board.
  }, [library, version]);
  React.useEffect(reload, [reload]);

  const needle = query.trim().toLocaleLowerCase();
  const shown = (items ?? []).filter((x) => !needle || [x.quote, x.reading, x.workTitle, x.projectName].some((f) => f.toLocaleLowerCase().includes(needle)));

  return (
    <>
      <p className="board-drawer__hint board-drawer__lede">{t('board.library.lede')}</p>
      {items && items.length > 0 && (
        <label className="board-drawer__search">
          <Icon name="search" size="sm" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('board.library.search')}
            aria-label={t('board.library.search')}
            data-testid="board-library-search"
          />
        </label>
      )}
      {failed ? (
        <p className="board-drawer__hint" role="alert">
          {t('board.library.failed')}
        </p>
      ) : items === null ? (
        <p className="board-drawer__hint" role="status">
          {t('board.drawer.loading')}
        </p>
      ) : items.length === 0 ? (
        <p className="board-drawer__hint">{t('board.library.empty')}</p>
      ) : shown.length === 0 ? (
        <p className="board-drawer__hint" role="status">
          {t('board.drawer.noMatch')}
        </p>
      ) : (
        <ul className="board-drawer__list" aria-label={t('board.drawer.tabLibrary')}>
          {shown.map((x) => (
            <li key={x.id}>
              <div
                className={`board-drawer__item board-drawer__item--excerpt${x.here ? ' is-placed' : ''}`}
                data-testid="board-library-item"
                draggable={props.onUse !== undefined}
                onDragStart={(e) => {
                  e.dataTransfer.setData(LIBRARY_EXCERPT_MIME, x.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
              >
                {props.onUse && <Icon name="drag" size="sm" className="board-drawer__grip" />}
                <div className="board-drawer__text">
                  <p className="board-drawer__quote">{x.quote}</p>
                  <p className="board-drawer__item-meta">
                    {[x.workTitle || t('board.source.untitled'), x.page !== null ? t('board.library.page', { page: x.page }) : '', t('board.library.from', { project: x.projectName || t('board.library.otherProject') })]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {props.onUse && (
                  <button
                    type="button"
                    className="board-drawer__place"
                    disabled={busy !== null}
                    onClick={() => {
                      setBusy(x.id);
                      void props
                        .onUse!(x.id)
                        .then(reload)
                        .catch(() => setFailed(true))
                        .finally(() => setBusy(null));
                    }}
                    aria-label={t(x.here ? 'board.library.showNamed' : 'board.library.useNamed', { quote: x.quote.slice(0, 60) })}
                    data-testid="board-library-use"
                  >
                    {t(x.here ? 'board.drawer.show' : 'board.library.use')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="board-drawer__footnote">{props.onUse ? `${t('board.library.dragHint')} ${t('board.library.keeps')}` : t('board.library.keeps')}</p>
    </>
  );
}
