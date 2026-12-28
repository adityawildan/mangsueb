import type { SubtitleSegment, TimedWord } from '../types';
import { batchWords, breakLines, isCompleteCover, linesToSegments, mergeWords, tidySegments } from '../utils/captions';
import { splitMp3 } from '../utils/mp3';
import { StudioError } from './errors';

const MAX_ATTEMPTS = 4;
const PARALLEL_REQUESTS = 3;
const RETRYABLE = new Set(['quota', 'busy', 'network', 'truncated']);

export interface Progress {
  message: string;
  /** 0 to 1. */
  fraction: number;
}

export interface TranscriptionResult {
  segments: SubtitleSegment[];
  words: TimedWord[];
  /** True when some lines were broken automatically instead of styled by the AI. */
  partlyUnstyled: boolean;
}

/** Finished parts of a job, kept so that trying again resumes instead of restarting. */
export type JobCache = Map<string, unknown>;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const postOnce = async (url: string, body: BodyInit, contentType: string): Promise<any> => {
  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'content-type': contentType }, body });
  } catch {
    throw new StudioError('network');
  }
  const data = await response.json().catch(() => null);
  if (response.ok && data) return data;
  if (data?.error?.code && typeof data.error.code === 'string') {
    const { code, message, retryAfterMs } = data.error;
    // The hosting platform reports its own failures with codes unknown to this app.
    throw new StudioError(response.status >= 500 && /^\d+$|FUNCTION/.test(code) ? 'busy' : code, message, retryAfterMs);
  }
  if (response.status === 413) throw new StudioError('too_large');
  throw new StudioError(response.status >= 502 ? 'busy' : 'unknown', `Server answered HTTP ${response.status}.`);
};

const post = async (url: string, body: BodyInit, contentType: string): Promise<any> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await postOnce(url, body, contentType);
    } catch (error) {
      if (!(error instanceof StudioError) || !RETRYABLE.has(error.code) || attempt >= MAX_ATTEMPTS) throw error;
      const backoff = 2000 * 2 ** (attempt - 1) + Math.random() * 1000;
      await wait(Math.min(60_000, Math.max(backoff, error.retryAfterMs ?? 0)));
    }
  }
};

/** Runs `task` over every item, a few at a time, and stops at the first failure. */
const mapParallel = async <T, R>(items: T[], task: (item: T, index: number) => Promise<R>): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < items.length && !failed) {
      const index = next++;
      try {
        results[index] = await task(items[index], index);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_REQUESTS, items.length) }, worker));
  return results;
};

export const generateTranscription = async (
  file: File,
  language: string,
  cache: JobCache,
  onProgress: (progress: Progress) => void,
): Promise<TranscriptionResult> => {
  const cached = async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const fullKey = `${language}:${key}`;
    if (!cache.has(fullKey)) cache.set(fullKey, await run());
    return cache.get(fullKey) as T;
  };

  onProgress({ message: 'Mang Sueb mempersiapkan berkas MP3...', fraction: 0.02 });
  const chunks = splitMp3(new Uint8Array(await file.arrayBuffer()));
  if (chunks.length === 0) throw new StudioError('invalid_file', 'No MP3 audio was found in this file.');

  // Listening is the slower stage, so it gets most of the progress bar.
  let heard = 0;
  const reportHeard = () =>
    onProgress({ message: `Mendengarkan audio: ${heard}/${chunks.length} bagian`, fraction: 0.05 + 0.65 * (heard / chunks.length) });
  reportHeard();
  const transcripts = await mapParallel(chunks, async (chunk, i) => {
    const words = await cached(`audio:${i}`, async (): Promise<TimedWord[]> => {
      const url = `/api/transcribe?language=${encodeURIComponent(language)}`;
      return (await post(url, chunk.bytes as BodyInit, 'application/octet-stream')).words;
    });
    heard++;
    reportHeard();
    return { words, startMs: chunk.startMs, endMs: chunk.endMs };
  });

  const words = mergeWords(transcripts);
  if (words.length === 0) throw new StudioError('empty');

  const batches = batchWords(words);
  let written = 0;
  let partlyUnstyled = false;
  const reportWritten = () =>
    onProgress({ message: `Merapikan subtitle: ${written}/${batches.length} bagian`, fraction: 0.7 + 0.3 * (written / batches.length) });
  reportWritten();
  const segments = await mapParallel(batches, async (batch, i) => {
    let lines = await cached(`captions:${i}`, async () => {
      const body = JSON.stringify({ words: batch.map((w) => w.text), language });
      // The model occasionally miscounts words, so give it a second try.
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = (await post('/api/captions', body, 'application/json')).lines;
        if (isCompleteCover(answer, batch.length)) return answer;
      }
      return null;
    });
    if (!lines) {
      partlyUnstyled = true;
      lines = breakLines(batch);
    }
    written++;
    reportWritten();
    return linesToSegments(lines, batch);
  });

  return { segments: tidySegments(segments.flat()), words, partlyUnstyled };
};
