import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleSessionCheck, handleSignIn } from '../server/session';
import { handleGlossaryAdd, handleGlossaryList, handleGlossaryRemove } from '../server/glossary';
import { handleCaptions, handleTranscribe } from '../server/gemini';

const env = { GEMINI_API_KEY: 'test-key', APP_PASSCODE: 'kuda biru lompat pagar' };
let cookie = '';
const signIn = (passcode: string, settings = env) =>
  handleSignIn(new Request('https://app.test/api/session', { method: 'POST', body: JSON.stringify({ passcode }) }), settings);
const fetchMock = vi.fn();
const google = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const googleError = (status: number, message: string, details: unknown[] = []) => google(status, { error: { message, details } });
const heard = google.bind(null, 200, {
  candidates: [{ finishReason: 'STOP', content: { parts: [{ audioTranscription: { text: 'halo semua', words: [
    { word: 'halo', startOffset: '0.120s', endOffset: '0.5s' },
    { word: 'semua', startOffset: '1s', endOffset: '1.4s' },
  ] } }] } }],
});
const audioRequest = (headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/transcribe?language=Bahasa%20Indonesia', { method: 'POST', body: new Uint8Array([1, 2]), headers: { cookie, ...headers } });
const errorCode = async (response: Response) => (await response.json()).error.code;

beforeEach(async () => {
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  cookie = (await signIn(env.APP_PASSCODE)).headers.get('set-cookie')!.split(';')[0];
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('handleTranscribe', () => {
  it('requests word timestamps and returns timed words', async () => {
    fetchMock.mockResolvedValueOnce(heard());
    const response = await handleTranscribe(audioRequest(), env);
    expect((await response.json()).words).toEqual([
      { text: 'halo', startMs: 120, endMs: 500 },
      { text: 'semua', startMs: 1000, endMs: 1400 },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('gemini-transcribe-1:generateContent');
    expect(JSON.parse(init.body).generationConfig.audioTranscriptionConfig).toMatchObject({ mode: 'VERBATIM', wordTimestamp: true });
  });

  it('passes team names as vocabulary, ignoring invalid ones', async () => {
    fetchMock.mockResolvedValueOnce(heard());
    const request = new Request('http://localhost/api/transcribe?name=Budi%20Santoso&name=%3Cb%3E', {
      method: 'POST', body: new Uint8Array([1]), headers: { cookie },
    });
    await handleTranscribe(request, env);
    const vocabulary = JSON.parse(fetchMock.mock.calls[0][1].body).generationConfig.audioTranscriptionConfig.customVocabulary;
    expect(vocabulary).toContain('Budi Santoso');
    expect(vocabulary).not.toContain('<b>');
  });

  it('drops the optional hints when Google refuses them', async () => {
    fetchMock.mockResolvedValueOnce(googleError(400, 'custom_vocabulary cannot be combined')).mockResolvedValueOnce(heard());
    expect((await handleTranscribe(audioRequest(), env)).status).toBe(200);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).generationConfig.audioTranscriptionConfig).toEqual({ mode: 'VERBATIM', wordTimestamp: true });
  });

  it.each([
    ['key', googleError(400, 'API key expired. Please renew the API key.')],
    ['access', googleError(403, 'Requests from referer are blocked.')],
    ['model', googleError(404, 'This model is no longer available.')],
    ['quota', googleError(429, 'Quota', [{ retryDelay: '30s' }])],
    ['quota_daily', googleError(429, 'Quota', [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProject' }] }])],
    ['busy', googleError(503, 'The model is overloaded.')],
    ['truncated', google(200, { candidates: [{ finishReason: 'MAX_TOKENS' }] })],
    ['blocked', google(200, { candidates: [{ finishReason: 'SAFETY' }] })],
  ])('reports %s', async (code, response) => {
    fetchMock.mockResolvedValueOnce(response);
    expect(await errorCode(await handleTranscribe(audioRequest(), env))).toBe(code);
  });

  it('refuses other websites and missing configuration without calling Google', async () => {
    expect((await handleTranscribe(audioRequest({ 'sec-fetch-site': 'cross-site' }), env)).status).toBe(403);
    expect(await errorCode(await handleTranscribe(audioRequest(), { APP_PASSCODE: env.APP_PASSCODE }))).toBe('config');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('handleCaptions', () => {
  const request = (body: unknown) => new Request('http://localhost/api/captions', { method: 'POST', headers: { cookie }, body: JSON.stringify(body) });

  it('returns the lines', async () => {
    const lines = [{ first: 0, last: 1, text: 'Halo semua.' }];
    fetchMock.mockResolvedValueOnce(google(200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ lines, foreignTerms: ['live', 7], names: ['Budi'] }) }] } }] }));
    const response = await handleCaptions(request({ words: ['halo', 'semua'], language: 'Bahasa Indonesia' }), env);
    expect(await response.json()).toEqual({ lines, foreignTerms: ['live'], names: ['Budi'] });
  });

  it('rejects malformed input', async () => {
    expect((await handleCaptions(request({ words: 'x' }), env)).status).toBe(400);
    expect((await handleCaptions(request({ words: Array(601).fill('x') }), env)).status).toBe(400);
  });
});

describe('passcode', () => {
  const check = (value: string, settings: Record<string, string> = env) =>
    handleSessionCheck(new Request('https://app.test/api/session', { headers: { cookie: value } }), settings);

  it('blocks both endpoints before calling Google', async () => {
    cookie = '';
    expect((await handleTranscribe(audioRequest(), env)).status).toBe(401);
    expect((await handleCaptions(new Request('http://localhost/api/captions', { method: 'POST', body: '{}' }), env)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts the right passcode with a protected cookie', async () => {
    const header = (await signIn(` ${env.APP_PASSCODE} `)).headers.get('set-cookie')!;
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=2592000']) expect(header).toContain(flag);
    expect(header).not.toContain('kuda');
    expect((await check(`other=1; ${header.split(';')[0]}`)).status).toBe(200);
  });

  it.each([
    ['capitals and extra spaces', env.APP_PASSCODE, ' Kuda  Biru lompat PAGAR '],
    ['quotes saved with the value', `"${env.APP_PASSCODE}"`, env.APP_PASSCODE],
    ['a typographic dash', 'kuda-biru-lompat', 'kuda\u2013biru\u2014lompat'],
    ['invisible characters', env.APP_PASSCODE, `\u200B${env.APP_PASSCODE}\uFEFF`],
  ])('forgives %s', async (_, saved, typed) => {
    expect((await signIn(typed, { ...env, APP_PASSCODE: saved })).status).toBe(200);
  });

  it('does not accept a passcode made only of ignored characters', async () => {
    expect(await errorCode(await signIn('', { ...env, APP_PASSCODE: '"" "" "" "" ""' }))).toBe('passcode_config');
  });

  it('rejects a wrong passcode', async () => {
    const response = await signIn('wrong');
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('rejects forged, expired and outdated sessions', async () => {
    const [name, token] = cookie.split('=');
    const [expires, signature] = token.split('.');
    expect((await check(`${name}=${Number(expires) + 1}.${signature}`)).status).toBe(401);
    expect((await check(cookie, { ...env, APP_PASSCODE: 'a brand new passcode' })).status).toBe(401);
    vi.useFakeTimers({ now: Date.now() + 31 * 24 * 60 * 60 * 1000, toFake: ['Date'] });
    expect((await check(cookie)).status).toBe(401);
    vi.useRealTimers();
  });

  it.each(['', 'short'])('lets nobody in when the passcode is %j', async (passcode) => {
    const settings = { ...env, APP_PASSCODE: passcode };
    expect(await errorCode(await signIn(passcode, settings))).toBe('passcode_config');
    expect((await handleTranscribe(audioRequest(), settings)).status).toBe(500);
  });
});

describe('glossary', () => {
  const stored = { ...env, KV_REST_API_URL: 'https://redis.test', KV_REST_API_TOKEN: 'redis-token' };
  const request = (method = 'GET', body?: unknown, headers = {}) =>
    new Request('https://app.test/api/glossary', { method, headers: { cookie, ...headers }, body: body && JSON.stringify(body) });
  const reply = (result: unknown) => new Response(JSON.stringify({ result }));
  const term = { text: 'Budi Santoso', kind: 'name' };

  it('reports when no storage is connected', async () => {
    expect(await (await handleGlossaryList(request(), env)).json()).toEqual({ shared: false, terms: [] });
    expect(await errorCode(await handleGlossaryAdd(request('POST', term), env))).toBe('storage');
  });

  it('lists terms and skips damaged ones', async () => {
    fetchMock.mockResolvedValueOnce(reply([JSON.stringify(term), 'oops', '{"text":"<b>","kind":"name"}']));
    expect(await (await handleGlossaryList(request(), stored)).json()).toEqual({ shared: true, terms: [term] });
  });

  it('adds and removes under a case-insensitive key', async () => {
    fetchMock.mockResolvedValueOnce(reply(3)).mockResolvedValueOnce(reply(1)).mockResolvedValueOnce(reply(1));
    expect((await handleGlossaryAdd(request('POST', term), stored)).status).toBe(200);
    expect((await handleGlossaryRemove(request('DELETE', term), stored)).status).toBe(200);
    const commands = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(commands[1]).toEqual(['HSET', 'mang-sueb:glossary', 'budi santoso', JSON.stringify(term)]);
    expect(commands[2]).toEqual(['HDEL', 'mang-sueb:glossary', 'budi santoso']);
  });

  it('refuses invalid terms, full lists, other sites and signed-out visitors', async () => {
    expect((await handleGlossaryAdd(request('POST', { text: '<script>', kind: 'name' }), stored)).status).toBe(400);
    expect((await handleGlossaryAdd(request('POST', { text: 'x', kind: 'other' }), stored)).status).toBe(400);
    expect((await handleGlossaryAdd(request('POST', term, { 'sec-fetch-site': 'cross-site' }), stored)).status).toBe(403);
    expect((await handleGlossaryList(request('GET', undefined, { cookie: '' }), stored)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(reply(500));
    expect((await handleGlossaryAdd(request('POST', term), stored)).status).toBe(400);
  });

  it('hides storage details when it fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('redis-token'));
    const response = await handleGlossaryList(request(), stored);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('redis-token');
  });
});
