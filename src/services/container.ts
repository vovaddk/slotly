import type { Db } from '../db/database.ts';
import { BookingRepository } from '../db/repositories/bookings.ts';
import { JobQueue, NotificationLog } from '../db/repositories/jobs.ts';
import { TimeOffRepository } from '../db/repositories/time-off.ts';
import { UserRepository } from '../db/repositories/users.ts';
import { WaitlistRepository } from '../db/repositories/waitlist.ts';
import type { Catalog } from '../domain/catalog.ts';
import type { Clock } from '../lib/clock.ts';
import type { Logger } from '../lib/logger.ts';
import { AdminService } from './admin-service.ts';
import { AvailabilityService } from './availability-service.ts';
import { BookingService } from './booking-service.ts';
import type { JobHandlers } from './job-runner.ts';
import { JobRunner } from './job-runner.ts';
import type { Notifier, PaymentGateway } from './ports.ts';
import { sendReminder } from './reminders.ts';
import { WaitlistService } from './waitlist-service.ts';

export interface Services {
  catalog: Catalog;
  clock: Clock;
  users: UserRepository;
  bookingsRepo: BookingRepository;
  jobs: JobQueue;
  availability: AvailabilityService;
  booking: BookingService;
  waitlist: WaitlistService;
  admin: AdminService;
  runner: JobRunner;
}

/** Wires repositories and services. The only place that knows how they fit together. */
export function createServices(deps: {
  db: Db;
  catalog: Catalog;
  clock: Clock;
  logger: Logger;
  notifier: Notifier;
  payments: PaymentGateway;
}): Services {
  const { db, catalog, clock, logger, notifier, payments } = deps;
  const users = new UserRepository(db);
  const bookingsRepo = new BookingRepository(db);
  const timeOff = new TimeOffRepository(db);
  const waitlistRepo = new WaitlistRepository(db);
  const jobs = new JobQueue(db);
  const log = new NotificationLog(db);

  const availability = new AvailabilityService({ catalog, bookings: bookingsRepo, timeOff, clock });
  const booking = new BookingService({
    db,
    catalog,
    bookings: bookingsRepo,
    jobs,
    availability,
    notifier,
    payments,
    clock,
    logger,
  });
  const waitlist = new WaitlistService({
    catalog,
    waitlist: waitlistRepo,
    availability,
    notifier,
    clock,
  });
  const admin = new AdminService({ catalog, bookings: bookingsRepo, timeOff, users, clock });

  const handlers: JobHandlers = {
    reminder: async (p) => {
      await sendReminder(
        {
          bookings: bookingsRepo,
          log,
          notifier,
          clock,
          remindersMinutesBefore: catalog.rules.remindersMinutesBefore,
        },
        p,
      );
    },
    hold_expiry: (p) => booking.expireHold(p.bookingId),
    refund: (p) => booking.processRefund(p.bookingId, p.chargeId),
    waitlist_offer: async (p) => {
      await waitlist.offerFreedSlot(p.serviceId, p.date);
    },
  };
  const runner = new JobRunner({ queue: jobs, handlers, clock, logger });

  return {
    catalog,
    clock,
    users,
    bookingsRepo,
    jobs,
    availability,
    booking,
    waitlist,
    admin,
    runner,
  };
}
