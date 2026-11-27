import { InlineKeyboard } from 'grammy';
import { isDomainError } from '../../domain/errors.ts';
import { localDateOf, monthBounds } from '../../domain/time.ts';
import type { LocalDate } from '../../domain/types.ts';
import { ANY_STAFF } from '../../domain/types.ts';
import type { BotContext, BotDeps } from '../context.ts';
import { Formatter } from '../format.ts';
import { esc } from '../i18n/index.ts';
import { buildDepositInvoice } from '../invoice.ts';
import { btn, calendar, slotGrid } from '../keyboards.ts';
import { show } from '../render.ts';
import type { ActionHandlers } from '../router.ts';

/** The customer booking flow: service → staff → day → time → confirm. */
export function createBookingFlow(deps: BotDeps) {
  const { services, catalog } = deps;
  const fmt = new Formatter(catalog);
  const { availability, booking, waitlist } = services;

  async function showServices(ctx: BotContext): Promise<void> {
    const kb = new InlineKeyboard();
    for (const s of catalog.listServices()) {
      const label = ctx.t.serviceButton({
        name: s.name[ctx.lang],
        minutes: s.durationMinutes,
        price: fmt.price(s.priceUah, ctx.lang),
      });
      kb.add(btn(s.depositStars > 0 ? `${label} · ⭐` : label, { t: 'svc', svc: s.id })).row();
    }
    kb.add(btn(ctx.t.back, { t: 'menu' }));
    await show(ctx, ctx.t.chooseService, kb);
  }

  async function showStaff(ctx: BotContext, svc: string): Promise<void> {
    const staff = catalog.staffForService(svc);
    if (staff.length === 1) return showCalendar(ctx, svc, staff[0]!.id, currentMonth());
    const kb = new InlineKeyboard()
      .add(btn(ctx.t.anyStaff, { t: 'cal', svc, staff: ANY_STAFF, month: currentMonth() }))
      .row();
    for (const s of staff) {
      kb.add(
        btn(`${s.name[ctx.lang]} · ${s.title[ctx.lang]}`, {
          t: 'cal',
          svc,
          staff: s.id,
          month: currentMonth(),
        }),
      ).row();
    }
    kb.add(btn(ctx.t.back, { t: 'services' }));
    await show(ctx, ctx.t.chooseStaff({ service: fmt.serviceName(svc, ctx.lang) }), kb);
  }

  function currentMonth(): string {
    return availability.today().slice(0, 7);
  }

  /** Clamps a requested month to [today, horizon] so stale buttons cannot page forever. */
  function clampMonth(month: string): string {
    const first = availability.today().slice(0, 7);
    const last = availability.lastBookableDate().slice(0, 7);
    return month < first ? first : month > last ? last : month;
  }

  async function showCalendar(
    ctx: BotContext,
    svc: string,
    staff: string,
    month: string,
  ): Promise<void> {
    const m = clampMonth(month);
    const { first, last } = monthBounds(m);
    const days = availability.availableDays(svc, staff, first, last);
    const backTo =
      catalog.staffForService(svc).length === 1
        ? { t: 'services' as const }
        : { t: 'svc' as const, svc };
    await show(
      ctx,
      ctx.t.chooseDate({
        service: fmt.serviceName(svc, ctx.lang),
        staff: fmt.staffName(staff, ctx.lang, ctx.t),
      }),
      calendar({
        month: m,
        available: new Set(days),
        firstDate: availability.today(),
        lastDate: availability.lastBookableDate(),
        lang: ctx.lang,
        day: (date) => ({ t: 'day', svc, staff, date }),
        page: (month) => ({ t: 'cal', svc, staff, month }),
        back: backTo,
        t: ctx.t,
      }),
    );
  }

  async function showDay(
    ctx: BotContext,
    svc: string,
    staff: string,
    date: LocalDate,
  ): Promise<void> {
    const slots = availability.slots(svc, staff, date);
    const back = { t: 'cal' as const, svc, staff, month: date.slice(0, 7) };
    const dateLabel = esc(fmt.date(date, ctx.lang));
    if (slots.length === 0) {
      const kb = new InlineKeyboard()
        .add(btn(ctx.t.joinWaitlist, { t: 'wait', svc, staff, date }))
        .row()
        .add(btn(ctx.t.back, back));
      await show(ctx, ctx.t.noSlotsDay({ date: dateLabel }), kb);
      return;
    }
    await show(
      ctx,
      ctx.t.chooseTime({
        service: fmt.serviceName(svc, ctx.lang),
        staff: fmt.staffName(staff, ctx.lang, ctx.t),
        date: dateLabel,
      }),
      slotGrid(slots, fmt, (s) => ({ t: 'slot', svc, staff, start: s.start }), back, ctx.t),
    );
  }

  async function showConfirm(
    ctx: BotContext,
    svc: string,
    staff: string,
    start: number,
  ): Promise<void> {
    const service = catalog.service(svc);
    let text = ctx.t.confirmCard({
      service: fmt.serviceName(svc, ctx.lang),
      staff: fmt.staffName(staff, ctx.lang, ctx.t),
      date: esc(fmt.date(localDateOf(start, catalog.timezone), ctx.lang)),
      time: fmt.time(start),
      minutes: service.durationMinutes,
      price: fmt.price(service.priceUah, ctx.lang),
    });
    if (service.depositStars > 0) {
      text += `\n\n${ctx.t.depositNote({ stars: service.depositStars, minutes: catalog.rules.paymentHoldMinutes })}`;
    }
    const kb = new InlineKeyboard()
      .add(btn(ctx.t.confirmButton, { t: 'book', svc, staff, start }))
      .row()
      .add(btn(ctx.t.back, { t: 'day', svc, staff, date: localDateOf(start, catalog.timezone) }));
    await show(ctx, text, kb);
  }

  const actions: ActionHandlers = {
    services: async (ctx) => showServices(ctx),
    svc: async (ctx, a) => {
      catalog.service(a.svc);
      await showStaff(ctx, a.svc);
    },
    cal: async (ctx, a) => showCalendar(ctx, a.svc, a.staff, a.month),
    day: async (ctx, a) => showDay(ctx, a.svc, a.staff, a.date),
    slot: async (ctx, a) => {
      const date = localDateOf(a.start, catalog.timezone);
      if (!availability.slots(a.svc, a.staff, date).some((s) => s.start === a.start)) {
        await showDay(ctx, a.svc, a.staff, date);
        return { toast: ctx.t.slotUnavailable, alert: true };
      }
      await showConfirm(ctx, a.svc, a.staff, a.start);
    },
    book: async (ctx, a) => {
      const user = ctx.user!;
      try {
        const b = await booking.create({
          userId: user.telegramId,
          serviceId: a.svc,
          staffChoice: a.staff,
          startAt: a.start,
        });
        const summary = fmt.bookingSummary(b, ctx.lang, ctx.t);
        const menu = new InlineKeyboard()
          .add(btn(ctx.t.menuMyBookings, { t: 'my' }))
          .add(btn(ctx.t.mainMenuButton, { t: 'menu' }));
        if (b.status === 'pending_payment') {
          await show(
            ctx,
            ctx.t.bookingHeld({ stars: b.depositStars, minutes: catalog.rules.paymentHoldMinutes }),
            menu,
          );
          await deps.payments.sendInvoice(ctx.chat!.id, buildDepositInvoice(b, catalog, ctx.lang));
          return;
        }
        await show(
          ctx,
          ctx.t.bookingConfirmed({ ...summary, address: esc(catalog.config.business.address) }),
          menu,
        );
        return { toast: '✅' };
      } catch (err) {
        if (isDomainError(err, 'slot_taken') || isDomainError(err, 'slot_unavailable')) {
          // Show the fresh slot list right away instead of a dead end.
          await showDay(ctx, a.svc, a.staff, localDateOf(a.start, catalog.timezone));
          return {
            toast: err.code === 'slot_taken' ? ctx.t.slotTaken : ctx.t.slotUnavailable,
            alert: true,
          };
        }
        throw err;
      }
    },
    wait: async (ctx, a) => {
      const { created } = waitlist.join({
        userId: ctx.user!.telegramId,
        serviceId: a.svc,
        staffChoice: a.staff,
        date: a.date,
      });
      const date = esc(fmt.date(a.date, ctx.lang));
      const kb = new InlineKeyboard().add(
        btn(ctx.t.back, { t: 'cal', svc: a.svc, staff: a.staff, month: a.date.slice(0, 7) }),
      );
      await show(
        ctx,
        created ? ctx.t.waitlistJoined({ date }) : ctx.t.waitlistAlready({ date }),
        kb,
      );
    },
  };

  return { actions, showServices, showDay };
}
