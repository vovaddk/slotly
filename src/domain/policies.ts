import { HOUR, MINUTE } from './time.ts';
import type { Booking, BookingRules } from './types.ts';

export type CancelDecision =
  | { allowed: false; reason: 'not_active' | 'already_started' }
  | {
      allowed: true;
      /** Within the free-cancellation window (or nothing was paid). */
      free: boolean;
      /** A paid Stars deposit should be returned. */
      refundDeposit: boolean;
    };

type PolicyBooking = Pick<Booking, 'status' | 'startAt' | 'paymentChargeId' | 'refundedAt'>;

/**
 * Cancellation policy:
 * - only active bookings can be cancelled, and only before they start;
 * - until `freeCancelHours` before the start the cancellation is free and a paid deposit is refunded;
 * - later cancellations are still allowed, but the deposit is kept (that is what deposits are for).
 */
export function decideCancellation(
  booking: PolicyBooking,
  now: number,
  rules: Pick<BookingRules, 'freeCancelHours'>,
): CancelDecision {
  if (booking.status !== 'confirmed' && booking.status !== 'pending_payment') {
    return { allowed: false, reason: 'not_active' };
  }
  if (now >= booking.startAt) return { allowed: false, reason: 'already_started' };
  const free = booking.startAt - now >= rules.freeCancelHours * HOUR;
  const paid = booking.paymentChargeId !== null && booking.refundedAt === null;
  return { allowed: true, free, refundDeposit: free && paid };
}

export type RescheduleDecision =
  { allowed: true } | { allowed: false; reason: 'not_active' | 'too_late' };

/** Rescheduling follows the free-cancellation window; a paid deposit moves to the new time. */
export function decideReschedule(
  booking: Pick<Booking, 'status' | 'startAt'>,
  now: number,
  rules: Pick<BookingRules, 'freeCancelHours'>,
): RescheduleDecision {
  if (booking.status !== 'confirmed') return { allowed: false, reason: 'not_active' };
  if (booking.startAt - now < rules.freeCancelHours * HOUR) {
    return { allowed: false, reason: 'too_late' };
  }
  return { allowed: true };
}

export interface ReminderPlan {
  minutesBefore: number;
  runAt: number;
}

/** Reminders that are still in the future. A booking made 3h ahead gets only the 2h reminder. */
export function planReminders(
  startAt: number,
  now: number,
  minutesBefore: number[],
): ReminderPlan[] {
  return minutesBefore
    .map((m) => ({ minutesBefore: m, runAt: startAt - m * MINUTE }))
    .filter((r) => r.runAt > now);
}
