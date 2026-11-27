import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { buildDepositInvoice } from '../bot/invoice.ts';
import { guessLang, messages } from '../bot/i18n/index.ts';
import { domainErrorText } from '../bot/errors.ts';
import type { Catalog } from '../domain/catalog.ts';
import type { DomainErrorCode } from '../domain/errors.ts';
import { DomainError, isDomainError } from '../domain/errors.ts';
import { decideCancellation, decideReschedule } from '../domain/policies.ts';
import { formatTime, isLocalDate, monthBounds } from '../domain/time.ts';
import type { Booking, Lang } from '../domain/types.ts';
import { ANY_STAFF, LANGS } from '../domain/types.ts';
import type { Logger } from '../lib/logger.ts';
import type { Services } from '../services/container.ts';
import type { PaymentGateway } from '../services/ports.ts';
import type { AuthOptions, AuthVariables } from './auth.ts';
import { miniAppAuth } from './auth.ts';
import { userRateLimit } from './rate-limit.ts';

const STATUS: Record<DomainErrorCode, ContentfulStatusCode> = {
  not_found: 404,
  forbidden: 403,
  unknown_service: 400,
  unknown_staff: 400,
  staff_does_not_provide_service: 400,
  invalid_input: 400,
  slot_unavailable: 409,
  slot_taken: 409,
  hold_expired: 409,
  payment_mismatch: 409,
  too_many_holds: 409,
  cancel_not_allowed: 422,
  reschedule_not_allowed: 422,
};

const serviceId = z.string().regex(/^[a-z0-9-]{1,12}$/);
const staffChoice = z.string().regex(/^(\*|[a-z0-9-]{1,12})$/);
const localDate = z.string().refine(isLocalDate, 'expected yyyy-MM-dd');
const instant = z.number().int().positive();

const schemas = {
  days: z.object({
    service: serviceId,
    staff: staffChoice,
    month: z.string().regex(/^\d{4}-\d{2}$/),
  }),
  slots: z.object({ service: serviceId, staff: staffChoice, date: localDate }),
  createBooking: z.object({ serviceId, staffId: staffChoice, startAt: instant }),
  reschedule: z.object({ startAt: instant }),
  waitlist: z.object({ serviceId, staffId: staffChoice, date: localDate }),
  language: z.object({ language: z.enum(LANGS) }),
  bookingId: z.coerce.number().int().positive(),
};

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new DomainError('invalid_input', r.error.issues[0]?.message);
  return r.data;
}

export interface ApiDeps {
  services: Services;
  catalog: Catalog;
  payments: PaymentGateway;
  logger: Logger;
  auth: AuthOptions;
}

type Env = { Variables: AuthVariables & { lang: Lang } };

