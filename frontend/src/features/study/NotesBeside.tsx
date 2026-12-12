/**
 * StudyKit v0.6 S2 — notes beside a course's slides, in the reading card.
 *
 * One page of text per slides deck, typed without interruption and saved
 * as you go. A new paragraph written at another page starts with that
 * page (`[p.3]`); clicking a paragraph turns the slides to its page. A
 * sentence ending in "?" becomes a question card on the board once its
 * line is left (no dialog); a line says how many were placed.
 */

import React from 'react';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { ensureNotes, findNotes, pageAtLine, saveNotes, tagNewParagraph } from '../../application/study/courseNotes';
import type { EntityContainer } from '../../domain/entityMeta';
import { MAX_TEXT_LENGTH, readText } from '../../domain/text';
import { useT } from '../../shared/i18n';
import { useBoardState } from '../board/useBoardState';
import './notes-beside.css';

export interface NotesBesideProps {
  readonly deps: BoardDeps;
  readonly container: EntityContainer;
  readonly workId: string;
  /** The slides card: a new notes card is put beside it. */
  readonly itemId?: string;
  /** The page shown now (1-based). */
  readonly page: number;
  readonly onPage: (page: number) => void;
}

const SAVE_AFTER_MS = 600;
/** Characters left at which the notes say how much room is left. */
export const NOTES_ROOM_WARNING = 5_000;

function lineAt(text: string, caret: number): number {
  return text.slice(0, caret).split('\n').length - 1;
}

export function NotesBeside(props: NotesBesideProps): React.ReactElement {
  const t = useT();
  const { deps, container, workId, itemId } = props;
  const load = useBoardState(deps, container);
  const notes = load.status === 'ready' ? findNotes(load.state.freeCards, workId) : null;
  const [text, setText] = React.useState<string | null>(null);
  const [placed, setPlaced] = React.useState(0);
  // A save that failed: the text is still here, and the next change tries again.
  const [unsaved, setUnsaved] = React.useState(false);
  const cardId = React.useRef<string | null>(null);
  const dirty = React.useRef(false);
  const latest = React.useRef('');
  const caretLine = React.useRef<number | undefined>(undefined);
  const timer = React.useRef<number | null>(null);
  const area = React.useRef<HTMLTextAreaElement | null>(null);
  const pendingCaret = React.useRef<number | null>(null);

  if (notes) cardId.current = notes.id;

  // The saved notes, until something is typed here; then what is typed wins.
  const saved = notes ? readText(notes.text) : '';
  React.useEffect(() => {
    if (load.status !== 'ready' || dirty.current) return;
    setText(saved);
    latest.current = saved;
  }, [load.status, saved]);

  const save = React.useCallback(
    async (final: boolean) => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      const value = latest.current;
      if (!dirty.current && !final) return;
      let id = cardId.current;
      if (!id) {
        if (value.trim().length === 0) return;
        id = (await ensureNotes(deps, container, workId, itemId)).id;
        cardId.current = id;
      }
      let made: Awaited<ReturnType<typeof saveNotes>>;
      try {
        made = await saveNotes(deps, container, id, value, final ? {} : { writingLine: caretLine.current });
      } catch (error) {
        setUnsaved(true);
        throw error;
      }
      setUnsaved(false);
      if (latest.current === value) dirty.current = false;
      if (made.length > 0) setPlaced((n) => n + made.length);
    },
    [deps, container, workId, itemId],
  );

  // Leaving the slides (closing the card) keeps what was written and asks what is left.
  const saveRef = React.useRef(save);
  saveRef.current = save;
  React.useEffect(() => () => void saveRef.current(true).catch(() => undefined), []);

  React.useLayoutEffect(() => {
    if (pendingCaret.current === null || !area.current) return;
    area.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  });

  const onChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const before = latest.current;
    let next = e.target.value;
    let caret = e.target.selectionStart ?? next.length;
    const tagged = tagNewParagraph(before, next, caret, props.page);
    // The page tag never pushes the notes past what one card can hold.
    if (tagged && tagged.text.length <= MAX_TEXT_LENGTH) {
      next = tagged.text;
      caret = tagged.caret;
      pendingCaret.current = caret;
    }
    latest.current = next;
    dirty.current = true;
    caretLine.current = lineAt(next, caret);
    setText(next);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(false).catch(() => undefined), SAVE_AFTER_MS);
  };

  const onCaret = (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
    const target = e.currentTarget;
    const line = lineAt(target.value, target.selectionStart ?? 0);
    const moved = caretLine.current !== undefined && line !== caretLine.current;
    caretLine.current = line;
    // A finished line may hold a question: place it now rather than after a pause.
    if (moved && dirty.current) void save(false).catch(() => undefined);
  };

  const onClick = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    const target = e.currentTarget;
    const page = pageAtLine(target.value.split('\n'), lineAt(target.value, target.selectionStart ?? 0));
    if (page !== undefined && page !== props.page) props.onPage(page);
  };

  return (
    <section className="notes-beside" aria-label={t('notes.title')} data-testid="notes-beside">
      <header className="notes-beside__bar">
        <span className="notes-beside__title">{t('notes.title')}</span>
        {placed > 0 && (
          <span className="notes-beside__placed" role="status" data-testid="notes-questions-placed">
            {t('notes.questionsPlaced', { count: placed })}
          </span>
        )}
        {unsaved && (
          <span className="notes-beside__warn" role="alert" data-testid="notes-unsaved">
            {t('notes.unsaved')}
          </span>
        )}
      </header>
      <textarea
        ref={area}
        className="notes-beside__text"
        value={text ?? ''}
        disabled={text === null}
        placeholder={t('notes.placeholder')}
        maxLength={MAX_TEXT_LENGTH}
        aria-label={t('notes.title')}
        onChange={onChange}
        onKeyUp={onCaret}
        onClick={(e) => {
          onCaret(e);
          onClick(e);
        }}
        onBlur={() => void save(true).catch(() => undefined)}
        // Typing here must not move or delete cards on the board.
        onKeyDown={(e) => e.stopPropagation()}
        data-testid="notes-text"
        data-board-ui=""
      />
      {text !== null && MAX_TEXT_LENGTH - text.length <= NOTES_ROOM_WARNING && (
        <p className="notes-beside__room" role="status" data-testid="notes-room">
          {t('notes.roomLeft', { count: MAX_TEXT_LENGTH - text.length })}
        </p>
      )}
    </section>
  );
}
