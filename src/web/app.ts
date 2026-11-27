import { timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import type { Db } from '../db/database.ts';
import type { Logger } from '../lib/logger.ts';
import type { ApiDeps } from './api.ts';
import { createApi } from './api.ts';

/** Built Mini App (`vite build` output). Same relative location from src/web and dist/web. */
export const MINIAPP_DIST_DIR = fileURLToPath(new URL('../../dist/public/', import.meta.url));

export interface AppOptions extends ApiDeps {
  db: Db;
  logger: Logger;
  /** Present in webhook mode only. */
  webhook?: { secret: string; handler: (c: Context) => Promise<Response> | Response };
  staticDir?: string;
}

export const WEBHOOK_PATH = '/telegram/webhook';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createApp(o: AppOptions): Hono {
  const app = new Hono();

  app.use(
    '*',
    secureHeaders({
      // The Mini App is embedded by Telegram clients (web.telegram.org uses an iframe).
      xFrameOptions: false,
      contentSecurityPolicy: {
        frameAncestors: ["'self'", 'https://web.telegram.org', 'https://*.telegram.org'],
      },
    }),
  );

  app.use('*', async (c, next) => {
    const started = performance.now();
    await next();
    o.logger.debug(
      {
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        ms: Math.round(performance.now() - started),
      },
      'http',
    );
  });

  app.get('/healthz', (c) => {
    try {
      o.db.prepare('SELECT 1').get();
      return c.json({ status: 'ok' });
    } catch (err) {
      o.logger.error({ err }, 'health check failed');
      return c.json({ status: 'error' }, 503);
    }
  });

  if (o.webhook) {
    const { secret, handler } = o.webhook;
    app.post(WEBHOOK_PATH, bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
      // Telegram echoes the secret_token given to setWebhook in this header.
      const header = c.req.header('x-telegram-bot-api-secret-token') ?? '';
      if (!safeEqual(header, secret)) return c.json({ error: 'forbidden' }, 401);
      return handler(c);
    });
  }

  app.use('/api/*', bodyLimit({ maxSize: 16 * 1024 }));
  app.route('/api', createApi(o));

  const root = o.staticDir ?? MINIAPP_DIST_DIR;
  const indexFile = join(root, 'index.html');
  app.get('/', (c) => c.redirect('/app/'));
  app.use('/app/*', serveStatic({ root, rewriteRequestPath: (p) => p.replace(/^\/app/, '') }));
  // SPA fallback for client-side routes.
  app.get('/app/*', (c) => {
    if (!existsSync(indexFile)) return c.text('Mini App is not built. Run `npm run build`.', 404);
    return c.html(readFileSync(indexFile, 'utf8'));
  });

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  return app;
}
