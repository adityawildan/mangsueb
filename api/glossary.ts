import { handleGlossaryAdd, handleGlossaryList, handleGlossaryRemove } from '../server/glossary.js';

export function GET(request: Request): Promise<Response> {
  return handleGlossaryList(request, process.env);
}

export function POST(request: Request): Promise<Response> {
  return handleGlossaryAdd(request, process.env);
}

export function DELETE(request: Request): Promise<Response> {
  return handleGlossaryRemove(request, process.env);
}
