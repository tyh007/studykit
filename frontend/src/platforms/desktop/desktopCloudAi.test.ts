import { describe, expect, it, vi } from 'vitest';
import { loadAiSettings, saveAiSettings } from '../../application/ai/aiSettings';
import { createDesktopAiSettingsApi, desktopCloudAiReady, desktopCloudAiTakesTools, desktopCloudAiTools, loadDesktopCloudAi } from './desktopCloudAi';
import { WorkspaceIpcError, type CloudAiProfile, type WorkspaceClient } from './workspaceClient';

function fakeClient(start: CloudAiProfile | null, testError?: string) {
  let kept = start;
  const client = {
    cloudAiProviders: vi.fn(async () => [{ id: 'deepseek', label: 'DeepSeek', custom: false }]),
    cloudAiGet: vi.fn(async () => kept),
    cloudAiSave: vi.fn(async (input: { provider: string; model: string; apiKey?: string }) => {
      kept = { provider: input.provider, model: input.model, baseUrl: '', credentialMask: 'sk-••••0001' };
      return kept;
    }),
    cloudAiRemove: vi.fn(async () => {
      kept = null;
    }),
    cloudAiModels: vi.fn(async () => ['deepseek-flash']),
    cloudAiTest: vi.fn(async () => {
      if (testError) throw new WorkspaceIpcError({ kind: 'STUDYKIT_DB_UNUSABLE', message: testError });
    }),
  };
  return client as typeof client & WorkspaceClient;
}

describe('desktop cloud AI settings', () => {
  it('serves the settings panel from this computer, and tells the router when it is ready', async () => {
    const client = fakeClient(null);
    const api = createDesktopAiSettingsApi(client);
    expect(await loadAiSettings(api)).toEqual({ providers: [{ id: 'deepseek', label: 'DeepSeek', custom: false }], current: null });
    expect(desktopCloudAiReady()).toBe(false);

    const r = await saveAiSettings(api, null, { provider: 'deepseek', model: 'deepseek-flash', apiKey: 'sk-1' }, 'DeepSeek');
    expect(client.cloudAiSave).toHaveBeenCalledWith({ provider: 'deepseek', model: 'deepseek-flash', apiKey: 'sk-1' });
    expect(r.test).toEqual({ ok: true });
    expect(desktopCloudAiReady()).toBe(true);

    await api.deleteProfile('desktop');
    expect(desktopCloudAiReady()).toBe(false);
    await loadDesktopCloudAi(fakeClient({ provider: 'deepseek', model: '', baseUrl: '', credentialMask: 'x' }));
    expect(desktopCloudAiReady()).toBe(false);
  });

  it('shows the provider’s own words when the test fails', async () => {
    const api = createDesktopAiSettingsApi(fakeClient(null, 'AI provider error (401): bad key'));
    const r = await saveAiSettings(api, null, { provider: 'deepseek', model: 'deepseek-flash', apiKey: 'sk-1' }, 'DeepSeek');
    expect(r.test).toEqual({ ok: false, error: 'AI provider error (401): bad key', models: ['deepseek-flash'] });
  });
});

describe('desktop cloud AI with the board tools (AI agent plan §7)', () => {
  it('a turn with tools goes to Rust in the neutral shape; a model that turns tools down is asked without them', async () => {
    const reply = { content: '', toolCalls: [{ id: 'c', name: 'add_cards', arguments: { cards: [] } }], usage: { input: 9, output: 1 }, model: 'm', provider: 'cloud' as const };
    let refuse = false;
    const client = {
      ...fakeClient({ provider: 'deepseek', model: 'm', baseUrl: '', credentialMask: 'x' }),
      cloudAiTools: vi.fn(async () => {
        if (refuse) throw new WorkspaceIpcError({ kind: 'STUDYKIT_DB_UNUSABLE', message: 'AI provider error (400): this model does not support tools' });
        return reply;
      }),
    } as WorkspaceClient & { cloudAiTools: ReturnType<typeof vi.fn> };
    await loadDesktopCloudAi(client);
    expect(desktopCloudAiTakesTools()).toBe(true);
    const messages = [{ role: 'user' as const, content: 'Make a card' }];
    const tools = [{ name: 'add_cards', description: 'Make cards', parameters: { type: 'object' } }];
    expect(await desktopCloudAiTools(messages, tools, client)).toEqual(reply);
    expect(client.cloudAiTools).toHaveBeenCalledWith(messages, tools);

    refuse = true;
    await expect(desktopCloudAiTools(messages, tools, client)).rejects.toThrow('does not support tools');
    expect(desktopCloudAiTakesTools()).toBe(false);
    // Saving the setting again tries tools again.
    await loadDesktopCloudAi(client);
    expect(desktopCloudAiTakesTools()).toBe(true);
  });
});
