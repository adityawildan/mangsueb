import { StudioError } from './errors';

/** Calls this app's own server and turns every failure into a StudioError. */
export const requestJson = async (url: string, init?: RequestInit): Promise<any> => {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new StudioError('network');
  }
  const data = await response.json().catch(() => null);
  if (response.ok && data) return data;
  if (data?.error?.code && typeof data.error.code === 'string') {
    const { code, message, retryAfterMs } = data.error;
    // The hosting platform reports its own failures with codes unknown to this app.
    throw new StudioError(response.status >= 500 && /^\d+$|FUNCTION/.test(code) ? 'busy' : code, message, retryAfterMs);
  }
  if (response.status === 413) throw new StudioError('too_large');
  throw new StudioError(response.status >= 502 ? 'busy' : 'unknown', `Server answered HTTP ${response.status}.`);
};

export const checkSession = (): Promise<unknown> => requestJson('/api/session');

export const signIn = (passcode: string): Promise<unknown> =>
  requestJson('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
