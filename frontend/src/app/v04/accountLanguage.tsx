/**
 * v0.6: the interface language follows the account. Signed in to an
 * account, the language chosen on one device is kept with the account
 * and used on every other device the user signs in on.
 *
 * Each choice carries the time it was made. When the app starts, when
 * the window comes back into view, and whenever the person changes the
 * language here, the device and the account compare times: the later
 * choice wins on both. If the account cannot be reached, the device
 * keeps its own choice and tries again next time.
 */

import React from 'react';
import { useCurrentUserId } from '../../lib/auth';
import { API_BASE, getAuthToken } from '../../lib/api';
import { useWorkspaceFlavour } from '../../application/workspaceFlavour';
import { parseLanguagePreference, useI18n, type LanguagePreference } from '../../shared/i18n';

export interface AccountLanguage {
  readonly value: LanguagePreference;
  readonly updatedAt: string;
}

export interface PreferencesApi {
  get(): Promise<AccountLanguage | null>;
  put(value: LanguagePreference, updatedAt: string): Promise<AccountLanguage & { readonly kept: boolean }>;
}

export function httpPreferencesApi(
  base: string,
  token: () => string | null,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): PreferencesApi {
  const call = async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = new Headers(init.headers);
    const t = token();
    if (t) headers.set('authorization', `Bearer ${t}`);
    if (init.body) headers.set('content-type', 'application/json');
    const r = await fetchImpl(`${base}/me/preferences${path}`, { ...init, headers });
    if (!r.ok) throw new Error(`preferences ${init.method ?? 'GET'} returned ${r.status}`);
    return (await r.json()) as T;
  };
  return {
    async get() {
      const body = await call<{ preferences?: { language?: { value?: unknown; updatedAt?: unknown } } }>('');
      const language = body.preferences?.language;
      if (!language || typeof language.updatedAt !== 'string') return null;
      return { value: parseLanguagePreference(language.value), updatedAt: language.updatedAt };
    },
    async put(value, updatedAt) {
      const r = await call<{ kept: boolean; value: unknown; updatedAt: string }>('/language', {
        method: 'PUT',
        body: JSON.stringify({ value, updatedAt }),
      });
      return { kept: r.kept, value: parseLanguagePreference(r.value), updatedAt: r.updatedAt };
    },
  };
}

/**
 * A language chosen before choices carried a time: sent as the earliest
 * possible choice, so any choice made since, anywhere, still wins.
 */
const RECHECK_MS = 30_000;

export const UNDATED_CHOICE = '1970-01-01T00:00:00.000Z';

/** Which side has the later choice: take the account's, send ours, or nothing to do. */
export function reconcileLanguage(
  local: { readonly value: LanguagePreference; readonly changedAt: string | null },
  account: AccountLanguage | null,
): 'take' | 'send' | 'none' {
  if (account && (!local.changedAt || account.updatedAt > local.changedAt)) return 'take';
  if (local.changedAt && (!account || local.changedAt > account.updatedAt)) return 'send';
  if (!account && !local.changedAt && local.value !== 'system') return 'send';
  return 'none';
}

/** Keep the interface language in step with the account. */
export function useAccountLanguageSync(input: { readonly on: boolean; readonly userId: string; readonly api: PreferencesApi }): void {
  const { on, userId, api } = input;
  const { preference, preferenceChangedAt, setPreference } = useI18n();
  const local = React.useRef({ value: preference, changedAt: preferenceChangedAt });
  local.current = { value: preference, changedAt: preferenceChangedAt };
  // The choice both sides last agreed on; null until the first comparison.
  const agreed = React.useRef<string | null>(null);

  const send = React.useCallback(
    async (value: LanguagePreference, changedAt: string) => {
      const r = await api.put(value, changedAt);
      agreed.current = r.updatedAt;
      // The account already had a later choice (made on another device).
      if (!r.kept && r.updatedAt !== changedAt) setPreference(r.value, r.updatedAt);
    },
    [api, setPreference],
  );

  React.useEffect(() => {
    agreed.current = null;
    if (!on) return;
    let live = true;
    let last = 0;
    const compare = async () => {
      last = Date.now();
      try {
        const account = await api.get();
        if (!live) return;
        const mine = local.current;
        const action = reconcileLanguage(mine, account);
        if (action === 'take' && account) {
          agreed.current = account.updatedAt;
          if (account.value !== mine.value || account.updatedAt !== mine.changedAt) setPreference(account.value, account.updatedAt);
        } else if (action === 'send') {
          await send(mine.value, mine.changedAt ?? UNDATED_CHOICE);
        } else {
          agreed.current = mine.changedAt;
        }
      } catch {
        // Offline or signed out meanwhile: the device keeps its choice.
      }
    };
    void compare();
    // Coming back into view: compare again, at most every RECHECK_MS.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > RECHECK_MS) void compare();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [on, userId, api, send, setPreference]);

  React.useEffect(() => {
    // Before the first comparison, the comparison itself sends the choice.
    if (!on || agreed.current === null || !preferenceChangedAt || preferenceChangedAt === agreed.current) return;
    send(preference, preferenceChangedAt).catch(() => {
      // Sent at the next comparison (start or coming back into view).
    });
  }, [on, preference, preferenceChangedAt, send]);
}

/** Mounted once in the signed-in shell; renders nothing. */
export function AccountLanguageSync(): null {
  const userId = useCurrentUserId();
  const flavour = useWorkspaceFlavour();
  const api = React.useMemo(() => httpPreferencesApi(API_BASE, getAuthToken), []);
  useAccountLanguageSync({ on: flavour === 'sync' && userId !== 'local', userId, api });
  return null;
}
