/**
 * One card on the board. A plain React component placed in board
 * units; the board's transform does the zooming. Pointer gestures are
 * handled by the board (one handler for every card), so the card only
 * marks its parts with data attributes.
 */

import React from 'react';
import type { BoardItem, FreeCard } from '../../domain/board';
import { MAX_TEXT_LENGTH, readText } from '../../domain/text';
import { useT, type MessageKey } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';
import { ObjectCardBody, objectLabel, type ObjectView } from './ObjectCardBody';

export type CardDetail = 'full' | 'compact';

export interface BoardCardProps {
  readonly item: BoardItem;
  /** Shown position and size (differ from `item` while dragging or resizing). */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly freeCard: FreeCard | null;
  /** What a card pointing at a research object shows; null for free cards. */
  readonly object: ObjectView | null;
  readonly contentLoaded: boolean;
  readonly onOpenSource?: (workId: string, page?: number) => void;
  /** Set while the card is open for reading: shown instead of its usual content. */
  readonly reader?: React.ReactNode;
  readonly selected: boolean;
  /** The only selected card: shows the resize and link handles. */
  readonly handles: boolean;
  readonly editing: boolean;
  /** Text typed but not yet saved; the editor starts from it. */
  readonly draft?: string;
  readonly detail: CardDetail;
  readonly onTextChange: (cardId: string, text: string) => void;
  readonly onEditEnd: (itemId: string) => void;
  /** In the gaps lens: what this card still lacks. */
  readonly gaps?: readonly string[];
  /** In the gaps lens: a card with nothing missing steps back. */
  readonly faded?: boolean;
  /** How many conversation messages are about this card (plan §4.2). */
  readonly discussed?: number;
  /** Show this card's messages in the conversation. */
  readonly onDiscuss?: (itemId: string) => void;
  /** Follow a card back to the message it came from. */
  readonly onShowMessage?: (messageId: string) => void;
  /** Open a writing card in place, as text or source report (W4). */
  readonly onOpenWriting?: (itemId: string, view: 'write' | 'report') => void;
  readonly names?: Readonly<Record<string, string>>;
  /** Open a disagreement card in place (W5). */
  readonly onOpenDisagreement?: (itemId: string) => void;
  /** On an agenda card: the meeting is over, keep a snapshot of the board (W5). */
  readonly onMeetingDone?: () => void;
  /** W5: a card of mine in a writing-alone area, not yet revealed (others do not see it). */
  readonly alone?: boolean;
  /** Just changed by the AI: lit for a moment. */
  readonly flashed?: boolean;
  /** The AI suggested removing this card and no one has answered yet: the chip opens that message. */
  readonly suggested?: { readonly label: string; readonly onShow: () => void };
  /** Someone else changed this card while this device did: this device's text and their name. */
  readonly kept?: { readonly mine: string; readonly who: string | null };
  /** The person chose which text the card keeps (or to combine them). */
  readonly onKept?: (itemId: string, cardId: string, choice: KeptChoice) => void;
}

export type KeptChoice = 'theirs' | 'mine' | 'merge';

const FREE_MARK_LABEL: Record<NonNullable<FreeCard['mark']>, MessageKey> = {
  question: 'board.card.mark.question',
  todo: 'board.card.mark.todo',
  quote: 'board.card.mark.quote',
  parked: 'board.card.mark.parked',
  agenda: 'board.card.mark.agenda',
};

