import { beforeEach, describe, expect, it } from 'vitest';
import { nullLogger } from '../../src/lib/logger.ts';
import { createApp, WEBHOOK_PATH } from '../../src/web/app.ts';
import type { TestEnv } from '../helpers/fixtures.ts';
import { createTestEnv, kyiv } from '../helpers/fixtures.ts';
import { initDataFor, TEST_BOT_TOKEN } from '../helpers/init-data.ts';

const NOW = '2026-12-01T06:00:00Z';
let env: TestEnv;

function app(
  opts: {
    nodeEnv?: 'development' | 'production' | 'test';
    devUserId?: number;
    webhook?: boolean;
  } = {},
) {
  return createApp({
    db: env.db,
    services: env.services,
    catalog: env.catalog,
    payments: env.payments,
    logger: nullLogger(),
    auth: {
      botToken: TEST_BOT_TOKEN,
      clock: env.clock,
      maxAgeSeconds: 3600,
      logger: nullLogger(),
      nodeEnv: opts.nodeEnv ?? 'test',
      devUserId: opts.devUserId,
    },
    webhook: opts.webhook
      ? { secret: 'webhook-secret-123456', handler: (c) => c.json({ handled: true }) }
      : undefined,
    staticDir: '/nonexistent',
  });
}

const auth = (id: number, lang = 'en') => ({
  authorization: `tma ${initDataFor({ id, first_name: `U${id}`, language_code: lang }, env.clock.now())}`,
});
const json = (body: unknown) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: { 'content-type': 'application/json' },
});

beforeEach(() => {
  env = createTestEnv(NOW);
});

