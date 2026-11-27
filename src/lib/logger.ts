import { pino, type Logger } from 'pino';

export type { Logger };

export function createLogger(opts: { level: string; pretty: boolean }): Logger {
  return pino({
    level: opts.level,
    // Never log secrets even if they end up in a logged object.
    redact: {
      paths: ['token', 'botToken', '*.token', 'headers.authorization', 'initData', '*.initData'],
      censor: '[redacted]',
    },
    ...(opts.pretty
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss' } } }
      : {}),
  });
}

/** Silent logger for tests. */
export function nullLogger(): Logger {
  return pino({ level: 'silent' });
}
