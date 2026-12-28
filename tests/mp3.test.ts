import { describe, expect, it } from 'vitest';
import { splitMp3 } from '../utils/mp3';

const FRAME_BYTES = 417; // MPEG1 Layer III, 128 kbps, 44.1 kHz
const FRAME_MS = (1152 / 44100) * 1000;

const makeMp3 = (frames: number, prefix: number[] = []): Uint8Array => {
  const data = new Uint8Array(prefix.length + frames * FRAME_BYTES);
  data.set(prefix);
  for (let i = 0; i < frames; i++) data.set([0xff, 0xfb, 0x90, 0x00], prefix.length + i * FRAME_BYTES);
  return data;
};

describe('splitMp3', () => {
  it('keeps a short file whole and skips the ID3 tag', () => {
    const tag = [0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 5, 1, 2, 3, 4, 5];
    const chunks = splitMp3(makeMp3(100, tag));
    expect(chunks).toHaveLength(1);
    expect(chunks[0].bytes.length).toBe(100 * FRAME_BYTES);
    expect(chunks[0].endMs).toBeCloseTo(100 * FRAME_MS);
  });

  it('respects both limits, overlaps chunks, and covers the whole file', () => {
    const chunks = splitMp3(makeMp3(5000), { maxBytes: 400_000, maxMs: 20_000, overlapMs: 2000 });
    expect(chunks.length).toBeGreaterThan(5);
    chunks.forEach((chunk, i) => {
      expect(chunk.bytes.length).toBeLessThanOrEqual(400_000);
      expect(chunk.endMs - chunk.startMs).toBeLessThanOrEqual(20_000);
      expect(chunk.bytes[0]).toBe(0xff);
      if (i) {
        const overlap = chunks[i - 1].endMs - chunk.startMs;
        expect(overlap).toBeGreaterThan(1900);
        expect(overlap).toBeLessThanOrEqual(2000);
      }
    });
    expect(chunks[chunks.length - 1].endMs).toBeCloseTo(5000 * FRAME_MS);
  });

  it('returns nothing for data that is not MP3', () => {
    expect(splitMp3(new TextEncoder().encode('not an mp3 '.repeat(100)))).toEqual([]);
    expect(splitMp3(new Uint8Array())).toEqual([]);
  });
});
