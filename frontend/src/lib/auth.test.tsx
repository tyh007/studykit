/**
 * Restoring a session: only "not signed in" (401/403) signs the user out.
 * Offline, or a server that is down or busy, keeps them signed in with
 * what was stored, so a passing network problem does not lose the session.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const me = vi.fn();
vi.mock('./api', async (orig) => {
  const actual = await orig<typeof import('./api')>();
  return { ...actual, authApi: { ...actual.authApi, me: () => me() } };
});
vi.mock('./sync', () => ({ triggerSync: async () => undefined }));

import { AuthProvider, isSignedOutError, useAuth } from './auth';
import { getAuthToken, setAuthToken } from './api';

const USER = { id: 'u-ana', email: 'ana@example.test', display_name: 'Ana', created_at: '2026-12-01T00:00:00.000Z' };

function Who() {
  const auth = useAuth();
  return <p data-testid="who">{auth.loading ? 'loading' : auth.user?.display_name ?? 'signed out'}</p>;
}

const stored = () => JSON.parse(localStorage.getItem('studykit_auth') ?? 'null') as { token: string; user?: { id: string } } | null;

beforeEach(() => {
  localStorage.clear();
  setAuthToken(null);
  me.mockReset();
});
afterEach(cleanup);

describe('restoring a session', () => {
  it('offline: stays signed in as the stored user, token kept', async () => {
    localStorage.setItem('studykit_auth', JSON.stringify({ token: 't-1', workspace_id: 'ws', user: USER }));
    me.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<AuthProvider><Who /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('Ana'));
    expect(getAuthToken()).toBe('t-1');
    expect(stored()?.token).toBe('t-1');
  });

  it('server busy or down (429, 500): the same', async () => {
    localStorage.setItem('studykit_auth', JSON.stringify({ token: 't-1', workspace_id: 'ws', user: USER }));
    me.mockRejectedValue(Object.assign(new Error('HTTP 500'), { status: 500 }));
    render(<AuthProvider><Who /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('Ana'));
    expect(stored()).not.toBeNull();
  });

  it('401: the stored sign-in is cleared', async () => {
    localStorage.setItem('studykit_auth', JSON.stringify({ token: 't-1', workspace_id: 'ws', user: USER }));
    me.mockRejectedValue(Object.assign(new Error('Invalid token'), { status: 401 }));
    render(<AuthProvider><Who /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('signed out'));
    expect(stored()).toBeNull();
    expect(getAuthToken()).toBeNull();
  });

  it('a check that succeeds keeps the user with the token for next time', async () => {
    localStorage.setItem('studykit_auth', JSON.stringify({ token: 't-1', workspace_id: 'ws' }));
    me.mockResolvedValue({ user: USER });
    render(<AuthProvider><Who /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('Ana'));
    expect(stored()?.user?.id).toBe('u-ana');
  });

  it('an older stored sign-in without the user is kept for a later try, but not used offline', async () => {
    localStorage.setItem('studykit_auth', JSON.stringify({ token: 't-1', workspace_id: 'ws' }));
    me.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<AuthProvider><Who /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('signed out'));
    expect(stored()?.token).toBe('t-1');
  });

  it('only 401 and 403 mean signed out', () => {
    expect(isSignedOutError({ status: 401 })).toBe(true);
    expect(isSignedOutError({ status: 403 })).toBe(true);
    expect(isSignedOutError({ status: 429 })).toBe(false);
    expect(isSignedOutError(new TypeError('Failed to fetch'))).toBe(false);
  });
});
