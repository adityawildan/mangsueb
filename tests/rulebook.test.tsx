import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RuleBook from '../components/RuleBook';
import { generateTranscription } from '../services/geminiService';
import { addTerm, loadGlossary, removeTerm } from '../services/glossary';
import type { GlossaryTerm } from '../types';

const budi: GlossaryTerm = { text: 'Budi Santoso', kind: 'name' };
const hook: GlossaryTerm = { text: 'hook', kind: 'italic' };
const reply = (body: unknown) => new Response(JSON.stringify(body));
const fetchMock = vi.fn();

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('team list', () => {
  it('is kept in the browser until storage is connected, then moves to the team', async () => {
    fetchMock.mockImplementation(async () => reply({ shared: false, terms: [] }));
    let glossary = await loadGlossary();
    glossary = await addTerm(glossary, budi);
    glossary = await addTerm(glossary, hook);
    glossary = await addTerm(glossary, { ...hook, text: 'Hook' }); // Replaces, not duplicates.
    expect((await loadGlossary()).terms).toHaveLength(2);
    await removeTerm(glossary, hook);
    expect((await loadGlossary()).terms).toEqual([budi]);

    fetchMock.mockReset();
    fetchMock.mockImplementation(async (_, init) => reply(init?.method === 'POST' ? { ok: true } : { shared: true, terms: [hook] }));
    expect(await loadGlossary()).toEqual({ shared: true, terms: [hook, budi] });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(init.body))).toEqual([budi]);
    expect(localStorage.getItem('mang-sueb-glossary')).toBeNull();
  });
});

describe('RuleBook', () => {
  it('shows the rules, the saved terms and where they are saved', () => {
    const render = (shared: boolean) =>
      renderToStaticMarkup(createElement(RuleBook, { glossary: { shared, terms: [budi, hook] }, loadError: '', onChange: () => {}, onClose: () => {} }));
    expect(render(false)).toContain('saved in this browser only');
    const page = render(true);
    for (const text of ['Budi Santoso', 'Remove hook', 'Names (1)', 'Foreign words (1)', 'shared with your whole team', 'Seller Centre']) {
      expect(page).toContain(text);
    }
  });
});

describe('a whole file', () => {
  it('applies the house rules and the team list', async () => {
    const spoken = 'jadi budi santoso bilang enggak semua seller udah paham engagement dan hook di shopee live'.split(' ');
    fetchMock.mockImplementation(async (url: string) =>
      reply(
        url.startsWith('/api/transcribe')
          ? { words: spoken.map((text, i) => ({ text, startMs: i * 500, endMs: i * 500 + 400 })) }
          : {
              names: [],
              foreignTerms: ['engagement', 'live'],
              lines: [
                { first: 0, last: 3, text: 'Jadi, budi santoso bilang' },
                { first: 9, last: 9, text: 'enggak semua seller udah paham engagement dan' },
                { first: 9, last: 9, text: 'hook di shopee live.' },
              ],
            },
      ),
    );
    const frames = new Uint8Array(417 * 400);
    for (let i = 0; i < 400; i++) frames.set([0xff, 0xfb, 0x90, 0x00], i * 417);

    const result = await generateTranscription(new File([frames], 'a.mp3'), 'Bahasa Indonesia', [budi, hook], new Map(), () => {});
    expect(result.segments).toEqual([
      { start: '00:00:00,000', end: '00:00:01,900', text: 'Jadi, Budi Santoso bilang' },
      { start: '00:00:02,000', end: '00:00:04,900', text: 'nggak semua Seller sudah paham <i>engagement</i>' },
      { start: '00:00:05,000', end: '00:00:07,400', text: 'dan <i>hook</i> di Shopee Live.' },
    ]);
    expect(result.partlyUnstyled).toBe(false);
    expect(fetchMock.mock.calls[0][0]).toContain('name=Budi%20Santoso');
  });
});
