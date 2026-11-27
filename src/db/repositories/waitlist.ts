import type { LocalDate } from '../../domain/types.ts';
import type { Db } from '../database.ts';
import { isUniqueViolation } from '../database.ts';

export interface WaitlistEntry {
  id: number;
  userId: number;
  serviceId: string;
  /** null = any staff member. */
  staffId: string | null;
  date: LocalDate;
  status: 'waiting' | 'notified' | 'expired';
  createdAt: number;
}

interface WaitlistRow {
  id: number;
  user_id: number;
  service_id: string;
  staff_id: string | null;
  date: string;
  status: WaitlistEntry['status'];
  created_at: number;
}

const toEntry = (r: WaitlistRow): WaitlistEntry => ({
  id: r.id,
  userId: r.user_id,
  serviceId: r.service_id,
  staffId: r.staff_id,
  date: r.date,
  status: r.status,
  createdAt: r.created_at,
});

export class WaitlistRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Adds an entry; returns the existing one if the user already waits for that service and day. */
  join(e: {
    userId: number;
    serviceId: string;
    staffId: string | null;
    date: LocalDate;
    now: number;
  }): { entry: WaitlistEntry; created: boolean } {
    try {
      const res = this.db
        .prepare(
          `INSERT INTO waitlist (user_id, service_id, staff_id, date, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(e.userId, e.serviceId, e.staffId, e.date, e.now);
      return { entry: this.get(Number(res.lastInsertRowid))!, created: true };
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const row = this.db
        .prepare(
          `SELECT * FROM waitlist WHERE user_id = ? AND service_id = ? AND date = ? AND status = 'waiting'`,
        )
        .get(e.userId, e.serviceId, e.date);
      return { entry: toEntry(row as unknown as WaitlistRow), created: false };
    }
  }

  get(id: number): WaitlistEntry | undefined {
    const row = this.db.prepare('SELECT * FROM waitlist WHERE id = ?').get(id);
    return row ? toEntry(row as unknown as WaitlistRow) : undefined;
  }

  /** Waiting entries for a service and day, first come first served. */
  listWaiting(serviceId: string, date: LocalDate): WaitlistEntry[] {
    return this.db
      .prepare(
        `SELECT * FROM waitlist WHERE service_id = ? AND date = ? AND status = 'waiting'
         ORDER BY created_at, id`,
      )
      .all(serviceId, date)
      .map((r) => toEntry(r as unknown as WaitlistRow));
  }

  markNotified(id: number, now: number): void {
    this.db
      .prepare(`UPDATE waitlist SET status = 'notified', notified_at = ? WHERE id = ?`)
      .run(now, id);
  }

  expireBefore(date: LocalDate): number {
    const res = this.db
      .prepare(`UPDATE waitlist SET status = 'expired' WHERE status = 'waiting' AND date < ?`)
      .run(date);
    return Number(res.changes);
  }
}
