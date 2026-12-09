/**
 * StudyKit v0.4 — `AiKernelWiring` composition component
 *
 * The single, production-side wiring of the AI Interaction
 * Kernel. The kernel ships a `registerSafeActions(deps)` seam
 * (see `features/ai/kernel/actions/safeActions.ts`); this
 * component calls it ONCE, at the v04 composition root, when
 * the `v04Assistant` feature flag is on.
 *
 * Why a side-effect component and not a module-load
 * `registerSafeActions(...)` call? Two reasons:
 *
 *   1. The flag default is off. A module-load registration
 *      would wire AI actions into the v0.3 surface, defeating
 *      the "WP-03 ships behind a flag, no leakage into v0.3"
 *      rule.
 *   2. The dependencies need the live dataApi. The dataApi
 *      only exists after the React tree has mounted; a
 *      `useEffect` is the right place.
 *
 * The component itself returns `null`; its only job is to
 * register / unregister the four safe actions as the
 * `v04Assistant` flag flips at runtime.
 *
 * The `noteWriter` is the *minimum real adapter* for the
 * `create-free-note-draft` Accept path. It MUST persist the
 * user's content (per WP-03 Gate §2: "no AI 时 create note
 * 仍可用" — the action is not gated on AI). The kernel
 * itself never imports the dataApi; the wiring here is the
 * only place that knows the course → module mapping.
 *
 *   - `course` (v04 container) → `moduleId` on `Lecture`.
 *   - Title + body → existing `Lecture.title` (the only
 *     field the v0.3 Lecture model exposes for free text;
 *     body is appended with a clear separator so the user
 *     can find their content when re-opening the lecture).
 *   - `local` flavour and `sync` flavour both go through
 *     `getDataApi().lectures.create` — the gateway is the
 *     only place that knows which backend is active. WP-04
 *     can replace this with a richer Note model without
 *     changing the kernel seam.
 *
 * Out of scope (WP-04+):
 *   - A canonical Note model (the WP-04 work). For WP-03
 *     the user's "free note" lands as a real, findable
 *     Lecture under the course module.
 *   - WP-04 / WP-05 / WP-06 actions. They register here
 *     too, behind the same `flagOn` effect.
 */

import React, { useEffect } from 'react';
import {
  buildProviderRouter,
  registerSafeActions,
  unregisterSafeActions,
  type ProviderChatResponse,
  textTurns,
  type ProviderRouter,
} from '../../features/ai';
import { getDataApi, literatureAiApi } from '../../application/dataApi';
import { isFeatureEnabled } from '../feature-flags';
import { useDesktopWorkspace } from './desktopWorkspaceContext';
import { desktopCloudAiChat, desktopCloudAiReady, desktopCloudAiTakesTools, desktopCloudAiTools, loadDesktopCloudAi } from '../../platforms/desktop/desktopCloudAi';
import type { ToolTurnMessage, ToolTurnReply } from '../../platforms/desktop/workspaceClient';

/** v0.6: local models that turned the board's tools down this session. */
const ollamaWithoutTools = new Set<string>();

/** The desktop's tool turn, in the router's shape. */
function fromToolTurn(reply: ToolTurnReply): ProviderChatResponse {
  return {
    content: reply.content,
    provider: reply.provider,
    model: reply.model,
    ...(reply.toolCalls.length ? { toolCalls: reply.toolCalls } : {}),
    ...(reply.reasoning ? { reasoning: reply.reasoning } : {}),
    ...(reply.usage.input + reply.usage.output > 0 ? { usage: reply.usage } : {}),
  };
}

/**
 * Build the real `noteWriter` adapter. Pulled out of the
 * `useEffect` body so the function reference is stable
 * across the effect's dependency array (the effect only
 * depends on `flagOn`).
 *
 * The kernel calls this exactly once per Accept; Reject
 * and Cancel never reach the writer (the kernel's
 * `acceptNoteDraft` is the only path that invokes it).
 * On failure the function throws and the kernel's draft
 * stays in the registry for retry; the UI shows the
 * error from `session.error` and the user can re-Accept
 * without losing the prompt, selection, scope, or focus.
 */
function buildNoteWriter(): (input: { title: string; body: string; moduleId?: string }) => Promise<{ id: string }> {
  return async ({ title, body, moduleId }) => {
    if (!moduleId) {
      // `create-free-note-draft` is gated by the permission
      // system to require a course container. If the gate is
      // bypassed (a future bug, a bad packet) we refuse
      // rather than silently create a note in global scope.
      throw new Error('create-free-note-draft requires a course container (moduleId).');
    }
    // Existing v0.3 safe mapping: a course is a Module, and
    // a free note attached to a course is a Lecture with the
    // user's title. The body is the free-form prompt the
    // user typed in the Capsule; the Lecture model has no
    // dedicated body field, so we append it to the title
    // with a clear separator. The user can find the content
    // by re-opening the lecture, and the lecture id is
    // canonical (`getDataApi().lectures.list(moduleId)`
    // returns it).
    const composedTitle = body.trim().length > 0
      ? `${title}\n\n${body}`
      : title;
    // `getDataApi()` dispatches to the local Dexie port in
    // `local` flavour and the v0.3 `/api` backend in `sync`
    // flavour. Both ports implement `lectures.create` with
    // the same `{ module_id, title }` shape; the gateway
    // is the only place that knows the difference.
    const lecture = await getDataApi().lectures.create({
      module_id: moduleId,
      title: composedTitle,
    });
    return { id: lecture.id };
  };
}

