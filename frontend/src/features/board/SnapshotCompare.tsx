/**
 * v0.6 W5 (plan §5): "what changed since the last meeting" — a board
 * snapshot compared with the board now, or with a later snapshot, in
 * words: what was decided and overturned, which disagreements were
 * settled, which points were reworded, which cards came and went.
 */

import React from 'react';
import type { BoardSnapshot } from '../../domain/board';
import type { CanvasObjectRef } from '../../domain/canvas';
import type { Decision } from '../../domain/conversation';
import { readText } from '../../domain/text';
import { compareMoments, isEmptyDiff, type BoardMoment, type CardChange } from '../../application/board/snapshots';
import { useT, type MessageKey } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';

export interface SnapshotCompareProps {
  /** Oldest first. */
  readonly snapshots: readonly BoardSnapshot[];
  readonly now: BoardMoment;
  readonly decisions: readonly Decision[];
  /** Whether a card is on the board now (rows for those lead to it). */
  readonly onBoard: (ref: CanvasObjectRef) => boolean;
  readonly onShowCard: (ref: CanvasObjectRef) => void;
  readonly onClose: () => void;
}

const STATE_LABEL: Record<string, MessageKey> = {
  open: 'board.compare.state.open',
  settled: 'board.compare.state.settled',
  active: 'board.compare.state.active',
  overturned: 'board.compare.state.overturned',
};

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** A snapshot by its label (a meeting's has the date in it), else by when it was kept. */
function snapshotName(s: BoardSnapshot): string {
  return s.label.trim() || when(s.takenAt);
}

export function SnapshotCompare(props: SnapshotCompareProps): React.ReactElement {
  const t = useT();
  const { snapshots } = props;
  const [fromId, setFromId] = React.useState(() => snapshots[snapshots.length - 1]?.id ?? '');
  const [toId, setToId] = React.useState('now');
  const from = snapshots.find((s) => s.id === fromId) ?? snapshots[snapshots.length - 1] ?? null;
  const later = from ? snapshots.filter((s) => s.takenAt > from.takenAt) : [];
  const to = toId === 'now' ? props.now : later.find((s) => s.id === toId) ?? props.now;
  const diff = React.useMemo(() => (from ? compareMoments(from, to) : null), [from, to]);
  const decisionText = (id: string): string => {
    const d = props.decisions.find((x) => x.id === id);
    return d ? readText(d.statement) : t('board.compare.someDecision');
  };
  const titleOf = (c: CardChange): string => c.title || t('board.compare.untitled');
  const show = (ref: CanvasObjectRef): (() => void) | undefined => (props.onBoard(ref) ? () => props.onShowCard(ref) : undefined);

  return (
    <aside className="board-compare" aria-label={t('board.compare.title')} data-testid="board-compare">
      <header className="board-compare__head">
        <Icon name="restore" size="sm" />
        <h2>{t('board.compare.title')}</h2>
        <button type="button" className="board-compare__close" onClick={props.onClose} aria-label={t('board.compare.close')} title={t('board.compare.close')} data-testid="board-compare-close">
          <Icon name="close" size="sm" />
        </button>
      </header>
      {!from || !diff ? (
        <p className="board-compare__empty">{t('board.compare.none')}</p>
      ) : (
        <>
          <div className="board-compare__pick">
            <label>
              <span>{t('board.compare.from')}</span>
              <select
                value={from.id}
                onChange={(e) => {
                  setFromId(e.target.value);
                  setToId('now');
                }}
                data-testid="board-compare-from"
              >
                {[...snapshots].reverse().map((s) => (
                  <option key={s.id} value={s.id}>
                    {snapshotName(s)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t('board.compare.to')}</span>
              <select value={toId} onChange={(e) => setToId(e.target.value)} data-testid="board-compare-to">
                <option value="now">{t('board.compare.now')}</option>
                {later.map((s) => (
                  <option key={s.id} value={s.id}>
                    {snapshotName(s)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {isEmptyDiff(diff) ? (
            <p className="board-compare__empty" data-testid="board-compare-same">
              {t('board.compare.same')}
            </p>
          ) : (
            <div className="board-compare__body">
              <Section title={t('board.compare.decided')} testId="compare-decided">
                {diff.decided.map((id) => (
                  <Row key={id} text={decisionText(id)} onClick={show({ kind: 'decision', id })} />
                ))}
              </Section>
              <Section title={t('board.compare.overturned')} testId="compare-overturned">
                {diff.overturned.map((id) => (
                  <Row key={id} text={decisionText(id)} onClick={show({ kind: 'decision', id })} />
                ))}
              </Section>
              <Section title={t('board.compare.changedState')} testId="compare-state">
                {diff.changedState
                  .filter((c) => c.ref.kind !== 'decision')
                  .map((c) => (
                    <Row
                      key={`${c.ref.kind}:${c.ref.id}`}
                      text={t('board.compare.stateChange', {
                        title: titleOf(c),
                        before: STATE_LABEL[c.before] ? t(STATE_LABEL[c.before]!) : c.before,
                        after: STATE_LABEL[c.after] ? t(STATE_LABEL[c.after]!) : c.after,
                      })}
                      onClick={show(c.ref)}
                    />
                  ))}
              </Section>
              <Section title={t('board.compare.reworded')} testId="compare-reworded">
                {diff.reworded.map((c) => (
                  <Row key={`${c.ref.kind}:${c.ref.id}`} text={t('board.compare.rewordedRow', { before: c.before, after: titleOf(c) })} onClick={show(c.ref)} />
                ))}
              </Section>
              <Section title={t('board.compare.added')} testId="compare-added">
                {diff.added.map((c) => (
                  <Row key={`${c.ref.kind}:${c.ref.id}`} text={titleOf(c)} onClick={show(c.ref)} />
                ))}
              </Section>
              <Section title={t('board.compare.removed')} testId="compare-removed">
                {diff.removed.map((c) => (
                  <Row key={`${c.ref.kind}:${c.ref.id}`} text={titleOf(c)} />
                ))}
              </Section>
              {diff.moved > 0 && <p className="board-compare__moved">{t('board.compare.moved', { count: diff.moved })}</p>}
            </div>
          )}
        </>
      )}
    </aside>
  );
}

function Section(props: { title: string; testId: string; children: React.ReactNode[] }): React.ReactElement | null {
  const items = props.children.filter(Boolean);
  if (items.length === 0) return null;
  return (
    <section className="board-compare__section" data-testid={props.testId}>
      <h3>
        {props.title}
        <span className="board-compare__count">{items.length}</span>
      </h3>
      <ul>{items}</ul>
    </section>
  );
}

function Row(props: { text: string; onClick?: (() => void) | undefined }): React.ReactElement {
  return (
    <li>
      {props.onClick ? (
        <button type="button" className="board-compare__row is-link" onClick={props.onClick}>
          {props.text}
        </button>
      ) : (
        <span className="board-compare__row">{props.text}</span>
      )}
    </li>
  );
}
