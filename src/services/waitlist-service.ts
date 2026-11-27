import type { WaitlistEntry, WaitlistRepository } from '../db/repositories/waitlist.ts';
import { isWithinHorizon } from '../domain/availability.ts';
import type { Catalog } from '../domain/catalog.ts';
import { DomainError } from '../domain/errors.ts';
import { localDateOf } from '../domain/time.ts';
import type { LocalDate, StaffChoice } from '../domain/types.ts';
import { ANY_STAFF } from '../domain/types.ts';
import type { Clock } from '../lib/clock.ts';
import type { AvailabilityService } from './availability-service.ts';
import type { Notifier } from './ports.ts';

export class WaitlistService {
  private readonly catalog: Catalog;
  private readonly waitlist: WaitlistRepository;
  private readonly availability: AvailabilityService;
  private readonly notifier: Notifier;
  private readonly clock: Clock;

  constructor(deps: {
    catalog: Catalog;
    waitlist: WaitlistRepository;
    availability: AvailabilityService;
    notifier: Notifier;
    clock: Clock;
  }) {
    this.catalog = deps.catalog;
    this.waitlist = deps.waitlist;
    this.availability = deps.availability;
    this.notifier = deps.notifier;
    this.clock = deps.clock;
  }

  join(input: { userId: number; serviceId: string; staffChoice: StaffChoice; date: LocalDate }): {
    entry: WaitlistEntry;
    created: boolean;
  } {
    this.catalog.candidates(input.serviceId, input.staffChoice);
    const now = this.clock.now();
    if (!isWithinHorizon(input.date, now, this.catalog.timezone, this.catalog.rules.horizonDays)) {
      throw new DomainError('invalid_input', 'date outside booking horizon');
    }
    return this.waitlist.join({
      userId: input.userId,
      serviceId: input.serviceId,
      staffId: input.staffChoice === ANY_STAFF ? null : input.staffChoice,
      date: input.date,
      now,
    });
  }

  get(entryId: number): WaitlistEntry | undefined {
    return this.waitlist.get(entryId);
  }

  /**
   * Job handler, run after a cancellation/reschedule freed time on `date`.
   * Notifies the first waiting person (FIFO) whose preference now has a free slot.
   * The entry is marked notified before sending: an offer is never sent twice.
   */
  async offerFreedSlot(serviceId: string, date: LocalDate): Promise<WaitlistEntry | null> {
    const now = this.clock.now();
    if (date < localDateOf(now, this.catalog.timezone)) return null;
    for (const entry of this.waitlist.listWaiting(serviceId, date)) {
      const choice = entry.staffId ?? ANY_STAFF;
      if (this.availability.slots(serviceId, choice, date).length === 0) continue;
      this.waitlist.markNotified(entry.id, now);
      await this.notifier.waitlistOffer(entry);
      return entry;
    }
    return null;
  }
}
