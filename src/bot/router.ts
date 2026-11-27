import type { MiddlewareFn } from 'grammy';
import { GrammyError } from 'grammy';
import { isDomainError } from '../domain/errors.ts';
import type { Action } from './callback-data.ts';
import { decode } from './callback-data.ts';
import type { BotContext } from './context.ts';
import { domainErrorText } from './errors.ts';

/** What a handler wants shown in the callback-query toast (optional). */
export type ActionReply = void | { toast: string; alert?: boolean };

export type ActionHandlers = {
  [K in Action['t']]?: (ctx: BotContext, action: Extract<Action, { t: K }>) => Promise<ActionReply>;
};

/**
 * Dispatches decoded callback data to typed handlers and always answers the callback query
 * exactly once (Telegram shows a spinner until it is answered).
 */
export function actionRouter(handlers: ActionHandlers): MiddlewareFn<BotContext> {
  return async (ctx, next) => {
    const data = ctx.callbackQuery?.data;
    if (data === undefined) return next();
    const action = decode(data);
    const handler = action
      ? (handlers[action.t] as ((c: BotContext, a: Action) => Promise<ActionReply>) | undefined)
      : undefined;
    if (!action || !handler) {
      await ctx.answerCallbackQuery({ text: ctx.t.outdatedButton });
      return;
    }
    let reply: ActionReply;
    try {
      reply = await handler(ctx, action);
    } catch (err) {
      // Expected business outcomes become a toast; everything else goes to bot.catch.
      if (isDomainError(err)) {
        reply = { toast: domainErrorText(ctx.t, err), alert: true };
      } else {
        await ctx.answerCallbackQuery({ text: ctx.t.genericError }).catch(() => undefined);
        throw err;
      }
    }
    try {
      await ctx.answerCallbackQuery(
        reply ? { text: reply.toast, show_alert: reply.alert ?? false } : undefined,
      );
    } catch (err) {
      // An old query (> ~15 min) can no longer be answered; not worth an error report.
      if (!(err instanceof GrammyError)) throw err;
    }
  };
}
