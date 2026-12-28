import { describe, expect, it } from 'vitest';
import type { TimedWord } from '../types';
import {
  batchWords, breakLines, countWords, linesToSegments, locateLines, mergeWords, resyncSegments, splitText, tidySegments,
} from '../utils/captions';
import { applyHouseStyle, capitalizeNames } from '../utils/style';
import { applyReplacements } from '../utils/replacements';

const speak = (text: string, startMs = 0): TimedWord[] =>
  text.split(' ').map((word, i) => ({ text: word, startMs: startMs + i * 500, endMs: startMs + i * 500 + 400 }));
/** Every word is covered once, in order. */
const covers = (lines: { first: number; last: number }[], count: number) =>
  lines.every((l, i) => l.first === (i ? lines[i - 1].last + 1 : 0) && l.last >= l.first) && lines[lines.length - 1].last === count - 1;
const seg = (start: string, end: string, text: string) => ({ start: `00:00:${start},000`, end: `00:00:${end},000`, text });

describe('mergeWords', () => {
  it('keeps every word exactly once across overlapping chunks', () => {
    const all = speak(Array.from({ length: 60 }, (_, i) => `w${i}`).join(' '));
    const slice = (startMs: number, endMs: number) => ({
      startMs,
      endMs,
      words: all
        .filter((w) => w.endMs > startMs && w.startMs < endMs)
        .map((w) => ({ ...w, startMs: Math.max(0, w.startMs - startMs), endMs: w.endMs - startMs })),
    });
    const merged = mergeWords([slice(0, 14000), slice(10000, 24000), slice(20000, 30000)]);
    expect(merged).toEqual(all);
  });
});

describe('line breaking', () => {
  it('covers all words, stays short, and avoids ending on a connector', () => {
    const words = speak('satu dua tiga empat lima enam tujuh delapan dan sembilan sepuluh sebelas dua belas. tiga belas');
    const lines = breakLines(words);
    expect(covers(lines, words.length)).toBe(true);
    expect(lines.every((l) => countWords(l.text) <= 12)).toBe(true);
    expect(lines[0].text.endsWith('dan')).toBe(false);
  });

  it('terminates when every word is a connector', () => {
    const words = speak(Array(40).fill('dan').join(' '));
    expect(covers(breakLines(words), 40)).toBe(true);
  });

  it('splits lines longer than 12 words', () => {
    const words = speak(Array.from({ length: 30 }, (_, i) => `k${i}`).join(' '));
    const segments = linesToSegments([{ first: 0, last: 29, text: words.map((w) => w.text).join(' ') }], words);
    expect(segments.every((s) => countWords(s.text) <= 12)).toBe(true);
    expect(segments.map((s) => s.text).join(' ')).toBe(words.map((w) => w.text).join(' '));
  });

  it('keeps italics balanced when splitting', () => {
    expect(splitText('a <i>b c d</i>')).toEqual(['a <i>b</i>', '<i>c d</i>']);
  });

  it('batches without losing words', () => {
    const words = speak(Array.from({ length: 777 }, (_, i) => `${i}`).join(' '));
    const batches = batchWords(words);
    expect(batches.flat()).toEqual(words);
    expect(Math.max(...batches.map((b) => b.length))).toBeLessThanOrEqual(150);
  });
});

describe('locateLines', () => {
  const words = speak('jadi para seller enggak cuma fokus ke traffic tapi juga engagement');
  const right = [
    { first: 0, last: 7, text: 'Jadi, para Seller nggak cuma fokus ke traffic,' },
    { first: 8, last: 10, text: 'tapi juga engagement.' },
  ];

  it('places lines by their text even when every index is wrong', () => {
    const miscounted = right.map((line) => ({ ...line, first: line.first + 1, last: line.last - 2 }));
    expect(locateLines(miscounted, words)).toEqual(right);
  });

  it('places translated lines by index and tolerates small slips', () => {
    const translated = [{ first: 0, last: 6, text: 'So Sellers should look past clicks' }, { first: 8, last: 10, text: 'and build a community.' }];
    expect(locateLines(translated, words)).toEqual([{ ...translated[0], last: 7 }, translated[1]]);
  });

  it('rejects answers that do not represent the speech', () => {
    expect(locateLines(null, words)).toBeNull();
    expect(locateLines([], words)).toBeNull();
    expect(locateLines([{ first: 0, last: 3, text: 'Jadi, para Seller nggak' }], words)).toBeNull();
    expect(locateLines([{ first: 5, last: 9, text: 'x' }, { first: 2, last: 10, text: 'y' }], words)).toBeNull();
  });
});

