import { Platform } from 'react-native';
import { createContractClient } from '@quran-review/shared';
import { secureStorage } from '../storage/secureStorage';
import { resolveSocketOrigin } from './apiBase';

/**
 * Contract paths are full canonical ('/api/v1/...'), so the client needs the
 * ORIGIN only — the same origin the axios client, sockets and mushaf images use.
 */
const ORIGIN = resolveSocketOrigin({
  os: Platform.OS,
  hostname: typeof window !== 'undefined' ? window.location?.hostname : undefined,
});

/** Server origin (no /api/v1 suffix) for building browser/download URLs. */
export const API_ORIGIN = ORIGIN;

// Single-flight refresh shared across concurrent 401s (mirrors the axios
// installAuthRefreshInterceptor). The contract client carries nearly every data
// request, so a refresh the server rejects must sign the user out here too —
// setContractAuthFailureHandler wires that up without importing the auth store.
let refreshPromise: Promise<RefreshOutcome> | null = null;

/**
 * `rejected`: the server answered that the refresh token is no longer valid,
 * so the session is over. `null`: the outcome is unknown (offline, server
 * error) — that says nothing about the session, which must be kept.
 */
type RefreshOutcome = { token: string } | 'rejected' | null;

let authFailureHandler: (() => void) | null = null;

/** Called once, by the auth store, with the action to take when a session has ended. */
export function setContractAuthFailureHandler(handler: (() => void) | null): void {
  authFailureHandler = handler;
}

async function refreshAuthToken(): Promise<RefreshOutcome> {
  try {
    const refreshToken = await secureStorage.getItem('refresh_token');
    if (!refreshToken) return 'rejected';
    const res = await fetch(`${ORIGIN}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return res.status === 401 ? 'rejected' : null;
    const data = (await res.json()) as { token: string; refreshToken: string };
    await secureStorage.setItem('auth_token', data.token);
    await secureStorage.setItem('refresh_token', data.refreshToken);
    return { token: data.token };
  } catch {
    return null;
  }
}

/** fetch with bearer injection + one 401 retry after a shared refresh. */
const authFetch: typeof fetch = async (input, init) => {
  const token = await secureStorage.getItem('auth_token');
  const headers = new Headers(init?.headers);
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  const doFetch = () => fetch(input, { ...init, headers });

  let res = await doFetch();
  if (res.status === 401 && !String(input).includes('/api/v1/auth/')) {
    if (!refreshPromise) {
      refreshPromise = refreshAuthToken().finally(() => {
        refreshPromise = null;
      });
    }
    const outcome = await refreshPromise;
    if (outcome && outcome !== 'rejected') {
      headers.set('Authorization', `Bearer ${outcome.token}`);
      res = await doFetch();
    } else if (outcome === 'rejected' && authFailureHandler) {
      // The session is over. Without this the tokens stayed in storage and the
      // signed-in screens kept failing instead of returning the user to login.
      await secureStorage.deleteItem('auth_token');
      await secureStorage.deleteItem('refresh_token');
      authFailureHandler();
    }
  }
  return res;
};

export const contractClient = createContractClient({ baseUrl: ORIGIN, fetchImpl: authFetch });

/** Uniform error surface: throw the server's `error` string like the axios path does. */
export function expectStatus<T extends { status: number; body: unknown }>(res: T, status: number): T {
  if (res.status !== status) {
    const message =
      typeof res.body === 'object' && res.body !== null && 'error' in res.body
        ? String((res.body as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return res;
}
