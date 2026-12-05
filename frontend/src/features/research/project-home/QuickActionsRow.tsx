import React from 'react';
import { Button } from '../../../shared/ui/Button';
import { useT } from '../../../shared/i18n';

export interface QuickActionsRowProps {
  readonly continueLabel: string;
  readonly onContinue: () => void;
  readonly onOpenDiscovery: () => void;
  readonly onOpenLibrary: () => void;
  readonly onOpenEvidence: () => void;
  readonly onOpenDesign: () => void;
  readonly onOpenBoard?: () => void;
  readonly onCreateOutput: () => void;
}

/** Intent-first project actions; entity choices stay behind Add/Develop. */
export function QuickActionsRow(props: QuickActionsRowProps): React.ReactElement {
  const t = useT();
  const [addOpen, setAddOpen] = React.useState(false);
  return (
    <section data-testid="project-home-quick-actions" className="rd-card project-momentum">
      <div className="rd-row project-momentum-primary">
        <Button variant="primary" size="md" onClick={props.onContinue} data-testid="project-home-continue">
          {props.continueLabel}
        </Button>
        <Button
          variant="secondary"
          size="md"
          onClick={() => setAddOpen((current) => !current)}
          aria-expanded={addOpen}
          aria-controls="project-home-add-menu"
          data-testid="project-home-add"
        >
          {t('common.add')}
        </Button>
      </div>
      {addOpen ? (
        <div id="project-home-add-menu" className="project-add-menu" aria-label={t('ph.add.menu')}>
          <Button variant="ghost" size="sm" onClick={props.onOpenLibrary} data-testid="project-home-action-library">{t('ph.add.sources')}</Button>
          <Button variant="ghost" size="sm" onClick={props.onOpenDiscovery} data-testid="project-home-action-discovery">{t('ph.add.search')}</Button>
          <Button variant="ghost" size="sm" onClick={props.onOpenEvidence} data-testid="project-home-action-evidence">{t('ph.add.evidence')}</Button>
          {props.onOpenBoard ? <Button variant="ghost" size="sm" onClick={props.onOpenBoard} data-testid="project-home-action-board">{t('ph.add.board')}</Button> : null}
          <Button variant="ghost" size="sm" onClick={props.onOpenDesign} data-testid="project-home-action-design">{t('ph.add.design')}</Button>
          <Button variant="ghost" size="sm" onClick={props.onCreateOutput}>{t('ph.add.output')}</Button>
        </div>
      ) : null}
    </section>
  );
}
