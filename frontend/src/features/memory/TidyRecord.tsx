/**
 * StudyKit v0.6 memory P2 — what the tidy-up did, on the memory page only
 * (D5: no pop-ups, nothing pushed). One line says how things stand; the
 * record below lists each run and each change, and whoever may change
 * this memory can take a change, or a whole run, back.
 */

import React from 'react';
import { tidyPaused, tidyReadout, undoTidyChange, undoTidyRun } from '../../application/memory/feedbackGate';
import type { BoardDeps } from '../../application/board/boardUseCases';
import type { MemoryItem, TidyChange, TidyOp, TidyRun } from '../../domain/conversation';
import type { EntityContainer } from '../../domain/entityMeta';
import { useI18n, type MessageKey } from '../../shared/i18n';

const OP: Record<TidyOp, MessageKey> = {
  add: 'memory.tidy.op.add',
  stage: 'memory.tidy.op.stage',
  promote: 'memory.tidy.op.promote',
  merge: 'memory.tidy.op.merge',
  supersede: 'memory.tidy.op.supersede',
  reword: 'memory.tidy.op.reword',
  retire: 'memory.tidy.op.retire',
  recheck: 'memory.tidy.op.recheck',
  expire: 'memory.tidy.op.expire',
};

const TRIGGER: Record<TidyRun['trigger'], MessageKey> = {
  quiet: 'memory.tidy.trigger.auto',
  opened: 'memory.tidy.trigger.auto',
  enough: 'memory.tidy.trigger.auto',
  'by-hand': 'memory.tidy.trigger.byHand',
};

const SHOWN_RUNS = 10;

function changeText(c: TidyChange): string {
  const earlier = c.earlier?.length ? `${c.earlier.map((e) => `“${e}”`).join(' + ')} → ` : '';
  return `${earlier}“${c.text}”`;
}

export function TidyRecord(props: {
  readonly deps: BoardDeps;
  readonly container: EntityContainer;
  readonly memories: readonly MemoryItem[];
  readonly runs: readonly TidyRun[];
  readonly cap: number;
  readonly editable: boolean;
  readonly run: (fn: () => Promise<unknown>) => void;
}): React.ReactElement {
  const { t, format } = useI18n();
  const readout = tidyReadout(props.memories, props.runs);
  const paused = tidyPaused(props.runs, Date.now());
  const runs = [...props.runs].filter((r) => r.status !== 'running' || r.changes.length > 0).reverse().slice(0, SHOWN_RUNS);
  return (
    <div className="memory-tidy" data-testid="memory-tidy">
      <p className="memory-tidy__readout" data-testid="memory-tidy-readout">
        {t('memory.tidy.inUse', { count: readout.inUse, cap: props.cap })}
        {' · '}
        {readout.last
          ? t('memory.tidy.last', { date: format.date(readout.last.updatedAt), added: readout.added, merged: readout.merged, retired: readout.retired })
          : t('memory.tidy.never')}
      </p>
      {paused && <p className="memory-tidy__paused">{t('memory.tidy.paused')}</p>}
      {runs.length > 0 && (
        <details className="memory-tidy__record" data-testid="memory-tidy-record">
          <summary>{t('memory.tidy.record', { count: runs.length })}</summary>
          <ol className="memory-tidy__runs">
            {runs.map((r) => {
              const open = r.changes.filter((c) => !c.undone);
              const notSupported = r.dropped.filter((d) => d.why === 'not-supported').length;
              return (
                <li key={r.id} className="memory-tidy__run" data-testid="memory-tidy-run">
                  <p className="memory-tidy__head">
                    {t('memory.tidy.runHead', { date: format.dateTime(r.createdAt), trigger: t(TRIGGER[r.trigger]), tokens: r.usage.input + r.usage.output })}
                    {props.editable && open.length > 1 && (
                      <button type="button" className="memory-link" onClick={() => props.run(() => undoTidyRun(props.deps, props.container, r.id))} data-testid="memory-tidy-undo-run">
                        {t('memory.tidy.undoRun')}
                      </button>
                    )}
                  </p>
                  {r.status === 'failed' && <p className="memory-tidy__problem">{t('memory.tidy.failed', { message: r.problem ?? '' })}</p>}
                  {r.status === 'done' && r.changes.length === 0 && <p className="memory-tidy__none">{t('memory.tidy.nothing')}</p>}
                  {r.changes.length > 0 && (
                    <ul className="memory-tidy__changes">
                      {r.changes.map((c) => (
                        <li key={c.changeId} className={c.undone ? 'is-undone' : ''} data-testid="memory-tidy-change">
                          <span className="memory-tidy__op">{t(OP[c.op])}</span> {changeText(c)}
                          {c.undone ? (
                            <span className="memory-tidy__undone"> {t(c.undone.reason === 'feedback' ? 'memory.tidy.undoneByFeedback' : 'memory.tidy.undone')}</span>
                          ) : (
                            props.editable && (
                              <button
                                type="button"
                                className="memory-link"
                                onClick={() => props.run(() => undoTidyChange(props.deps, props.container, r.id, c.changeId))}
                                data-testid="memory-tidy-undo"
                              >
                                {t('memory.tidy.undo')}
                              </button>
                            )
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {notSupported > 0 && <p className="memory-tidy__none">{t('memory.tidy.dropped', { count: notSupported })}</p>}
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </div>
  );
}
