import { describe, expect, it, vi } from 'vitest';
import { checkAiSettings, loadAiSettings, modelFor, removeAiSettings, saveAiSettings, subscribeAiSettings, type AiProfile, type AiSettingsApi } from './aiSettings';

function fakeApi(overrides: Partial<AiSettingsApi> = {}) {
  const api = {
    providers: vi.fn(async () => ({
      providers: [
        { id: 'deepseek', label: 'DeepSeek', custom: false, local: false },
        { id: 'ollama', label: 'Ollama', custom: false, local: true },
        { id: 'custom', label: 'Custom', custom: true, local: false },
      ],
    })),
    profiles: vi.fn(async () => ({
      profiles: [
        { id: 'old', provider: 'openai', model: 'x', baseUrl: '', credentialMask: 'sk-…1' },
        { id: 'p1', provider: 'deepseek', model: 'deepseek-flash', baseUrl: '', credentialMask: 'sk-…ce01' },
      ],
      defaults: { chatProfileId: 'p1' },
    })),
    createProfile: vi.fn(async (d) => ({ profile: { id: 'new', ...d, credentialMask: 'sk-…9' } })),
    updateProfile: vi.fn(async (id, d) => ({ profile: { id, ...d, credentialMask: 'sk-…ce01' } })),
    deleteProfile: vi.fn(async () => ({})),
    testProfile: vi.fn(async () => ({ success: true })),
    profileModels: vi.fn(async () => ({ models: ['deepseek-flash', 'deepseek-v4-pro'] })),
    updateTaskDefaults: vi.fn(async () => ({})),
    ...overrides,
  };
  return api as typeof api & AiSettingsApi;
}

const current: AiProfile = { id: 'p1', provider: 'deepseek', model: 'deepseek-flash', baseUrl: '', credentialMask: 'sk-…ce01' };

describe('AI settings', () => {
  it('shows the setting in use for chat, and no local providers', async () => {
    const loaded = await loadAiSettings(fakeApi());
    expect(loaded.current?.id).toBe('p1');
    expect(loaded.providers.map((p) => p.id)).toEqual(['deepseek', 'custom']);
  });

  it('asks for what is missing; the key may be kept only for the same provider', () => {
    expect(checkAiSettings({ provider: 'deepseek', model: '' }, current, false)).toBeNull();
    expect(checkAiSettings({ provider: 'deepseek', model: 'deepseek-flash' }, current, false)).toBeNull();
    expect(checkAiSettings({ provider: 'openai', model: 'gpt' }, current, false)).toBe('key-required');
    expect(checkAiSettings({ provider: 'deepseek', model: 'm' }, null, false)).toBe('key-required');
    expect(checkAiSettings({ provider: 'custom', model: 'm', apiKey: 'k' }, null, true)).toBe('address-required');
  });

  it('a first setting is created, put in use for chat and summaries, and tested', async () => {
    const api = fakeApi();
    const r = await saveAiSettings(api, null, { provider: 'deepseek', model: ' deepseek-flash ', apiKey: ' sk-1 ' }, 'DeepSeek');
    expect(api.createProfile).toHaveBeenCalledWith({ name: 'DeepSeek', provider: 'deepseek', model: 'deepseek-flash', apiKey: 'sk-1' });
    expect(api.updateTaskDefaults).toHaveBeenCalledWith({ chatProfileId: 'new', summaryProfileId: 'new' });
    expect(api.testProfile).toHaveBeenCalledWith('new');
    expect(r.test).toEqual({ ok: true });
  });

  it('changing the one in use keeps the key when none is typed; a failed test lists the models', async () => {
    const api = fakeApi({ testProfile: vi.fn(async () => { throw new Error('model not found'); }) });
    const r = await saveAiSettings(api, current, { provider: 'deepseek', model: 'deepseek-flas', apiKey: '' }, 'DeepSeek');
    expect(api.updateProfile).toHaveBeenCalledWith('p1', { name: 'DeepSeek', provider: 'deepseek', model: 'deepseek-flas' });
    expect(r.test).toEqual({ ok: false, error: 'model not found', models: ['deepseek-flash', 'deepseek-v4-pro'] });
  });

  it('starts from the model in use, else a recommended one, else empty', () => {
    expect(modelFor('deepseek', null)).toBe('deepseek-flash');
    expect(modelFor('deepseek', { ...current, model: 'deepseek-v4-pro' })).toBe('deepseek-v4-pro');
    expect(modelFor('openai', current)).toBe('');
  });

  it('with no model, lists the models the key can use instead of testing a reply', async () => {
    const api = fakeApi();
    const r = await saveAiSettings(api, null, { provider: 'deepseek', model: ' ', apiKey: 'sk-1' }, 'DeepSeek');
    expect(api.createProfile).toHaveBeenCalledWith({ name: 'DeepSeek', provider: 'deepseek', model: '', apiKey: 'sk-1' });
    expect(api.testProfile).not.toHaveBeenCalled();
    expect(r.test).toEqual({ ok: false, error: null, models: ['deepseek-flash', 'deepseek-v4-pro'] });

    const bad = fakeApi({ profileModels: vi.fn(async () => { throw new Error('invalid key'); }) });
    const r2 = await saveAiSettings(bad, null, { provider: 'deepseek', model: '', apiKey: 'sk-x' }, 'DeepSeek');
    expect(r2.test).toEqual({ ok: false, error: 'invalid key', models: [] });
  });
});

describe('screens already open hear about a new AI setting', () => {
  it('saving and removing tell them, so they check again', async () => {
    const heard = vi.fn();
    const off = subscribeAiSettings(heard);
    await saveAiSettings(fakeApi(), null, { provider: 'deepseek', model: 'deepseek-flash', apiKey: 'sk-1' }, 'DeepSeek');
    await removeAiSettings(fakeApi(), current);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    await removeAiSettings(fakeApi(), current);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
