/**
 * v0.6 — cloud AI in the desktop app's local workspace: the person's own
 * provider, model and key, kept on this computer (the key in the system
 * keychain). The AI settings panel talks to it through the same
 * `AiSettingsApi` as the account version; the AI router asks
 * `desktopCloudAiReady()` whether to use it before local Ollama.
 */

import type { AiSettingsApi } from '../../application/ai/aiSettings';
import {
  createTauriWorkspaceClient,
  WorkspaceIpcError,
  type CloudAiChatResponse,
  type CloudAiProfile,
  type LocalAiMessage,
  type ToolTurnMessage,
  type ToolTurnReply,
  type ToolTurnSpec,
  type WorkspaceClient,
} from './workspaceClient';

const PROFILE_ID = 'desktop';

let ready = false;
let withTools = false;
let shared: WorkspaceClient | null = null;

function defaultClient(): WorkspaceClient {
  shared ??= createTauriWorkspaceClient();
  return shared;
}

/** The provider's or Rust's own words, without the IPC error kind in front. */
function plain(error: unknown): Error {
  if (error instanceof WorkspaceIpcError) return new Error(error.detail.message);
  return error instanceof Error ? error : new Error(String(error));
}

async function run<T>(fn: (() => Promise<T>) | undefined): Promise<T> {
  if (!fn) throw new Error('Cloud AI is not available in this build.');
  try {
    return await fn();
  } catch (error) {
    throw plain(error);
  }
}

function note(profile: CloudAiProfile | null): void {
  ready = profile !== null && profile.model.trim() !== '' && profile.credentialMask !== null;
  withTools = ready;
}

const asRecord = (profile: CloudAiProfile): Record<string, unknown> => ({ id: PROFILE_ID, ...profile });

/** Whether cloud AI is set up with a model and a key (as last read or saved). */
export function desktopCloudAiReady(): boolean {
  return ready;
}

/** Read the setting once at start, so the AI router knows whether to use it. */
export async function loadDesktopCloudAi(client: WorkspaceClient = defaultClient()): Promise<void> {
  try {
    note((await client.cloudAiGet?.()) ?? null);
  } catch {
    ready = false;
  }
}

/**
 * v0.6: whether the board's tools go to this model. Every provider here
 * can take tools; a model that turns them down once is answered without
 * them until the setting changes.
 */
export function desktopCloudAiTakesTools(): boolean {
  return ready && withTools;
}

export async function desktopCloudAiTools(
  messages: ReadonlyArray<ToolTurnMessage>,
  tools: ReadonlyArray<ToolTurnSpec>,
  client: WorkspaceClient = defaultClient(),
): Promise<ToolTurnReply> {
  try {
    return await run(client.cloudAiTools && (() => client.cloudAiTools!(messages, tools)));
  } catch (error) {
    // The provider's words for "this model takes no tools".
    if (/tool|function/i.test(error instanceof Error ? error.message : '')) withTools = false;
    throw error;
  }
}

export function desktopCloudAiChat(messages: ReadonlyArray<LocalAiMessage>, client: WorkspaceClient = defaultClient()): Promise<CloudAiChatResponse> {
  return run(client.cloudAiChat && (() => client.cloudAiChat!(messages)));
}

export function createDesktopAiSettingsApi(client: WorkspaceClient = defaultClient()): AiSettingsApi {
  const save = async (data: { provider?: string; baseUrl?: string; model?: string; apiKey?: string }) => {
    const profile = await run(client.cloudAiSave && (() =>
      client.cloudAiSave!({
        provider: data.provider ?? '',
        model: data.model ?? '',
        ...(data.baseUrl ? { baseUrl: data.baseUrl } : {}),
        ...(data.apiKey ? { apiKey: data.apiKey } : {}),
      })));
    note(profile);
    return { profile: asRecord(profile) };
  };
  return {
    providers: async () => ({ providers: (await run(client.cloudAiProviders && (() => client.cloudAiProviders!()))).map((p) => ({ ...p })) }),
    profiles: async () => {
      const profile = await run(client.cloudAiGet && (() => client.cloudAiGet!()));
      note(profile);
      return profile
        ? { profiles: [asRecord(profile)], defaults: { chatProfileId: PROFILE_ID } }
        : { profiles: [], defaults: null };
    },
    createProfile: save,
    updateProfile: (_id, data) => save(data),
    deleteProfile: async () => {
      await run(client.cloudAiRemove && (() => client.cloudAiRemove!()));
      note(null);
    },
    testProfile: () => run(client.cloudAiTest && (() => client.cloudAiTest!())),
    profileModels: async () => ({ models: await run(client.cloudAiModels && (() => client.cloudAiModels!())) }),
    // One setting serves every task here.
    updateTaskDefaults: async () => undefined,
  };
}
