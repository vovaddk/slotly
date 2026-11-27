import { autoRetry } from '@grammyjs/auto-retry';
import type { BotConfig } from 'grammy';
import { Bot, BotError, GrammyError, HttpError } from 'grammy';
import type { BotCommand } from 'grammy/types';
import type { Lang } from '../domain/types.ts';
import { LANGS } from '../domain/types.ts';
import type { BotContext, BotDeps } from './context.ts';
import { createAdmin } from './features/admin.ts';
import { createBookingFlow } from './features/booking.ts';
import { createMyBookings } from './features/my-bookings.ts';
import { createPayments } from './features/payments.ts';
import { createStart } from './features/start.ts';
import { messages } from './i18n/index.ts';
import { attachUser, rateLimit } from './middleware.ts';
import { actionRouter } from './router.ts';

export function createBot(token: string, config?: BotConfig<BotContext>): Bot<BotContext> {
  return new Bot<BotContext>(token, config);
}

/** Installs middleware and feature handlers. Kept separate from construction for testability. */
export function setupBot(
  bot: Bot<BotContext>,
  deps: BotDeps,
  opts: {
    retry?: boolean;
    /** false disables flood control (tests); defaults to 6 updates per 3 s per user. */
    rateLimit?: false | { timeFrameMs: number; limit: number };
  } = {},
): void {
  if (opts.retry ?? true) {
    // Waits out 429 flood limits and retries transient 5xx/network errors on outgoing calls.
    bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 30 }));
  }

  const { services, catalog } = deps;
  const booking = createBookingFlow(deps);
  const my = createMyBookings(deps);
  const admin = createAdmin(deps);
  const start = createStart(deps, {
    showServices: booking.showServices,
    showDay: booking.showDay,
    showMyBookings: my.showList,
  });

  // Global error boundary: log with update context and tell the user something went wrong.
  // errorBoundary (unlike bot.catch alone) also works in webhook mode.
  const onError = async (err: BotError<BotContext>) => {
    const ctx = err.ctx;
    const e = err.error;
    const meta = { updateId: ctx.update.update_id, from: ctx.from?.id };
    if (e instanceof GrammyError)
      deps.logger.error({ ...meta, description: e.description }, 'telegram api error');
    else if (e instanceof HttpError)
      deps.logger.error({ ...meta, err: e.error }, 'telegram unreachable');
    else deps.logger.error({ ...meta, err: e }, 'unhandled error in update handler');
    if (ctx.chat && !(e instanceof HttpError)) {
      const t = messages(ctx.lang ?? catalog.config.business.defaultLanguage);
      await ctx.reply(t.genericError).catch(() => undefined);
    }
  };
  bot.catch(onError);

  const guarded = bot.errorBoundary(onError);
  const flood = opts.rateLimit ?? { timeFrameMs: 3000, limit: 6 };
  if (flood) guarded.use(rateLimit(flood));
  guarded.use(attachUser({ users: services.users, catalog, clock: services.clock }));
  guarded.use(createPayments(deps));
  guarded.use(start.composer);
  guarded.use(admin.composer);
  guarded.use(
    actionRouter({ ...start.actions, ...booking.actions, ...my.actions, ...admin.actions }),
  );
}

export function customerCommands(lang: Lang): BotCommand[] {
  const t = messages(lang);
  return [
    { command: 'start', description: t.cmdStart },
    { command: 'book', description: t.cmdBook },
    { command: 'my', description: t.cmdMy },
    { command: 'language', description: t.cmdLanguage },
    { command: 'help', description: t.cmdHelp },
  ];
}

export function staffCommands(lang: Lang, owner: boolean): BotCommand[] {
  const t = messages(lang);
  return [
    ...customerCommands(lang),
    { command: 'today', description: t.cmdToday },
    { command: 'agenda', description: t.cmdAgenda },
    { command: 'block', description: t.cmdBlock },
    ...(owner ? [{ command: 'stats', description: t.cmdStats }] : []),
  ];
}

/** Registers command menus for both languages and per-chat menus for staff. */
export async function registerCommands(bot: Bot<BotContext>, deps: BotDeps): Promise<void> {
  const def = deps.catalog.config.business.defaultLanguage;
  await bot.api.setMyCommands(customerCommands(def));
  for (const lang of LANGS) {
    await bot.api.setMyCommands(customerCommands(lang), { language_code: lang });
  }
  const staffIds = new Map<number, boolean>();
  for (const s of deps.catalog.listStaff()) if (s.telegramId) staffIds.set(s.telegramId, false);
  for (const id of deps.catalog.config.owners) staffIds.set(id, true);
  for (const [chatId, owner] of staffIds) {
    const lang = deps.services.users.get(chatId)?.language ?? def;
    try {
      await bot.api.setMyCommands(staffCommands(lang, owner), {
        scope: { type: 'chat', chat_id: chatId },
      });
    } catch (err) {
      // Fails until that person has opened the bot once; harmless.
      deps.logger.warn(
        { chatId, err: err instanceof BotError ? err.message : err },
        'could not set staff commands',
      );
    }
  }
  if (deps.miniAppUrl) {
    await bot.api.setChatMenuButton({
      menu_button: {
        type: 'web_app',
        text: messages(def).miniAppButton,
        web_app: { url: deps.miniAppUrl },
      },
    });
  }
}
