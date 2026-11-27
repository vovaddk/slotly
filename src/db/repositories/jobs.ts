import type { Db } from '../database.ts';
import { transaction } from '../database.ts';

/** Job kinds and their payloads. Adding a kind here forces a handler to be registered. */
export interface JobPayloads {
  reminder: { bookingId: number; minutesBefore: number; startAt: number };
  hold_expiry: { bookingId: number };
  refund: { bookingId: number; chargeId: string };
  waitlist_offer: { serviceId: string; date: string };
}
export type JobKind = keyof JobPayloads;

export interface Job<K extends JobKind = JobKind> {
  id: number;
  kind: K;
  payload: JobPayloads[K];
  ref: string | null;
  scheduledAt: number;
  attempts: number;
  maxAttempts: number;
}

interface JobRow {
  id: number;
  kind: JobKind;
  payload: string;
  ref: string | null;
  scheduled_at: number;
  attempts: number;
  max_attempts: number;
}

export interface EnqueueOptions<K extends JobKind> {
  kind: K;
  payload: JobPayloads[K];
  runAt: number;
  /** Groups jobs belonging to one entity (e.g. `booking:12`) so they can be cancelled together. */
  ref?: string;
  /** Enqueueing the same key twice is a no-op: scheduling is idempotent. */
  dedupeKey?: string;
  maxAttempts?: number;
}

export const bookingRef = (bookingId: number) => `booking:${bookingId}`;

export class JobQueue {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Returns true when a job was created or revived (false = deduplicated). */
  enqueue<K extends JobKind>(opts: EnqueueOptions<K>, now: number): boolean {
    const res = this.db
      .prepare(
        `INSERT INTO jobs (kind, payload, ref, dedupe_key, scheduled_at, max_attempts, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (dedupe_key) DO UPDATE SET
           -- A cancelled job with the same key (booking moved away and back) is revived;
           -- a pending or finished one is left alone, which keeps scheduling idempotent.
           cancelled_at = NULL, scheduled_at = excluded.scheduled_at, payload = excluded.payload,
           attempts = 0, locked_until = NULL, last_error = NULL
         WHERE jobs.cancelled_at IS NOT NULL`,
      )
      .run(
        opts.kind,
        JSON.stringify(opts.payload),
        opts.ref ?? null,
        opts.dedupeKey ?? null,
        opts.runAt,
        opts.maxAttempts ?? 5,
        now,
      );
    return Number(res.changes) === 1;
  }

  /** Cancels pending jobs of an entity, optionally only some kinds. */
  cancelByRef(ref: string, now: number, kinds?: JobKind[]): number {
    const kindFilter = kinds?.length ? `AND kind IN (${kinds.map(() => '?').join(', ')})` : '';
    const res = this.db
      .prepare(
        `UPDATE jobs SET cancelled_at = ?
         WHERE ref = ? AND done_at IS NULL AND cancelled_at IS NULL AND failed_at IS NULL ${kindFilter}`,
      )
      .run(now, ref, ...(kinds ?? []));
    return Number(res.changes);
  }

  /**
   * Atomically claims up to `limit` due jobs by leasing them until `now + leaseMs`.
   * A job whose worker crashed becomes claimable again once its lease expires,
   * which is what makes the queue survive restarts.
   */
  claimDue(now: number, limit: number, leaseMs: number): Job[] {
    return transaction(this.db, () => {
      const rows = this.db
        .prepare(
          `SELECT id, kind, payload, ref, scheduled_at, attempts, max_attempts FROM jobs
           WHERE done_at IS NULL AND cancelled_at IS NULL AND failed_at IS NULL
             AND scheduled_at <= :now
             AND (locked_until IS NULL OR locked_until <= :now)
           ORDER BY scheduled_at, id
           LIMIT :limit`,
        )
        .all({ now, limit })
        .map((r) => r as unknown as JobRow);
      const lease = this.db.prepare(
        'UPDATE jobs SET locked_until = ?, attempts = attempts + 1 WHERE id = ?',
      );
      for (const r of rows) lease.run(now + leaseMs, r.id);
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        payload: JSON.parse(r.payload) as JobPayloads[JobKind],
        ref: r.ref,
        scheduledAt: r.scheduled_at,
        attempts: r.attempts + 1,
        maxAttempts: r.max_attempts,
      }));
    });
  }

  complete(id: number, now: number): void {
    this.db.prepare('UPDATE jobs SET done_at = ?, locked_until = NULL WHERE id = ?').run(now, id);
  }

  /** Records a failure; retries at `retryAt` or gives up after `max_attempts`. */
  fail(job: Job, error: string, now: number, retryAt: number): 'retry' | 'dead' {
    if (job.attempts >= job.maxAttempts) {
      this.db
        .prepare('UPDATE jobs SET failed_at = ?, last_error = ?, locked_until = NULL WHERE id = ?')
        .run(now, error, job.id);
      return 'dead';
    }
    this.db
      .prepare('UPDATE jobs SET locked_until = ?, last_error = ? WHERE id = ?')
      .run(retryAt, error, job.id);
    return 'retry';
  }

  /** For tests and diagnostics. */
  list(ref?: string): {
    id: number;
    kind: JobKind;
    scheduledAt: number;
    status: 'pending' | 'done' | 'cancelled' | 'failed';
    payload: unknown;
    attempts: number;
  }[] {
    const rows = this.db
      .prepare(`SELECT * FROM jobs ${ref ? 'WHERE ref = ?' : ''} ORDER BY scheduled_at, id`)
      .all(...(ref ? [ref] : []));
    return rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind as JobKind,
      scheduledAt: Number(r.scheduled_at),
      status: r.done_at
        ? 'done'
        : r.cancelled_at
          ? 'cancelled'
          : r.failed_at
            ? 'failed'
            : 'pending',
      payload: JSON.parse(String(r.payload)) as unknown,
      attempts: Number(r.attempts),
    }));
  }
}

/** Write-before-send guard for notifications that must never be delivered twice. */
export class NotificationLog {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Returns false if the key was already recorded (someone already sent it). */
  tryRecord(key: string, now: number): boolean {
    const res = this.db
      .prepare('INSERT INTO sent_notifications (key, sent_at) VALUES (?, ?) ON CONFLICT DO NOTHING')
      .run(key, now);
    return Number(res.changes) === 1;
  }

  /** Undo a record when sending definitely failed, so a retry can send it. */
  forget(key: string): void {
    this.db.prepare('DELETE FROM sent_notifications WHERE key = ?').run(key);
  }
}
