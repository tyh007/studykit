/**
 * The header's Backup button on desktop. It says what happened: a backup
 * takes a moment and used to finish without a word (v0.5 alpha
 * walkthrough), so people couldn't tell whether it had worked.
 */

import React from 'react';
import type { BackupSummary } from '../../platforms/desktop';
import { useT } from '../../shared/i18n';

type BackupState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'working' }
  | { readonly kind: 'done'; readonly path: string }
  | { readonly kind: 'failed'; readonly message: string | null };

export function BackupButton(props: { readonly createBackup: () => Promise<BackupSummary | null> }): React.ReactElement {
  const t = useT();
  const [state, setState] = React.useState<BackupState>({ kind: 'idle' });
  const mounted = React.useRef(true);
  React.useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  React.useEffect(() => {
    if (state.kind !== 'done') return;
    const timer = window.setTimeout(() => setState({ kind: 'idle' }), 6000);
    return () => window.clearTimeout(timer);
  }, [state]);

  const run = async (): Promise<void> => {
    setState({ kind: 'working' });
    try {
      const summary = await props.createBackup();
      if (!mounted.current) return;
      setState(summary ? { kind: 'done', path: summary.path } : { kind: 'failed', message: null });
    } catch (error) {
      if (!mounted.current) return;
      setState({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  };

  // `null` means "not available here"; other messages come from the
  // desktop layer and are shown as they are.
  const failure = state.kind === 'failed' ? state.message ?? t('backup.unavailable') : '';
  const label =
    state.kind === 'working'
      ? t('backup.working')
      : state.kind === 'done'
        ? t('backup.done')
        : state.kind === 'failed'
          ? t('backup.failed')
          : t('backup.idle');
  const title =
    state.kind === 'done'
      ? t('backup.title.done', { path: state.path })
      : state.kind === 'failed'
        ? t('backup.title.failed', { message: failure })
        : t('backup.title.idle');
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => void run()}
        disabled={state.kind === 'working'}
        title={title}
        data-testid="v04-backup"
        data-state={state.kind}
      >
        {label}
      </button>
      <span className="sk-visually-hidden" role="status" aria-live="polite">
        {state.kind === 'done'
          ? t('backup.announce.done', { detail: title })
          : state.kind === 'failed'
            ? t('backup.announce.failed', { message: failure })
            : ''}
      </span>
    </>
  );
}
