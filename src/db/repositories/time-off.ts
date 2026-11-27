import type { Interval } from '../../domain/types.ts';
import type { Db } from '../database.ts';

export interface TimeOff {
  id: number;
  staffId: string;
  startAt: number;
  endAt: number;
  reason: string | null;
}

interface TimeOffRow {
  id: number;
  staff_id: string;
  start_at: number;
  end_at: number;
  reason: string | null;
}

export class TimeOffRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  insert(t: {
    staffId: string;
    startAt: number;
    endAt: number;
    reason?: string | null;
    createdBy?: number | null;
    now: number;
  }): TimeOff {
    const res = this.db
      .prepare(
        `INSERT INTO time_off (staff_id, start_at, end_at, reason, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(t.staffId, t.startAt, t.endAt, t.reason ?? null, t.createdBy ?? null, t.now);
    return {
      id: Number(res.lastInsertRowid),
      staffId: t.staffId,
      startAt: t.startAt,
      endAt: t.endAt,
      reason: t.reason ?? null,
    };
  }

  listOverlapping(staffIds: string[], range: Interval): TimeOff[] {
    if (staffIds.length === 0) return [];
    return this.db
      .prepare(`SELECT * FROM time_off WHERE start_at < ? AND end_at > ? ORDER BY start_at`)
      .all(range.end, range.start)
      .map((r) => r as unknown as TimeOffRow)
      .filter((r) => staffIds.includes(r.staff_id))
      .map((r) => ({
        id: r.id,
        staffId: r.staff_id,
        startAt: r.start_at,
        endAt: r.end_at,
        reason: r.reason,
      }));
  }
}
