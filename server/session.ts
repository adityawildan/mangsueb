// One passcode shared by the whole team. After it is entered once, the browser
// holds a signed cookie, so the passcode itself is never stored there.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError, assertSameOrigin, json, respond, type Env } from './http.js';

const COOKIE = 'mang_sueb_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MIN_PASSCODE_LENGTH = 12;
/** What must remain once spaces and quotes are ignored. */
const MIN_NORMALIZED_LENGTH = 8;
const WRONG_PASSCODE_DELAY_MS = 1000;

/**
 * Ignores what people and keyboards change by accident: capitals, spaces,
 * quotes, invisible characters and the style of dash.
 */
const normalizePasscode = (value: string): string =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u200B-\u200D\u2060\uFEFF"'`\u2018-\u201F]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-');

/** Fails closed: without a usable passcode nobody gets in. */
const readPasscode = (env: Env): string => {
  const raw = env.APP_PASSCODE?.trim() ?? '';
  const passcode = normalizePasscode(raw);
  if (raw.length < MIN_PASSCODE_LENGTH || passcode.length < MIN_NORMALIZED_LENGTH) {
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
    const attempt = typeof body?.passcode === 'string' ? normalizePasscode(body.passcode) : '';
    // Comparing digests keeps the comparison time independent of the input.
    if (!timingSafeEqual(sign(passcode, attempt), sign(passcode, passcode))) {
      // Lengths only, so a mismatch can be diagnosed without logging the passcode.
      console.warn(`[api] passcode refused: ${attempt.length} characters entered, ${passcode.length} expected`);
      await new Promise((resolve) => setTimeout(resolve, WRONG_PASSCODE_DELAY_MS));
      throw new ApiError('passcode', 'Wrong passcode.', 401);
    }
    const secure = new URL(request.url, 'http://localhost').hostname === 'localhost' ? '' : '; Secure';
    return json({ ok: true }, 200, {
      'set-cookie': `${COOKIE}=${createToken(passcode, Date.now())}; Path=/api; Max-Age=${SESSION_SECONDS}; HttpOnly; SameSite=Strict${secure}`,
    });
  });
