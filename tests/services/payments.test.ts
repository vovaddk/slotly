import { beforeEach, describe, expect, it } from 'vitest';
import { invoicePayload, parseInvoicePayload } from '../../src/services/booking-service.ts';
import type { TestEnv } from '../helpers/fixtures.ts';
import { addUser, createTestEnv, kyiv } from '../helpers/fixtures.ts';

const NOW = '2026-12-01T06:00:00Z';
const MIN = 60_000;
const H = 60 * MIN;

let env: TestEnv;
beforeEach(() => {
  env = createTestEnv(NOW);
  addUser(env, 1);
  addUser(env, 2);
});

const holdVip = (userId = 1, local = '2026-12-03 11:00') =>
  env.services.booking.create({
    userId,
    serviceId: 'vip',
    staffChoice: 'anna',
    startAt: kyiv(local),
  });
const pay = (bookingId: number, chargeId = 'stxCHARGE1', userId = 1) =>
  env.services.booking.confirmPayment({ bookingId, userId, chargeId, totalAmount: 100 });

describe('Stars deposit: hold', () => {
  it('creates a pending booking that holds the slot for N minutes and schedules its expiry', async () => {
    const b = await holdVip();
    expect(b).toMatchObject({
      status: 'pending_payment',
      depositStars: 100,
      holdExpiresAt: env.clock.now() + 15 * MIN,
    });
    expect(env.notifier.of('bookingConfirmed')).toHaveLength(0); // staff hear about it once paid
    expect(env.services.jobs.list(`booking:${b.id}`).map((j) => j.kind)).toEqual(['hold_expiry']);
    await expect(holdVip(2)).rejects.toMatchObject({ code: 'slot_taken' });
  });

  it('expires an unpaid hold via the job queue and frees the slot', async () => {
    const b = await holdVip();
    env.clock.advance(15 * MIN);
    await env.services.runner.tick();
    expect(env.services.booking.get(b.id)?.status).toBe('expired');
    expect(env.notifier.of('holdExpired')).toHaveLength(1);
    await expect(holdVip(2)).resolves.toMatchObject({ status: 'pending_payment' });
  });

  it('frees a lapsed hold even before the expiry job has run', async () => {
    await holdVip();
    env.clock.advance(16 * MIN); // no tick
    await expect(holdVip(2)).resolves.toMatchObject({ userId: 2 });
  });
});

describe('Stars deposit: pre_checkout_query', () => {
  it('approves a live hold and extends it so it cannot expire mid-payment', async () => {
    const b = await holdVip();
    env.clock.advance(14 * MIN);
    const approved = env.services.booking.approveCheckout({
      bookingId: b.id,
      userId: 1,
      currency: 'XTR',
      totalAmount: 100,
    });
    expect(approved.holdExpiresAt).toBe(env.clock.now() + 5 * MIN);
    env.clock.advance(2 * MIN); // past the original hold
    await env.services.runner.tick();
    expect(env.services.booking.get(b.id)?.status).toBe('pending_payment');
  });

  it('rejects wrong amount/currency, foreign users and expired holds', async () => {
    const b = await holdVip();
    const approve = (o: Partial<{ userId: number; currency: string; totalAmount: number }>) => () =>
      env.services.booking.approveCheckout({
        bookingId: b.id,
        userId: 1,
        currency: 'XTR',
        totalAmount: 100,
        ...o,
      });
    expect(approve({ totalAmount: 1 })).toThrow(
      expect.objectContaining({ code: 'payment_mismatch' }),
    );
    expect(approve({ currency: 'USD' })).toThrow(
      expect.objectContaining({ code: 'payment_mismatch' }),
    );
    expect(approve({ userId: 2 })).toThrow(expect.objectContaining({ code: 'not_found' }));
    env.clock.advance(15 * MIN);
    expect(approve({})).toThrow(expect.objectContaining({ code: 'hold_expired' }));
  });

  it('round-trips the invoice payload and rejects garbage', () => {
    expect(parseInvoicePayload(invoicePayload(77))).toBe(77);
    expect(parseInvoicePayload('booking:abc')).toBeNull();
    expect(parseInvoicePayload('other:1')).toBeNull();
  });
});

describe('Stars deposit: successful_payment', () => {
  it('confirms the booking, stores the charge id, schedules reminders and notifies staff', async () => {
    const b = await holdVip();
    const res = await pay(b.id);
    expect(res.outcome).toBe('confirmed');
    expect(res.booking).toMatchObject({
      status: 'confirmed',
      paymentChargeId: 'stxCHARGE1',
      holdExpiresAt: null,
    });
    const jobs = env.services.jobs.list(`booking:${b.id}`);
    expect(jobs.find((j) => j.kind === 'hold_expiry')?.status).toBe('cancelled');
    expect(jobs.filter((j) => j.kind === 'reminder' && j.status === 'pending')).toHaveLength(2);
    expect(env.notifier.of('bookingConfirmed')).toHaveLength(1);
  });

  it('is idempotent for a repeated update with the same charge id', async () => {
    const b = await holdVip();
    await pay(b.id);
    await expect(pay(b.id)).resolves.toMatchObject({ outcome: 'already_confirmed' });
    expect(env.notifier.of('bookingConfirmed')).toHaveLength(1);
  });

  it('re-confirms a late payment if the slot is still free', async () => {
    const b = await holdVip();
    env.clock.advance(20 * MIN);
    await env.services.runner.tick(); // expired
    await expect(pay(b.id)).resolves.toMatchObject({
      outcome: 'confirmed',
      booking: { status: 'confirmed' },
    });
  });

  it('refunds a late payment when someone else took the slot meanwhile', async () => {
    const b = await holdVip();
    env.clock.advance(20 * MIN);
    await env.services.runner.tick();
    await env.services.booking.create({
      userId: 2,
      serviceId: 'cut',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
    });
    const res = await pay(b.id, 'stxLATE');
    expect(res.outcome).toBe('refunding');
    await env.services.runner.tick();
    expect(env.payments.refunds).toEqual([{ userId: 1, chargeId: 'stxLATE' }]);
    expect(env.services.booking.get(b.id)).toMatchObject({
      status: 'expired',
      paymentChargeId: 'stxLATE',
    });
    expect(env.services.booking.get(b.id)?.refundedAt).not.toBeNull();
  });
});

