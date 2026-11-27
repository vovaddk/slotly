import type { Db } from '../db/database.ts';
import { isUniqueViolation, transaction } from '../db/database.ts';
import type { BookingRepository } from '../db/repositories/bookings.ts';
import type { JobQueue } from '../db/repositories/jobs.ts';
import { bookingRef } from '../db/repositories/jobs.ts';
import { pickStaff } from '../domain/availability.ts';
import type { Catalog } from '../domain/catalog.ts';
import { DomainError } from '../domain/errors.ts';
import { decideCancellation, decideReschedule, planReminders } from '../domain/policies.ts';
import { localDateOf, localDayBounds, MINUTE } from '../domain/time.ts';
import type { Booking, StaffChoice } from '../domain/types.ts';
import { ANY_STAFF } from '../domain/types.ts';
import type { Clock } from '../lib/clock.ts';
import type { Logger } from '../lib/logger.ts';
import type { AvailabilityService } from './availability-service.ts';
import type { Notifier, PaymentGateway } from './ports.ts';

export type CancelActor =
  { kind: 'customer'; userId: number } | { kind: 'staff'; telegramId: number };

export interface CancelResult {
  booking: Booking;
  /** A refund job was queued for a paid deposit. */
  refundQueued: boolean;
  /** Cancelled inside the free-cancellation window. */
  free: boolean;
}

export type PaymentOutcome = 'confirmed' | 'already_confirmed' | 'refunding';

/** Unpaid deposit holds one customer may have at the same time. */
export const MAX_ACTIVE_HOLDS = 2;

/** Extra hold time granted once Telegram asks us to approve a checkout. */
const CHECKOUT_GRACE_MS = 5 * MINUTE;

export const invoicePayload = (bookingId: number) => `booking:${bookingId}`;
export function parseInvoicePayload(payload: string): number | null {
  const m = /^booking:(\d{1,12})$/.exec(payload);
  return m ? Number(m[1]) : null;
}

export interface BookingServiceDeps {
  db: Db;
  catalog: Catalog;
  bookings: BookingRepository;
  jobs: JobQueue;
  availability: AvailabilityService;
  notifier: Notifier;
  payments: PaymentGateway;
  clock: Clock;
  logger: Logger;
}

/**
 * Booking use cases. Every state change runs inside one BEGIN IMMEDIATE transaction together
 * with the job-queue changes it implies (reminders, hold expiry, refunds), so the database can
 * never contain a confirmed booking without its reminders or a cancelled one with live reminders.
 * Notifications to people happen after commit and are best-effort.
 */
export class BookingService {
  private readonly d: BookingServiceDeps;

  constructor(deps: BookingServiceDeps) {
    this.d = deps;
  }

  private get tz() {
    return this.d.catalog.timezone;
  }

  get(bookingId: number): Booking | undefined {
    return this.d.bookings.get(bookingId);
  }

  /** A booking visible to this customer, or not_found (never leaks other people's bookings). */
  getForUser(bookingId: number, userId: number): Booking {
    const b = this.d.bookings.get(bookingId);
    if (!b || b.userId !== userId) throw new DomainError('not_found');
    return b;
  }

  listUpcoming(userId: number): Booking[] {
    return this.d.bookings.listUpcomingForUser(userId, this.d.clock.now());
  }

