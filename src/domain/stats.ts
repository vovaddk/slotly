import { DateTime } from 'luxon';
import type { Booking, Interval } from './types.ts';

export interface BusinessStats {
  period: Interval;
  /** Bookings that happened or will happen in the period (confirmed, completed, no-show). */
  bookings: number;
  cancelled: number;
  /** Sum of prices of non-cancelled bookings in the period. An estimate: actual payment happens on site. */
  revenueUah: number;
  /** no_show / (completed + no_show) for bookings already marked; null when nothing was marked yet. */
  noShowRate: number | null;
  /** Top start hours (local) by number of bookings, most popular first. */
  busiestHours: { hour: number; count: number }[];
}

/** Monday 00:00 – next Monday 00:00 in the business time zone. */
export function currentWeek(now: number, zone: string): Interval {
  const start = DateTime.fromMillis(now, { zone }).startOf('week');
  return { start: start.toMillis(), end: start.plus({ weeks: 1 }).toMillis() };
}

export function computeStats(
  bookings: Pick<Booking, 'startAt' | 'status' | 'priceUah'>[],
  period: Interval,
  zone: string,
  topHours = 3,
): BusinessStats {
  const inPeriod = bookings.filter((b) => b.startAt >= period.start && b.startAt < period.end);
  const happening = inPeriod.filter(
    (b) => b.status === 'confirmed' || b.status === 'completed' || b.status === 'no_show',
  );
  const completed = inPeriod.filter((b) => b.status === 'completed').length;
  const noShows = inPeriod.filter((b) => b.status === 'no_show').length;

  const hours = new Map<number, number>();
  for (const b of happening) {
    const hour = DateTime.fromMillis(b.startAt, { zone }).hour;
    hours.set(hour, (hours.get(hour) ?? 0) + 1);
  }

  return {
    period,
    bookings: happening.length,
    cancelled: inPeriod.filter((b) => b.status === 'cancelled').length,
    revenueUah: happening
      .filter((b) => b.status !== 'no_show')
      .reduce((sum, b) => sum + b.priceUah, 0),
    noShowRate: completed + noShows === 0 ? null : noShows / (completed + noShows),
    busiestHours: [...hours.entries()]
      .map(([hour, count]) => ({ hour, count }))
      .sort((a, b) => b.count - a.count || a.hour - b.hour)
      .slice(0, topHours),
  };
}