describe('Stars deposit: refunds on cancellation', () => {
  it('refunds via refundStarPayment when cancelled within the policy', async () => {
    const b = await holdVip();
    await pay(b.id);
    const res = await env.services.booking.cancel(b.id, { kind: 'customer', userId: 1 });
    expect(res.refundQueued).toBe(true);
    await env.services.runner.tick();
    expect(env.payments.refunds).toEqual([{ userId: 1, chargeId: 'stxCHARGE1' }]);
    expect(env.notifier.of('depositRefunded')).toHaveLength(1);
    await env.services.runner.tick();
    expect(env.payments.refunds).toHaveLength(1); // never twice
  });

  it('keeps the deposit for a late cancellation by the customer', async () => {
    const b = await holdVip();
    await pay(b.id);
    env.clock.set(b.startAt - 2 * H);
    const res = await env.services.booking.cancel(b.id, { kind: 'customer', userId: 1 });
    expect(res).toMatchObject({ refundQueued: false, free: false });
    await env.services.runner.tick();
    expect(env.payments.refunds).toEqual([]);
  });

  it('always refunds when the business cancels', async () => {
    const b = await holdVip();
    await pay(b.id);
    env.clock.set(b.startAt - H);
    const res = await env.services.booking.cancel(b.id, { kind: 'staff', telegramId: 2000 });
    expect(res.refundQueued).toBe(true);
  });

  it('retries a failed refund and treats CHARGE_ALREADY_REFUNDED as done', async () => {
    const b = await holdVip();
    await pay(b.id);
    await env.services.booking.cancel(b.id, { kind: 'customer', userId: 1 });
    env.payments.refundError = new Error('Bad Gateway');
    await env.services.runner.tick();
    expect(env.services.booking.get(b.id)?.refundedAt).toBeNull();

    env.payments.refundError = new Error('Bad Request: CHARGE_ALREADY_REFUNDED');
    env.clock.advance(31_000);
    await env.services.runner.tick();
    expect(env.services.booking.get(b.id)?.refundedAt).not.toBeNull();
  });
});

describe('Stars deposit: regressions found in review', () => {
  it('never confirms a lapsed (not yet swept) hold over a booking that took its time', async () => {
    const other = await env.services.booking.create({
      userId: 2,
      serviceId: 'cut',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-03 15:00'),
    });
    const held = await holdVip(1, '2026-12-03 11:00');
    env.clock.advance(20 * MIN); // hold lapsed, expiry job has not run
    // Reschedule does not sweep holds, but availability already ignores the lapsed one.
    await env.services.booking.reschedule({
      bookingId: other.id,
      userId: 2,
      newStartAt: kyiv('2026-12-03 11:30'),
    });
    const res = await pay(held.id, 'stxLATE');
    expect(res.outcome).toBe('refunding');
    const active = env.db
      .prepare(
        `SELECT COUNT(*) AS n FROM bookings WHERE status IN ('confirmed', 'pending_payment')`,
      )
      .get();
    expect(Number(active?.n)).toBe(1);
  });

  it('refunds a second, different charge for an already paid booking', async () => {
    const b = await holdVip();
    await pay(b.id, 'stxFIRST');
    expect(() =>
      env.services.booking.approveCheckout({
        bookingId: b.id,
        userId: 1,
        currency: 'XTR',
        totalAmount: 100,
      }),
    ).toThrow(expect.objectContaining({ code: 'payment_mismatch' }));
    await expect(pay(b.id, 'stxSECOND')).resolves.toMatchObject({ outcome: 'refunding' });
    await env.services.runner.tick();
    expect(env.payments.refunds).toEqual([{ userId: 1, chargeId: 'stxSECOND' }]);
    expect(env.services.booking.get(b.id)).toMatchObject({
      status: 'confirmed',
      paymentChargeId: 'stxFIRST',
      refundedAt: null,
    });
  });

  it('refunds instead of reviving a booking the customer cancelled before paying', async () => {
    const b = await holdVip();
    await env.services.booking.cancel(b.id, { kind: 'customer', userId: 1 });
    await expect(pay(b.id, 'stxAFTER')).resolves.toMatchObject({ outcome: 'refunding' });
    await env.services.runner.tick();
    expect(env.services.booking.get(b.id)?.status).toBe('cancelled');
    expect(env.payments.refunds).toEqual([{ userId: 1, chargeId: 'stxAFTER' }]);
  });

  it('caps unpaid holds per customer', async () => {
    await holdVip(1, '2026-12-03 11:00');
    await holdVip(1, '2026-12-04 11:00');
    await expect(holdVip(1, '2026-12-04 15:00')).rejects.toMatchObject({ code: 'too_many_holds' });
    await expect(holdVip(2, '2026-12-04 15:00')).resolves.toMatchObject({ userId: 2 });
  });
});