  async create(input: {
    userId: number;
    serviceId: string;
    staffChoice: StaffChoice;
    startAt: number;
  }): Promise<Booking> {
    const { catalog, bookings, jobs, clock } = this.d;
    const service = catalog.service(input.serviceId);
    catalog.candidates(input.serviceId, input.staffChoice); // validates the choice
    const date = localDateOf(input.startAt, this.tz);

    const booking = transaction(this.d.db, () => {
      const now = clock.now();
      bookings.expireStaleHolds(now);
      // Re-check inside the transaction: what the user saw a minute ago may be gone.
      const slot = this.d.availability
        .slots(input.serviceId, input.staffChoice, date)
        .find((s) => s.start === input.startAt);
      if (!slot) throw this.unavailable(input.serviceId, input.staffChoice, input.startAt);

      const staffId =
        input.staffChoice === ANY_STAFF
          ? pickStaff(
              slot.staffIds,
              bookings.loadByStaff(slot.staffIds, localDayBounds(date, this.tz), now),
            )
          : input.staffChoice;

      const needsDeposit = service.depositStars > 0;
      // Unpaid holds lock real slots: cap them so one user cannot block the calendar.
      if (needsDeposit && bookings.countActiveHolds(input.userId, now) >= MAX_ACTIVE_HOLDS) {
        throw new DomainError('too_many_holds');
      }
      const holdExpiresAt = needsDeposit ? now + catalog.rules.paymentHoldMinutes * MINUTE : null;
      let created: Booking;
      try {
        created = bookings.insert({
          userId: input.userId,
          serviceId: service.id,
          staffId,
          startAt: input.startAt,
          endAt: input.startAt + service.durationMinutes * MINUTE,
          occupiedUntil: input.startAt + (service.durationMinutes + service.bufferMinutes) * MINUTE,
          status: needsDeposit ? 'pending_payment' : 'confirmed',
          priceUah: service.priceUah,
          depositStars: service.depositStars,
          holdExpiresAt,
          now,
        });
      } catch (err) {
        // The unique index caught a race the re-check could not see (another process).
        if (isUniqueViolation(err)) throw new DomainError('slot_taken');
        throw err;
      }

      if (holdExpiresAt !== null) {
        jobs.enqueue(
          {
            kind: 'hold_expiry',
            payload: { bookingId: created.id },
            runAt: holdExpiresAt,
            ref: bookingRef(created.id),
            dedupeKey: `hold:${created.id}:${holdExpiresAt}`,
          },
          now,
        );
      } else {
        this.scheduleReminders(created, now);
      }
      return created;
    });

    if (booking.status === 'confirmed') {
      await this.safeNotify('bookingConfirmed', () => this.d.notifier.bookingConfirmed(booking));
    }
    this.d.logger.info({ bookingId: booking.id, status: booking.status }, 'booking created');
    return booking;
  }

  async cancel(bookingId: number, actor: CancelActor): Promise<CancelResult> {
    const { bookings, jobs, clock, catalog } = this.d;
    const result = transaction(this.d.db, () => {
      const now = clock.now();
      const b = bookings.get(bookingId);
      if (!b) throw new DomainError('not_found');
      if (actor.kind === 'customer' && b.userId !== actor.userId)
        throw new DomainError('not_found');
      if (actor.kind === 'staff') this.assertCanManage(actor.telegramId, b);

      const decision = decideCancellation(b, now, catalog.rules);
      if (!decision.allowed) throw new DomainError('cancel_not_allowed', decision.reason);
      // When the business cancels, a paid deposit is always returned.
      const paid = b.paymentChargeId !== null && b.refundedAt === null;
      const refund = actor.kind === 'staff' ? paid : decision.refundDeposit;

      bookings.updateStatus(b.id, 'cancelled', now, actor.kind === 'staff' ? 'staff' : 'customer');
      jobs.cancelByRef(bookingRef(b.id), now, ['reminder', 'hold_expiry']);
      if (refund && b.paymentChargeId) this.queueRefund(b.id, b.paymentChargeId, now);
      if (b.status === 'confirmed') this.queueWaitlistOffer(b.serviceId, b.startAt, now);
      return { booking: bookings.get(b.id)!, refundQueued: refund, free: decision.free };
    });

    await this.safeNotify('bookingCancelled', () =>
      this.d.notifier.bookingCancelled(result.booking, actor.kind),
    );
    return result;
  }

  async reschedule(input: {
    bookingId: number;
    userId: number;
    newStartAt: number;
    staffChoice?: StaffChoice;
  }): Promise<Booking> {
    const { bookings, jobs, clock, catalog } = this.d;
    let previousStartAt = 0;
    const updated = transaction(this.d.db, () => {
      const now = clock.now();
      const b = bookings.get(input.bookingId);
      if (!b || b.userId !== input.userId) throw new DomainError('not_found');
      const decision = decideReschedule(b, now, catalog.rules);
      if (!decision.allowed) throw new DomainError('reschedule_not_allowed', decision.reason);

      const choice = input.staffChoice ?? b.staffId;
      const date = localDateOf(input.newStartAt, this.tz);
      const slot = this.d.availability
        .slots(b.serviceId, choice, date, { excludeBookingId: b.id })
        .find((s) => s.start === input.newStartAt);
      if (!slot) throw this.unavailable(b.serviceId, choice, input.newStartAt);
      const staffId = slot.staffIds.includes(b.staffId) ? b.staffId : slot.staffIds[0]!;
      const service = catalog.service(b.serviceId);

      try {
        bookings.reschedule(
          b.id,
          {
            staffId,
            startAt: input.newStartAt,
            endAt: input.newStartAt + service.durationMinutes * MINUTE,
            occupiedUntil:
              input.newStartAt + (service.durationMinutes + service.bufferMinutes) * MINUTE,
          },
          now,
        );
      } catch (err) {
        if (isUniqueViolation(err)) throw new DomainError('slot_taken');
        throw err;
      }
      previousStartAt = b.startAt;
      jobs.cancelByRef(bookingRef(b.id), now, ['reminder']);
      const moved = bookings.get(b.id)!;
      this.scheduleReminders(moved, now);
      this.queueWaitlistOffer(b.serviceId, b.startAt, now);
      return moved;
    });

    await this.safeNotify('bookingRescheduled', () =>
      this.d.notifier.bookingRescheduled(updated, previousStartAt),
    );
    return updated;
  }

