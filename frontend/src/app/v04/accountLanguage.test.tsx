/**
 * The interface language follows the account: the later choice wins,
 * on start and when the person changes it; offline, the device keeps
 * its own choice.
 */

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  I18nProvider,
  createFakeSystemLanguageSource,
  createInMemoryLanguageStorage,
  useI18n,
  type LanguagePreference,
} from '../../shared/i18n';
import { httpPreferencesApi, reconcileLanguage, useAccountLanguageSync, type AccountLanguage, type PreferencesApi } from './accountLanguage';

afterEach(cleanup);

const EARLY = '2026-01-07T09:00:00.000Z';
const LATE = '2026-01-07T10:00:00.000Z';

function fakeAccount(initial: AccountLanguage | null, reachable = true) {
  let held = initial;
  const api: PreferencesApi & { put: ReturnType<typeof vi.fn> } = {
    get: vi.fn(async () => {
      if (!reachable) throw new Error('offline');
      return held;
    }),
    put: vi.fn(async (value: LanguagePreference, updatedAt: string) => {
      if (!reachable) throw new Error('offline');
      const kept = !held || held.updatedAt <= updatedAt;
      if (kept) held = { value, updatedAt };
      return { kept, ...held! };
    }),
  };
  return { api, held: () => held };
}

let choose: (p: LanguagePreference) => void = () => {};
function Probe({ api, on = true }: { api: PreferencesApi; on?: boolean }) {
  useAccountLanguageSync({ on, userId: 'u1', api });
  const { preference, setPreference } = useI18n();
  choose = setPreference;
  return <span data-testid="pref">{preference}</span>;
}

function mount(api: PreferencesApi, local: LanguagePreference, changedAt: string | null, on = true) {
  const storage = createInMemoryLanguageStorage(local, changedAt);
  render(
    <I18nProvider adapters={{ storage, systemLanguage: createFakeSystemLanguageSource(['en-GB']) }}>
      <Probe api={api} on={on} />
    </I18nProvider>,
  );
  return storage;
}

describe('which choice wins', () => {
  it('takes the later one; a device that never chose takes the account’s', () => {
    expect(reconcileLanguage({ value: 'system', changedAt: null }, { value: 'zh-CN', updatedAt: EARLY })).toBe('take');
    expect(reconcileLanguage({ value: 'en-GB', changedAt: EARLY }, { value: 'zh-CN', updatedAt: LATE })).toBe('take');
    expect(reconcileLanguage({ value: 'en-GB', changedAt: LATE }, { value: 'zh-CN', updatedAt: EARLY })).toBe('send');
    expect(reconcileLanguage({ value: 'zh-CN', changedAt: LATE }, null)).toBe('send');
    expect(reconcileLanguage({ value: 'system', changedAt: null }, null)).toBe('none');
    // Chosen before choices carried a time.
    expect(reconcileLanguage({ value: 'zh-CN', changedAt: null }, null)).toBe('send');
    expect(reconcileLanguage({ value: 'zh-CN', changedAt: LATE }, { value: 'zh-CN', updatedAt: LATE })).toBe('none');
  });
});

describe('following the account', () => {
  it('a new device takes the language chosen on another device, keeping its time', async () => {
    const { api } = fakeAccount({ value: 'zh-CN', updatedAt: EARLY });
    const storage = mount(api, 'system', null);
    await waitFor(() => expect(screen.getByTestId('pref').textContent).toBe('zh-CN'));
    expect(storage.readChangedAt?.()).toBe(EARLY);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('a later choice on this device goes to the account, and so does each change', async () => {
    const account = fakeAccount({ value: 'en-GB', updatedAt: EARLY });
    mount(account.api, 'zh-CN', LATE);
    await waitFor(() => expect(account.held()).toEqual({ value: 'zh-CN', updatedAt: LATE }));
    expect(screen.getByTestId('pref').textContent).toBe('zh-CN');

    act(() => choose('en-GB'));
    await waitFor(() => expect(account.held()?.value).toBe('en-GB'));
    expect(account.api.put).toHaveBeenCalledTimes(2);
  });

  it('a choice made before choices carried a time is sent as the earliest one', async () => {
    const account = fakeAccount(null);
    mount(account.api, 'zh-CN', null);
    await waitFor(() => expect(account.held()).toEqual({ value: 'zh-CN', updatedAt: '1970-01-01T00:00:00.000Z' }));
    expect(screen.getByTestId('pref').textContent).toBe('zh-CN');
  });

  it('offline or signed out, the device keeps its own choice', async () => {
    const offline = fakeAccount({ value: 'en-GB', updatedAt: LATE }, false);
    mount(offline.api, 'zh-CN', EARLY);
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(screen.getByTestId('pref').textContent).toBe('zh-CN');
    cleanup();

    const signedOut = fakeAccount({ value: 'en-GB', updatedAt: LATE });
    mount(signedOut.api, 'zh-CN', EARLY, false);
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(signedOut.api.get).not.toHaveBeenCalled();
    expect(screen.getByTestId('pref').textContent).toBe('zh-CN');
  });
});

describe('the account endpoint', () => {
  it('reads and writes /me/preferences with the token', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return new Response(JSON.stringify({ kept: true, value: 'zh-CN', updatedAt: LATE }));
      return new Response(JSON.stringify({ preferences: { language: { value: 'zh-CN', updatedAt: LATE } } }));
    });
    const api = httpPreferencesApi('/api', () => 'tok', fetchImpl as unknown as typeof fetch);
    expect(await api.get()).toEqual({ value: 'zh-CN', updatedAt: LATE });
    expect(await api.put('zh-CN', LATE)).toEqual({ kept: true, value: 'zh-CN', updatedAt: LATE });
    const [url, init] = fetchImpl.mock.calls[1]!;
    expect(url).toBe('/api/me/preferences/language');
    expect(new Headers(init!.headers).get('authorization')).toBe('Bearer tok');
    expect(JSON.parse(String(init!.body))).toEqual({ value: 'zh-CN', updatedAt: LATE });
  });
});
