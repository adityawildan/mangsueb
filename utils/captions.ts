import type { CaptionLine, SubtitleSegment, TimedWord } from '../types';
import { standardWord } from './spelling';
import { msToTimecode, timecodeToMs } from './srtConverter';

export const MAX_WORDS_PER_LINE = 12;
/** Two rows of 42 characters. */
export const MAX_CHARS_PER_LINE = 84;
const MIN_CUE_MS = 300;
/** How long a cue stays when nothing follows it too soon. */
const COMFORTABLE_CUE_MS = 1000;
const PAUSE_MS = 700;
const CONNECTORS = new Set([
  'dan', 'atau', 'di', 'ke', 'dari', 'untuk', 'tetapi', 'tapi', 'karena', 'yang', 'dengan',
  'and', 'or', 'but', 'for', 'the', 'a', 'an', 'to', 'of', 'in',
]);

export const countWords = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

export const countChars = (text: string): number => text.replace(/<[^>]*>/g, '').trim().length;

export const isTooLong = (text: string): boolean =>
  countWords(text) > MAX_WORDS_PER_LINE || countChars(text) > MAX_CHARS_PER_LINE;

const normalize = (word: string): string => {
  const bare = word.toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}]/gu, '');
  return standardWord(bare);
};

export const isConnector = (word: string): boolean => CONNECTORS.has(normalize(word));

/** Joins the words of overlapping chunks, switching over at the widest pause in the overlap. */
export const mergeWords = (chunks: { words: TimedWord[]; startMs: number; endMs: number }[]): TimedWord[] => {
  let merged: TimedWord[] = [];
  chunks.forEach((chunk, i) => {
    const words = chunk.words.map((w) => ({
      text: w.text,
      startMs: Math.round(w.startMs + chunk.startMs),
      endMs: Math.round(Math.max(w.endMs, w.startMs) + chunk.startMs),
    }));
    if (i === 0) {
      merged = words;
      return;
    }
    const overlapStart = chunk.startMs;
    const overlapEnd = chunks[i - 1].endMs;
    // Stay clear of the edges, where a chunk may hold only part of a word.
    const margin = (overlapEnd - overlapStart) / 4;
    const low = overlapStart + margin;
    const high = overlapEnd - margin;

    let cut = (low + high) / 2;
    let widest = 0;
    for (let k = 0; k <= merged.length; k++) {
      const from = Math.max(low, merged[k - 1]?.endMs ?? 0);
      const to = Math.min(high, merged[k]?.startMs ?? high);
      if (to - from > widest) {
        widest = to - from;
        cut = (from + to) / 2;
      }
    }
    const middle = (w: TimedWord) => (w.startMs + w.endMs) / 2;
    const before = merged.filter((w) => middle(w) < cut);
    const after = words.filter((w) => middle(w) >= cut);
    const tail = before[before.length - 1];
    // Slightly different timings can put one word on both sides of the cut.
    if (tail && after[0] && normalize(tail.text) === normalize(after[0].text) && after[0].startMs < tail.endMs) after.shift();
    merged = [...before, ...after];
  });
  return merged;
};

/** Groups words into batches for the caption model, ending each at a pause when possible. */
export const batchWords = (words: TimedWord[], size = 150): TimedWord[][] => {
  const batches: TimedWord[][] = [];
  let start = 0;
  while (words.length - start > size) {
    let cut = start + size;
    let widest = -1;
    for (let i = start + Math.floor(size * 0.7); i <= start + size; i++) {
      const gap = words[i].startMs - words[i - 1].endMs;
      if (gap > widest) {
        widest = gap;
        cut = i;
      }
    }
    batches.push(words.slice(start, cut));
    start = cut;
  }
  if (start < words.length) batches.push(words.slice(start));
  return batches;
};

/** Plain line breaking, used when the caption model's answer is unusable. */
export const breakLines = (words: TimedWord[]): CaptionLine[] => {
  const lines: CaptionLine[] = [];
  const push = (first: number, last: number) =>
    lines.push({ first, last, text: words.slice(first, last + 1).map((w) => w.text).join(' ') });

  let first = 0;
  for (let i = 0; i < words.length; i++) {
    const length = i - first + 1;
    const isLast = i === words.length - 1;
    const pause = isLast ? 0 : words[i + 1].startMs - words[i].endMs;
    if (isLast || /[.?!]$/.test(words[i].text) || pause >= PAUSE_MS || (length >= 7 && /,$/.test(words[i].text))) {
      push(first, i);
      first = i + 1;
    } else if (length >= 9) {
      let last = i;
      while (last > first && isConnector(words[last].text)) last--;
      if (last === first) last = i;
      push(first, last);
      first = last + 1;
      i = last;
    }
  }
  return lines;
};

