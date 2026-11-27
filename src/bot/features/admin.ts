import { Composer, InlineKeyboard } from 'grammy';
import { addDays, localDateOf, localDayBounds, localTimeToInstant } from '../../domain/time.ts';
import type { LocalDate } from '../../domain/types.ts';
import type { BotContext, BotDeps } from '../context.ts';
import { Formatter } from '../format.ts';
import { esc } from '../i18n/index.ts';
import { btn } from '../keyboards.ts';
import { requireStaff } from '../middleware.ts';
import { show } from '../render.ts';
import type { ActionHandlers } from '../router.ts';
import { parseBlockArgs, parseDateArg } from './admin-parse.ts';

const MARK = { confirmed: '•', completed: '✅', no_show: '❌' } as const;

/** Staff and owner tools. Authorization is checked here *and* again in AdminService/BookingService. */
export function createAdmin(deps: BotDeps) {
  const { services, catalog } = deps;
  const fmt = new Formatter(catalog);
  const { admin, availability, clock, booking } = services;
  const composer = new Composer<BotContext>();
  const staffOnly = composer.chatType('private').filter((ctx) => ctx.role.kind !== 'customer');

  async function showAgenda(ctx: BotContext, date: LocalDate): Promise<void> {
    const agenda = admin.agenda(ctx.role, date);
    const now = clock.now();
    const lines = [ctx.t.agendaTitle({ date: esc(fmt.date(date, ctx.lang)) })];
    const kb = new InlineKeyboard();
    for (const { staff, entries } of agenda) {
      lines.push('', `<b>${esc(staff.name[ctx.lang])}</b>`);
      if (entries.length === 0) lines.push(`  ${ctx.t.agendaNone}`);
      for (const { booking: b, customer } of entries) {
        const status = b.status === 'completed' || b.status === 'no_show' ? b.status : 'confirmed';
        lines.push(
          ctx.t.agendaLine({
            mark: MARK[status],
            time: `${fmt.time(b.startAt)}–${fmt.time(b.endAt)}`,
            service: fmt.serviceName(b.serviceId, ctx.lang),
            customer: fmt.customer(customer, b.userId),
            id: b.id,
          }),
        );
        if (b.status === 'confirmed' && b.startAt <= now) {
          kb.add(btn(`✅ #${b.id}`, { t: 'att', id: b.id, status: 'completed' }))
            .add(btn(`❌ #${b.id}`, { t: 'att', id: b.id, status: 'no_show' }))
            .row();
        }
      }
    }
    kb.add(btn('‹', { t: 'agd', date: addDays(date, -1) })).add(
      btn('›', { t: 'agd', date: addDays(date, 1) }),
    );
    await show(ctx, lines.join('\n'), kb);
  }

  function blockTime(ctx: BotContext, staffId: string, from: number, to: number, reason?: string) {
    const { conflicts } = admin.blockTime(ctx.role, {
      staffId,
      startAt: from,
      endAt: to,
      reason,
      createdBy: ctx.from!.id,
    });
    const staffName = esc(catalog.staffMember(staffId).name[ctx.lang]);
    let text = ctx.t.blockDone({
      staff: staffName,
      from: fmt.when(from, ctx.lang),
      to: fmt.when(to, ctx.lang),
    });
    if (conflicts.length) {
      const list = conflicts
        .map(
          (b) =>
            `#${b.id} ${fmt.when(b.startAt, ctx.lang)} ${fmt.serviceName(b.serviceId, ctx.lang)}`,
        )
        .join('\n');
      text += `\n\n${ctx.t.blockConflicts({ count: conflicts.length, list })}`;
    }
    return text;
  }

  staffOnly.command('today', (ctx) => showAgenda(ctx, availability.today()));

  staffOnly.command('agenda', async (ctx) => {
    const date = parseDateArg(ctx.match || 'today', availability.today());
    if (!date) return void (await ctx.reply(ctx.t.agendaUsage));
    await showAgenda(ctx, date);
  });

  staffOnly.command('block', async (ctx) => {
    const manageable = admin.manageableStaff(ctx.role);
    if (!ctx.match.trim()) {
      const kb = new InlineKeyboard();
      for (const s of manageable) {
        kb.add(
          btn(ctx.t.blockRestOfToday({ staff: s.name[ctx.lang] }), {
            t: 'blk',
            staff: s.id,
            span: 'today',
          }),
        )
          .row()
          .add(
            btn(ctx.t.blockTomorrow({ staff: s.name[ctx.lang] }), {
              t: 'blk',
              staff: s.id,
              span: 'tomorrow',
            }),
          )
          .row();
      }
      await ctx.reply(ctx.t.blockUsage, { parse_mode: 'HTML', reply_markup: kb });
      return;
    }
    const args = parseBlockArgs(
      ctx.match,
      availability.today(),
      manageable.map((s) => s.id),
    );
    const staffId = args?.staffId ?? (manageable.length === 1 ? manageable[0]!.id : undefined);
    if (!args || !staffId) return void (await ctx.reply(ctx.t.blockInvalid));
    const tz = catalog.timezone;
    const { start, end } =
      args.range === 'all'
        ? localDayBounds(args.date, tz)
        : {
            start: localTimeToInstant(args.date, args.range.start, tz),
            end: localTimeToInstant(args.date, args.range.end, tz),
          };
    await ctx.reply(blockTime(ctx, staffId, start, end, args.reason), { parse_mode: 'HTML' });
  });

  composer.command('stats', requireStaff, async (ctx) => {
    if (ctx.role.kind !== 'owner') return void (await ctx.reply(ctx.t.ownerOnly));
    const s = admin.stats(ctx.role);
    await ctx.reply(
      ctx.t.stats({
        bookings: s.bookings,
        cancelled: s.cancelled,
        revenue: fmt.price(s.revenueUah, ctx.lang),
        noShow: s.noShowRate === null ? ctx.t.noData : `${Math.round(s.noShowRate * 100)}%`,
        hours: s.busiestHours.length
          ? s.busiestHours
              .map((h) => `${String(h.hour).padStart(2, '0')}:00 (${h.count})`)
              .join(', ')
          : ctx.t.noData,
      }),
      { parse_mode: 'HTML' },
    );
  });

  // Customers who try staff commands get a clear answer instead of silence.
  composer.command(['today', 'agenda', 'block'], requireStaff);

  const actions: ActionHandlers = {
    agd: async (ctx, a) => {
      if (ctx.role.kind === 'customer') return { toast: ctx.t.notAuthorized, alert: true };
      await showAgenda(ctx, a.date);
    },
    att: async (ctx, a) => {
      const b = booking.markAttendance(a.id, a.status, ctx.from!.id);
      await showAgenda(ctx, localDateOf(b.startAt, catalog.timezone));
      return { toast: a.status === 'completed' ? ctx.t.markedCompleted : ctx.t.markedNoShow };
    },
    blk: async (ctx, a) => {
      if (ctx.role.kind === 'customer') return { toast: ctx.t.notAuthorized, alert: true };
      const tz = catalog.timezone;
      const today = availability.today();
      const date = a.span === 'today' ? today : addDays(today, 1);
      const day = localDayBounds(date, tz);
      const start = a.span === 'today' ? Math.max(day.start, clock.now()) : day.start;
      await show(ctx, blockTime(ctx, a.staff, start, day.end));
    },
  };

  return { composer, actions };
}
