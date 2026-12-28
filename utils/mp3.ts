export interface AudioChunk {
  bytes: Uint8Array;
  startMs: number;
  endMs: number;
}

interface Frame {
  offset: number;
  size: number;
  startMs: number;
  durationMs: number;
}

const SAMPLE_RATES = [44100, 48000, 32000];
const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

// Vercel accepts 4.5 MB per request; five minutes keeps each answer short.
const MAX_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_CHUNK_MS = 5 * 60 * 1000;
/** Neighbouring chunks share this much audio, so no word is cut in half. */
const OVERLAP_MS = 4000;

const readFrame = (b: Uint8Array, i: number): { size: number; durationMs: number } | null => {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[i + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  const layer = (b[i + 1] >> 1) & 3; // 1 = Layer III
  const bitrateIndex = b[i + 2] >> 4;
  const rateIndex = (b[i + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;

  const mpeg1 = version === 3;
  const sampleRate = SAMPLE_RATES[rateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const bitrate = (mpeg1 ? BITRATES_V1 : BITRATES_V2)[bitrateIndex] * 1000;
  const samples = mpeg1 ? 1152 : 576;
  const padding = (b[i + 2] >> 1) & 1;
  return {
    size: Math.floor(((samples / 8) * bitrate) / sampleRate) + padding,
    durationMs: (samples / sampleRate) * 1000,
  };
};

/** The Xing/Info header occupies a frame but holds no sound. */
const isInfoFrame = (b: Uint8Array, frame: { offset: number; size: number }): boolean => {
  const head = String.fromCharCode(...b.subarray(frame.offset, frame.offset + Math.min(frame.size, 48)));
  return head.includes('Xing') || head.includes('Info') || head.includes('VBRI');
};

const readFrames = (b: Uint8Array): Frame[] => {
  let i = 0;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
    i = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]); // Skip the ID3v2 tag.
  }
  const frames: Frame[] = [];
  let timeMs = 0;
  let synced = false;
  while (i < b.length - 4) {
    const frame = readFrame(b, i);
    // When searching for sync, require a second frame to rule out a chance match.
    if (!frame || (!synced && i + frame.size < b.length - 4 && !readFrame(b, i + frame.size))) {
      synced = false;
      i++;
      continue;
    }
    const isInfo = frames.length === 0 && isInfoFrame(b, { offset: i, size: frame.size });
    if (!isInfo) {
      frames.push({ offset: i, size: frame.size, startMs: timeMs, durationMs: frame.durationMs });
      timeMs += frame.durationMs;
    }
    synced = true;
    i += frame.size;
  }
  return frames;
};

/**
 * Splits an MP3 into independently playable chunks without decoding it.
 * Returns an empty list when the data holds no MP3 audio.
 */
export const splitMp3 = (
  bytes: Uint8Array,
  { maxBytes = MAX_CHUNK_BYTES, maxMs = MAX_CHUNK_MS, overlapMs = OVERLAP_MS } = {},
): AudioChunk[] => {
  const frames = readFrames(bytes);
  const chunks: AudioChunk[] = [];
  let first = 0;
  while (first < frames.length) {
    const start = frames[first];
    let last = first;
    while (
      last + 1 < frames.length &&
      frames[last + 1].offset + frames[last + 1].size - start.offset <= maxBytes &&
      frames[last + 1].startMs + frames[last + 1].durationMs - start.startMs <= maxMs
    ) {
      last++;
    }
    const end = frames[last];
    const endMs = end.startMs + end.durationMs;
    chunks.push({ bytes: bytes.subarray(start.offset, end.offset + end.size), startMs: start.startMs, endMs });
    if (last === frames.length - 1) break;

    let next = last + 1;
    while (next - 1 > first && endMs - frames[next - 1].startMs <= overlapMs) next--;
    first = next;
  }
  return chunks;
};