  // ---------------------------------------------------------------- payments (Telegram Stars)

  /**
   * Answers a pre_checkout_query: the booking must still be held for this user and the
   * amount must match. On success the hold is extended a little so that the expiry job
   * cannot release the slot while Telegram is completing the payment.
   */
  approveCheckout(input: {
    bookingId: number;
    userId: number;
    currency: string;
    totalAmount: number;
  }): Booking {
    const { bookings, jobs, clock } = this.d;
    return transaction(this.d.db, () => {
      const now = clock.now();
      const b = bookings.get(input.bookingId);
      if (!b || b.userId !== input.userId) throw new DomainError('not_found');
      if (
        input.currency !== 'XTR' ||
        input.totalAmount !== b.depositStars ||
        b.paymentChargeId !== null
      ) {
        throw new DomainError('payment_mismatch');
      }
      if (b.status !== 'pending_payment' || b.holdExpiresAt === null || b.holdExpiresAt <= now) {
        throw new DomainError('hold_expired');
      }
      const extended = Math.max(b.holdExpiresAt, now + CHECKOUT_GRACE_MS);
      if (extended !== b.holdExpiresAt) {
        bookings.setHold(b.id, extended, now);
        jobs.enqueue(
          {
            kind: 'hold_expiry',
            payload: { bookingId: b.id },
            runAt: extended,
            ref: bookingRef(b.id),
            dedupeKey: `hold:${b.id}:${extended}`,
          },
          now,
        );
      }
      return bookings.get(b.id)!;
    });
  }

  /**
   * Handles successful_payment. Idempotent per charge id. If the hold was lost in the meantime
   * (very late payment) and the slot is gone, the payment is refunded instead of double booking.
   */
  async confirmPayment(input: {
    bookingId: number;
    userId: number;
    chargeId: string;
    totalAmount: number;
  }): Promise<{ booking: Booking; outcome: PaymentOutcome }> {
    const { bookings, jobs, clock } = this.d;
    const res = transaction(this.d.db, (): { booking: Booking; outcome: PaymentOutcome } => {
      const now = clock.now();
      // Sweep first: a hold that lapsed but was not expired by the job yet must not count as held.
      bookings.expireStaleHolds(now);
      const b = bookings.get(input.bookingId);
      if (!b || b.userId !== input.userId) throw new DomainError('not_found');
      if (b.paymentChargeId === input.chargeId) return { booking: b, outcome: 'already_confirmed' };

      // A second charge for an already paid booking, or an unexpected amount: give it back.
      if (b.paymentChargeId !== null || input.totalAmount !== b.depositStars) {
        this.queueRefund(b.id, input.chargeId, now);
        return { booking: b, outcome: 'refunding' };
      }

      // Still held, or the hold lapsed but nobody took the time meanwhile. A booking the
      // customer cancelled is never revived.
      const stillFree =
        b.status === 'pending_payment' ||
        (b.status === 'expired' &&
          this.d.availability
            .slots(b.serviceId, b.staffId, localDateOf(b.startAt, this.tz), {
              excludeBookingId: b.id,
            })
            .some((s) => s.start === b.startAt));

      if (stillFree) {
        try {
          bookings.recordPayment(b.id, input.chargeId, 'confirmed', now);
          jobs.cancelByRef(bookingRef(b.id), now, ['hold_expiry']);
          const confirmed = bookings.get(b.id)!;
          this.scheduleReminders(confirmed, now);
          return { booking: confirmed, outcome: 'confirmed' };
        } catch (err) {
          if (!isUniqueViolation(err)) throw err;
        }
      }
      // Money arrived but the slot is gone: keep the charge id and refund it.
      bookings.recordPayment(
        b.id,
        input.chargeId,
        b.status === 'pending_payment' ? 'expired' : b.status,
        now,
      );
      this.queueRefund(b.id, input.chargeId, now);
      return { booking: bookings.get(b.id)!, outcome: 'refunding' };
    });

    if (res.outcome === 'confirmed') {
      await this.safeNotify('bookingConfirmed', () =>
        this.d.notifier.bookingConfirmed(res.booking),
      );
    }
    this.d.logger.info({ bookingId: input.bookingId, outcome: res.outcome }, 'payment received');
    return res;
  }

