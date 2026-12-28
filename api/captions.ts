import { handleCaptions } from '../server/gemini.js';

export function POST(request: Request): Promise<Response> {
  return handleCaptions(request, process.env);
}