/** Halves a line without leaving an <i> tag open on either side. */
export const splitText = (text: string): [string, string] => {
  const words = text.trim().split(/\s+/);
  let middle = Math.ceil(words.length / 2);
  while (middle > 1 && isConnector(words[middle - 1])) middle--;
  let left = words.slice(0, middle).join(' ');
  let right = words.slice(middle).join(' ');
  if (left.lastIndexOf('<i>') > left.lastIndexOf('</i>')) {
    left += '</i>';
    right = `<i>${right}`;
  }
  return [left, right];
};

export const linesToSegments = (lines: CaptionLine[], words: TimedWord[]): SubtitleSegment[] =>
  lines.flatMap((line): SubtitleSegment[] => {
    if (isTooLong(line.text) && countWords(line.text) > 1 && line.last > line.first) {
      const [left, right] = splitText(line.text);
      const share = countWords(left) / countWords(line.text);
      const middle = Math.min(line.last, line.first + Math.max(1, Math.round((line.last - line.first + 1) * share)));
      return linesToSegments(
        [
          { first: line.first, last: middle - 1, text: left },
          { first: middle, last: line.last, text: right },
        ],
        words,
      );
    }
    return [{ start: msToTimecode(words[line.first].startMs), end: msToTimecode(words[line.last].endMs), text: line.text.trim() }];
  });

/** Orders cues, drops empty ones, and removes overlaps and zero or negative durations. */
export const tidySegments = (segments: SubtitleSegment[]): SubtitleSegment[] => {
  const cues = segments
    .filter((s) => s.text.trim())
    .map((s) => ({ text: s.text, start: Math.max(0, timecodeToMs(s.start)), end: timecodeToMs(s.end) }))
    .sort((a, b) => a.start - b.start);
  cues.forEach((cue, i) => {
    cue.end = Math.max(cue.end, cue.start + MIN_CUE_MS);
    const next = cues[i + 1];
    if (next && next.start < cue.end) {
      cue.end = Math.max(next.start, cue.start + MIN_CUE_MS);
      next.start = cue.end;
    }
  });
  cues.forEach((cue, i) => {
    const limit = cues[i + 1]?.start ?? Infinity;
    cue.end = Math.max(cue.end, Math.min(cue.start + COMFORTABLE_CUE_MS, limit));
  });
  return cues.map((c) => ({ text: c.text, start: msToTimecode(c.start), end: msToTimecode(c.end) }));
};

/** Matches two token lists in order. Returns, for each token of `a`, its index in `b` or -1. */
const matchTokens = (a: string[], b: string[]): Int32Array => {
  const matches = new Int32Array(a.length).fill(-1);
  if (!a.length || !b.length) return matches;
  // Only compare tokens at a similar relative position, to bound memory on long recordings.
  const band = Math.max(500, Math.abs(a.length - b.length) + 100);
  const width = 2 * band + 1;
  const low = (i: number) => Math.round((i * b.length) / a.length) - band;
  const choice = new Uint8Array((a.length + 1) * width);
  let previous = new Int32Array(width);
  for (let i = 1; i <= a.length; i++) {
    const current = new Int32Array(width);
    const shift = low(i) - low(i - 1);
    for (let k = 0; k < width; k++) {
      const j = low(i) + k;
      if (j < 1 || j > b.length) continue;
      const up = previous[k + shift] ?? 0;
      const left = k > 0 ? current[k - 1] : 0;
      const diagonal = previous[k + shift - 1] ?? 0;
      let best = up;
      let move = 1;
      if (left > best) {
        best = left;
        move = 2;
      }
      if (a[i - 1] && a[i - 1] === b[j - 1] && diagonal + 1 > best) {
        best = diagonal + 1;
        move = 3;
      }
      current[k] = best;
      choice[i * width + k] = move;
    }
    previous = current;
  }
  let i = a.length;
  let j = b.length;
  while (i > 0 && j > 0) {
    const k = j - low(i);
    const move = k < 0 ? 1 : k >= width ? 2 : choice[i * width + k];
    if (move === 3) {
      matches[i - 1] = j - 1;
      i--;
      j--;
    } else if (move === 2) j--;
    else i--;
  }
  return matches;
};

