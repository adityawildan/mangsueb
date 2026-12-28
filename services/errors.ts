import type { ErrorCode } from '../types';

export class StudioError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail = '',
    readonly retryAfterMs?: number,
  ) {
    super(detail || code);
  }
}

const ADMIN = 'Please contact whoever manages this app.';

const EXPLANATIONS: Record<ErrorCode, { title: string; message: string }> = {
  config: { title: 'API Key Missing', message: `This deployment has no GEMINI_API_KEY. ${ADMIN}` },
  passcode: { title: 'Passcode Required', message: 'Enter the team passcode to continue.' },
  passcode_config: {
    title: 'Passcode Not Set Up',
    message: `This deployment needs an APP_PASSCODE of at least 12 characters. ${ADMIN}`,
  },
  key: { title: 'API Key Rejected', message: `Google rejected the Gemini API key as invalid or expired. ${ADMIN}` },
  access: {
    title: 'Access Denied',
    message: `Google refused access for this API key. The key may be blocked, restricted to a website address, or have a billing problem. ${ADMIN}`,
  },
  quota: { title: 'Rate Limit Reached', message: 'Too many requests in a short time. Wait a minute, then try again.' },
  quota_daily: {
    title: 'Daily Quota Used Up',
    message: 'The shared Gemini key has reached its daily limit. Try again tomorrow, or ask the app manager to raise the quota.',
  },
  busy: { title: 'Gemini Is Busy', message: 'Google\'s servers are overloaded or slow to answer. Your quota is fine. Try again in a few minutes.' },
  model: { title: 'AI Model Unavailable', message: `The configured Gemini model does not exist or has been retired. ${ADMIN}` },
  too_large: { title: 'Audio Too Large', message: 'Part of this file is too large to send. Export the MP3 at a lower bitrate and try again.' },
  blocked: { title: 'Content Blocked', message: 'Gemini declined to process part of this recording.' },
  truncated: { title: 'Incomplete Transcript', message: 'Gemini cut its answer short, so nothing was saved. Please try again.' },
  bad_request: { title: 'Request Rejected', message: `Gemini could not accept this request. ${ADMIN}` },
  network: { title: 'Connection Problem', message: 'Could not reach the server. Check your internet connection and try again.' },
  storage: { title: 'Shared List Unavailable', message: 'The shared list of names could not be reached. Please try again in a moment.' },
  invalid_term: { title: 'Term Not Saved', message: 'That term could not be saved. It may be too long, or the list may be full.' },
  invalid_file: { title: 'File Not Supported', message: 'Please choose a valid .mp3 file of 50 MB or less.' },
  empty: { title: 'No Speech Found', message: 'No speech was detected in this recording.' },
  unknown: { title: 'Something Went Wrong', message: `An unexpected error occurred. If it keeps happening: ${ADMIN}` },
};

export interface ErrorView {
  title: string;
  message: string;
  detail: string;
}

export const explainError = (error: unknown): ErrorView => {
  const known = error instanceof StudioError ? error : new StudioError('unknown', error instanceof Error ? error.message : '');
  return { ...EXPLANATIONS[known.code] ?? EXPLANATIONS.unknown, detail: known.detail };
};
