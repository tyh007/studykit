/**
 * v0.5 P7b — what the v0.3 interface shows where the old literature hub
 * (Library, Canvas) used to be. Papers, highlights, notes and canvases
 * now live in Research projects; the old ones are brought in from the
 * Research home page (ADR-004). Nothing on the server is deleted.
 */

import React from 'react';
import { DESKTOP_DEFAULT_FLAGS, setFeatureFlagOverride, type FeatureFlagId } from '../app/feature-flags';
import { useT } from '../shared/i18n';

export function openNewInterface(): void {
  // The same set the desktop app opens with.
  for (const [flag, on] of Object.entries(DESKTOP_DEFAULT_FLAGS)) if (on) setFeatureFlagOverride(flag as FeatureFlagId, true);
  window.location.hash = '#/research';
  window.location.reload();
}

export function LegacyHubNotice(props: { readonly mode: 'literature' | 'canvas'; readonly compact?: boolean }): React.ReactElement {
  const t = useT();
  const what = props.mode === 'canvas' ? t('hub.canvas') : t('hub.library');
  if (props.compact) {
    return (
      <p className="text-sm text-muted" style={{ padding: '0.75rem 0.5rem' }} data-testid="legacy-hub-notice-compact">
        {t('hub.moved', { what })}
      </p>
    );
  }
  return (
    <div className="empty-state" data-testid="legacy-hub-notice">
      <h2>{t('hub.title', { what })}</h2>
      <p>
        {t('hub.body1')}
      </p>
      <p>
        {t('hub.body2a')} <strong>{t('hub.bringIn')}</strong>{t('hub.body2b')}
      </p>
      <button type="button" className="btn btn-primary" onClick={openNewInterface} data-testid="legacy-hub-open-research">
        {t('hub.open')}
      </button>
      <p className="text-sm text-muted" style={{ marginTop: '0.5rem' }}>
        {t('hub.switch')}
      </p>
    </div>
  );
}
