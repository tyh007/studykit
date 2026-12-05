/**
 * StudyKit v0.4 — `features/research/project-home/RisksSection`
 *
 * Inline "Add a risk or assumption" affordance.
 * The form lets the user pick `risk` (with a
 * `severity`) or `assumption` (no severity), write
 * a short title, and optionally fill a body +
 * mitigation. Saving calls the `createRisk` use
 * case; the canonical row is a `ResearchRisk`.
 */

import React from 'react';
import { Button } from '../../../shared/ui/Button';
import { Pill } from '../../../shared/ui/Pill';
import { Surface } from '../../../shared/ui/Surface';
import { useT } from '../../../shared/i18n';
import type { ResearchRisk, ResearchRiskKind } from '../../../domain/researchDesign';

export interface RisksSectionProps {
  readonly risks: readonly ResearchRisk[];
  readonly showForm: boolean;
  readonly formKind: ResearchRiskKind;
  readonly formTitle: string;
  readonly formBody: string;
  readonly formSeverity: 'low' | 'medium' | 'high';
  readonly formMitigation: string;
  readonly onKindChange: (k: ResearchRiskKind) => void;
  readonly onTitleChange: (v: string) => void;
  readonly onBodyChange: (v: string) => void;
  readonly onSeverityChange: (s: 'low' | 'medium' | 'high') => void;
  readonly onMitigationChange: (v: string) => void;
  readonly onOpen: () => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}

export function RisksSection(props: RisksSectionProps): React.ReactElement {
  const t = useT();
  return (
    <Surface
      data-testid="project-home-risks"
      style={{ padding: '0.75rem', borderRadius: '0.5rem' }}
    >
      <header className="rd-row">
        <h2 className="rd-h3">{t('ph.risk.title')}</h2>
        <div style={{ flex: 1 }} />
        {!props.showForm && (
          <Button
            variant="ghost"
            size="sm"
            onClick={props.onOpen}
            data-testid="project-home-new-risk"
            aria-label={t('ph.risk.add')}
          >
            {t('common.add')}
          </Button>
        )}
      </header>
      {props.showForm && (
        <div data-testid="project-home-new-risk-form" className="rd-inline-form">
          <select
            className="rd-select"
            value={props.formKind}
            onChange={(e) => props.onKindChange(e.currentTarget.value as ResearchRiskKind)}
            data-testid="project-home-new-risk-kind"
            aria-label={t('ph.risk.kind')}
          >
            <option value="risk">{t('ph.risk.kind.risk')}</option>
            <option value="assumption">{t('ph.risk.kind.assumption')}</option>
          </select>
          <input
            type="text"
            className="rd-input"
            placeholder={t('ph.risk.titlePlaceholder')}
            value={props.formTitle}
            onChange={(e) => props.onTitleChange(e.currentTarget.value)}
            data-testid="project-home-new-risk-title"
            aria-label={t('ph.risk.titleLabel')}
          />
          <textarea
            className="rd-textarea"
            placeholder={t('ph.risk.bodyPlaceholder')}
            value={props.formBody}
            onChange={(e) => props.onBodyChange(e.currentTarget.value)}
            data-testid="project-home-new-risk-body"
            rows={2}
            aria-label={t('ph.risk.body')}
          />
          {props.formKind === 'risk' && (
            <select
              className="rd-select"
              value={props.formSeverity}
              onChange={(e) => props.onSeverityChange(e.currentTarget.value as 'low' | 'medium' | 'high')}
              data-testid="project-home-new-risk-severity"
              aria-label={t('ph.risk.severity')}
            >
              <option value="low">{t('ph.risk.severity.low')}</option>
              <option value="medium">{t('ph.risk.severity.medium')}</option>
              <option value="high">{t('ph.risk.severity.high')}</option>
            </select>
          )}
          <input
            type="text"
            className="rd-input"
            placeholder={t('ph.risk.mitigationPlaceholder')}
            value={props.formMitigation}
            onChange={(e) => props.onMitigationChange(e.currentTarget.value)}
            data-testid="project-home-new-risk-mitigation"
            aria-label={t('ph.risk.mitigationLabel')}
          />
          <div className="rd-inline-form-actions">
            <Button
              variant="ghost"
              size="sm"
              onClick={props.onCancel}
              data-testid="project-home-new-risk-cancel"
            >
              {t('research.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={props.onSave}
              disabled={props.formTitle.trim().length === 0}
              data-testid="project-home-new-risk-save"
            >
              {t('common.save')}
            </Button>
          </div>
        </div>
      )}
      {props.risks.length === 0 ? (
        <p className="rd-dep-empty">{t('ph.risk.empty')}</p>
      ) : (
        <ul className="rd-list">
          {props.risks.map((r) => (
            <li
              key={r.id}
              data-testid="project-home-risk-row"
              data-risk-id={r.id}
              className="rd-list-item"
              style={{ flexDirection: 'column', alignItems: 'flex-start' }}
            >
              <div className="rd-row" style={{ width: '100%' }}>
                <Pill data-testid="project-home-risk-kind">{t(`enum.riskKind.${r.kind}`)}</Pill>
                {r.severity && <Pill data-testid="project-home-risk-severity">{t(`enum.severity.${r.severity}`)}</Pill>}
                <span style={{ flex: 1 }}>{r.title}</span>
              </div>
              {r.body && <div className="rd-list-item-meta">{r.body}</div>}
              {r.mitigation && (
                <div className="rd-list-item-sub">{t('ph.risk.mitigation', { text: r.mitigation })}</div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Surface>
  );
}
