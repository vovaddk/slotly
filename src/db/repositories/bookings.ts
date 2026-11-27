import type { SQLInputValue } from 'node:sqlite';
import type { Booking, BookingStatus, Interval } from '../../domain/types.ts';
import type { Db } from '../database.ts';

interface BookingRow {
  id: number;
  user_id: number;
  service_id: string;
  staff_id: string;
  start_at: number;
  end_at: number;
  occupied_until: number;
  status: BookingStatus;
  price_uah: number;
  deposit_stars: number;
  hold_expires_at: number | null;
  telegram_payment_charge_id: string | null;
  refunded_at: number | null;
  cancelled_at: number | null;
  created_at: number;
  updated_at: number;
}

function toBooking(r: BookingRow): Booking {
  return {
    id: r.id,
    userId: r.user_id,
    serviceId: r.service_id,
    staffId: r.staff_id,
    startAt: r.start_at,
    endAt: r.end_at,
    occupiedUntil: r.occupied_until,
    status: r.status,
    priceUah: r.price_uah,
    depositStars: r.deposit_stars,
    holdExpiresAt: r.hold_expires_at,
    paymentChargeId: r.telegram_payment_charge_id,
    refundedAt: r.refunded_at,
    cancelledAt: r.cancelled_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface NewBooking {
  userId: number;
  serviceId: string;
  staffId: string;
  startAt: number;
  endAt: number;
  occupiedUntil: number;
  status: Extract<BookingStatus, 'pending_payment' | 'confirmed'>;
  priceUah: number;
  depositStars: number;
  holdExpiresAt: number | null;
  now: number;
}

/** SQL predicate for bookings that currently block a staff member's time. */
const BLOCKING = `(status = 'confirmed' OR (status = 'pending_payment' AND hold_expires_at > :now))`;

export class BookingRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  insert(b: NewBooking): Booking {
    const res = this.db
      .prepare(
        `INSERT INTO bookings (user_id, service_id, staff_id, start_at, end_at, occupied_until, status,
           price_uah, deposit_stars, hold_expires_at, created_at, updated_at)
         VALUES (:userId, :serviceId, :staffId, :startAt, :endAt, :occupiedUntil, :status,
           :priceUah, :depositStars, :holdExpiresAt, :now, :now)`,
      )
      .run({ ...b });
    return this.get(Number(res.lastInsertRowid))!;
  }

  get(id: number): Booking | undefined {
    const row = this.db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    return row ? toBooking(row as unknown as BookingRow) : undefined;
  }

  /** Blocking bookings of the given staff overlapping [from, to). */
  listBlocking(staffIds: string[], range: Interval, now: number, excludeId?: number): Booking[] {
    if (staffIds.length === 0) return [];
    const params: Record<string, SQLInputValue> = {
      from: range.start,
      to: range.end,
      now,
      exclude: excludeId ?? -1,
    };
    const placeholders = staffIds.map((id, i) => {
      params[`s${i}`] = id;
      return `:s${i}`;
    });
    return this.db
      .prepare(
        `SELECT * FROM bookings
         WHERE staff_id IN (${placeholders.join(', ')})
           AND ${BLOCKING}
           AND start_at < :to AND occupied_until > :from
           AND id <> :exclude
         ORDER BY start_at`,
      )
      .all(params)
      .map((r) => toBooking(r as unknown as BookingRow));
  }

  /** Bookings of any status starting in [from, to), optionally for some staff. */
  listByStartRange(range: Interval, staffIds?: string[]): Booking[] {
    const rows = this.db
      .prepare('SELECT * FROM bookings WHERE start_at >= ? AND start_at < ? ORDER BY start_at')
      .all(range.start, range.end)
      .map((r) => toBooking(r as unknown as BookingRow));
    return staffIds ? rows.filter((b) => staffIds.includes(b.staffId)) : rows;
  }

  listUpcomingForUser(userId: number, now: number): Booking[] {
    return this.db
      .prepare(
        `SELECT * FROM bookings
         WHERE user_id = :userId AND end_at > :now
           AND (status = 'confirmed' OR (status = 'pending_payment' AND hold_expires_at > :now))
         ORDER BY start_at`,
      )
      .all({ userId, now })
      .map((r) => toBooking(r as unknown as BookingRow));
  }

  countActiveHolds(userId: number, now: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM bookings
         WHERE user_id = ? AND status = 'pending_payment' AND hold_expires_at > ?`,
      )
      .get(userId, now);
    return Number(row?.n ?? 0);
  }

  /** Marks unpaid holds that ran out as expired, so their slots (and unique index entries) free up. */
  expireStaleHolds(now: number): number {
    const res = this.db
      .prepare(
        `UPDATE bookings SET status = 'expired', updated_at = :now
         WHERE status = 'pending_payment' AND hold_expires_at <= :now`,
      )
      .run({ now });
    return Number(res.changes);
  }

  updateStatus(id: number, status: BookingStatus, now: number, cancelReason?: string): void {
    this.db
      .prepare(
        `UPDATE bookings SET status = :status, updated_at = :now,
           cancelled_at = CASE WHEN :status = 'cancelled' THEN :now ELSE cancelled_at END,
           cancel_reason = COALESCE(:reason, cancel_reason)
         WHERE id = :id`,
      )
      .run({ id, status, now, reason: cancelReason ?? null });
  }

  reschedule(
    id: number,
    times: { staffId: string; startAt: number; endAt: number; occupiedUntil: number },
    now: number,
  ): void {
    this.db
      .prepare(
        `UPDATE bookings SET staff_id = :staffId, start_at = :startAt, end_at = :endAt,
           occupied_until = :occupiedUntil, updated_at = :now
         WHERE id = :id`,
      )
      .run({ id, ...times, now });
  }

  setHold(id: number, holdExpiresAt: number, now: number): void {
    this.db
      .prepare('UPDATE bookings SET hold_expires_at = ?, updated_at = ? WHERE id = ?')
      .run(holdExpiresAt, now, id);
  }

  recordPayment(id: number, chargeId: string, status: BookingStatus, now: number): void {
    this.db
      .prepare(
        `UPDATE bookings SET telegram_payment_charge_id = ?, status = ?, hold_expires_at = NULL,
           updated_at = ? WHERE id = ?`,
      )
      .run(chargeId, status, now, id);
  }

  markRefunded(id: number, now: number): void {
    this.db
      .prepare('UPDATE bookings SET refunded_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id);
  }

  /** Number of blocking bookings per staff member in a range (used to balance "any staff"). */
  loadByStaff(staffIds: string[], range: Interval, now: number): Map<string, number> {
    const load = new Map<string, number>();
    for (const b of this.listBlocking(staffIds, range, now)) {
      load.set(b.staffId, (load.get(b.staffId) ?? 0) + 1);
    }
    return load;
  }
}
