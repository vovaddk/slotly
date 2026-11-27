import type { BookingRepository } from '../db/repositories/bookings.ts';
import type { TimeOff, TimeOffRepository } from '../db/repositories/time-off.ts';
import type { User, UserRepository } from '../db/repositories/users.ts';
import type { Catalog } from '../domain/catalog.ts';
import { DomainError } from '../domain/errors.ts';
import type { BusinessStats } from '../domain/stats.ts';
import { computeStats, currentWeek } from '../domain/stats.ts';
import { localDayBounds } from '../domain/time.ts';
import type { Booking, LocalDate, Role, Staff } from '../domain/types.ts';
import type { Clock } from '../lib/clock.ts';

export interface AgendaEntry {
  booking: Booking;
  customer: User | undefined;
}

export interface StaffAgenda {
  staff: Staff;
  entries: AgendaEntry[];
}

/** Staff/owner use cases. Every method takes the caller's role and enforces it. */
export class AdminService {
  private readonly catalog: Catalog;
  private readonly bookings: BookingRepository;
  private readonly timeOff: TimeOffRepository;
  private readonly users: UserRepository;
  private readonly clock: Clock;

  constructor(deps: {
    catalog: Catalog;
    bookings: BookingRepository;
    timeOff: TimeOffRepository;
    users: UserRepository;
    clock: Clock;
  }) {
    this.catalog = deps.catalog;
    this.bookings = deps.bookings;
    this.timeOff = deps.timeOff;
    this.users = deps.users;
    this.clock = deps.clock;
  }

  /** Staff the caller may manage: everyone for owners, themselves for staff. */
  manageableStaff(role: Role): Staff[] {
    if (role.kind === 'owner') return this.catalog.listStaff();
    if (role.kind === 'staff') return [this.catalog.staffMember(role.staffId)];
    throw new DomainError('forbidden');
  }

  agenda(role: Role, date: LocalDate): StaffAgenda[] {
    const staff = this.manageableStaff(role);
    const day = localDayBounds(date, this.catalog.timezone);
    const bookings = this.bookings
      .listByStartRange(
        day,
        staff.map((s) => s.id),
      )
      .filter(
        (b) => b.status === 'confirmed' || b.status === 'completed' || b.status === 'no_show',
      );
    return staff.map((s) => ({
      staff: s,
      entries: bookings
        .filter((b) => b.staffId === s.id)
        .map((b) => ({ booking: b, customer: this.users.get(b.userId) })),
    }));
  }

  /** Adds time off. Returns active bookings that overlap it so staff can contact those clients. */
  blockTime(
    role: Role,
    input: { staffId: string; startAt: number; endAt: number; reason?: string; createdBy: number },
  ): { timeOff: TimeOff; conflicts: Booking[] } {
    if (!this.manageableStaff(role).some((s) => s.id === input.staffId)) {
      throw new DomainError('forbidden');
    }
    if (input.endAt <= input.startAt) throw new DomainError('invalid_input', 'empty interval');
    const now = this.clock.now();
    const timeOff = this.timeOff.insert({ ...input, now });
    const conflicts = this.bookings.listBlocking(
      [input.staffId],
      { start: input.startAt, end: input.endAt },
      now,
    );
    return { timeOff, conflicts };
  }

  stats(role: Role): BusinessStats {
    if (role.kind !== 'owner') throw new DomainError('forbidden');
    const week = currentWeek(this.clock.now(), this.catalog.timezone);
    return computeStats(this.bookings.listByStartRange(week), week, this.catalog.timezone);
  }
}
