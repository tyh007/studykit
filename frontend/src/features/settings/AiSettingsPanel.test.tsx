import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiSettingsApi } from '../../application/ai/aiSettings';
import { AiSettingsPanel } from './AiSettingsPanel';

afterEach(cleanup);

function api(withCurrent: boolean, testOk: boolean) {
  return {
    providers: vi.fn(async () => ({ providers: [{ id: 'deepseek', label: 'DeepSeek', custom: false }, { id: 'custom', label: 'x', custom: true }] })),
    profiles: vi.fn(async () => ({
      profiles: withCurrent ? [{ id: 'p1', provider: 'deepseek', model: 'deepseek-flash', baseUrl: '', credentialMask: 'sk-…ce01' }] : [],
      defaults: withCurrent ? { chatProfileId: 'p1' } : {},
    })),
    createProfile: vi.fn(async (d: Record<string, unknown>) => ({ profile: { id: 'new', ...d, apiKey: undefined, credentialMask: 'sk-…9' } })),
    updateProfile: vi.fn(async (id: string, d: Record<string, unknown>) => ({ profile: { id, ...d, credentialMask: 'sk-…ce01' } })),
    deleteProfile: vi.fn(async () => ({})),
    testProfile: vi.fn(async () => {
      if (!testOk) throw new Error('unknown model');
      return { success: true };
    }),
    profileModels: vi.fn(async () => ({ models: ['deepseek-flash', 'deepseek-v4-pro'] })),
    updateTaskDefaults: vi.fn(async () => ({})),
  } satisfies AiSettingsApi;
}

describe('AI settings panel', () => {
  it('a first setup needs a key, then saves, tests and shows the setting in use', async () => {
    const a = api(false, true);
    render(<AiSettingsPanel api={a} onClose={() => undefined} />);
    expect((await screen.findByTestId('ai-settings-current')).textContent).toBe('No AI is set up yet.');
    expect((screen.getByTestId('ai-settings-model') as HTMLInputElement).value).toBe('deepseek-flash');
    fireEvent.click(screen.getByTestId('ai-settings-save'));
    expect(screen.getByTestId('ai-settings-message').textContent).toBe('Fill in the API key.');
    expect(a.createProfile).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('ai-settings-key'), { target: { value: 'sk-secret' } });
    fireEvent.click(screen.getByTestId('ai-settings-save'));
    await waitFor(() => expect(screen.getByTestId('ai-settings-message').textContent).toContain('The model replied'));
    expect(screen.getByTestId('ai-settings-current').textContent).toContain('In use: DeepSeek · deepseek-flash');
    expect((screen.getByTestId('ai-settings-key') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText(/sk-secret/)).toBeNull();
  });

  it('choosing another provider swaps in its model; with none, saving lists models to pick, and a pick is saved and tested', async () => {
    const a = api(false, true);
    render(<AiSettingsPanel api={a} onClose={() => undefined} />);
    const model = (await screen.findByTestId('ai-settings-model')) as HTMLInputElement;
    fireEvent.change(screen.getByTestId('ai-settings-provider'), { target: { value: 'custom' } });
    expect(model.value).toBe('');
    fireEvent.change(screen.getByTestId('ai-settings-provider'), { target: { value: 'deepseek' } });
    expect(model.value).toBe('deepseek-flash');
    fireEvent.change(model, { target: { value: '' } });
    fireEvent.change(screen.getByTestId('ai-settings-key'), { target: { value: 'sk-secret' } });
    fireEvent.click(screen.getByTestId('ai-settings-save'));
    await waitFor(() => expect(screen.getByTestId('ai-settings-message').textContent).toBe('The key works. Pick a model to use:'));
    expect(a.testProfile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'deepseek-v4-pro' }));
    await waitFor(() => expect(screen.getByTestId('ai-settings-message').textContent).toContain('The model replied'));
    expect(a.updateProfile).toHaveBeenLastCalledWith('new', { name: 'DeepSeek', provider: 'deepseek', model: 'deepseek-v4-pro' });
    expect(a.testProfile).toHaveBeenCalledWith('new');
  });

  it('a wrong model: the test fails and the models offered can be picked', async () => {
    const a = api(true, false);
    render(<AiSettingsPanel api={a} onClose={() => undefined} />);
    const model = (await screen.findByTestId('ai-settings-model')) as HTMLInputElement;
    expect(model.value).toBe('deepseek-flash');
    fireEvent.change(model, { target: { value: 'deepseek-flas' } });
    fireEvent.click(screen.getByTestId('ai-settings-save'));
    await waitFor(() => expect(screen.getByTestId('ai-settings-message').textContent).toBe('Saved, but the test did not pass: unknown model'));
    expect(a.updateProfile).toHaveBeenCalledWith('p1', { name: 'DeepSeek', provider: 'deepseek', model: 'deepseek-flas' });
    fireEvent.click(screen.getByRole('button', { name: 'deepseek-flash' }));
    expect(model.value).toBe('deepseek-flash');
    await waitFor(() => expect(a.updateProfile).toHaveBeenLastCalledWith('p1', { name: 'DeepSeek', provider: 'deepseek', model: 'deepseek-flash' }));
  });

  it('removing asks first', async () => {
    const a = api(true, true);
    render(<AiSettingsPanel api={a} onClose={() => undefined} />);
    fireEvent.click(await screen.findByTestId('ai-settings-remove'));
    expect(a.deleteProfile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('ai-settings-remove-yes'));
    await waitFor(() => expect(screen.getByTestId('ai-settings-current').textContent).toBe('No AI is set up yet.'));
    expect(a.deleteProfile).toHaveBeenCalledWith('p1');
  });
});
