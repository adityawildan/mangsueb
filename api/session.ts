import { handleSessionCheck, handleSignIn } from '../server/session.js';

export function GET(request: Request): Promise<Response> {
  return handleSessionCheck(request, process.env);
}

export function POST(request: Request): Promise<Response> {
  return handleSignIn(request, process.env);
}