/**
 * Pure side-effect component. Mounted once at the v04
 * composition root; never renders anything. When the
 * `v04Assistant` flag flips off (or the component
 * unmounts) it tears down every action it registered.
 */
export function AiKernelWiring(): null {
  const flagOn = isFeatureEnabled('v04Assistant');
  const desktop = useDesktopWorkspace();
  const desktopRef = React.useRef(desktop);
  desktopRef.current = desktop;

  useEffect(() => {
    if (!flagOn) return;
    if (desktopRef.current.enabled) void loadDesktopCloudAi();
    const router = buildProviderRouter({
      // Capture the flavour + capability at call time so a
      // workspace switch (Local or Sync) is picked up
      // automatically without rebuilding the router.
      flavourProbe: () => (getDataApi().flavour === 'local' ? 'local' : 'sync'),
      capabilityProbe: (cap) => getDataApi().supports(cap),
      async chat(req): Promise<ProviderChatResponse> {
        const r = await literatureAiApi.chat({
          messages: req.messages.map((m) => ({ ...m })),
          ...(req.tools ? { tools: req.tools.map((t) => ({ ...t })) } : {}),
        });
        const model = typeof r?.profile?.model === 'string' && r.profile.model ? r.profile.model : undefined;
        return {
          content: r?.message?.content ?? '',
          provider: 'cloud',
          ...(model ? { model } : {}),
          ...(r?.message?.toolCalls?.length ? { toolCalls: r.message.toolCalls } : {}),
          ...(r?.message?.reasoning ? { reasoning: r.message.reasoning } : {}),
          ...(r?.usage ? { usage: r.usage } : {}),
        };
      },
      // v0.6: the server passes tools on to the cloud model.
      chatTools: true,
      // In a local workspace: the person's own cloud AI when set up, else local Ollama.
      localAi: {
        probe: () => desktopCloudAiReady() ? { aiAvailable: true, providerName: 'cloud' } : ({
          aiAvailable: desktopRef.current.system.localAi?.reachable === true &&
            (desktopRef.current.system.localAi?.models.length ?? 0) > 0,
          providerName: desktopRef.current.system.localAi?.reachable ? 'ollama' : 'none',
        }),
        async chat(req): Promise<ProviderChatResponse> {
          if (req.tools?.length) {
            const messages = req.messages as readonly ToolTurnMessage[];
            const tools = req.tools.map((t) => ({ ...t }));
            if (desktopCloudAiReady()) return fromToolTurn(await desktopCloudAiTools(messages, tools));
            const desktop = desktopRef.current;
            const model = req.model ?? desktop.system.localAi?.models[0] ?? '';
            try {
              if (!desktop.localAiTools) throw new Error('Local AI cannot take tools in this build.');
              return fromToolTurn(await desktop.localAiTools(messages, tools, model));
            } catch (error) {
              // Ollama answers 400 for a model without tools: answer without them from now on.
              if (/\b400\b|tools?/i.test(error instanceof Error ? error.message : '')) ollamaWithoutTools.add(model);
              throw error;
            }
          }
          if (desktopCloudAiReady()) return desktopCloudAiChat(textTurns(req.messages));
          const response = await desktopRef.current.localAiChat(textTurns(req.messages), req.model);
          return response;
        },
        supportsTools: () => {
          if (desktopCloudAiReady()) return desktopCloudAiTakesTools();
          const desktop = desktopRef.current;
          const model = desktop.system.localAi?.models[0];
          return Boolean(desktop.localAiTools && model && !ollamaWithoutTools.has(model));
        },
      },
    });
    registerSafeActions({
      providerRouter: router,
      noteWriter: buildNoteWriter(),
    });
    // Expose the router so other features (e.g. the
    // Research slice's AI Claim Draft) can drive
    // the same AI provider. The reference is
    // cleared on tear-down so a flag flip never
    // leaves a stale handle behind.
    setSharedProviderRouter(router);
    return () => {
      unregisterSafeActions();
      setSharedProviderRouter(null);
    };
  }, [flagOn]);

  return null;
}

/**
 * A tiny handle the AI Kernel hands to the rest of
 * the v04 composition. The Kernel is the only place
 * that knows how to build the router; the Research
 * slice consumes it through `useSharedProviderRouter`.
 *
 * The handle is a *pub/sub* so consumers can react to
 * the router becoming available *after* the AI Kernel's
 * mount effect has run. The Research slice's wiring
 * subscribes to it and rebuilds its context value the
 * moment the router appears.
 */
let sharedProviderRouter: ProviderRouter | null = null;
const sharedProviderRouterListeners = new Set<(router: ProviderRouter | null) => void>();

function setSharedProviderRouter(router: ProviderRouter | null): void {
  sharedProviderRouter = router;
  for (const l of sharedProviderRouterListeners) {
    try {
      l(router);
    } catch {
      // A listener is allowed to throw; the rest of
      // the chain still runs.
    }
  }
}

export function getSharedProviderRouter(): ProviderRouter | null {
  return sharedProviderRouter;
}

/**
 * Subscribe to changes of the shared provider router.
 * Returns the unsubscribe function. The callback
 * receives the current router immediately so callers
 * can use a one-liner `useEffect`.
 */
export function subscribeSharedProviderRouter(
  listener: (router: ProviderRouter | null) => void,
): () => void {
  sharedProviderRouterListeners.add(listener);
  // Replay the current value so the consumer doesn't
  // need a separate `getSharedProviderRouter` call.
  listener(sharedProviderRouter);
  return () => {
    sharedProviderRouterListeners.delete(listener);
  };
}
