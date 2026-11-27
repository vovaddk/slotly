import { parseBusinessConfig } from '../../src/config/business.ts';
import type { Db } from '../../src/db/database.ts';
import { openDatabase } from '../../src/db/database.ts';
import { migrate } from '../../src/db/migrate.ts';
import type { WaitlistEntry } from '../../src/db/repositories/waitlist.ts';
import { Catalog } from '../../src/domain/catalog.ts';
import { localTimeToInstant } from '../../src/domain/time.ts';
import type { Booking, BusinessConfig } from '../../src/domain/types.ts';
import { ManualClock } from '../../src/lib/clock.ts';
import { nullLogger } from '../../src/lib/logger.ts';
import type { Services } from '../../src/services/container.ts';
import { createServices } from '../../src/services/container.ts';
import type { Notifier, PaymentGateway, StarsInvoice } from '../../src/services/ports.ts';

export const TZ = 'Europe/Kyiv';
export const OWNER_ID = 1000;
export const ANNA_TG = 2000;
export const BOHDAN_TG = 2001;

/** Raw (pre-validation) config, so tests also exercise the zod schema. */
export function rawTestConfig(): Record<string, unknown> {
  const weekday = { hours: '10:00-18:00', breaks: ['13:00-14:00'] };
  return {
    business: { name: 'Test Barbers', timezone: TZ, address: 'Test st. 1', defaultLanguage: 'uk' },
    booking: {
      slotStepMinutes: 15,
      minLeadMinutes: 120,
      horizonDays: 30,
      freeCancelHours: 3,
      paymentHoldMinutes: 15,
      remindersMinutesBefore: [1440, 120],
    },
    owners: [OWNER_ID],
    services: [
      {
        id: 'cut',
        name: { uk: 'Стрижка', en: 'Haircut' },
        durationMinutes: 60,
        bufferMinutes: 15,
        priceUah: 600,
      },
      { id: 'quick', name: { uk: 'Швидко', en: 'Quick' }, durationMinutes: 30, priceUah: 300 },
      {
        id: 'vip',
        name: { uk: 'VIP', en: 'VIP' },
        durationMinutes: 60,
        priceUah: 1500,
        depositStars: 100,
      },
    ],
    staff: [
      {
        id: 'anna',
        name: { uk: 'Анна', en: 'Anna' },
        title: { uk: 'Майстер', en: 'Barber' },
        telegramId: ANNA_TG,
        services: ['cut', 'quick', 'vip'],
        schedule: {
          mon: weekday,
          tue: weekday,
          wed: weekday,
          thu: weekday,
          fri: weekday,
          sat: { hours: '10:00-14:00' },
          sun: 'off',
        },
      },
      {
        id: 'bohdan',
        name: { uk: 'Богдан', en: 'Bohdan' },
        title: { uk: 'Майстер', en: 'Barber' },
        telegramId: BOHDAN_TG,
        services: ['cut', 'quick'],
        schedule: {
          mon: 'off',
          tue: { hours: '12:00-20:00' },
          wed: { hours: '12:00-20:00' },
          thu: { hours: '12:00-20:00' },
          fri: { hours: '12:00-20:00' },
          sat: { hours: '12:00-20:00' },
          sun: { hours: '12:00-18:00' },
        },
      },
    ],
  };
}

export function testConfig(): BusinessConfig {
  return parseBusinessConfig(rawTestConfig());
}

export interface NotifierCall {
  method: keyof Notifier;
  booking?: Booking;
  entry?: WaitlistEntry;
  extra?: unknown;
}

export class FakeNotifier implements Notifier {
  calls: NotifierCall[] = [];
  /** Make the next N reminder sends fail. */
  failReminders = 0;

  of(method: keyof Notifier) {
    return this.calls.filter((c) => c.method === method);
  }

  bookingConfirmed(booking: Booking) {
    this.calls.push({ method: 'bookingConfirmed', booking });
    return Promise.resolve();
  }
  bookingCancelled(booking: Booking, by: 'customer' | 'staff') {
    this.calls.push({ method: 'bookingCancelled', booking, extra: by });
    return Promise.resolve();
  }
  bookingRescheduled(booking: Booking, previousStartAt: number) {
    this.calls.push({ method: 'bookingRescheduled', booking, extra: previousStartAt });
    return Promise.resolve();
  }
  reminder(booking: Booking, minutesBefore: number) {
    if (this.failReminders > 0) {
      this.failReminders--;
      return Promise.reject(new Error('Telegram is down'));
    }
    this.calls.push({ method: 'reminder', booking, extra: minutesBefore });
    return Promise.resolve();
  }
  waitlistOffer(entry: WaitlistEntry) {
    this.calls.push({ method: 'waitlistOffer', entry });
    return Promise.resolve();
  }
  holdExpired(booking: Booking) {
    this.calls.push({ method: 'holdExpired', booking });
    return Promise.resolve();
  }
  depositRefunded(booking: Booking) {
    this.calls.push({ method: 'depositRefunded', booking });
    return Promise.resolve();
  }
}

export class FakePayments implements PaymentGateway {
  invoices: { chatId: number | null; invoice: StarsInvoice }[] = [];
  refunds: { userId: number; chargeId: string }[] = [];
  refundError: Error | null = null;

  sendInvoice(chatId: number, invoice: StarsInvoice) {
    this.invoices.push({ chatId, invoice });
    return Promise.resolve();
  }
  createInvoiceLink(invoice: StarsInvoice) {
    this.invoices.push({ chatId: null, invoice });
    return Promise.resolve(`https://t.me/$invoice-${invoice.payload}`);
  }
  refundStars(userId: number, chargeId: string) {
    if (this.refundError) {
      const e = this.refundError;
      this.refundError = null;
      return Promise.reject(e);
    }
    this.refunds.push({ userId, chargeId });
    return Promise.resolve();
  }
}

export interface TestEnv {
  db: Db;
  clock: ManualClock;
  catalog: Catalog;
  services: Services;
  notifier: FakeNotifier;
  payments: FakePayments;
}

/**
 * Fresh, migrated database (in memory unless a path is given) with services wired to fakes.
 * `now` is an ISO instant, e.g. '2026-12-01T08:00:00Z' (a Tuesday, 10:00 in Kyiv).
 */
export function createTestEnv(
  now: string,
  opts: { dbPath?: string; config?: BusinessConfig } = {},
): TestEnv {
  const db = openDatabase(opts.dbPath ?? ':memory:');
  migrate(db);
  const clock = new ManualClock(now);
  const catalog = new Catalog(opts.config ?? testConfig());
  const notifier = new FakeNotifier();
  const payments = new FakePayments();
  const services = createServices({ db, catalog, clock, logger: nullLogger(), notifier, payments });
  return { db, clock, catalog, services, notifier, payments };
}

/** Instant for a Kyiv wall-clock time, e.g. kyiv('2026-12-02 11:00'). */
export function kyiv(local: string): number {
  const [date, time] = local.split(' ') as [string, string];
  const [h, m] = time.split(':').map(Number) as [number, number];
  return localTimeToInstant(date, h * 60 + m, TZ);
}

export function addUser(env: TestEnv, telegramId: number, firstName = `User${telegramId}`): void {
  env.services.users.upsert({ telegramId, firstName }, env.clock.now());
}
