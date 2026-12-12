/**
 * A paragraph changed here and by someone else at the same time (plan
 * §7.6): both versions side by side, and the writer picks theirs, mine,
 * or writes a mix. Used by the writing card and the document editor.
 */

import React from 'react';
import './writing.css';
import { useResearchDeps } from '../research/researchContext';
import { useT } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';
import { updateStatement } from '../../application/output/outputUseCases';
import type { KeptAside } from '../../application/sync/keptAside';
import type { WritingCollab, WritingPerson } from './collab';

/** Both versions of a paragraph changed at once; the writer picks (plan §7.6). */
export function KeptChoice(props: {
  kept: KeptAside;
  holder: WritingPerson | null;
  collab: WritingCollab;
  nameOf: (userId: string | undefined | null) => string;
  statementId: string;
  attempt: (work: () => Promise<unknown>) => Promise<void>;
}): React.ReactElement {
  const t = useT();
  const { repository } = useResearchDeps();
  const { kept, collab } = props;
  const theirs = typeof kept.theirs.body === 'string' ? kept.theirs.body : '';
  const mine = typeof kept.mine.body === 'string' ? kept.mine.body : '';
  const who = props.nameOf(kept.theirsBy);
  const [merging, setMerging] = React.useState<string | null>(null);
  const blocked = Boolean(props.holder) || !collab.canWrite;
  const write = (body: string) =>
    props.attempt(async () => {
      collab.acquire(props.statementId);
      try {
        await updateStatement(repository, { statementId: props.statementId, body });
      } finally {
        collab.release(props.statementId);
      }
      collab.resolveKept(props.statementId);
    });
  return (
    <div className="writer__kept" role="group" aria-label={t('writing.kept.title', { name: who })} data-testid="writer-kept">
      <p className="writer__kept-title">
        <Icon name="warning" size="sm" /> {t('writing.kept.title', { name: who })}
      </p>
      <div className="writer__kept-versions">
        <figure>
          <figcaption>{t('writing.kept.theirs', { name: who })}</figcaption>
          <p>{theirs}</p>
        </figure>
        <figure>
          <figcaption>{t('writing.kept.mine')}</figcaption>
          <p data-testid="writer-kept-mine">{mine}</p>
        </figure>
      </div>
      {merging !== null ? (
        <>
          <textarea className="writer__paragraph-input" value={merging} onChange={(e) => setMerging(e.target.value)} rows={4} aria-label={t('writing.kept.merge')} data-testid="writer-kept-merge-text" />
          <p className="writer__kept-actions">
            <button type="button" className="writer__button is-primary" disabled={blocked || !merging.trim()} onClick={() => void write(merging.trim())} data-testid="writer-kept-merge-save">
              {t('writing.kept.saveMerged')}
            </button>
            <button type="button" className="writer__button" onClick={() => setMerging(null)}>
              {t('writing.kept.cancel')}
            </button>
          </p>
        </>
      ) : (
        <p className="writer__kept-actions">
          <button type="button" className="writer__button" disabled={blocked} onClick={() => collab.resolveKept(props.statementId)} data-testid="writer-kept-theirs">
            {t('writing.kept.useTheirs', { name: who })}
          </button>
          <button type="button" className="writer__button is-primary" disabled={blocked} onClick={() => void write(mine)} data-testid="writer-kept-mine-use">
            {t('writing.kept.useMine')}
          </button>
          <button type="button" className="writer__button" disabled={blocked} onClick={() => setMerging(`${theirs}\n\n${mine}`)} data-testid="writer-kept-merge">
            {t('writing.kept.merge')}
          </button>
          {props.holder && <span className="writer__who">{t('writing.paragraph.heldBy', { name: props.holder.name })}</span>}
        </p>
      )}
    </div>
  );
}
