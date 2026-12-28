import type { CaptionLine, GlossaryTerm, SubtitleSegment, TimedWord } from '../types';
import { batchWords, breakLines, linesToSegments, locateLines, mergeWords, tidySegments } from '../utils/captions';
import { splitMp3 } from '../utils/mp3';
import { applyHouseStyle, capitalizeNames } from '../utils/style';
import { requestJson } from './api';
import { StudioError } from './errors';

const MAX_ATTEMPTS = 4;
/** Names travel in the address of audio requests, so their total length is limited. */
const MAX_NAME_QUERY_LENGTH = 4000;
/** Free keys allow few requests per minute, so waiting is normal on long files. */
const MAX_QUOTA_ATTEMPTS = 8;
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
  /** True when the AI's wording and punctuation could not be used for some lines. */
  partlyUnstyled: boolean;
}

/** Finished parts of a job, kept so that trying again resumes instead of restarting. */
export type JobCache = Map<string, unknown>;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const post = async (url: string, body: BodyInit, contentType: string): Promise<any> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await requestJson(url, { method: 'POST', headers: { 'content-type': contentType }, body });
    } catch (error) {
      if (!(error instanceof StudioError) || !RETRYABLE.has(error.code)) throw error;
      if (attempt >= (error.code === 'quota' ? MAX_QUOTA_ATTEMPTS : MAX_ATTEMPTS)) throw error;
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
  glossary: GlossaryTerm[],
  cache: JobCache,
  onProgress: (progress: Progress) => void,
): Promise<TranscriptionResult> => {
  const names = glossary.filter((term) => term.kind === 'name').map((term) => term.text);
  const cached = async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const fullKey = `${language}:${names.join()}:${key}`;
    if (!cache.has(fullKey)) cache.set(fullKey, await run());
    return cache.get(fullKey) as T;
  };

  onProgress({ message: 'Mang Sueb mempersiapkan berkas MP3...', fraction: 0.02 });
  const chunks = splitMp3(new Uint8Array(await file.arrayBuffer()));
  if (chunks.length === 0) throw new StudioError('invalid_file', 'No MP3 audio was found in this file.');

  let audioUrl = `/api/transcribe?language=${encodeURIComponent(language)}`;
  for (const name of names) {
    const next = `${audioUrl}&name=${encodeURIComponent(name)}`;
    if (next.length <= MAX_NAME_QUERY_LENGTH) audioUrl = next;
  }

  // Listening is the slower stage, so it gets most of the progress bar.
  let heard = 0;
  const reportHeard = () =>
    onProgress({ message: `Mendengarkan audio: ${heard}/${chunks.length} bagian`, fraction: 0.05 + 0.65 * (heard / chunks.length) });
  reportHeard();
  const transcripts = await mapParallel(chunks, async (chunk, i) => {
    const words = await cached(`audio:${i}`, async (): Promise<TimedWord[]> => {
      return (await post(audioUrl, chunk.bytes as BodyInit, 'application/octet-stream')).words;
    });
    heard++;
    reportHeard();
    return { words, startMs: chunk.startMs, endMs: chunk.endMs };
  });

  const words = mergeWords(transcripts);
  if (words.length === 0) throw new StudioError('empty');

  const batches = batchWords(words);
  let written = 0;
  const reportWritten = () =>
    onProgress({ message: `Merapikan subtitle: ${written}/${batches.length} bagian`, fraction: 0.7 + 0.3 * (written / batches.length) });
  reportWritten();
  const styled = await mapParallel(batches, async (batch, i) => {
    const answer = await cached(`captions:${i}`, async () => {
      const body = JSON.stringify({ words: batch.map((w) => w.text), language, names });
      const foreignTerms: string[] = [];
      const found: string[] = [];
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await post('/api/captions', body, 'application/json');
        foreignTerms.push(...result.foreignTerms);
        found.push(...result.names);
        const lines = locateLines(result.lines, batch);
        if (lines) return { lines, foreignTerms, names: found };
      }
      return { lines: null, foreignTerms, names: found };
    });
    written++;
    reportWritten();
    return answer;
  });

  // Style the whole recording at once, so a word is treated the same everywhere.
  const lines: CaptionLine[] = [];
  let offset = 0;
  batches.forEach((batch, i) => {
    for (const line of styled[i].lines ?? breakLines(batch)) {
      // Names found by the AI apply only nearby: "Bunga" is a person in one place and a flower in another.
      lines.push({ ...line, text: capitalizeNames(line.text, styled[i].names), first: line.first + offset, last: line.last + offset });
    }
    offset += batch.length;
  });
  const foundNames = new Set(styled.flatMap((batch) => batch.names).map((name) => name.toLowerCase()));
  const foreignTerms = styled.flatMap((batch) => batch.foreignTerms).filter((term) => !foundNames.has(term.toLowerCase()));
  const segments = linesToSegments(applyHouseStyle(lines, foreignTerms, language, glossary), words);
  return { segments: tidySegments(segments), words, partlyUnstyled: styled.some((batch) => !batch.lines) };
};
