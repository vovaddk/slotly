import { Composer, InlineKeyboard } from 'grammy';
import { isDomainError } from '../../domain/errors.ts';
import { parseInvoicePayload } from '../../services/booking-service.ts';
import type { BotContext, BotDeps } from '../context.ts';
import { domainErrorText } from '../errors.ts';
import { Formatter } from '../format.ts';
import { esc } from '../i18n/index.ts';
import { btn } from '../keyboards.ts';

/**
 * Telegram Stars deposit flow:
 *   sendInvoice (XTR, no provider token) → pre_checkout_query (re-validate hold) →
 *   successful_payment (confirm booking, store telegram_payment_charge_id).
 */
export function createPayments(deps: BotDeps): Composer<BotContext> {
  const { services, catalog, logger } = deps;
  const fmt = new Formatter(catalog);
  const composer = new Composer<BotContext>();

  composer.on('pre_checkout_query', async (ctx) => {
    const q = ctx.preCheckoutQuery;
    const bookingId = parseInvoicePayload(q.invoice_payload);
    if (bookingId === null) {
      await ctx.answerPreCheckoutQuery(false, { error_message: ctx.t.checkoutMismatch });
      return;
    }
    try {
      services.booking.approveCheckout({
        bookingId,
        userId: q.from.id,
        currency: q.currency,
        totalAmount: q.total_amount,
      });
      await ctx.answerPreCheckoutQuery(true);
    } catch (err) {
      if (!isDomainError(err)) throw err;
      logger.info({ bookingId, code: err.code }, 'checkout rejected');
      await ctx.answerPreCheckoutQuery(false, { error_message: domainErrorText(ctx.t, err) });
    }
  });

  composer.on('message:successful_payment', async (ctx) => {
    const p = ctx.message.successful_payment;
    const bookingId = parseInvoicePayload(p.invoice_payload);
    if (bookingId === null) {
      logger.error({ payload: p.invoice_payload }, 'payment with unknown payload');
      return;
    }
    const { booking, outcome } = await services.booking.confirmPayment({
      bookingId,
      userId: ctx.from.id,
      chargeId: p.telegram_payment_charge_id,
      totalAmount: p.total_amount,
    });
    const kb = new InlineKeyboard().add(btn(ctx.t.menuMyBookings, { t: 'my' }));
    if (outcome === 'refunding') {
      await ctx.reply(ctx.t.paymentRefunding, { reply_markup: kb });
      return;
    }
    const summary = fmt.bookingSummary(booking, ctx.lang, ctx.t);
    await ctx.reply(
      `${ctx.t.paymentConfirmed}\n\n${ctx.t.bookingConfirmed({ ...summary, address: esc(catalog.config.business.address) })}`,
      { parse_mode: 'HTML', reply_markup: kb },
    );
  });

  return composer;
}
