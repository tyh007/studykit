/**
 * v0.6 — the person's AI settings: which provider and model the AI in
 * conversations, reading and writing uses, with their own key.
 *
 * One setting is "in use": the one chosen for chat (it also serves
 * summaries). Saving creates it, or changes the one in use, makes it the
 * one in use, and then tests it with a short real reply, so a wrong key,
 * address or model name shows straight away. With no model given, it
 * lists the models the key can use instead, to pick one. The key is sent once and
 * kept encrypted on the server; it is never read back, only its mask.
 */

export interface AiProviderOption {
  readonly id: string;
  readonly label: string;
  /** Needs its own address (OpenAI-compatible). */
  readonly custom: boolean;
}

export interface AiProfile {
  readonly id: string;
  readonly provider: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly credentialMask: string | null;
}

export interface AiSettingsInput {
  readonly provider: string;
  readonly model: string;
  readonly baseUrl?: string;
  /** Empty keeps the key already kept (same provider only). */
  readonly apiKey?: string;
}

export type AiSettingsProblem = 'key-required' | 'address-required';

/**
 * `error: null` means no model was given: the key works and `models` are
 * the ones it can use, to pick from (empty when the provider lists none).
 */
export type AiTestResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string | null; readonly models: readonly string[] };

/**
 * A model to start from, only where it has been tried with a real reply.
 * Other providers start empty: saving then lists the models the key can use.
 */
const RECOMMENDED_MODELS: Readonly<Record<string, string>> = {
  deepseek: 'deepseek-flash',
};

/** The model to show when this provider is chosen: the one in use for it, else the recommended one. */
export function modelFor(provider: string, current: AiProfile | null): string {
  if (current && current.provider === provider) return current.model;
  return RECOMMENDED_MODELS[provider] ?? '';
}

/** The server calls this needs, as in `literatureAiApi`. */
export interface AiSettingsApi {
  providers(): Promise<{ providers: readonly Record<string, unknown>[] }>;
  profiles(): Promise<{ profiles: readonly Record<string, unknown>[]; defaults: Record<string, unknown> | null }>;
  createProfile(data: { name: string; provider: string; baseUrl?: string; model?: string; apiKey?: string }): Promise<{ profile: Record<string, unknown> }>;
  updateProfile(id: string, data: { name?: string; provider?: string; baseUrl?: string; model?: string; apiKey?: string }): Promise<{ profile: Record<string, unknown> }>;
  deleteProfile(id: string): Promise<unknown>;
  testProfile(id: string): Promise<unknown>;
  profileModels(id: string): Promise<{ models: readonly string[] }>;
  updateTaskDefaults(data: Record<string, unknown>): Promise<unknown>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function toProfile(raw: Record<string, unknown>): AiProfile {
  return {
    id: str(raw.id),
    provider: str(raw.provider),
    model: str(raw.model),
    baseUrl: str(raw.baseUrl),
    credentialMask: typeof raw.credentialMask === 'string' ? raw.credentialMask : null,
  };
}

export async function loadAiSettings(api: AiSettingsApi): Promise<{ providers: AiProviderOption[]; current: AiProfile | null }> {
  const [{ providers }, { profiles, defaults }] = await Promise.all([api.providers(), api.profiles()]);
  const chatId = str(defaults?.chatProfileId);
  const current = profiles.find((p) => p.id === chatId);
  return {
    // Local models (Ollama) run on the person's own machine and are set up there, not here.
    providers: providers.filter((p) => p.local !== true).map((p) => ({ id: str(p.id), label: str(p.label), custom: p.custom === true })),
    current: current ? toProfile(current) : null,
  };
}

export function checkAiSettings(input: AiSettingsInput, current: AiProfile | null, custom: boolean): AiSettingsProblem | null {
  if (custom && !input.baseUrl?.trim()) return 'address-required';
  const keyKept = current !== null && current.provider === input.provider && current.credentialMask !== null;
  if (!input.apiKey?.trim() && !keyKept) return 'key-required';
  return null;
}

// ---------------------------------------------------------------------------
// Telling the open screens that the setting changed (they checked once, on opening)
// ---------------------------------------------------------------------------

const changeListeners = new Set<() => void>();

export function subscribeAiSettings(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function changed(): void {
  for (const listener of changeListeners) listener();
}

/** Save the setting, put it in use, and test it with a short real reply. */
export async function saveAiSettings(
  api: AiSettingsApi,
  current: AiProfile | null,
  input: AiSettingsInput,
  label: string,
): Promise<{ profile: AiProfile; test: AiTestResult }> {
  const data = {
    name: label,
    provider: input.provider,
    model: input.model.trim(),
    ...(input.baseUrl?.trim() ? { baseUrl: input.baseUrl.trim() } : {}),
    ...(input.apiKey?.trim() ? { apiKey: input.apiKey.trim() } : {}),
  };
  const saved = current ? await api.updateProfile(current.id, data) : await api.createProfile(data);
  const profile = toProfile(saved.profile);
  await api.updateTaskDefaults({ chatProfileId: profile.id, summaryProfileId: profile.id });
  changed();
  if (!data.model) {
    try {
      const { models } = await api.profileModels(profile.id);
      return { profile, test: { ok: false, error: null, models } };
    } catch (error) {
      return { profile, test: { ok: false, error: error instanceof Error ? error.message : String(error), models: [] } };
    }
  }
  try {
    await api.testProfile(profile.id);
    return { profile, test: { ok: true } };
  } catch (error) {
    const models = await api.profileModels(profile.id).then((r) => r.models, () => [] as readonly string[]);
    return { profile, test: { ok: false, error: error instanceof Error ? error.message : String(error), models } };
  }
}

export async function removeAiSettings(api: AiSettingsApi, current: AiProfile): Promise<void> {
  await api.deleteProfile(current.id);
  changed();
}
