import type { MiddlewareHandler } from 'hono';
import type { Clock } from '../lib/clock.ts';
import type { Logger } from '../lib/logger.ts';
import type { WebAppUser } from './init-data.ts';
import { validateInitData } from './init-data.ts';

export type AuthVariables = { tgUser: WebAppUser };

export interface AuthOptions {
  botToken: string;
  clock: Clock;
  maxAgeSeconds: number;
  logger: Logger;
  nodeEnv: 'development' | 'production' | 'test';
  /** Dev-only bypass; ignored unless nodeEnv === 'development'. */
  devUserId?: number | undefined;
}

/** Whether the local-development auth bypass is active. Never true outside development. */
export function devBypassEnabled(o: Pick<AuthOptions, 'nodeEnv' | 'devUserId'>): boolean {
  return o.nodeEnv === 'development' && o.devUserId !== undefined && o.devUserId > 0;
}

/**
 * Authenticates Mini App API calls. The client sends `Authorization: tma <initData>`;
 * the signature proves the request comes from Telegram for this bot and this user.
 */
export function miniAppAuth(o: AuthOptions): MiddlewareHandler<{ Variables: AuthVariables }> {
  const bypass = devBypassEnabled(o);
  if (bypass) {
    o.logger.warn(
      { devUserId: o.devUserId },
      'Mini App auth bypass is ON (NODE_ENV=development + MINIAPP_DEV_USER_ID). Never use in production.',
    );
  }
  return async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const initData = header.startsWith('tma ') ? header.slice(4) : '';
    if (!initData && bypass) {
      c.set('tgUser', { id: o.devUserId!, first_name: 'Dev', language_code: 'en' });
      return next();
    }
    const result = validateInitData(initData, o.botToken, {
      now: o.clock.now(),
      maxAgeSeconds: o.maxAgeSeconds,
    });
    if (!result.ok) {
      return c.json({ error: 'unauthorized', reason: result.error }, 401);
    }
    c.set('tgUser', result.data.user);
    return next();
  };
}
