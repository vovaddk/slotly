import type { BookingRepository } from '../db/repositories/bookings.ts';
import type { NotificationLog } from '../db/repositories/jobs.ts';
import type { Clock } from '../lib/clock.ts';
import type { Notifier } from './ports.ts';

export type ReminderResult =
  'sent' | 'skipped_inactive' | 'skipped_stale' | 'skipped_superseded' | 'skipped_duplicate';

/**
 * Sends one reminder. Never sends twice: a NotificationLog row is written *before* the message
 * goes out. If sending throws, the row is removed so the job queue can retry. If the process
 * dies mid-send the row stays, so in the worst case a reminder is lost, never duplicated.
 */
export async function sendReminder(
  deps: {
    bookings: BookingRepository;
    log: NotificationLog;
    notifier: Notifier;
    clock: Clock;
    /** All configured offsets; used to drop an overdue reminder when a closer one is due too. */
    remindersMinutesBefore: number[];
  },
  job: { bookingId: number; minutesBefore: number; startAt: number },
): Promise<ReminderResult> {
  const now = deps.clock.now();
  const booking = deps.bookings.get(job.bookingId);
  if (!booking || booking.status !== 'confirmed') return 'skipped_inactive';
  // Rescheduled since the job was planned, or already started (e.g. after long downtime).
  if (booking.startAt !== job.startAt || booking.startAt <= now) return 'skipped_stale';
  // After downtime the 24h reminder may run when the 2h one is due as well: send only the latter.
  const closerDue = deps.remindersMinutesBefore.some(
    (m) => m < job.minutesBefore && booking.startAt - m * 60_000 <= now,
  );
  if (closerDue) return 'skipped_superseded';

  const key = `reminder:${booking.id}:${booking.startAt}:${job.minutesBefore}`;
  if (!deps.log.tryRecord(key, now)) return 'skipped_duplicate';
  try {
    await deps.notifier.reminder(booking, job.minutesBefore);
  } catch (err) {
    deps.log.forget(key);
    throw err;
  }
  return 'sent';
}
