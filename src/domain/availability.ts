/**
 * Availability engine: turns schedules + existing commitments into bookable start times.
 *
 * Pure and deterministic: every input (including "now") is passed in, nothing is read from
 * the environment. All arithmetic on instants is done in UTC milliseconds; the business time
 * zone is only used to turn local wall-clock schedule times into instants for a given date,
 * which is what makes DST days come out right.
 */
import { addDays, localDateOf, localTimeToInstant, MINUTE, overlaps, weekdayOf } from './time.ts';
import type {
  BookingRules,
  Interval,
  LocalDate,
  MinuteRange,
  Service,
  WeeklySchedule,
} from './types.ts';

export interface StaffAvailabilityInput {
  staffId: string;
  schedule: WeeklySchedule;
  /** Already-occupied time: active bookings (incl. their buffer) and time off. */
  blocked: Interval[];
}

export interface AvailabilityQuery {
  date: LocalDate;
  timezone: string;
  now: number;
  service: Pick<Service, 'durationMinutes' | 'bufferMinutes'>;
  rules: Pick<BookingRules, 'slotStepMinutes' | 'minLeadMinutes' | 'horizonDays'>;
  /** One entry for a specific staff member, several for "any staff". */
  staff: StaffAvailabilityInput[];
}

export interface Slot {
  start: number;
  /** End of the service itself (buffer excluded). */
  end: number;
  /** Staff members free for this start, in input order. */
  staffIds: string[];
}

/** Subtracts breaks from working hours. Breaks outside the hours are ignored. */
export function subtractBreaks(hours: MinuteRange, breaks: MinuteRange[]): MinuteRange[] {
  let ranges: MinuteRange[] = [hours];
  for (const br of [...breaks].sort((a, b) => a.start - b.start)) {
    const next: MinuteRange[] = [];
    for (const r of ranges) {
      if (br.end <= r.start || br.start >= r.end) {
        next.push(r);
        continue;
      }
      if (br.start > r.start) next.push({ start: r.start, end: br.start });
      if (br.end < r.end) next.push({ start: br.end, end: r.end });
    }
    ranges = next;
  }
  return ranges;
}

/** Working windows of one staff member on a local date, as UTC instants. */
export function workWindows(date: LocalDate, schedule: WeeklySchedule, zone: string): Interval[] {
  const day = schedule[weekdayOf(date)];
  if (!day) return [];
  return subtractBreaks(day.hours, day.breaks)
    .map((r) => ({
      start: localTimeToInstant(date, r.start, zone),
      end: localTimeToInstant(date, r.end, zone),
    }))
    .filter((w) => w.end > w.start);
}

export function isWithinHorizon(
  date: LocalDate,
  now: number,
  zone: string,
  horizonDays: number,
): boolean {
  const today = localDateOf(now, zone);
  return date >= today && date <= addDays(today, horizonDays);
}

/**
 * Computes bookable slots.
 *
 * A start time `s` is offered for a staff member when:
 * 1. `[s, s + duration)` lies inside one working window (hours minus breaks);
 * 2. `s` is on the step grid counted from the start of that window;
 * 3. `s >= now + minLead` and the date is inside the booking horizon;
 * 4. `[s, s + duration + buffer)` does not overlap anything in `blocked`.
 *    The buffer may run past closing time or into a break (cleanup can happen then),
 *    but it may not collide with another client or with time off.
 */
export function computeSlots(q: AvailabilityQuery): Slot[] {
  if (!isWithinHorizon(q.date, q.now, q.timezone, q.rules.horizonDays)) return [];

  const durationMs = q.service.durationMinutes * MINUTE;
  const occupiedMs = durationMs + q.service.bufferMinutes * MINUTE;
  const stepMs = q.rules.slotStepMinutes * MINUTE;
  const earliest = q.now + q.rules.minLeadMinutes * MINUTE;

  const byStart = new Map<number, string[]>();

  for (const staff of q.staff) {
    for (const window of workWindows(q.date, staff.schedule, q.timezone)) {
      // Stepping in real (UTC) time keeps slots correct on 23h/25h days: on a fall-back day
      // the repeated wall-clock hour yields two distinct instants, on spring-forward the
      // skipped hour simply does not exist.
      for (let start = window.start; start + durationMs <= window.end; start += stepMs) {
        if (start < earliest) continue;
        const occupied = { start, end: start + occupiedMs };
        if (staff.blocked.some((b) => overlaps(occupied, b))) continue;
        const ids = byStart.get(start);
        if (ids) ids.push(staff.staffId);
        else byStart.set(start, [staff.staffId]);
      }
    }
  }

  return [...byStart.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, staffIds]) => ({ start, end: start + durationMs, staffIds }));
}

/**
 * Chooses a staff member for an "any staff" booking: the least loaded one that day,
 * ties broken by configuration order (the order of `candidates`).
 */
export function pickStaff(candidates: string[], loadByStaff: ReadonlyMap<string, number>): string {
  if (candidates.length === 0) throw new RangeError('pickStaff: no candidates');
  let best = candidates[0]!;
  for (const id of candidates) {
    if ((loadByStaff.get(id) ?? 0) < (loadByStaff.get(best) ?? 0)) best = id;
  }
  return best;
}
