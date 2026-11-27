import { z } from 'zod';

const optionalString = z
  .string()
  .trim()
  .transform((v) => (v === '' ? undefined : v))
  .optional();

const idList = optionalString.transform((v, ctx) => {
  if (!v) return [] as number[];
  const ids = v.split(',').map((s) => Number(s.trim()));
  if (ids.some((n) => !Number.isSafeInteger(n) || n <= 0)) {
    ctx.addIssue({
      code: 'custom',
      message: 'must be a comma-separated list of Telegram user IDs',
    });
    return z.NEVER;
  }
  return ids;
});

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    BOT_TOKEN: z
      .string({ error: 'is required (get one from @BotFather)' })
      .regex(/^\d+:[A-Za-z0-9_-]{30,}$/, 'does not look like a bot token from @BotFather'),
    BOT_MODE: z.enum(['polling', 'webhook']).default('polling'),
    PUBLIC_URL: optionalString.pipe(z.url({ protocol: /^https?$/ }).optional()),
    WEBHOOK_SECRET: optionalString.pipe(
      z
        .string()
        .regex(/^[A-Za-z0-9_-]{16,256}$/, '16-256 chars of A-Z, a-z, 0-9, _ and -')
        .optional(),
    ),
    MINIAPP_URL: optionalString.pipe(z.url({ protocol: /^https$/ }).optional()),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_PATH: z.string().default('./data/slotly.db'),
    BUSINESS_CONFIG_PATH: z.string().default('./config/business.yaml'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    OWNER_TELEGRAM_IDS: idList,
    JOB_POLL_INTERVAL_MS: z.coerce.number().int().min(250).default(5000),
    INIT_DATA_MAX_AGE_SECONDS: z.coerce.number().int().min(60).default(3600),
    MINIAPP_DEV_USER_ID: optionalString.pipe(
      z.coerce.number<string | undefined>().int().positive().optional(),
    ),
  })
  .superRefine((env, ctx) => {
    if (env.BOT_MODE === 'webhook') {
      if (!env.PUBLIC_URL?.startsWith('https://')) {
        ctx.addIssue({
          code: 'custom',
          path: ['PUBLIC_URL'],
          message: 'an https:// URL is required in webhook mode',
        });
      }
      if (!env.WEBHOOK_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['WEBHOOK_SECRET'],
          message: 'is required in webhook mode',
        });
      }
    }
    // The Mini App auth bypass must be impossible outside local development.
    if (env.MINIAPP_DEV_USER_ID !== undefined && env.NODE_ENV !== 'development') {
      ctx.addIssue({
        code: 'custom',
        path: ['MINIAPP_DEV_USER_ID'],
        message: 'is only allowed when NODE_ENV=development',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((i) => `  - ${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`)
    .join('\n');
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(`Invalid environment configuration:\n${formatIssues(parsed.error)}`);
  }
  return parsed.data;
}

/** The Mini App URL: explicit, or derived from the public URL. */
export function miniAppUrl(env: Env): string | undefined {
  if (env.MINIAPP_URL) return env.MINIAPP_URL;
  if (env.PUBLIC_URL?.startsWith('https://')) return new URL('/app/', env.PUBLIC_URL).toString();
  return undefined;
}