describe('health and webhook', () => {
  it('reports health', async () => {
    const res = await app().request('/healthz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('checks the webhook secret header before handing the update to grammY', async () => {
    const a = app({ webhook: true });
    const bad = await a.request(WEBHOOK_PATH, {
      method: 'POST',
      body: '{}',
      headers: { 'x-telegram-bot-api-secret-token': 'nope' },
    });
    expect(bad.status).toBe(401);
    const missing = await a.request(WEBHOOK_PATH, { method: 'POST', body: '{}' });
    expect(missing.status).toBe(401);
    const ok = await a.request(WEBHOOK_PATH, {
      method: 'POST',
      body: '{}',
      headers: { 'x-telegram-bot-api-secret-token': 'webhook-secret-123456' },
    });
    expect(await ok.json()).toEqual({ handled: true });
  });

  it('does not expose the webhook route in polling mode', async () => {
    expect((await app().request(WEBHOOK_PATH, { method: 'POST', body: '{}' })).status).toBe(404);
  });
});

describe('Mini App API authentication', () => {
  it('rejects requests without or with invalid initData', async () => {
    const a = app();
    expect((await a.request('/api/bootstrap')).status).toBe(401);
    const forged = auth(1).authorization.replace(/hash=[0-9a-f]+/, `hash=${'0'.repeat(64)}`);
    const res = await a.request('/api/bootstrap', { headers: { authorization: forged } });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized', reason: 'invalid_hash' });
  });

  it('rejects stale initData', async () => {
    const headers = auth(1);
    env.clock.advance(2 * 3600_000);
    const res = await app().request('/api/bootstrap', { headers });
    expect(await res.json()).toMatchObject({ reason: 'expired' });
  });

  it('accepts valid initData and creates the user', async () => {
    const res = await app().request('/api/bootstrap', { headers: auth(77, 'uk') });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      lang: string;
      services: { id: string; name: string; staff: unknown[] }[];
    };
    expect(body.lang).toBe('uk');
    expect(body.services.map((s) => s.id)).toEqual(['cut', 'quick', 'vip']);
    expect(body.services[0]!.name).toBe('Стрижка');
    expect(env.services.users.get(77)?.firstName).toBe('U77');
  });

  it('dev bypass works only with NODE_ENV=development and an explicit dev user id', async () => {
    const dev = await app({ nodeEnv: 'development', devUserId: 999 }).request('/api/bootstrap');
    expect(dev.status).toBe(200);
    expect(((await dev.json()) as { user: { id: number } }).user.id).toBe(999);
    expect(
      (await app({ nodeEnv: 'production', devUserId: 999 }).request('/api/bootstrap')).status,
    ).toBe(401);
    expect((await app({ nodeEnv: 'test', devUserId: 999 }).request('/api/bootstrap')).status).toBe(
      401,
    );
    expect((await app({ nodeEnv: 'development' }).request('/api/bootstrap')).status).toBe(401);
  });

  it('rate-limits a single user', async () => {
    const a = app();
    const headers = auth(5);
    const statuses: number[] = [];
    for (let i = 0; i < 45; i++)
      statuses.push((await a.request('/api/bookings', { headers })).status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(40);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('Mini App API booking flow', () => {
  it('lists days and slots, books, lists and cancels', async () => {
    const a = app();
    const days = await a.request('/api/availability/days?service=cut&staff=anna&month=2026-12', {
      headers: auth(1),
    });
    const { days: list } = (await days.json()) as { days: string[] };
    expect(list).toContain('2026-12-03');
    expect(list).not.toContain('2026-12-06');

    const slots = await a.request('/api/availability/slots?service=cut&staff=*&date=2026-12-03', {
      headers: auth(1),
    });
    const { slots: s } = (await slots.json()) as {
      slots: { startAt: number; time: string; staffIds: string[] }[];
    };
    const eleven = s.find((x) => x.time === '11:00')!;
    expect(eleven.staffIds).toEqual(['anna']);

    const created = await a.request('/api/bookings', {
      ...json({ serviceId: 'cut', staffId: '*', startAt: eleven.startAt }),
      headers: { ...auth(1), 'content-type': 'application/json' },
    });
    expect(created.status).toBe(201);
    const { booking } = (await created.json()) as {
      booking: { id: number; status: string; canCancel: boolean; freeCancel: boolean };
    };
    expect(booking).toMatchObject({ status: 'confirmed', canCancel: true, freeCancel: true });

    const mine = await a.request('/api/bookings', { headers: auth(1) });
    expect(((await mine.json()) as { bookings: unknown[] }).bookings).toHaveLength(1);

    const cancelled = await a.request(`/api/bookings/${booking.id}/cancel`, {
      method: 'POST',
      headers: auth(1),
    });
    expect(await cancelled.json()).toMatchObject({
      booking: { status: 'cancelled' },
      refundQueued: false,
    });
  });

  it('answers 409 with a localized message when the slot was just taken', async () => {
    const a = app();
    const body = { serviceId: 'cut', staffId: 'anna', startAt: kyiv('2026-12-03 11:00') };
    const req = (id: number, lang: string) =>
      a.request('/api/bookings', {
        ...json(body),
        headers: { ...auth(id, lang), 'content-type': 'application/json' },
      });
    expect((await req(1, 'en')).status).toBe(201);
    const second = await req(2, 'en');
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({
      error: 'slot_taken',
      message: 'Sorry, someone just took this slot. Please pick another time.',
    });
  });

  it('returns a Stars invoice link for deposit services', async () => {
    const res = await app().request('/api/bookings', {
      ...json({ serviceId: 'vip', staffId: 'anna', startAt: kyiv('2026-12-03 11:00') }),
      headers: { ...auth(1), 'content-type': 'application/json' },
    });
    const body = (await res.json()) as {
      booking: { id: number; status: string };
      invoiceUrl: string;
    };
    expect(body.booking.status).toBe('pending_payment');
    expect(body.invoiceUrl).toBe(`https://t.me/$invoice-booking:${body.booking.id}`);
    expect(env.payments.invoices[0]?.invoice).toMatchObject({
      amountStars: 100,
      payload: `booking:${body.booking.id}`,
    });
  });

  it("validates input and hides other users' bookings", async () => {
    const a = app();
    expect(
      (
        await a.request('/api/availability/slots?service=cut&staff=anna&date=tomorrow', {
          headers: auth(1),
        })
      ).status,
    ).toBe(400);
    expect(
      (await a.request('/api/bookings', { ...json({ serviceId: 'CUT' }), headers: auth(1) }))
        .status,
    ).toBe(400);
    expect(
      (await a.request('/api/bookings', { method: 'POST', body: 'not json', headers: auth(1) }))
        .status,
    ).toBe(400);

    env.services.users.upsert({ telegramId: 2, firstName: 'B' }, 0);
    const b = await env.services.booking.create({
      userId: 2,
      serviceId: 'cut',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
    });
    expect(
      (await a.request(`/api/bookings/${b.id}/cancel`, { method: 'POST', headers: auth(1) }))
        .status,
    ).toBe(404);
  });

  it('reschedules and joins the waitlist', async () => {
    const a = app();
    env.services.users.upsert({ telegramId: 1, firstName: 'A' }, 0);
    const b = await env.services.booking.create({
      userId: 1,
      serviceId: 'cut',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
    });
    const moved = await a.request(`/api/bookings/${b.id}/reschedule`, {
      ...json({ startAt: kyiv('2026-12-04 15:00') }),
      headers: auth(1),
    });
    expect(await moved.json()).toMatchObject({ booking: { startAt: kyiv('2026-12-04 15:00') } });

    const joined = await a.request('/api/waitlist', {
      ...json({ serviceId: 'cut', staffId: '*', date: '2026-12-05' }),
      headers: auth(1),
    });
    expect(joined.status).toBe(201);
    const again = await a.request('/api/waitlist', {
      ...json({ serviceId: 'cut', staffId: '*', date: '2026-12-05' }),
      headers: auth(1),
    });
    expect(again.status).toBe(200);
  });

  it('serves a helpful message when the Mini App is not built', async () => {
    const res = await app().request('/app/');
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('npm run build');
  });
});
