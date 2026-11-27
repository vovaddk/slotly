import { InlineKeyboard } from 'grammy';
import { isDomainError } from '../../domain/errors.ts';
import { decideCancellation, decideReschedule } from '../../domain/policies.ts';
import { localDateOf, monthBounds } from '../../domain/time.ts';
import type { Booking } from '../../domain/types.ts';
import type { BotContext, BotDeps } from '../context.ts';
import { Formatter } from '../format.ts';
import { esc } from '../i18n/index.ts';
import { btn, calendar, slotGrid } from '../keyboards.ts';
import { show } from '../render.ts';
import type { ActionHandlers } from '../router.ts';

/** "My bookings": list, details, cancel (with policy), reschedule. */
export function createMyBookings(deps: BotDeps) {
  const { services, catalog } = deps;
  const fmt = new Formatter(catalog);
  const { booking, availability, clock } = services;
  const rules = catalog.rules;

  async function showList(ctx: BotContext): Promise<void> {
    const list = booking.listUpcoming(ctx.user!.telegramId);
    const kb = new InlineKeyboard();
    for (const b of list) {
      kb.add(
        btn(
          ctx.t.bookingButton({
            when: fmt.when(b.startAt, ctx.lang),
            service: catalog.service(b.serviceId).name[ctx.lang],
          }),
          {
            t: 'bk',
            id: b.id,
          },
        ),
      ).row();
    }
    kb.add(btn(ctx.t.mainMenuButton, { t: 'menu' }));
    await show(ctx, list.length ? ctx.t.myBookingsTitle : ctx.t.myBookingsEmpty, kb);
  }

  function details(ctx: BotContext, b: Booking): string {
    const s = fmt.bookingSummary(b, ctx.lang, ctx.t);
    let status = b.status === 'pending_payment' ? ctx.t.statusPending : ctx.t.statusConfirmed;
    if (b.paymentChargeId) status += `\n${ctx.t.depositPaid({ stars: b.depositStars })}`;
    return ctx.t.bookingDetails({ ...s, status });
  }

  async function showBooking(ctx: BotContext, id: number): Promise<void> {
    const b = booking.getForUser(id, ctx.user!.telegramId);
    const kb = new InlineKeyboard();
    if (b.status === 'confirmed' && decideReschedule(b, clock.now(), rules).allowed) {
      kb.add(
        btn(ctx.t.rescheduleButton, {
          t: 'rs',
          id,
          month: localDateOf(b.startAt, catalog.timezone).slice(0, 7),
        }),
      ).row();
    }
    if (decideCancellation(b, clock.now(), rules).allowed)
      kb.add(btn(ctx.t.cancelButton, { t: 'cx', id })).row();
    kb.add(btn(ctx.t.back, { t: 'my' }));
    await show(ctx, details(ctx, b), kb);
  }

  async function showRescheduleCalendar(ctx: BotContext, b: Booking, month: string): Promise<void> {
    const today = availability.today();
    const last = availability.lastBookableDate();
    const m =
      month < today.slice(0, 7)
        ? today.slice(0, 7)
        : month > last.slice(0, 7)
          ? last.slice(0, 7)
          : month;
    const { first, last: monthEnd } = monthBounds(m);
    // Rescheduling keeps the same staff member; other staff can be chosen via a new booking.
    const days = availability.availableDays(b.serviceId, b.staffId, first, monthEnd);
    await show(
      ctx,
      ctx.t.rescheduleChooseDate({ service: fmt.serviceName(b.serviceId, ctx.lang) }),
      calendar({
        month: m,
        available: new Set(days),
        firstDate: today,
        lastDate: last,
        lang: ctx.lang,
        day: (date) => ({ t: 'rsd', id: b.id, date }),
        page: (month) => ({ t: 'rs', id: b.id, month }),
        back: { t: 'bk', id: b.id },
        t: ctx.t,
      }),
    );
  }

  const actions: ActionHandlers = {
    my: async (ctx) => showList(ctx),
    bk: async (ctx, a) => showBooking(ctx, a.id),
    cx: async (ctx, a) => {
      const b = booking.getForUser(a.id, ctx.user!.telegramId);
      const d = decideCancellation(b, clock.now(), rules);
      if (!d.allowed) return { toast: ctx.t.cancelNotAllowed, alert: true };
      const kb = new InlineKeyboard()
        .add(btn(ctx.t.cancelYes, { t: 'cxy', id: a.id }))
        .add(btn(ctx.t.cancelNo, { t: 'bk', id: a.id }));
      await show(
        ctx,
        `${details(ctx, b)}\n\n${ctx.t.cancelPrompt({ free: d.free, deposit: b.paymentChargeId !== null, hours: rules.freeCancelHours })}`,
        kb,
      );
    },
    cxy: async (ctx, a) => {
      const res = await booking.cancel(a.id, { kind: 'customer', userId: ctx.user!.telegramId });
      const kb = new InlineKeyboard()
        .add(btn(ctx.t.menuMyBookings, { t: 'my' }))
        .add(btn(ctx.t.mainMenuButton, { t: 'menu' }));
      await show(ctx, ctx.t.cancelled({ refund: res.refundQueued }), kb);
    },
    rs: async (ctx, a) => {
      const b = booking.getForUser(a.id, ctx.user!.telegramId);
      if (!decideReschedule(b, clock.now(), rules).allowed) {
        return { toast: ctx.t.rescheduleNotAllowed({ hours: rules.freeCancelHours }), alert: true };
      }
      await showRescheduleCalendar(ctx, b, a.month);
    },
    rsd: async (ctx, a) => {
      const b = booking.getForUser(a.id, ctx.user!.telegramId);
      const slots = availability
        .slots(b.serviceId, b.staffId, a.date, { excludeBookingId: b.id })
        .filter((s) => s.start !== b.startAt);
      const back = { t: 'rs' as const, id: b.id, month: a.date.slice(0, 7) };
      if (slots.length === 0) {
        await show(
          ctx,
          ctx.t.noSlotsDay({ date: esc(fmt.date(a.date, ctx.lang)) }),
          new InlineKeyboard().add(btn(ctx.t.back, back)),
        );
        return;
      }
      await show(
        ctx,
        ctx.t.rescheduleChooseTime({ date: esc(fmt.date(a.date, ctx.lang)) }),
        slotGrid(slots, fmt, (s) => ({ t: 'rst', id: b.id, start: s.start }), back, ctx.t),
      );
    },
    rst: async (ctx, a) => {
      const b = booking.getForUser(a.id, ctx.user!.telegramId);
      const kb = new InlineKeyboard()
        .add(btn(ctx.t.confirmButton, { t: 'rsy', id: b.id, start: a.start }))
        .row()
        .add(btn(ctx.t.back, { t: 'rsd', id: b.id, date: localDateOf(a.start, catalog.timezone) }));
      await show(
        ctx,
        ctx.t.rescheduleConfirm({
          from: fmt.when(b.startAt, ctx.lang),
          to: fmt.when(a.start, ctx.lang),
        }),
        kb,
      );
    },
    rsy: async (ctx, a) => {
      try {
        const moved = await booking.reschedule({
          bookingId: a.id,
          userId: ctx.user!.telegramId,
          newStartAt: a.start,
        });
        const kb = new InlineKeyboard()
          .add(btn(ctx.t.menuMyBookings, { t: 'my' }))
          .add(btn(ctx.t.mainMenuButton, { t: 'menu' }));
        await show(ctx, ctx.t.rescheduled({ when: fmt.when(moved.startAt, ctx.lang) }), kb);
      } catch (err) {
        if (isDomainError(err, 'reschedule_not_allowed')) {
          return {
            toast: ctx.t.rescheduleNotAllowed({ hours: rules.freeCancelHours }),
            alert: true,
          };
        }
        throw err;
      }
    },
  };

  return { actions, showList };
}
