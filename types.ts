export interface SubtitleSegment {
  start: string;
  end: string;
  text: string;
}

/** One spoken word, timed in milliseconds from the start of the recording. */
export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

/** A subtitle line covering words `first`..`last` (inclusive) of a word list. */
export interface CaptionLine {
  first: number;
  last: number;
  text: string;
}

export type ErrorCode =
  | 'config'
  | 'passcode'
  | 'passcode_config'
  | 'key'
  | 'access'
  | 'quota'
  | 'quota_daily'
  | 'busy'
  | 'model'
  | 'too_large'
  | 'blocked'
  | 'truncated'
  | 'bad_request'
  | 'network'
  | 'invalid_file'
  | 'empty'
  | 'unknown';

export enum AppStatus {
  Idle,
  FileSelected,
  Processing,
  Success,
  Error,
}