describe('applyHouseStyle', () => {
  const style = (text: string, foreign: string[] = [], language = 'Bahasa Indonesia', glossary: any[] = []) =>
    applyHouseStyle([{ first: 0, last: 20, text }], foreign, language, glossary)[0].text;

  it('writes standard words but keeps nggak', () =>
    expect(style('Udah gimana kalo gak pake aja, gajah')).toBe('Sudah bagaimana kalau nggak pakai saja, gajah'));
  it('keeps role names and Shopee products upright', () =>
    expect(style('seller live di shopee live pakai shopee pay', ['seller', 'live'])).toBe('Seller <i>live</i> di Shopee Live pakai ShopeePay'));
  it('applies team names and words', () =>
    expect(style('budi santoso bahas live commerce dan hook', ['live commerce'], undefined, [
      { text: 'Budi Santoso', kind: 'name' }, { text: 'Live Commerce', kind: 'name' }, { text: 'hook', kind: 'italic' },
    ])).toBe('Budi Santoso bahas Live Commerce dan <i>hook</i>'));
  it('capitalizes names without flattening inner capitals', () =>
    expect(capitalizeNames('kata dewi lestari dari tiktok', ['dewi lestari', 'TikTok'])).toBe('kata Dewi Lestari dari TikTok'));

  it('enforces spelling and capitals', () =>
    expect(style('Enggak semua seller dan pembeli shopee buka seller center')).toBe('Nggak semua Seller dan Pembeli Shopee buka Seller Centre'));
  it('italicizes foreign words, keeping punctuation and affixes outside', () =>
    expect(style('engagement, di-checkout live-nya content creator', ['Engagement', 'checkout', 'live', 'content creator']))
      .toBe('<i>engagement</i>, di-<i>checkout live</i>-nya <i>content creator</i>'));
  it('joins neighbouring italics', () => expect(style('follow up', ['follow', 'up'])).toBe('<i>follow up</i>'));
  it('never italicizes protected terms or acronyms', () =>
    expect(style('<i>Shopee</i> voucher flash sale GMV sale', ['voucher', 'flash sale', 'sale', 'gmv', 'shopee']))
      .toBe('Shopee voucher Flash Sale GMV <i>sale</i>'));
  it('does not touch Indonesian words inside a foreign phrase', () =>
    expect(style('main idea dari main bola', ['main idea'])).toBe('<i>main idea</i> dari main bola'));
  it('uses no italics in English', () => expect(style('the <i>seller</i> live', ['live'], 'English')).toBe('the Seller live'));

  it('moves trailing connectors, with their timing, to the next line', () =>
    expect(applyHouseStyle([{ first: 0, last: 3, text: 'kita bahas ini dan' }, { first: 4, last: 5, text: 'itu juga' }], [], 'Bahasa Indonesia'))
      .toEqual([{ first: 0, last: 2, text: 'kita bahas ini' }, { first: 3, last: 5, text: 'dan itu juga' }]));
});

describe('tidySegments', () => {
  it('fixes reversed, overlapping, unordered and empty cues', () => {
    const tidy = tidySegments([seg('05', '03', 'c'), seg('01', '09', 'a'), seg('01', '02', 'b'), seg('07', '08', ' ')]);
    expect(tidy.map((s) => s.text)).toEqual(['a', 'b', 'c']);
    tidy.forEach((s, i) => {
      expect(s.end > s.start).toBe(true);
      if (i) expect(s.start >= tidy[i - 1].end).toBe(true);
    });
  });
});

describe('readability', () => {
  it('splits lines over 84 characters', () => {
    const words = speak(Array(10).fill('pertanggungjawaban').join(' '));
    const segments = linesToSegments([{ first: 0, last: 9, text: words.map((w) => w.text).join(' ') }], words);
    expect(segments.every((s) => s.text.length <= 84)).toBe(true);
  });

  it('holds short cues for a second only where there is room', () => {
    const at = (start: number, end: number, text: string) => ({ start: `00:00:0${start},000`, end: `00:00:0${end},000`, text });
    const [a, b] = tidySegments([{ ...at(1, 1, 'a'), end: '00:00:01,400' }, { start: '00:00:01,600', end: '00:00:01,900', text: 'b' }]);
    expect([a.end, b.end]).toEqual(['00:00:01,600', '00:00:02,600']);
  });
});

describe('resyncSegments', () => {
  const words = speak('halo semua selamat datang di kelas shopee hari ini');

  it('re-times merged and edited lines without changing text', () => {
    const lines = [seg('50', '51', 'Halo semua, selamat datang'), seg('52', '53', 'di kelas <i>Shopee</i> hari ini!')];
    const { segments, matched } = resyncSegments(lines, words);
    expect(matched).toBe(2);
    expect(segments.map((s) => s.text)).toEqual(lines.map((s) => s.text));
    expect(segments[0]).toMatchObject({ start: '00:00:00,000', end: '00:00:01,900' });
    expect(segments[1]).toMatchObject({ start: '00:00:02,000', end: '00:00:04,400' });
  });

  it('keeps lines that match nothing', () => {
    const lines = [seg('50', '51', 'completely different text')];
    expect(resyncSegments(lines, words)).toEqual({ segments: lines, matched: 0 });
  });
});

describe('applyReplacements', () => {
  const run = (text: string, from: string, to: string) =>
    applyReplacements([seg('00', '01', text)], [{ id: '1', from, to }])[0].text;

  it('replaces whole words only', () => expect(run('Ada di Kanada, ada', 'ada', 'X')).toBe('X di Kanada, X'));
  it('leaves tags alone', () => expect(run('<i>live</i> i', 'i', 'X')).toBe('<i>live</i> X'));
  it('treats special characters literally', () => expect(run('harga (promo)', '(promo)', '$& Rp')).toBe('harga $& Rp'));
});
