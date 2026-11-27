import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  // Served by the Hono server under /app/.
  base: '/app/',
  build: {
    outDir: fileURLToPath(new URL('../dist/public', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    port: 5173,
    // The API runs on the bot's HTTP server (npm run dev / npm run preview:miniapp).
    proxy: { '/api': 'http://localhost:3000' },
  },
});