/**
 * Works out which spoken words each written line covers. The text itself is
 * compared with the speech, because language models often miscount indexes.
 * Returns null when the lines do not represent the speech.
 */
export const locateLines = (answer: unknown, words: TimedWord[]): CaptionLine[] | null => {
  if (!Array.isArray(answer)) return null;
  const lines = answer.filter((line) => typeof line?.text === 'string' && line.text.replace(/<[^>]*>/g, '').trim());
  if (lines.length === 0 || lines.length > words.length) return null;

  const tokens = lines.map((line) => (line.text as string).split(/\s+/).map(normalize).filter(Boolean));
  const all = tokens.flat();
  const matches = matchTokens(all, words.map((w) => normalize(w.text)));
  const hits = matches.reduce((sum, match) => sum + (match >= 0 ? 1 : 0), 0);
  // Translated lines share few words with the speech, so only their indexes can place them.
  const useText = hits >= words.length * 0.6 && hits >= all.length * 0.6;

  if (!useText) {
    // Tolerate small slips in the indexes, but not a wholesale loss of position.
    const slack = Math.max(1, words.length * 0.1);
    const end = lines[lines.length - 1].last;
    if (!(lines[0].first <= slack) || !(Math.abs(end - (words.length - 1)) <= slack)) return null;
  }

  let offset = 0;
  let expected = 0;
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    let start = expected;
    if (useText) {
      const firstHit = tokens[i].findIndex((_, k) => matches[offset + k] >= 0);
      if (firstHit >= 0) start = matches[offset + firstHit] - firstHit;
      offset += tokens[i].length;
    } else {
      if (!Number.isInteger(lines[i].first)) return null;
      start = lines[i].first;
      if (i > 0 && start <= starts[i - 1]) return null;
      if (start >= words.length) return null;
    }
    const lowest = i === 0 ? 0 : starts[i - 1] + 1;
    const highest = i === 0 ? 0 : words.length - (lines.length - i);
    starts.push(Math.min(highest, Math.max(lowest, start)));
    expected = starts[i] + tokens[i].length;
  }

  return lines.map((line, i) => ({ first: starts[i], last: (starts[i + 1] ?? words.length) - 1, text: line.text.trim() }));
};

/**
 * Re-times edited lines against the original word timings. Text is never
 * changed, and lines that cannot be matched keep the timing they have.
 */
export const resyncSegments = (
  segments: SubtitleSegment[],
  words: TimedWord[],
): { segments: SubtitleSegment[]; matched: number } => {
  const tokens: string[] = [];
  const owner: number[] = [];
  segments.forEach((segment, line) =>
    segment.text.split(/\s+/).map(normalize).filter(Boolean).forEach((token) => {
      tokens.push(token);
      owner.push(line);
    }),
  );
  const matches = matchTokens(tokens, words.map((w) => normalize(w.text)));

  const spans = segments.map(() => ({ first: -1, last: -1, lead: 0, trail: 0, hits: 0, total: 0 }));
  tokens.forEach((_, t) => {
    const span = spans[owner[t]];
    span.total++;
    if (matches[t] < 0) {
      if (span.first < 0) span.lead++;
      else span.trail++;
      return;
    }
    if (span.first < 0) span.first = matches[t];
    span.last = matches[t];
    span.trail = 0;
    span.hits++;
  });
  // One shared common word is not enough evidence to move a line.
  const reliable = spans.map((s) => s.hits > 0 && s.hits >= s.total / 2);

  let matched = 0;
  let previousLast = -1;
  const result = segments.map((segment, i) => {
    if (!reliable[i]) return segment;
    matched++;
    const nextFirst = spans.find((s, k) => k > i && reliable[k])?.first ?? words.length;
    // Edited words at either end claim the unmatched audio beside them.
    const first = Math.max(previousLast + 1, spans[i].first - spans[i].lead);
    const last = Math.max(spans[i].last, Math.min(nextFirst - 1, spans[i].last + spans[i].trail));
    previousLast = last;
    return { ...segment, start: msToTimecode(words[first].startMs), end: msToTimecode(words[last].endMs) };
  });
  return { segments: result, matched };
};
