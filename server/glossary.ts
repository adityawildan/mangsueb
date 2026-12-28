// The team's own names and always-italic words, kept in a Redis hash so that
// two people editing at once cannot overwrite each other's entries.
import type { GlossaryTerm } from '../types.js';
import { ApiError, assertSameOrigin, json, respond, type Env } from './http.js';
import { assertSignedIn } from './session.js';

const KEY = 'mang-sueb:glossary';
const MAX_TERMS = 500;
const TIMEOUT_MS = 8000;

/** Vercel's Redis integrations use either pair of names. */
const readStore = (env: Env): { url: string; token: string } | null => {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
};

const redis = async (store: { url: string; token: string }, command: string[]): Promise<any> => {
  try {
    const response = await fetch(store.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${store.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data: any = await response.json();
    if (response.ok && !data.error) return data.result;
    console.error(`[api] storage refused ${command[0]}: ${data.error ?? response.status}`);
  } catch (error: any) {
    console.error(`[api] storage unreachable: ${error?.name}`);
  }
  throw new ApiError('storage', 'The shared list could not be reached.', 503);
};

export const parseTerm = (value: any): GlossaryTerm | null => {
  const text = typeof value?.text === 'string' ? value.text.trim().replace(/\s+/g, ' ') : '';
  const kind = value?.kind;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .&'+-]{0,59}$/u.test(text) || (kind !== 'name' && kind !== 'italic')) return null;
  return { text, kind };
};

const requireTerm = async (request: Request): Promise<GlossaryTerm> => {
  const term = parseTerm(await request.json().catch(() => null));
  if (!term) throw new ApiError('invalid_term', 'Invalid term.', 400);
  return term;
};

const requireStore = (env: Env) => {
  const store = readStore(env);
  if (!store) throw new ApiError('storage', 'No shared storage is connected.', 503);
  return store;
};

/** GET /api/glossary: { shared, terms }. `shared` is false when no storage is connected. */
export const handleGlossaryList = (request: Request, env: Env): Promise<Response> =>
  respond(async () => {
    assertSignedIn(request, env);
    const store = readStore(env);
    if (!store) return json({ shared: false, terms: [] });
    const values: string[] = (await redis(store, ['HVALS', KEY])) ?? [];
    const terms = values.flatMap((value) => {
      try {
        return parseTerm(JSON.parse(value)) ?? [];
      } catch {
        return [];
      }
    });
    return json({ shared: true, terms });
  });

/** POST /api/glossary with { text, kind }: adds a term, or replaces its kind and spelling. */
export const handleGlossaryAdd = (request: Request, env: Env): Promise<Response> =>
  respond(async () => {
    assertSameOrigin(request);
    assertSignedIn(request, env);
    const store = requireStore(env);
    const term = await requireTerm(request);
    if (Number(await redis(store, ['HLEN', KEY])) >= MAX_TERMS) {
      throw new ApiError('invalid_term', `The list is full (${MAX_TERMS} terms).`, 400);
    }
    await redis(store, ['HSET', KEY, term.text.toLowerCase(), JSON.stringify(term)]);
    return json({ ok: true });
  });

/** DELETE /api/glossary with { text, kind }. */
export const handleGlossaryRemove = (request: Request, env: Env): Promise<Response> =>
  respond(async () => {
    assertSameOrigin(request);
    assertSignedIn(request, env);
    const store = requireStore(env);
    const term = await requireTerm(request);
    await redis(store, ['HDEL', KEY, term.text.toLowerCase()]);
    return json({ ok: true });
  });
