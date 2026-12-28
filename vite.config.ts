import { fileURLToPath } from 'url';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/** Serves the Vercel functions in /api during `npm run dev`. */
const localApi = (env: Record<string, string>): Plugin => ({
  name: 'local-api',
  configureServer(server) {
    const handlers: Record<string, [file: string, name: string]> = {
      'POST /api/transcribe': ['/server/gemini.ts', 'handleTranscribe'],
      'POST /api/captions': ['/server/gemini.ts', 'handleCaptions'],
      'GET /api/session': ['/server/session.ts', 'handleSessionCheck'],
      'GET /api/glossary': ['/server/glossary.ts', 'handleGlossaryList'],
      'POST /api/glossary': ['/server/glossary.ts', 'handleGlossaryAdd'],
      'DELETE /api/glossary': ['/server/glossary.ts', 'handleGlossaryRemove'],
      'POST /api/session': ['/server/session.ts', 'handleSignIn'],
    };
    server.middlewares.use(async (req, res, next) => {
      const handler = handlers[`${req.method} ${(req.url ?? '').split('?')[0]}`];
      if (!handler) return next();
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const request = new Request(`http://localhost${req.url}`, {
          method: req.method,
          headers: req.headers as Record<string, string>,
          body: req.method !== 'GET' ? Buffer.concat(chunks) : undefined,
        });
        const module = await server.ssrLoadModule(handler[0]);
        const response: Response = await module[handler[1]](request, env);
        res.statusCode = response.status;
        response.headers.forEach((value, name) => res.setHeader(name, value));
        res.end(await response.text());
      } catch (error) {
        next(error);
      }
    });
  },
});

export default defineConfig(({ mode }) => ({
  // The empty prefix loads every variable for the local API only. Vite still
  // exposes nothing to the browser unless its name starts with VITE_.
  plugins: [localApi(loadEnv(mode, process.cwd(), ''))],
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
}));
