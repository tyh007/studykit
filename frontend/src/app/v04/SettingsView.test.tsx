/**
 * Discoverability P3: settings in one place, the same values as where they are used.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsView } from './SettingsView';
import { BoardRepositoryOverride } from './boardWiring';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { readJudgeSwitch } from '../../features/conversation/useStatusJudgement';
import { readTidyNudgeSwitch } from '../../features/conversation/tidyNudge';
import { locationStore } from './locationStore';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderSettings(props: Partial<React.ComponentProps<typeof SettingsView>> = {}) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  return render(
    <BoardRepositoryOverride repository={repository}>
      <SettingsView ai={null} data={null} {...props} />
    </BoardRepositoryOverride>,
  );
}

describe('settings page', () => {
  it('device switches change the same value the conversation reads', async () => {
    renderSettings();
    const judge = screen.getByTestId('settings-ai-judge') as HTMLInputElement;
    fireEvent.click(judge);
    expect(readJudgeSwitch()).toBe(judge.checked);
    const nudge = screen.getByTestId('settings-tidy-nudge') as HTMLInputElement;
    const before = readTidyNudgeSwitch();
    fireEvent.click(nudge);
    expect(readTidyNudgeSwitch()).toBe(!before);
    expect(await screen.findByTestId('settings-memory-on')).toBeChecked();
    fireEvent.click(screen.getByTestId('settings-memory-on'));
    expect(screen.getByTestId('settings-memory-on')).not.toBeChecked();
  });

  it('links to my memory and skills; data and AI only where they apply', () => {
    const switchWorkspace = vi.fn();
    renderSettings({ data: { createBackup: async () => null, switchWorkspace } });
    expect(screen.queryByRole('button', { name: /AI settings/i })).toBeNull();
    fireEvent.click(screen.getByTestId('settings-switch-workspace'));
    expect(switchWorkspace).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('settings-open-skills'));
    expect(locationStore.getSnapshot().surface).toBe('skills');
  });
});
