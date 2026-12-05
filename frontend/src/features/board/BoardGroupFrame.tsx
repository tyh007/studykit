/**
 * A group on the board (plan §3, §6): a named outline drawn behind the
 * cards. Visual only: it owns nothing, and a card can sit in it or not.
 *
 * Only its name tab and resize corner take the pointer; the area inside
 * stays board background, so selecting, writing and panning work there
 * as anywhere else. The board handles the gestures (one handler for
 * everything), the frame only marks its parts with data attributes.
 */

import React from 'react';
import type { BoardGroup } from '../../domain/board';
import { useT } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';

export interface BoardGroupFrameProps {
  readonly group: BoardGroup;
  /** Shown outline (differs from the stored one while moving or resizing). */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly selected: boolean;
  readonly renaming: boolean;
  /** Name typed before the field appeared; the field starts from it. */
  readonly draft?: string;
  readonly onRename: (groupId: string, name: string) => void;
  readonly onRenameEnd: (groupId: string) => void;
  /** W5: a writing-alone area: how many cards I and the others wrote, and whether I may reveal it. */
  readonly zone?: { readonly revealed: boolean; readonly mine: number; readonly others: number; readonly starter: string; readonly canReveal: boolean };
  readonly onReveal?: (groupId: string) => void;
}

function BoardGroupFrameImpl(props: BoardGroupFrameProps): React.ReactElement {
  const t = useT();
  const { group, selected, renaming } = props;
  const name = group.name || t('board.group.untitled');
  const zone = props.zone;
  return (
    <div
      className={`board-group${selected ? ' is-selected' : ''}${group.name ? '' : ' is-unnamed'}${zone ? ` board-group--alone${zone.revealed ? ' is-revealed' : ''}` : ''}`}
      data-group-id={group.id}
      data-testid="board-group"
      role="group"
      aria-label={t('board.group.label', { name })}
      // left/top rather than a transform: a transform would trap the name tab under the cards.
      style={{ left: props.x, top: props.y, width: props.w, height: props.h }}
    >
      <div className="board-group__tab" data-group-grip="" title={t('board.group.grip')}>
        <Icon name="group" size="sm" />
        {renaming ? (
          <NameEditor
            initial={props.draft ?? group.name}
            typedAhead={props.draft !== undefined}
            onDone={(next) => {
              props.onRename(group.id, next);
              props.onRenameEnd(group.id);
            }}
            onCancel={() => props.onRenameEnd(group.id)}
          />
        ) : (
          <span className="board-group__name">{name}</span>
        )}
      </div>
      {zone && (
        <div className="board-group__alone" data-testid="board-zone">
          {zone.revealed ? (
            <span className="board-group__alone-state">{t('board.alone.revealed')}</span>
          ) : (
            <>
              <span className="board-group__alone-state" data-testid="board-zone-tally">
                {t('board.alone.tally', { mine: zone.mine, others: zone.others })}
              </span>
              {zone.canReveal ? (
                <button
                  type="button"
                  className="board-group__reveal"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => props.onReveal?.(group.id)}
                  data-testid="board-zone-reveal"
                >
                  <Icon name="read" size="sm" />
                  <span>{t('board.alone.reveal')}</span>
                </button>
              ) : (
                <span className="board-group__alone-hint">{t('board.alone.waiting', { name: zone.starter })}</span>
              )}
            </>
          )}
        </div>
      )}
      {selected && !renaming && <span className="board-group__resize" data-group-resize="" title={t('board.group.resize')} aria-hidden />}
    </div>
  );
}

export const BoardGroupFrame = React.memo(BoardGroupFrameImpl);

function NameEditor(props: { initial: string; typedAhead: boolean; onDone: (name: string) => void; onCancel: () => void }): React.ReactElement {
  const t = useT();
  const [draft, setDraft] = React.useState(props.initial);
  const ref = React.useRef<HTMLInputElement>(null);
  const finished = React.useRef(false);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    // Carry on typing after early keys; otherwise select the name to replace it.
    if (props.typedAhead) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
    // Only when the field first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const done = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    if (save) props.onDone(draft);
    else props.onCancel();
  };
  return (
    <input
      ref={ref}
      className="board-group__input"
      data-testid="board-group-name"
      aria-label={t('board.group.nameLabel')}
      placeholder={t('board.group.untitled')}
      value={draft}
      maxLength={200}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(e) => {
        // Typing never triggers board shortcuts.
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          done(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          done(false);
        }
      }}
    />
  );
}
