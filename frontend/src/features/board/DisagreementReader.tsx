/**
 * v0.6 W5 (plan §4.3): a disagreement opened in its card. The question,
 * each view with who holds it, the message where it was put and the
 * checked excerpts behind it; adding views and excerpts while it is
 * open; settling it with a written outcome, which stays on record, and
 * in the same step, if wanted, a decision card.
 *
 * The rules are P5a's: only a view backed by a checked excerpt can
 * prevail; "both partly / neither" needs only the outcome; a settled
 * disagreement is never reopened.
 */

import React from 'react';
import { useT, errorDetail } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';
import { authorLine } from './ObjectCardBody';
import type { BoardContent, BoardDisagreement, BoardDisagreementPosition, DisagreementOps } from './content';

export interface DisagreementReaderProps {
  readonly disagreement: BoardDisagreement | null;
  readonly content: BoardContent;
  readonly names: Readonly<Record<string, string>>;
  readonly me: string;
  readonly ops?: DisagreementOps;
  /** Where a decision made from it goes on the board. */
  readonly decisionAt: { readonly x: number; readonly y: number };
  readonly onClose: () => void;
  readonly onOpenSource?: (workId: string, page?: number) => void;
  readonly onShowMessage?: (messageId: string) => void;
  readonly onShowDecision?: (decisionId: string) => void;
}

/** What sync and the use cases store for a source with no title. */
const UNTITLED_SOURCE = 'Untitled source';