/** JSON API for the Mini App. Every route is authenticated by Telegram initData. */
export function createApi(deps: ApiDeps): Hono<Env> {
  const { services, catalog, logger } = deps;
  const { booking, availability, waitlist, users, clock } = services;
  const tz = catalog.timezone;
  const api = new Hono<Env>();

  api.use('*', miniAppAuth(deps.auth));
  api.use('*', userRateLimit({ windowMs: 10_000, max: 40, clock }));
  // Make sure the user row exists (bookings reference it) and resolve the language.
  api.use('*', async (c, next) => {
    const tg = c.get('tgUser');
    const user = users.upsert(
      { telegramId: tg.id, firstName: tg.first_name, username: tg.username ?? null },
      clock.now(),
    );
    c.set(
      'lang',
      user.language ?? guessLang(tg.language_code, catalog.config.business.defaultLanguage),
    );
    await next();
  });

  api.onError((err, c) => {
    if (isDomainError(err)) {
      return c.json(
        { error: err.code, message: domainErrorText(messages(c.get('lang') ?? 'en'), err) },
        STATUS[err.code],
      );
    }
    logger.error({ err, path: c.req.path }, 'api error');
    return c.json({ error: 'internal' }, 500);
  });

  const toDto = (b: Booking, lang: Lang) => {
    const now = clock.now();
    const cancel = decideCancellation(b, now, catalog.rules);
    return {
      id: b.id,
      serviceId: b.serviceId,
      serviceName: catalog.findService(b.serviceId)?.name[lang] ?? b.serviceId,
      staffId: b.staffId,
      staffName: catalog.findStaff(b.staffId)?.name[lang] ?? b.staffId,
      startAt: b.startAt,
      endAt: b.endAt,
      status: b.status,
      priceUah: b.priceUah,
      depositStars: b.depositStars,
      paid: b.paymentChargeId !== null,
      canCancel: cancel.allowed,
      freeCancel: cancel.allowed && cancel.free,
      canReschedule: decideReschedule(b, now, catalog.rules).allowed,
    };
  };

  api.get('/bootstrap', (c) => {
    const lang = c.get('lang');
    const tg = c.get('tgUser');
    const b = catalog.config.business;
    return c.json({
      user: { id: tg.id, firstName: tg.first_name },
      lang,
      business: {
        name: b.name,
        address: b.address,
        phone: b.phone,
        currency: b.currency,
        timezone: b.timezone,
      },
      rules: {
        horizonDays: catalog.rules.horizonDays,
        freeCancelHours: catalog.rules.freeCancelHours,
        paymentHoldMinutes: catalog.rules.paymentHoldMinutes,
      },
      today: availability.today(),
      lastDate: availability.lastBookableDate(),
      services: catalog.listServices().map((s) => ({
        id: s.id,
        name: s.name[lang],
        durationMinutes: s.durationMinutes,
        priceUah: s.priceUah,
        depositStars: s.depositStars,
        staff: catalog
          .staffForService(s.id)
          .map((m) => ({ id: m.id, name: m.name[lang], title: m.title[lang] })),
      })),
    });
  });

  api.put('/me/language', async (c) => {
    const body = parse(schemas.language, await c.req.json().catch(() => null));
    users.setLanguage(c.get('tgUser').id, body.language, clock.now());
    return c.json({ lang: body.language });
  });

  api.get('/availability/days', (c) => {
    const q = parse(schemas.days, c.req.query());
    const { first, last } = monthBounds(q.month);
    return c.json({ days: availability.availableDays(q.service, q.staff, first, last) });
  });

  api.get('/availability/slots', (c) => {
    const q = parse(schemas.slots, c.req.query());
    const slots = availability.slots(q.service, q.staff, q.date);
    return c.json({
      slots: slots.map((s) => ({
        startAt: s.start,
        time: formatTime(s.start, tz),
        staffIds: s.staffIds,
      })),
    });
  });

  api.get('/bookings', (c) => {
    const lang = c.get('lang');
    return c.json({
      bookings: booking.listUpcoming(c.get('tgUser').id).map((b) => toDto(b, lang)),
    });
  });

  api.post('/bookings', async (c) => {
    const body = parse(schemas.createBooking, await c.req.json().catch(() => null));
    const lang = c.get('lang');
    const created = await booking.create({
      userId: c.get('tgUser').id,
      serviceId: body.serviceId,
      staffChoice: body.staffId,
      startAt: body.startAt,
    });
    let invoiceUrl: string | undefined;
    if (created.status === 'pending_payment') {
      // The Mini App opens this link with Telegram.WebApp.openInvoice().
      invoiceUrl = await deps.payments.createInvoiceLink(
        buildDepositInvoice(created, catalog, lang),
      );
    }
    return c.json({ booking: toDto(created, lang), invoiceUrl }, 201);
  });

  api.post('/bookings/:id/cancel', async (c) => {
    const id = parse(schemas.bookingId, c.req.param('id'));
    const res = await booking.cancel(id, { kind: 'customer', userId: c.get('tgUser').id });
    return c.json({ booking: toDto(res.booking, c.get('lang')), refundQueued: res.refundQueued });
  });

  api.post('/bookings/:id/reschedule', async (c) => {
    const id = parse(schemas.bookingId, c.req.param('id'));
    const body = parse(schemas.reschedule, await c.req.json().catch(() => null));
    const moved = await booking.reschedule({
      bookingId: id,
      userId: c.get('tgUser').id,
      newStartAt: body.startAt,
    });
    return c.json({ booking: toDto(moved, c.get('lang')) });
  });

  api.post('/waitlist', async (c) => {
    const body = parse(schemas.waitlist, await c.req.json().catch(() => null));
    const res = waitlist.join({
      userId: c.get('tgUser').id,
      serviceId: body.serviceId,
      staffChoice: body.staffId === ANY_STAFF ? ANY_STAFF : body.staffId,
      date: body.date,
    });
    return c.json({ id: res.entry.id, created: res.created }, res.created ? 201 : 200);
  });

  return api;
}
