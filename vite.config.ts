import { fileURLToPath } from 'url';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/** Serves the Vercel functions in /api during `npm run dev`. */
const localApi = (env: Record<string, string>): Plugin => ({
  name: 'local-api',
  configureServer(server) {
    const handlers: Record<string, string> = {
      '/api/transcribe': 'handleTranscribe',
      '/api/captions': 'handleCaptions',
    };
    server.middlewares.use(async (req, res, next) => {
      const handler = handlers[(req.url ?? '').split('?')[0]];
      if (!handler || req.method !== 'POST') return next();
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const request = new Request(`http://localhost${req.url}`, {
          method: 'POST',
          headers: req.headers as Record<string, string>,
          body: Buffer.concat(chunks),
        });
        const module = await server.ssrLoadModule('/server/gemini.ts');
        const response: Response = await module[handler](request, env);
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
