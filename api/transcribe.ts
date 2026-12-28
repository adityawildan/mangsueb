import { handleTranscribe } from '../server/gemini.js';

export function POST(request: Request): Promise<Response> {
  return handleTranscribe(request, process.env);
}
