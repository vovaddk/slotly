import { limit } from '@grammyjs/ratelimiter';
import type { MiddlewareFn } from 'grammy';
import type { Catalog } from '../domain/catalog.ts';
import type { Clock } from '../lib/clock.ts';
import type { UserRepository } from '../db/repositories/users.ts';
import type { BotContext } from './context.ts';
import { guessLang, messages } from './i18n/index.ts';

/** Loads (or creates) the user, resolves language and role. Runs for every update. */
export function attachUser(deps: {
  users: UserRepository;
  catalog: Catalog;
  clock: Clock;
}): MiddlewareFn<BotContext> {
  const fallback = deps.catalog.config.business.defaultLanguage;
  return async (ctx, next) => {
    const from = ctx.from;
    if (from && !from.is_bot) {
      const user = deps.users.upsert(
        { telegramId: from.id, firstName: from.first_name, username: from.username ?? null },
        deps.clock.now(),
      );
      ctx.user = user;
      ctx.lang = user.language ?? guessLang(from.language_code, fallback);
      ctx.role = deps.catalog.roleOf(from.id);
    } else {
      ctx.user = undefined;
      ctx.lang = fallback;
      ctx.role = { kind: 'customer' };
    }
    ctx.t = messages(ctx.lang);
    await next();
  };
}

/**
 * Per-user flood control for messages and button presses. Payment updates are never limited:
 * Telegram requires an answer to pre_checkout_query within 10 seconds.
 */
export function rateLimit(opts: { timeFrameMs: number; limit: number }) {
  return limit<BotContext, never>({
    timeFrame: opts.timeFrameMs,
    limit: opts.limit,
    keyGenerator: (ctx) => {
      if (ctx.preCheckoutQuery || ctx.message?.successful_payment) return undefined;
      return ctx.from?.id.toString();
    },
    onLimitExceeded: (ctx) => {
      if (!ctx.callbackQuery) return;
      const t = messages(guessLang(ctx.from?.language_code, 'uk'));
      void ctx.answerCallbackQuery({ text: t.tooManyRequests }).catch(() => undefined);
    },
  });
}

/** Only staff and owners pass. */
export const requireStaff: MiddlewareFn<BotContext> = async (ctx, next) => {
  if (ctx.role.kind === 'customer') {
    await ctx.reply(ctx.t.notAuthorized);
    return;
  }
  await next();
};
