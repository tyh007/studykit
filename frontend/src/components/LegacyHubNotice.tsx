/**
 * v0.5 P7b — what the v0.3 interface shows where the old literature hub
 * (Library, Canvas) used to be. Papers, highlights, notes and canvases
 * now live in Research projects; the old ones are brought in from the
 * Research home page (ADR-004). Nothing on the server is deleted.
 */

import React from 'react';
import { setFeatureFlagOverride, type FeatureFlagId } from '../app/feature-flags';

/** The same set the desktop app opens with. */
const NEW_INTERFACE: readonly FeatureFlagId[] = ['v04Shell', 'v04Assistant', 'v04Study', 'v04Research', 'v04Canvas', 'v05Workbench'];

export function openNewInterface(): void {
  for (const flag of NEW_INTERFACE) setFeatureFlagOverride(flag, true);
  window.location.hash = '#/research';
  window.location.reload();
}

export function LegacyHubNotice(props: { readonly mode: 'literature' | 'canvas'; readonly compact?: boolean }): React.ReactElement {
  const what = props.mode === 'canvas' ? 'The research canvas' : 'The literature library';
  if (props.compact) {
    return (
      <p className="text-sm text-muted" style={{ padding: '0.75rem 0.5rem' }} data-testid="legacy-hub-notice-compact">
        {what} has moved to Research.
      </p>
    );
  }
  return (
    <div className="empty-state" data-testid="legacy-hub-notice">
      <h2>{what} is now part of Research</h2>
      <p>
        Papers, highlights, notes and canvases live in Research projects, where highlights become excerpts you check at the page and
        your canvas sits next to your argument.
      </p>
      <p>
        Your old projects are still here. On the Research home page, choose <strong>Bring it in</strong> next to each one: it copies
        papers, highlights, notes, AI summaries and canvases into a Research project, and says what it left out.
      </p>
      <button type="button" className="btn btn-primary" onClick={openNewInterface} data-testid="legacy-hub-open-research">
        Open Research
      </button>
      <p className="text-sm text-muted" style={{ marginTop: '0.5rem' }}>
        This switches this browser to the new interface, the one the desktop app uses.
      </p>
    </div>
  );
}
