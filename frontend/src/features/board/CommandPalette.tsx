/**
 * The board's ⌘K palette (plan §2.7, §6): find any card, source, excerpt
 * or point and go to it, or run a board command, without the mouse.
 *
 * Presentational: the board gives it the entries and decides what each
 * one does. Keyboard: type to filter, ↑/↓ (and Home/End) to move, Enter
 * to run, Esc to close; Tab stays in the field. A combobox with a
 * listbox, so screen readers hear the highlighted entry and the count.
 */

import React from 'react';
import { useT } from '../../shared/i18n';
import { Icon, type IconName } from '../../components/ui/Icons';
import { searchPalette, type PaletteEntry, type PaletteGroup } from './paletteSearch';

export interface PaletteItem extends PaletteEntry {
  readonly icon: IconName;
  /** Shown at the right: where it goes or what it does ("On the board", "Place", a shortcut). */
  readonly hint?: string;
  readonly run: () => void;
}

export interface CommandPaletteProps {
  readonly items: readonly PaletteItem[];
  readonly onClose: () => void;
}

// A key name, not a word: the same in every language.
const ESC_KEY = 'Esc';

const GROUP_LABEL: Record<PaletteGroup, 'board.palette.cards' | 'board.palette.groups' | 'board.palette.sources' | 'board.palette.excerpts' | 'board.palette.points' | 'board.palette.writing' | 'board.palette.commands' | 'board.palette.places'> = {
  cards: 'board.palette.cards',
  groups: 'board.palette.groups',
  sources: 'board.palette.sources',
  excerpts: 'board.palette.excerpts',
  points: 'board.palette.points',
  writing: 'board.palette.writing',
  commands: 'board.palette.commands',
  places: 'board.palette.places',
};

export function CommandPalette({ items, onClose }: CommandPaletteProps): React.ReactElement {
  const t = useT();
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  const baseId = React.useId();

  const results = React.useMemo(() => searchPalette(items, query), [items, query]);
  const current = Math.min(active, Math.max(0, results.length - 1));

  React.useEffect(() => {
    inputRef.current?.focus();
  }, []);
  React.useEffect(() => setActive(0), [query]);
  React.useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  const run = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const last = results.length - 1;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive(current >= last ? 0 : current + 1);
        return;
      case 'ArrowUp':
        e.preventDefault();
        setActive(current <= 0 ? last : current - 1);
        return;
      case 'Home':
        if (e.ctrlKey || e.metaKey) return void (e.preventDefault(), setActive(0));
        return;
      case 'End':
        if (e.ctrlKey || e.metaKey) return void (e.preventDefault(), setActive(last));
        return;
      case 'Enter':
        e.preventDefault();
        run(results[current]);
        return;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      case 'Tab':
        e.preventDefault();
        return;
    }
  };

  const listId = `${baseId}-list`;
  const optionId = (i: number) => `${baseId}-option-${i}`;
  let lastGroup: PaletteGroup | null = null;

  return (
    <div className="board-palette__backdrop" data-board-ui="" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="board-palette" role="dialog" aria-modal="true" aria-label={t('board.palette.label')} data-testid="board-palette">
        <div className="board-palette__field">
          <Icon name="search" size="sm" />
          <input
            ref={inputRef}
            className="board-palette__input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={results.length > 0 ? optionId(current) : undefined}
            aria-label={t('board.palette.label')}
            placeholder={t('board.palette.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            spellCheck={false}
            autoComplete="off"
            data-testid="board-palette-input"
          />
          <kbd className="board-palette__key" aria-hidden>
            {ESC_KEY}
          </kbd>
        </div>
        <ul ref={listRef} id={listId} className="board-palette__list" role="listbox" aria-label={t('board.palette.results')}>
          {results.map((item, i) => {
            const heading = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <React.Fragment key={`${item.group}:${item.id}`}>
                {heading && (
                  <li className="board-palette__group" role="presentation" aria-hidden>
                    {t(GROUP_LABEL[heading])}
                  </li>
                )}
                <li
                  id={optionId(i)}
                  className={`board-palette__option${i === current ? ' is-active' : ''}`}
                  role="option"
                  aria-selected={i === current}
                  data-index={i}
                  data-testid="board-palette-option"
                  onMouseMove={() => i !== current && setActive(i)}
                  // Keep focus in the field.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => run(item)}
                >
                  <Icon name={item.icon} size="sm" />
                  <span className="board-palette__text">
                    <span className="board-palette__label">{item.label}</span>
                    {item.detail && <span className="board-palette__detail">{item.detail}</span>}
                  </span>
                  {item.hint && <span className="board-palette__hint">{item.hint}</span>}
                </li>
              </React.Fragment>
            );
          })}
        </ul>
        {results.length === 0 && (
          <p className="board-palette__empty" role="status">
            {t('board.palette.noMatch', { query: query.trim() })}
          </p>
        )}
        <p className="board-palette__status" aria-live="polite" data-testid="board-palette-status">
          {results.length > 0 ? t('board.palette.count', { count: results.length }) : ''}
        </p>
      </div>
    </div>
  );
}