function BoardCardImpl(props: BoardCardProps): React.ReactElement {
  const t = useT();
  const { item, freeCard, selected, editing, detail } = props;
  const text = freeCard ? readText(freeCard.text) : '';
  const label = freeCard ? text.trim() || t('board.card.empty') : props.object ? objectLabel(t, props.object) : t('board.card.object');
  const kind = props.object?.kind ?? 'free';
  const reading = props.reader != null;

  return (
    <div
      className={`board-card board-card--${kind}${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}${detail === 'compact' ? ' is-compact' : ''}${reading ? ' is-reading' : ''}${props.faded ? ' is-faded' : ''}${props.gaps?.length ? ' has-gaps' : ''}${props.alone ? ' is-alone' : ''}${props.flashed ? ' is-ai-flash' : ''}${props.suggested ? ' is-ai-suggested' : ''}`}
      data-item-id={item.id}
      data-testid="board-card"
      role="group"
      aria-label={props.gaps?.length ? t('board.gaps.cardLabel', { card: label, gaps: props.gaps.join(', ') }) : label}
      aria-selected={selected}
      style={{ transform: `translate(${props.x}px, ${props.y}px)`, width: props.w, height: props.h, zIndex: reading ? undefined : item.z }}
    >
      {reading ? (
        props.reader
      ) : freeCard ? (
        editing ? (
          <CardEditor
            cardId={freeCard.id}
            initial={props.draft ?? text}
            onChange={props.onTextChange}
            onDone={() => props.onEditEnd(item.id)}
          />
        ) : (
          <>
            {freeCard.mark && <p className={`board-card__kind board-card__kind--${freeCard.mark}`}>{t(FREE_MARK_LABEL[freeCard.mark])}</p>}
            {freeCard.createdBy.kind === 'ai' && (
              // v0.6: made by the AI, for whoever asked it (AI agent plan §2).
              <p
                className="board-card__kind board-card__kind--ai"
                title={props.names?.[freeCard.createdBy.userId] ? t('board.card.byAiFor', { name: props.names[freeCard.createdBy.userId]! }) : t('board.card.byAi')}
                data-testid="board-card-ai"
              >
                {t('board.card.byAi')}
              </p>
            )}
            {freeCard.notesFor && (
              <p className="board-card__kind board-card__kind--notes" data-testid="board-card-notes">
                {t('board.card.notes')}
              </p>
            )}
            {props.alone && (
              <p className="board-card__kind board-card__kind--alone" data-testid="board-card-alone">
                {t('board.alone.onlyYou')}
              </p>
            )}
            <p className={`board-card__text${text.trim() ? '' : ' is-empty'}`}>{text.trim() ? text : t('board.card.placeholder')}</p>
            {freeCard.fromMessages && freeCard.fromMessages.length > 0 && props.onShowMessage && detail === 'full' && (
              <button
                type="button"
                className="board-card__from"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => props.onShowMessage!(freeCard.fromMessages![0]!)}
                data-testid="board-card-from"
              >
                {t('board.card.fromConversation')}
              </button>
            )}
            {(freeCard.at || freeCard.notesFor) && props.onOpenSource && detail === 'full' && (
              // v0.6 S2: back to the slides (at the page it was asked at); notes open with their slides.
              <button
                type="button"
                className="board-card__from"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() =>
                  freeCard.at ? props.onOpenSource!(freeCard.at.workId, freeCard.at.page) : props.onOpenSource!(freeCard.notesFor!)
                }
                data-testid="board-card-at"
              >
                {freeCard.at?.page !== undefined ? t('board.card.atPage', { page: freeCard.at.page }) : t('board.card.openSlides')}
              </button>
            )}
            {props.kept && props.onKept && (
              <KeptCard kept={props.kept} onChoose={(choice) => props.onKept!(item.id, freeCard.id, choice)} />
            )}
            {freeCard.mark === 'agenda' && props.onMeetingDone && detail === 'full' && (
              <button
                type="button"
                className="board-card__from"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={props.onMeetingDone}
                data-testid="board-agenda-done"
              >
                {t('board.meeting.done')}
              </button>
            )}
          </>
        )
      ) : (
        <ObjectCardBody
          view={props.object ?? { kind: 'other' }}
          loaded={props.contentLoaded}
          showExcerpts={item.excerptsDocked && detail === 'full'}
          {...(props.onOpenSource ? { onOpenSource: props.onOpenSource } : {})}
          {...(props.onShowMessage ? { onShowMessage: props.onShowMessage } : {})}
          {...(props.onOpenWriting ? { onOpenWriting: (view: 'write' | 'report') => props.onOpenWriting!(item.id, view) } : {})}
          {...(props.names ? { names: props.names } : {})}
          {...(props.onOpenDisagreement ? { onOpenDisagreement: () => props.onOpenDisagreement!(item.id) } : {})}
        />
      )}
      {(props.discussed ?? 0) > 0 && props.onDiscuss && !reading && detail === 'full' && (
        <button
          type="button"
          className="board-card__discussed"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => props.onDiscuss!(item.id)}
          aria-label={t('board.card.discussed', { count: props.discussed! })}
          title={t('board.card.discussed', { count: props.discussed! })}
          data-testid="board-card-discussed"
        >
          <Icon name="chat" size="sm" />
          {props.discussed}
        </button>
      )}
      {props.gaps && props.gaps.length > 0 && !reading && (
        <ul className="board-card__gaps" aria-hidden data-testid="board-card-gaps">
          {props.gaps.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
      )}
      {props.suggested && !reading && (
        <button
          type="button"
          className="board-card__suggested"
          onClick={(e) => {
            e.stopPropagation();
            props.suggested!.onShow();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={t('board.suggest.answer')}
          data-board-ui=""
          data-testid="board-card-suggested"
        >
          {props.suggested.label}
        </button>
      )}
      {/* The link handle also shows on hover, so linking is found without selecting first. */}
      {!editing && !reading && detail === 'full' && (
        <span
          className={`board-card__link-handle${props.handles ? '' : ' board-card__link-handle--hover'}`}
          data-link-handle=""
          title={t('board.card.link')}
          aria-hidden
        >
          <Icon name="link" size="sm" />
        </span>
      )}
      {props.handles && !editing && !reading && detail === 'full' && (
        <span className="board-card__resize" data-resize-handle="" title={t('board.card.resize')} aria-hidden />
      )}
    </div>
  );
}

export const BoardCard = React.memo(BoardCardImpl);

/**
 * Both texts of a card changed at once: the card shows theirs; this
 * device's waits here until the person picks (like a paragraph, plan §7.6).
 */
function KeptCard(props: { kept: { mine: string; who: string | null }; onChoose: (choice: KeptChoice) => void }): React.ReactElement {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const { mine, who } = props.kept;
  const title = who ? t('board.kept.title', { name: who }) : t('board.kept.titleSomeone');
  return (
    <>
      <button
        type="button"
        className="board-card__kept-badge"
        aria-expanded={open}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => setOpen((v) => !v)}
        data-testid="board-card-kept"
      >
        <Icon name="warning" size="sm" />
        {t('board.kept.badge')}
      </button>
      {open && (
        <div
          className="board-card__kept"
          role="group"
          aria-label={title}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setOpen(false);
          }}
          data-testid="board-card-kept-panel"
        >
          <p className="board-card__kept-title">{title}</p>
          <p className="board-card__kept-label">{t('writing.kept.mine')}</p>
          <p className="board-card__kept-mine" data-testid="board-card-kept-mine">{mine}</p>
          <p className="board-card__kept-actions">
            <button type="button" onClick={() => props.onChoose('theirs')} data-testid="board-card-kept-theirs">
              {who ? t('writing.kept.useTheirs', { name: who }) : t('board.kept.useTheirsSomeone')}
            </button>
            <button type="button" className="is-primary" onClick={() => props.onChoose('mine')} data-testid="board-card-kept-use-mine">
              {t('writing.kept.useMine')}
            </button>
            <button type="button" onClick={() => props.onChoose('merge')} data-testid="board-card-kept-merge">
              {t('writing.kept.merge')}
            </button>
          </p>
        </div>
      )}
    </>
  );
}

function CardEditor(props: {
  cardId: string;
  initial: string;
  onChange: (cardId: string, text: string) => void;
  onDone: () => void;
}): React.ReactElement {
  const t = useT();
  const [draft, setDraft] = React.useState(props.initial);
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      className="board-card__editor"
      data-testid="board-card-editor"
      aria-label={t('board.card.textLabel')}
      placeholder={t('board.card.placeholder')}
      maxLength={MAX_TEXT_LENGTH}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        props.onChange(props.cardId, e.target.value);
      }}
      onBlur={props.onDone}
      onKeyDown={(e) => {
        // Typing never triggers board shortcuts.
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          props.onDone();
        }
      }}
    />
  );
}