  /** Job handler: releases an unpaid hold. No-op if it was paid, cancelled or extended. */
  async expireHold(bookingId: number): Promise<void> {
    const { bookings, clock } = this.d;
    const expired = transaction(this.d.db, () => {
      const now = clock.now();
      const b = bookings.get(bookingId);
      if (!b || b.status !== 'pending_payment' || (b.holdExpiresAt ?? 0) > now) return null;
      bookings.updateStatus(b.id, 'expired', now);
      return bookings.get(b.id)!;
    });
    if (expired) await this.safeNotify('holdExpired', () => this.d.notifier.holdExpired(expired));
  }

  /**
   * Job handler: refunds one Stars charge. Idempotent (refundedAt + CHARGE_ALREADY_REFUNDED),
   * retried by the job queue on failure. The charge is usually the booking's deposit, but can
   * also be a duplicate payment that was never attached to the booking.
   */
  async processRefund(bookingId: number, chargeId: string): Promise<void> {
    const { bookings, clock } = this.d;
    const b = bookings.get(bookingId);
    if (!b) return;
    const isDeposit = b.paymentChargeId === chargeId;
    if (isDeposit && b.refundedAt !== null) return;
    try {
      await this.d.payments.refundStars(b.userId, chargeId);
    } catch (err) {
      // A previous attempt may have succeeded right before a crash.
      if (!/CHARGE_ALREADY_REFUNDED/i.test((err as Error).message)) throw err;
    }
    if (isDeposit) bookings.markRefunded(b.id, clock.now());
    await this.safeNotify('depositRefunded', () =>
      this.d.notifier.depositRefunded(bookings.get(b.id)!),
    );
  }

  // ---------------------------------------------------------------- staff

  markAttendance(bookingId: number, status: 'completed' | 'no_show', telegramId: number): Booking {
    return transaction(this.d.db, () => {
      const now = this.d.clock.now();
      const b = this.d.bookings.get(bookingId);
      if (!b) throw new DomainError('not_found');
      this.assertCanManage(telegramId, b);
      if (b.status !== 'confirmed' && b.status !== 'completed' && b.status !== 'no_show') {
        throw new DomainError('invalid_input', 'booking is not active');
      }
      if (b.startAt > now) throw new DomainError('invalid_input', 'booking has not started yet');
      this.d.bookings.updateStatus(b.id, status, now);
      return this.d.bookings.get(b.id)!;
    });
  }

  // ---------------------------------------------------------------- internals

  private assertCanManage(telegramId: number, b: Booking): void {
    const role = this.d.catalog.roleOf(telegramId);
    if (role.kind === 'owner') return;
    if (role.kind === 'staff' && role.staffId === b.staffId) return;
    throw new DomainError('forbidden');
  }

  private queueRefund(bookingId: number, chargeId: string, now: number): void {
    this.d.jobs.enqueue(
      {
        kind: 'refund',
        payload: { bookingId, chargeId },
        runAt: now,
        ref: bookingRef(bookingId),
        dedupeKey: `refund:${chargeId}`,
        maxAttempts: 10,
      },
      now,
    );
  }

  private scheduleReminders(b: Booking, now: number): void {
    for (const r of planReminders(b.startAt, now, this.d.catalog.rules.remindersMinutesBefore)) {
      this.d.jobs.enqueue(
        {
          kind: 'reminder',
          payload: { bookingId: b.id, minutesBefore: r.minutesBefore, startAt: b.startAt },
          runAt: r.runAt,
          ref: bookingRef(b.id),
          dedupeKey: `reminder:${b.id}:${b.startAt}:${r.minutesBefore}`,
        },
        now,
      );
    }
  }

  private queueWaitlistOffer(serviceId: string, startAt: number, now: number): void {
    this.d.jobs.enqueue(
      {
        kind: 'waitlist_offer',
        payload: { serviceId, date: localDateOf(startAt, this.tz) },
        runAt: now,
      },
      now,
    );
  }

  /** Distinguishes "someone just took it" from "this time was never bookable". */
  private unavailable(serviceId: string, choice: StaffChoice, startAt: number): DomainError {
    const date = localDateOf(startAt, this.tz);
    const withoutBookings = this.d.availability
      .slots(serviceId, choice, date, { ignoreBookings: true })
      .some((s) => s.start === startAt);
    return new DomainError(withoutBookings ? 'slot_taken' : 'slot_unavailable');
  }

  private async safeNotify(what: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.d.logger.warn({ err, what }, 'notification failed');
    }
  }
}
