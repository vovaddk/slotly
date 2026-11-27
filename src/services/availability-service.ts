import type { BookingRepository } from '../db/repositories/bookings.ts';
import type { TimeOffRepository } from '../db/repositories/time-off.ts';
import type { Slot, StaffAvailabilityInput } from '../domain/availability.ts';
import { computeSlots, isWithinHorizon } from '../domain/availability.ts';
import type { Catalog } from '../domain/catalog.ts';
import { addDays, dateRange, localDateOf, localDayBounds } from '../domain/time.ts';
import type { Interval, LocalDate, Staff, StaffChoice } from '../domain/types.ts';
import type { Clock } from '../lib/clock.ts';

export interface SlotQueryOptions {
  /** Ignore this booking's own time (rescheduling). */
  excludeBookingId?: number;
  /** Only schedule + time off + rules; used to tell "taken" from "never available". */
  ignoreBookings?: boolean;
}

/** Loads the data the pure engine needs and runs it. */
export class AvailabilityService {
  private readonly catalog: Catalog;
  private readonly bookings: BookingRepository;
  private readonly timeOff: TimeOffRepository;
  private readonly clock: Clock;

  constructor(deps: {
    catalog: Catalog;
    bookings: BookingRepository;
    timeOff: TimeOffRepository;
    clock: Clock;
  }) {
    this.catalog = deps.catalog;
    this.bookings = deps.bookings;
    this.timeOff = deps.timeOff;
    this.clock = deps.clock;
  }

  today(): LocalDate {
    return localDateOf(this.clock.now(), this.catalog.timezone);
  }

  lastBookableDate(): LocalDate {
    return addDays(this.today(), this.catalog.rules.horizonDays);
  }

  slots(
    serviceId: string,
    choice: StaffChoice,
    date: LocalDate,
    opts: SlotQueryOptions = {},
  ): Slot[] {
    const service = this.catalog.service(serviceId);
    const staff = this.catalog.candidates(serviceId, choice);
    const now = this.clock.now();
    const range = this.paddedRange(date, date);
    const inputs = this.inputs(staff, range, now, opts);
    return computeSlots({
      date,
      timezone: this.catalog.timezone,
      now,
      service,
      rules: this.catalog.rules,
      staff: inputs,
    });
  }

  /** Dates in [from, to] that have at least one slot. */
  availableDays(
    serviceId: string,
    choice: StaffChoice,
    from: LocalDate,
    to: LocalDate,
  ): LocalDate[] {
    const service = this.catalog.service(serviceId);
    const staff = this.catalog.candidates(serviceId, choice);
    const now = this.clock.now();
    const tz = this.catalog.timezone;
    const dates = dateRange(from, to).filter((d) =>
      isWithinHorizon(d, now, tz, this.catalog.rules.horizonDays),
    );
    if (dates.length === 0) return [];
    // One query for the whole range instead of one per day.
    const inputs = this.inputs(staff, this.paddedRange(dates[0]!, dates.at(-1)!), now, {});
    return dates.filter(
      (date) =>
        computeSlots({ date, timezone: tz, now, service, rules: this.catalog.rules, staff: inputs })
          .length > 0,
    );
  }

  private paddedRange(from: LocalDate, to: LocalDate): Interval {
    const tz = this.catalog.timezone;
    return {
      start: localDayBounds(addDays(from, -1), tz).start,
      end: localDayBounds(addDays(to, 1), tz).end,
    };
  }

  private inputs(
    staff: Staff[],
    range: Interval,
    now: number,
    opts: SlotQueryOptions,
  ): StaffAvailabilityInput[] {
    const ids = staff.map((s) => s.id);
    const bookings = opts.ignoreBookings
      ? []
      : this.bookings.listBlocking(ids, range, now, opts.excludeBookingId);
    const timeOff = this.timeOff.listOverlapping(ids, range);
    return staff.map((s) => ({
      staffId: s.id,
      schedule: s.schedule,
      blocked: [
        ...bookings
          .filter((b) => b.staffId === s.id)
          .map((b) => ({ start: b.startAt, end: b.occupiedUntil })),
        ...timeOff
          .filter((t) => t.staffId === s.id)
          .map((t) => ({ start: t.startAt, end: t.endAt })),
      ],
    }));
  }
}
