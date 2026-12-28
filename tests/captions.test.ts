import { describe, expect, it } from 'vitest';
import type { TimedWord } from '../types';
import {
  batchWords, breakLines, countWords, isCompleteCover, linesToSegments, mergeWords, resyncSegments, splitText, tidySegments,
} from '../utils/captions';
import { applyReplacements } from '../utils/replacements';

const speak = (text: string, startMs = 0): TimedWord[] =>
  text.split(' ').map((word, i) => ({ text: word, startMs: startMs + i * 500, endMs: startMs + i * 500 + 400 }));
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
    expect(isCompleteCover(lines, words.length)).toBe(true);
    expect(lines.every((l) => countWords(l.text) <= 12)).toBe(true);
    expect(lines[0].text.endsWith('dan')).toBe(false);
  });

  it('terminates when every word is a connector', () => {
    const words = speak(Array(40).fill('dan').join(' '));
    expect(isCompleteCover(breakLines(words), 40)).toBe(true);
  });

  it('rejects answers with gaps, overlaps, missing words or empty text', () => {
    const line = (first: number, last: number, text = 'x') => ({ first, last, text });
    expect(isCompleteCover([line(0, 2), line(3, 4)], 5)).toBe(true);
    expect(isCompleteCover([line(0, 1), line(3, 4)], 5)).toBe(false);
    expect(isCompleteCover([line(0, 2), line(2, 4)], 5)).toBe(false);
    expect(isCompleteCover([line(0, 3)], 5)).toBe(false);
    expect(isCompleteCover([line(0, 4, ' ')], 5)).toBe(false);
    expect(isCompleteCover(null, 5)).toBe(false);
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
    expect(Math.max(...batches.map((b) => b.length))).toBeLessThanOrEqual(250);
  });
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
