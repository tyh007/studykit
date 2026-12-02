import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { BackupButton } from './BackupButton';

afterEach(cleanup);

const summary = { path: '/ws/backups/snapshot-1', created_at: '2026-12-02T00:00:00Z', database_sha256: 'x', asset_files: 1 };

describe('Backup button (v0.5 alpha walkthrough)', () => {
  it('says it is working, then that it is done and where the copy went', async () => {
    let finish!: (s: typeof summary) => void;
    render(<BackupButton createBackup={() => new Promise((r) => (finish = r))} />);
    fireEvent.click(screen.getByTestId('v04-backup'));
    expect(screen.getByTestId('v04-backup')).toHaveTextContent('Backing up…');
    expect(screen.getByTestId('v04-backup')).toBeDisabled();
    finish(summary);
    await waitFor(() => expect(screen.getByTestId('v04-backup')).toHaveTextContent('Backed up'));
    expect(screen.getByTestId('v04-backup')).toHaveAttribute('title', 'Saved to /ws/backups/snapshot-1');
    expect(screen.getByRole('status')).toHaveTextContent('Backed up');
  });

  it('says when it failed, and can be tried again', async () => {
    const createBackup = vi.fn().mockRejectedValueOnce(new Error('Disk full.')).mockResolvedValueOnce(summary);
    render(<BackupButton createBackup={createBackup} />);
    fireEvent.click(screen.getByTestId('v04-backup'));
    await waitFor(() => expect(screen.getByTestId('v04-backup')).toHaveTextContent('Backup failed'));
    expect(screen.getByRole('status')).toHaveTextContent('Disk full.');
    fireEvent.click(screen.getByTestId('v04-backup'));
    await waitFor(() => expect(screen.getByTestId('v04-backup')).toHaveTextContent('Backed up'));
  });
});