export function DisagreementReader(props: DisagreementReaderProps): React.ReactElement {
  const t = useT();
  const { disagreement: d, ops } = props;
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    setProblem(null);
    setBusy(true);
    try {
      await work();
      return true;
    } catch (e) {
      setProblem(t('board.dispute.failed', { message: errorDetail(e) }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const nameOf = (p: BoardDisagreementPosition): string =>
    p.holderId ? (p.holderId === props.me ? t('conversation.author.you') : props.names[p.holderId] ?? (p.holder || t('board.dispute.someone'))) : p.holder || t('board.dispute.someone');

  const open = d?.status === 'open';
  const contribute = Boolean(ops?.canContribute) && open;
  const manage = Boolean(ops?.canManage) && open;

  return (
    <div className="dispute" data-card-reader="" data-testid="dispute" onKeyDown={(e) => e.key === 'Escape' && props.onClose()}>
      <div className="dispute__bar" data-board-grip="">
        <span className="dispute__tag">
          <Icon name="dispute" size="sm" /> {t('board.dispute.kind')}
          {d && <span className="board-card__badge">{d.status === 'settled' ? t('board.dispute.settled') : t('board.dispute.open')}</span>}
        </span>
        <button type="button" className="dispute__icon" onClick={props.onClose} title={t('board.dispute.close')} aria-label={t('board.dispute.close')} data-testid="dispute-close">
          <Icon name="close" size="sm" />
        </button>
      </div>
      {!d ? (
        <p className="dispute__empty">{t('board.card.gone')}</p>
      ) : (
        <div className="dispute__body">
          <h3 className="dispute__question" data-testid="dispute-question">
            {d.question}
          </h3>
          {d.pointTitle && <p className="dispute__about">{t('board.dispute.aboutPoint', { point: d.pointTitle })}</p>}

          <ol className="dispute__views">
            {d.positions.map((p) => (
              <li key={p.id} className={`dispute__view${d.outcome?.positionId === p.id ? ' is-prevailed' : ''}`} data-testid="dispute-view">
                <p className="dispute__holder">
                  {p.holderId === props.me ? t('board.dispute.holdsYours') : t('board.dispute.holds', { name: nameOf(p) })}
                  {d.outcome?.positionId === p.id && <span className="board-card__badge">{t('board.dispute.prevailed')}</span>}
                  {p.fromMessages && p.fromMessages.length > 0 && props.onShowMessage && (
                    <button type="button" className="dispute__link" onClick={() => props.onShowMessage!(p.fromMessages![0]!)} data-testid="dispute-view-message">
                      {t('board.card.fromConversation')}
                    </button>
                  )}
                </p>
                <p className="dispute__stance">{p.stance}</p>
                {p.evidence.length > 0 ? (
                  <ul className="dispute__evidence">
                    {p.evidence.map((e) => {
                      const excerpt = props.content.excerptsById.get(e.evidenceId);
                      const source = excerpt ? props.content.sourcesById.get(excerpt.workId) : undefined;
                      const quote = excerpt?.quote || e.quote;
                      // Records keep the source's name; one without a name was stored as "Untitled source".
                      const kept = e.source && e.source !== UNTITLED_SOURCE ? e.source : '';
                      const where = (source ? authorLine(t, source) || source.title : kept) || t('board.source.untitled');
                      const page = excerpt?.page ?? e.page;
                      return (
                        <li key={e.evidenceId} data-testid="dispute-evidence">
                          <button
                            type="button"
                            className="dispute__quote"
                            disabled={!excerpt || !props.onOpenSource}
                            onClick={() => excerpt && props.onOpenSource?.(excerpt.workId, page)}
                          >
                            “{quote}”
                            <span className="dispute__where">{page !== undefined ? t('board.excerpt.citation', { source: where, page }) : where}</span>
                          </button>
                          {contribute && (ops!.canManage || p.authorId === props.me) && (
                            <button
                              type="button"
                              className="dispute__icon"
                              disabled={busy}
                              onClick={() => void run(() => ops!.detach({ disagreementId: d.id, positionId: p.id, evidenceId: e.evidenceId }))}
                              title={t('board.dispute.detach')}
                              aria-label={t('board.dispute.detach')}
                            >
                              <Icon name="remove" size="sm" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="dispute__muted">{t('board.dispute.noEvidence')}</p>
                )}
                {contribute && (ops!.canManage || p.authorId === props.me) && (
                  <AttachExcerpt
                    content={props.content}
                    exclude={p.evidence.map((e) => e.evidenceId)}
                    disabled={busy}
                    onAttach={(evidenceId) => void run(() => ops!.attach({ disagreementId: d.id, positionId: p.id, evidenceId }))}
                  />
                )}
              </li>
            ))}
          </ol>

          {contribute && <AddView names={props.names} me={props.me} manage={manage} disabled={busy} onAdd={(stance, holderId) => run(() => ops!.addPosition({ disagreementId: d.id, stance, holderId }))} />}

          {d.outcome ? (
            <div className="dispute__outcome" data-testid="dispute-outcome">
              <p className="dispute__label">{t('board.dispute.outcomeTitle')}</p>
              <p>{d.outcome.summary}</p>
              <p className="dispute__muted">
                {d.outcome.settledBy === props.me
                  ? t('board.dispute.settledByYou', { date: d.outcome.settledAt.slice(0, 10) })
                  : t('board.dispute.settledBy', { name: props.names[d.outcome.settledBy] ?? t('board.dispute.someone'), date: d.outcome.settledAt.slice(0, 10) })}
              </p>
              {d.decisionId && props.onShowDecision && (
                <button type="button" className="dispute__link" onClick={() => props.onShowDecision!(d.decisionId!)} data-testid="dispute-decision">
                  {t('board.dispute.toDecision')}
                </button>
              )}
            </div>
          ) : manage ? (
            <Settle
              positions={d.positions}
              nameOf={nameOf}
              disabled={busy}
              onSettle={(summary, positionId, decide) => run(() => ops!.settle({ disagreementId: d.id, summary, positionId, decide, at: props.decisionAt }))}
            />
          ) : (
            open && <p className="dispute__muted">{t('board.dispute.onlyManagers')}</p>
          )}
          {problem && (
            <p className="dispute__problem" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function AttachExcerpt(props: { content: BoardContent; exclude: readonly string[]; disabled: boolean; onAttach: (evidenceId: string) => void }): React.ReactElement | null {
  const t = useT();
  const options = [...props.content.excerptsById.values()].filter((e) => e.verified && !props.exclude.includes(e.id));
  if (options.length === 0) return <p className="dispute__muted">{t('board.dispute.noChecked')}</p>;
  return (
    <select
      className="dispute__attach"
      value=""
      disabled={props.disabled}
      onChange={(e) => e.target.value && props.onAttach(e.target.value)}
      aria-label={t('board.dispute.attach')}
      data-testid="dispute-attach"
    >
      <option value="">{t('board.dispute.attach')}</option>
      {options.map((e) => {
        const source = props.content.sourcesById.get(e.workId);
        const quote = e.quote.length > 70 ? `${e.quote.slice(0, 69)}…` : e.quote;
        return (
          <option key={e.id} value={e.id}>
            {source ? t('board.dispute.option', { quote, source: e.page !== undefined ? t('board.excerpt.citation', { source: source.title, page: e.page }) : source.title }) : quote}
          </option>
        );
      })}
    </select>
  );
}

function AddView(props: {
  names: Readonly<Record<string, string>>;
  me: string;
  /** Managers may write down someone else's view. */
  manage: boolean;
  disabled: boolean;
  onAdd: (stance: string, holderId: string | null) => Promise<boolean>;
}): React.ReactElement {
  const t = useT();
  const [stance, setStance] = React.useState('');
  const [holder, setHolder] = React.useState(props.me);
  const others = Object.keys(props.names).filter((id) => id !== props.me);
  return (
    <form
      className="dispute__add"
      onSubmit={(e) => {
        e.preventDefault();
        const text = stance.trim();
        if (!text) return;
        void props.onAdd(text, holder || null).then((ok) => ok && setStance(''));
      }}
    >
      <textarea
        className="dispute__input"
        value={stance}
        rows={2}
        placeholder={t('board.dispute.addView')}
        aria-label={t('board.dispute.addView')}
        onChange={(e) => setStance(e.target.value)}
        data-testid="dispute-add-view"
      />
      <span className="dispute__row">
        {props.manage && others.length > 0 && (
          <select value={holder} onChange={(e) => setHolder(e.target.value)} aria-label={t('board.dispute.whose')} data-testid="dispute-add-holder">
            <option value={props.me}>{t('board.dispute.mine')}</option>
            {others.map((id) => (
              <option key={id} value={id}>
                {props.names[id]}
              </option>
            ))}
          </select>
        )}
        <button type="submit" className="dispute__button" disabled={props.disabled || !stance.trim()} data-testid="dispute-add-view-save">
          {t('board.dispute.addViewSave')}
        </button>
      </span>
    </form>
  );
}

function Settle(props: {
  positions: readonly BoardDisagreementPosition[];
  nameOf: (p: BoardDisagreementPosition) => string;
  disabled: boolean;
  onSettle: (summary: string, positionId: string | null, decide: boolean) => Promise<boolean>;
}): React.ReactElement {
  const t = useT();
  const [summary, setSummary] = React.useState('');
  const [positionId, setPositionId] = React.useState('');
  const [decide, setDecide] = React.useState(true);
  const backed = props.positions.filter((p) => p.evidence.length > 0);
  return (
    <form
      className="dispute__settle"
      onSubmit={(e) => {
        e.preventDefault();
        void props.onSettle(summary.trim(), positionId || null, decide);
      }}
      data-testid="dispute-settle"
    >
      <p className="dispute__label">{t('board.dispute.settleTitle')}</p>
      <textarea
        className="dispute__input"
        value={summary}
        rows={3}
        placeholder={t('board.dispute.summary')}
        aria-label={t('board.dispute.summary')}
        onChange={(e) => setSummary(e.target.value)}
        data-testid="dispute-summary"
      />
      <label className="dispute__row">
        <span>{t('board.dispute.prevails')}</span>
        <select value={positionId} onChange={(e) => setPositionId(e.target.value)} data-testid="dispute-prevails">
          <option value="">{t('board.dispute.neither')}</option>
          {backed.map((p) => (
            <option key={p.id} value={p.id}>
              {t('status.clash.side', { name: props.nameOf(p), text: p.stance.length > 60 ? `${p.stance.slice(0, 59)}…` : p.stance })}
            </option>
          ))}
        </select>
      </label>
      {backed.length < props.positions.length && <p className="dispute__muted">{t('board.dispute.prevailRule')}</p>}
      <label className="dispute__row">
        <input type="checkbox" checked={decide} onChange={(e) => setDecide(e.target.checked)} data-testid="dispute-decide" />
        <span>{t('board.dispute.decide')}</span>
      </label>
      <button
        type="submit"
        className="dispute__button is-primary"
        disabled={props.disabled || !summary.trim() || props.positions.length === 0}
        data-testid="dispute-settle-save"
      >
        {t('board.dispute.settle')}
      </button>
      {props.positions.length === 0 && <p className="dispute__muted">{t('board.dispute.needView')}</p>}
    </form>
  );
}
