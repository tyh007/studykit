/**
 * The header's Backup button on desktop. It says what happened: a backup
 * takes a moment and used to finish without a word (v0.5 alpha
 * walkthrough), so people couldn't tell whether it had worked.
 */

import React from 'react';
import type { BackupSummary } from '../../platforms/desktop';

type BackupState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'working' }
  | { readonly kind: 'done'; readonly path: string }
  | { readonly kind: 'failed'; readonly message: string };

export function BackupButton(props: { readonly createBackup: () => Promise<BackupSummary | null> }): React.ReactElement {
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
      setState(summary ? { kind: 'done', path: summary.path } : { kind: 'failed', message: 'Backups are not available here.' });
    } catch (error) {
      if (!mounted.current) return;
      setState({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  };

  const label =
    state.kind === 'working' ? 'Backing up…' : state.kind === 'done' ? 'Backed up' : state.kind === 'failed' ? 'Backup failed' : 'Backup';
  const title =
    state.kind === 'done'
      ? `Saved to ${state.path}`
      : state.kind === 'failed'
        ? `${state.message} Click to try again.`
        : 'Copy this workspace, files included, into its backups folder';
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
        {state.kind === 'done' ? `Backed up. ${title}.` : state.kind === 'failed' ? `Backup failed. ${state.message}` : ''}
      </span>
    </>
  );
}
