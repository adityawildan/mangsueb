import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCaptions, handleTranscribe } from '../server/gemini';

const env = { GEMINI_API_KEY: 'test-key' };
const fetchMock = vi.fn();
const google = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const googleError = (status: number, message: string, details: unknown[] = []) => google(status, { error: { message, details } });
const heard = google.bind(null, 200, {
  candidates: [{ finishReason: 'STOP', content: { parts: [{ audioTranscription: { text: 'halo semua', words: [
    { word: 'halo', startOffset: '0.120s', endOffset: '0.5s' },
    { word: 'semua', startOffset: '1s', endOffset: '1.4s' },
  ] } }] } }],
});
const audioRequest = (headers = {}) =>
  new Request('http://localhost/api/transcribe?language=Bahasa%20Indonesia', { method: 'POST', body: new Uint8Array([1, 2]), headers });
const errorCode = async (response: Response) => (await response.json()).error.code;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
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
    expect(await errorCode(await handleTranscribe(audioRequest(), {}))).toBe('config');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('handleCaptions', () => {
  const request = (body: unknown) => new Request('http://localhost/api/captions', { method: 'POST', body: JSON.stringify(body) });

  it('returns the lines', async () => {
    const lines = [{ first: 0, last: 1, text: 'Halo semua.' }];
    fetchMock.mockResolvedValueOnce(google(200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(lines) }] } }] }));
    const response = await handleCaptions(request({ words: ['halo', 'semua'], language: 'Bahasa Indonesia' }), env);
    expect(await response.json()).toEqual({ lines });
  });

  it('rejects malformed input', async () => {
    expect((await handleCaptions(request({ words: 'x' }), env)).status).toBe(400);
    expect((await handleCaptions(request({ words: Array(601).fill('x') }), env)).status).toBe(400);
  });
});
