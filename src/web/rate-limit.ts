import type { MiddlewareHandler } from 'hono';
import type { Clock } from '../lib/clock.ts';
import type { AuthVariables } from './auth.ts';

/**
 * Fixed-window, in-memory limiter per authenticated user. Enough for a single instance;
 * a multi-instance deployment would move this to a shared store.
 */
export function userRateLimit(opts: {
  windowMs: number;
  max: number;
  clock: Clock;
}): MiddlewareHandler<{ Variables: AuthVariables }> {
  const hits = new Map<number, { windowStart: number; count: number }>();
  return async (c, next) => {
    const id = c.get('tgUser').id;
    const now = opts.clock.now();
    const entry = hits.get(id);
    if (!entry || now - entry.windowStart >= opts.windowMs) {
      hits.set(id, { windowStart: now, count: 1 });
      if (hits.size > 10_000) {
        for (const [k, v] of hits) if (now - v.windowStart >= opts.windowMs) hits.delete(k);
      }
    } else if (++entry.count > opts.max) {
      c.header('Retry-After', String(Math.ceil((entry.windowStart + opts.windowMs - now) / 1000)));
      return c.json({ error: 'rate_limited' }, 429);
    }
    return next();
  };
}
