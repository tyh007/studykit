/**
 * StudyKit v0.4 — `features/research/project-home/LivingBriefCard`
 *
 * Compact freeform "Living Brief" editor on the
 * Project Home. The brief is the user's *project
 * goal* — it is intentionally separate from
 * ResearchQuestion; a project may exist before any
 * question is asked. The card is editable; the
 * `Save` button enables when the text differs from
 * the persisted value.
 */

import React from 'react';
import { Button } from '../../../shared/ui/Button';
import { Surface } from '../../../shared/ui/Surface';
import { useT } from '../../../shared/i18n';

export interface LivingBriefCardProps {
  readonly brief: string;
  readonly dirty: boolean;
  readonly onChange: (v: string) => void;
  readonly onSave: () => void;
}

export function LivingBriefCard(props: LivingBriefCardProps): React.ReactElement {
  const t = useT();
  return (
    <Surface
      data-testid="project-home-living-brief"
      style={{ padding: '1rem', borderRadius: '0.5rem' }}
    >
      <h2 className="rd-h3">{t('research.home.brief')}</h2>
      <p className="rd-hint">{t('ph.brief.hint')}</p>
      <textarea
        data-testid="project-home-brief-input"
        value={props.brief}
        onChange={(e) => props.onChange(e.currentTarget.value)}
        placeholder={t('research.home.briefPlaceholder')}
        rows={4}
        className="rd-textarea"
        aria-label={t('research.home.brief')}
      />
      <div className="rd-row-end" style={{ marginTop: '0.5rem' }}>
        <Button
          variant="primary"
          size="sm"
          onClick={props.onSave}
          disabled={!props.dirty}
          data-testid="project-home-brief-save"
        >
          {props.dirty ? t('ph.brief.save') : t('ph.brief.saved')}
        </Button>
      </div>
    </Surface>
  );
}
