/**
 * v0.6 — the header entry to the AI settings, shown when signed in to an
 * account (key kept on the server) or in the desktop app's local
 * workspace (key kept on this computer). The panel loads only when opened.
 */

import React from 'react';
import { literatureAiApi } from '../../application/dataApi';
import type { AiSettingsApi } from '../../application/ai/aiSettings';
import { useT } from '../../shared/i18n';

const AiSettingsPanel = React.lazy(() => import('../../features/settings/AiSettingsPanel').then((m) => ({ default: m.AiSettingsPanel })));

export function AiSettingsButton(props: { readonly api?: AiSettingsApi; readonly keyPlace?: 'server' | 'device' } = {}): React.ReactElement {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement | null>(null);
  const close = React.useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);
  return (
    <>
      <button ref={trigger} type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)} data-testid="v04-ai-settings">
        {t('aiSettings.button')}
      </button>
      {open ? (
        <React.Suspense fallback={null}>
          <AiSettingsPanel api={props.api ?? (literatureAiApi as unknown as AiSettingsApi)} keyPlace={props.keyPlace} onClose={close} />
        </React.Suspense>
      ) : null}
    </>
  );
}
