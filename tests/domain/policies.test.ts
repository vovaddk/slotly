import { describe, expect, it } from 'vitest';
import { decideCancellation, decideReschedule, planReminders } from '../../src/domain/policies.ts';
import { computeStats } from '../../src/domain/stats.ts';
import type { Booking } from '../../src/domain/types.ts';

const H = 3_600_000;
const NOW = Date.parse('2026-12-01T08:00:00Z');
const rules = { freeCancelHours: 3 };
const booking = (over: Partial<Booking> = {}) =>
  ({
    status: 'confirmed',
    startAt: NOW + 5 * H,
    paymentChargeId: null,
    refundedAt: null,
    ...over,
  }) as Booking;

describe('decideCancellation', () => {
  it('is free (with refund of a paid deposit) until the free-cancel window', () => {
    expect(decideCancellation(booking({ paymentChargeId: 'ch_1' }), NOW, rules)).toEqual({
      allowed: true,
      free: true,
      refundDeposit: true,
    });
  });

  it('is free at exactly the boundary', () => {
    expect(decideCancellation(booking({ startAt: NOW + 3 * H }), NOW, rules)).toMatchObject({
      free: true,
    });
  });

  it('allows late cancellation but keeps the deposit', () => {
    expect(
      decideCancellation(booking({ startAt: NOW + 2 * H, paymentChargeId: 'ch_1' }), NOW, rules),
    ).toEqual({
      allowed: true,
      free: false,
      refundDeposit: false,
    });
  });

  it('never refunds twice or when nothing was paid', () => {
    expect(
      decideCancellation(booking({ paymentChargeId: 'ch_1', refundedAt: NOW }), NOW, rules),
    ).toMatchObject({ refundDeposit: false });
    expect(decideCancellation(booking(), NOW, rules)).toMatchObject({ refundDeposit: false });
  });

  it('refuses started and inactive bookings', () => {
    expect(decideCancellation(booking({ startAt: NOW }), NOW, rules)).toEqual({
      allowed: false,
      reason: 'already_started',
    });
    expect(decideCancellation(booking({ status: 'cancelled' }), NOW, rules)).toEqual({
      allowed: false,
      reason: 'not_active',
    });
  });

  it('allows cancelling an unpaid hold', () => {
    expect(decideCancellation(booking({ status: 'pending_payment' }), NOW, rules)).toMatchObject({
      allowed: true,
      refundDeposit: false,
    });
  });
});

describe('decideReschedule', () => {
  it('follows the free-cancel window and only for confirmed bookings', () => {
    expect(decideReschedule(booking(), NOW, rules)).toEqual({ allowed: true });
    expect(decideReschedule(booking({ startAt: NOW + 2 * H }), NOW, rules)).toEqual({
      allowed: false,
      reason: 'too_late',
    });
    expect(decideReschedule(booking({ status: 'pending_payment' }), NOW, rules)).toEqual({
      allowed: false,
      reason: 'not_active',
    });
  });
});

describe('planReminders', () => {
  it('plans 24h and 2h reminders for a booking far enough ahead', () => {
    const start = NOW + 48 * H;
    expect(planReminders(start, NOW, [1440, 120])).toEqual([
      { minutesBefore: 1440, runAt: start - 24 * H },
      { minutesBefore: 120, runAt: start - 2 * H },
    ]);
  });
  it('skips reminders that would already be in the past', () => {
    expect(planReminders(NOW + 3 * H, NOW, [1440, 120]).map((r) => r.minutesBefore)).toEqual([120]);
    expect(planReminders(NOW + H, NOW, [1440, 120])).toEqual([]);
  });
});

describe('computeStats', () => {
  const week = {
    start: Date.parse('2026-11-29T22:00:00Z'),
    end: Date.parse('2026-12-06T22:00:00Z'),
  };
  const b = (iso: string, status: Booking['status'], priceUah = 500) => ({
    startAt: Date.parse(iso),
    status,
    priceUah,
  });

  it('counts bookings, revenue, no-show rate and busiest hours in the period only', () => {
    const stats = computeStats(
      [
        b('2026-12-01T08:00:00Z', 'completed'), // 10:00 Kyiv
        b('2026-12-01T08:30:00Z', 'completed', 700), // 10:30
        b('2026-12-02T08:00:00Z', 'no_show'), // 10:00
        b('2026-12-02T12:00:00Z', 'confirmed', 300), // 14:00
        b('2026-12-03T12:00:00Z', 'cancelled'),
        b('2026-12-03T12:00:00Z', 'expired'),
        b('2026-11-20T08:00:00Z', 'completed'), // outside the week
      ],
      week,
      'Europe/Kyiv',
    );
    expect(stats).toMatchObject({
      bookings: 4,
      cancelled: 1,
      revenueUah: 500 + 700 + 300,
      noShowRate: 1 / 3,
      busiestHours: [
        { hour: 10, count: 3 },
        { hour: 14, count: 1 },
      ],
    });
  });

  it('reports no no-show rate before anything was marked', () => {
    expect(computeStats([], week, 'Europe/Kyiv').noShowRate).toBeNull();
  });
});
