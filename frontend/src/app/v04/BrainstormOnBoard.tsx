/**
 * With the board on (v0.6), a brainstorm's ideas live on the board as
 * cards (plan §7.3). Opening an old brainstorm points there instead,
 * so ideas are not added where the board will not see them.
 *
 * A group brainwriting session not yet revealed is not on the board
 * (its ideas are still private), so it keeps its own editor until
 * it is revealed.
 */

import React from 'react';
import type { Brainstorm } from '../../domain/brainstorm';
import { useResearchDeps } from '../../features/research/researchContext';
import { useT } from '../../shared/i18n';

export interface BrainstormOnBoardProps {
  readonly brainstormId: string;
  readonly onOpenBoard: () => void;
  /** The old editor, for a session still being written. */
  readonly children: React.ReactNode;
}

export function BrainstormOnBoard(props: BrainstormOnBoardProps): React.ReactElement {
  const t = useT();
  const { repository } = useResearchDeps();
  const [brainstorm, setBrainstorm] = React.useState<Brainstorm | null | 'loading'>('loading');
  React.useEffect(() => {
    let live = true;
    repository
      .getBrainstorm(props.brainstormId)
      .then((b) => live && setBrainstorm(b))
      .catch(() => live && setBrainstorm(null));
    return () => {
      live = false;
    };
  }, [repository, props.brainstormId]);

  if (brainstorm === 'loading') {
    return (
      <p className="workbench-loading" role="status">
        {t('brainstormOnBoard.loading')}
      </p>
    );
  }
  if (brainstorm && brainstorm.mode === 'group' && !brainstorm.revealedAt) return <>{props.children}</>;
  return (
    <section className="workbench-note" data-testid="brainstorm-on-board">
      <p>{t('brainstormOnBoard.body')}</p>
      <button type="button" className="btn btn-primary btn-sm" onClick={props.onOpenBoard} data-testid="brainstorm-open-board">
        {t('brainstormOnBoard.open')}
      </button>
    </section>
  );
}
