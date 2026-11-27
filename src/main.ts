/**
 * Composition root: reads configuration, wires every layer together and owns the process
 * lifecycle (startup, polling/webhook, graceful shutdown).
 */
import { serve } from '@hono/node-server';
import { run, sequentialize } from '@grammyjs/runner';
import { webhookCallback } from 'grammy';
import { createBot, registerCommands, setupBot } from './bot/bot.ts';
import type { BotDeps } from './bot/context.ts';
import { TelegramNotifier } from './bot/notifier.ts';
import { TelegramStarsGateway } from './bot/stars-gateway.ts';
import { loadBusinessConfig } from './config/business.ts';
import { ConfigError, loadEnv, miniAppUrl } from './config/env.ts';
import { openDatabase } from './db/database.ts';
import { migrate } from './db/migrate.ts';
import { UserRepository } from './db/repositories/users.ts';
import { Catalog } from './domain/catalog.ts';
import { systemClock } from './lib/clock.ts';
import { createLogger } from './lib/logger.ts';
import { createServices } from './services/container.ts';
import { devBypassEnabled } from './web/auth.ts';
import { createApp, WEBHOOK_PATH } from './web/app.ts';

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger({ level: env.LOG_LEVEL, pretty: env.NODE_ENV === 'development' });
  const config = loadBusinessConfig(env.BUSINESS_CONFIG_PATH, env.OWNER_TELEGRAM_IDS);
  const catalog = new Catalog(config);
  const clock = systemClock;

  const db = openDatabase(env.DATABASE_PATH);
  const applied = migrate(db);
  if (applied.length) logger.info({ applied }, 'migrations applied');

  const bot = createBot(env.BOT_TOKEN);
  const payments = new TelegramStarsGateway(bot.api);
  const notifier = new TelegramNotifier({
    api: bot.api,
    catalog,
    users: new UserRepository(db),
    clock,
    logger,
    botUsername: () => bot.botInfo.username ?? '',
  });
  const services = createServices({ db, catalog, clock, logger, notifier, payments });
  const appUrl = miniAppUrl(env);
  const deps: BotDeps = { services, catalog, payments, logger, miniAppUrl: appUrl };

  // Updates of one chat are processed in order; different chats run concurrently.
  bot.use(sequentialize((ctx) => ctx.chat?.id.toString() ?? ctx.from?.id.toString()));
  setupBot(bot, deps);
  await bot.init();
  logger.info({ bot: bot.botInfo.username, mode: env.BOT_MODE }, 'bot initialised');
  await registerCommands(bot, deps).catch((err: unknown) =>
    logger.warn({ err }, 'could not register commands / menu button'),
  );

  const app = createApp({
    db,
    services,
    catalog,
    payments,
    logger,
    auth: {
      botToken: env.BOT_TOKEN,
      clock,
      maxAgeSeconds: env.INIT_DATA_MAX_AGE_SECONDS,
      logger,
      nodeEnv: env.NODE_ENV,
      devUserId: env.MINIAPP_DEV_USER_ID,
    },
    webhook:
      env.BOT_MODE === 'webhook'
        ? {
            secret: env.WEBHOOK_SECRET!,
            handler: webhookCallback(bot, 'hono', { secretToken: env.WEBHOOK_SECRET! }),
          }
        : undefined,
  });
  if (devBypassEnabled({ nodeEnv: env.NODE_ENV, devUserId: env.MINIAPP_DEV_USER_ID })) {
    logger.warn('Mini App dev auth bypass enabled');
  }

  const server = serve({ fetch: app.fetch, hostname: env.HOST, port: env.PORT }, (info) =>
    logger.info({ port: info.port }, 'http server listening'),
  );

  services.runner.start(env.JOB_POLL_INTERVAL_MS);

  let stopPolling: (() => Promise<void>) | undefined;
  if (env.BOT_MODE === 'polling') {
    await bot.api.deleteWebhook();
    const runner = run(bot, { runner: { fetch: { allowed_updates: ALLOWED_UPDATES } } });
    stopPolling = () => runner.stop();
    logger.info('long polling started');
  } else {
    const url = new URL(WEBHOOK_PATH, env.PUBLIC_URL).toString();
    await bot.api.setWebhook(url, {
      secret_token: env.WEBHOOK_SECRET!,
      allowed_updates: ALLOWED_UPDATES,
      drop_pending_updates: false,
    });
    logger.info({ url }, 'webhook registered');
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => {
      logger.error('shutdown timed out, exiting');
      process.exit(1);
    }, 10_000).unref();
    try {
      await stopPolling?.();
      await services.runner.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      clearTimeout(force);
      logger.info('bye');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

const ALLOWED_UPDATES = ['message', 'callback_query', 'pre_checkout_query'] as const;

main().catch((err: unknown) => {
  if (err instanceof ConfigError) {
    console.error(`\n${err.message}\n\nSee .env.example and config/business.yaml.`);
  } else {
    console.error('Fatal startup error:', err);
  }
  process.exit(1);
});
