// Shared by the server functions.
import type { ErrorCode } from '../types.js';

export type Env = Record<string, string | undefined>;

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status = 502,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

/** Stops other websites from calling these endpoints. */
export const assertSameOrigin = (request: Request): void => {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') throw new ApiError('access', 'Cross-site requests are not allowed.', 403);
};

/** Turns anything thrown by `run` into an error response the interface can explain. */
export const respond = async (run: () => Promise<Response>): Promise<Response> => {
  try {
    return await run();
  } catch (error) {
    const known = error instanceof ApiError ? error : new ApiError('unknown', 'Unexpected server error.', 500);
    if (known.code !== 'passcode') {
      console.error(`[api] ${known.code}: ${known.message}`, error instanceof ApiError ? '' : error);
    }
    return json({ error: { code: known.code, message: known.message, retryAfterMs: known.retryAfterMs } }, known.status);
  }
};
