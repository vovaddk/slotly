import { DateTime } from 'luxon';
import type { Interval, LocalDate, Weekday } from './types.ts';
import { WEEKDAYS } from './types.ts';

const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

export function isLocalDate(value: string): value is LocalDate {
  return LOCAL_DATE_RE.test(value) && DateTime.fromISO(value).isValid;
}

function startOfLocalDay(date: LocalDate, zone: string): DateTime {
  const dt = DateTime.fromISO(date, { zone });
  if (!dt.isValid) throw new RangeError(`Invalid local date: ${date}`);
  return dt.startOf('day');
}

/** Converts a wall-clock time on a local date to an instant, honoring DST for that date. */
export function localTimeToInstant(date: LocalDate, minuteOfDay: number, zone: string): number {
  const day = startOfLocalDay(date, zone);
  if (minuteOfDay >= 1440) {
    // 24:00 = start of the next calendar day (calendar math, not +24h).
    return day.plus({ days: 1 }).toMillis();
  }
  // `set` is wall-clock math. `plus({ minutes })` would be elapsed-time math and drift on DST days.
  // A wall time inside a spring-forward gap is moved forward by Luxon (e.g. 03:30 -> 04:30).
  return day.set({ hour: Math.floor(minuteOfDay / 60), minute: minuteOfDay % 60 }).toMillis();
}

/** [local midnight, next local midnight) — 23h or 25h long on DST transition days. */
export function localDayBounds(date: LocalDate, zone: string): Interval {
  const day = startOfLocalDay(date, zone);
  return { start: day.toMillis(), end: day.plus({ days: 1 }).toMillis() };
}

export function localDateOf(instant: number, zone: string): LocalDate {
  return DateTime.fromMillis(instant, { zone }).toISODate()!;
}

export function weekdayOf(date: LocalDate): Weekday {
  const weekday = DateTime.fromISO(date).weekday; // 1 = Monday
  return WEEKDAYS[weekday - 1]!;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return DateTime.fromISO(date).plus({ days }).toISODate()!;
}

/** Inclusive list of dates. */
export function dateRange(from: LocalDate, to: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function formatTime(instant: number, zone: string): string {
  return DateTime.fromMillis(instant, { zone }).toFormat('HH:mm');
}

export function formatDate(instant: number, zone: string, locale: string): string {
  return DateTime.fromMillis(instant, { zone }).setLocale(locale).toFormat('ccc, d LLL');
}

export function formatLocalDate(date: LocalDate, locale: string): string {
  return DateTime.fromISO(date).setLocale(locale).toFormat('cccc, d LLLL');
}

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Parses `HH:mm` (00:00 – 24:00) to minutes since midnight. */
export function parseClock(value: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  if (!m) throw new RangeError(`Invalid time "${value}", expected HH:mm`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0))
    throw new RangeError(`Invalid time "${value}"`);
  return h * 60 + min;
}

/** `yyyy-MM` month key → first and last local date. */
export function monthBounds(month: string): { first: LocalDate; last: LocalDate } {
  const dt = DateTime.fromFormat(month, 'yyyy-MM');
  if (!dt.isValid) throw new RangeError(`Invalid month: ${month}`);
  return { first: dt.startOf('month').toISODate(), last: dt.endOf('month').toISODate() };
}

export function addMonths(month: string, delta: number): string {
  return DateTime.fromFormat(month, 'yyyy-MM').plus({ months: delta }).toFormat('yyyy-MM');
}
