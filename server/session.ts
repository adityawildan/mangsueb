// One passcode shared by the whole team. After it is entered once, the browser
// holds a signed cookie, so the passcode itself is never stored there.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError, assertSameOrigin, json, respond, type Env } from './http.js';

const COOKIE = 'mang_sueb_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MIN_PASSCODE_LENGTH = 12;
const WRONG_PASSCODE_DELAY_MS = 1000;

/** Fails closed: without a usable passcode nobody gets in. */
const readPasscode = (env: Env): string => {
  const passcode = env.APP_PASSCODE?.trim() ?? '';
  if (passcode.length < MIN_PASSCODE_LENGTH) {
    throw new ApiError('passcode_config', `APP_PASSCODE must be set to at least ${MIN_PASSCODE_LENGTH} characters.`, 500);
  }
  return passcode;
};

const sign = (passcode: string, value: string): Buffer => createHmac('sha256', passcode).update(value).digest();

/** The passcode is the signing key, so changing it ends every session. */
const createToken = (passcode: string, now: number): string => {
  const expires = String(now + SESSION_SECONDS * 1000);
  return `${expires}.${sign(passcode, expires).toString('hex')}`;
};

const isValidToken = (token: string, passcode: string, now: number): boolean => {
  const [expires, signature] = token.split('.');
  if (!/^\d+$/.test(expires ?? '') || !/^[0-9a-f]{64}$/.test(signature ?? '')) return false;
  return timingSafeEqual(Buffer.from(signature, 'hex'), sign(passcode, expires)) && Number(expires) > now;
};

const readCookie = (request: Request): string =>
  (request.headers.get('cookie') ?? '')
    .split(';')
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1) ?? '';

export const assertSignedIn = (request: Request, env: Env): void => {
  if (!isValidToken(readCookie(request), readPasscode(env), Date.now())) {
    throw new ApiError('passcode', 'Passcode required.', 401);
  }
};

/** GET /api/session: 200 when signed in, otherwise 401. */
export const handleSessionCheck = (request: Request, env: Env): Promise<Response> =>
  respond(async () => {
    assertSignedIn(request, env);
    return json({ ok: true });
  });

/** POST /api/session with { passcode }: starts a session. */
export const handleSignIn = (request: Request, env: Env): Promise<Response> =>
  respond(async () => {
    assertSameOrigin(request);
    const passcode = readPasscode(env);
    const body: any = await request.json().catch(() => null);
    const attempt = typeof body?.passcode === 'string' ? body.passcode.trim() : '';
    // Comparing digests keeps the comparison time independent of the input.
    if (!timingSafeEqual(sign(passcode, attempt), sign(passcode, passcode))) {
      await new Promise((resolve) => setTimeout(resolve, WRONG_PASSCODE_DELAY_MS));
      throw new ApiError('passcode', 'Wrong passcode.', 401);
    }
    const secure = new URL(request.url, 'http://localhost').hostname === 'localhost' ? '' : '; Secure';
    return json({ ok: true }, 200, {
      'set-cookie': `${COOKIE}=${createToken(passcode, Date.now())}; Path=/api; Max-Age=${SESSION_SECONDS}; HttpOnly; SameSite=Strict${secure}`,
    });
  });
