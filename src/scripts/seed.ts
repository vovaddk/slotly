/**
 * Seeds a development database with demo customers, upcoming bookings, a time-off block and
 * last week's history (so /today, /agenda and /stats have something to show).
 *
 * Safety: the existing database is snapshotted to `<db>.bak-<timestamp>` first, and seeding
 * refuses to touch a database that already has bookings unless `--force` is passed.
 *   npm run seed            npm run seed -- --force
 */
import { existsSync } from 'node:fs';
import { loadBusinessConfig } from '../config/business.ts';
import { openDatabase, transaction } from '../db/database.ts';
import { migrate } from '../db/migrate.ts';
import { BookingRepository } from '../db/repositories/bookings.ts';
import { TimeOffRepository } from '../db/repositories/time-off.ts';
import { Catalog } from '../domain/catalog.ts';
import { addDays, HOUR, localDateOf, localTimeToInstant, MINUTE } from '../domain/time.ts';
import { ANY_STAFF } from '../domain/types.ts';
import { systemClock } from '../lib/clock.ts';
import { nullLogger } from '../lib/logger.ts';
import { createServices } from '../services/container.ts';
import { noopNotifier } from '../services/ports.ts';

const dbPath = process.env.DATABASE_PATH ?? './data/slotly.db';
const force = process.argv.includes('--force');
const catalog = new Catalog(
  loadBusinessConfig(process.env.BUSINESS_CONFIG_PATH ?? './config/business.yaml'),
);
const tz = catalog.timezone;

const existed = existsSync(dbPath);
const db = openDatabase(dbPath);
if (existed) {
  // VACUUM INTO writes a consistent snapshot (WAL included), unlike copying the file.
  const backup = `${dbPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  db.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`);
  console.log(`Backed up existing database to ${backup}`);
}
migrate(db);
const existing = Number(db.prepare('SELECT COUNT(*) AS n FROM bookings').get()?.n ?? 0);
if (existing > 0 && !force) {
  console.error(
    `Database already has ${existing} bookings. Re-run with --force to add demo data anyway.`,
  );
  process.exit(1);
}

const services = createServices({
  db,
  catalog,
  clock: systemClock,
  logger: nullLogger(),
  notifier: noopNotifier,
  payments: {
    sendInvoice: () => Promise.resolve(),
    createInvoiceLink: () => Promise.resolve(''),
    refundStars: () => Promise.resolve(),
  },
});

// Deterministic pseudo-random generator so every seed run looks the same.
let state = 42;
const rand = () => (state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

const customers = [
  { telegramId: 900_000_001, firstName: 'Іван', username: 'ivan_k' },
  { telegramId: 900_000_002, firstName: 'Максим', username: null },
  { telegramId: 900_000_003, firstName: 'Dmytro', username: 'dmytro_dev' },
  { telegramId: 900_000_004, firstName: 'Артем', username: 'artem' },
  { telegramId: 900_000_005, firstName: 'Олександр', username: null },
];
const now = Date.now();
for (const c of customers) services.users.upsert(c, now);

// Upcoming bookings through the real service (respects availability, schedules reminders).
const noDeposit = catalog.listServices().filter((s) => s.depositStars === 0);
let upcoming = 0;
const today = localDateOf(now, tz);
for (let day = 0; day <= 6; day++) {
  const date = addDays(today, day);
  for (let i = 0; i < 4; i++) {
    const service = pick(noDeposit);
    const slots = services.availability.slots(service.id, ANY_STAFF, date);
    if (slots.length === 0) continue;
    const slot = pick(slots);
    await services.booking.create({
      userId: pick(customers).telegramId,
      serviceId: service.id,
      staffChoice: ANY_STAFF,
      startAt: slot.start,
    });
    upcoming++;
  }
}

// Time off: the first staff member has a dentist appointment the day after tomorrow.
const staff = catalog.listStaff()[0]!;
const dentistDay = addDays(today, 2);
new TimeOffRepository(db).insert({
  staffId: staff.id,
  startAt: localTimeToInstant(dentistDay, 15 * 60, tz),
  endAt: localTimeToInstant(dentistDay, 17 * 60, tz),
  reason: 'dentist',
  now,
});

// History for /stats: past bookings with outcomes, inserted directly (the service refuses the past).
const repo = new BookingRepository(db);
let history = 0;
transaction(db, () => {
  for (let day = 1; day <= 7; day++) {
    const date = addDays(today, -day);
    for (const [i, hour] of [10, 12, 15, 17].entries()) {
      const service = pick(noDeposit);
      const member = pick(catalog.staffForService(service.id));
      const startAt = localTimeToInstant(date, hour * 60 + (i % 2) * 30, tz);
      if (startAt > now - HOUR) continue;
      const b = repo.insert({
        userId: pick(customers).telegramId,
        serviceId: service.id,
        staffId: member.id,
        startAt,
        endAt: startAt + service.durationMinutes * MINUTE,
        occupiedUntil: startAt + (service.durationMinutes + service.bufferMinutes) * MINUTE,
        status: 'confirmed',
        priceUah: service.priceUah,
        depositStars: 0,
        holdExpiresAt: null,
        now: startAt - 2 * 24 * HOUR,
      });
      const roll = rand();
      repo.updateStatus(
        b.id,
        roll < 0.1 ? 'no_show' : roll < 0.2 ? 'cancelled' : 'completed',
        startAt,
      );
      history++;
    }
  }
});

db.close();
console.log(
  `Seeded ${customers.length} customers, ${upcoming} upcoming bookings, 1 time-off block and ${history} past bookings into ${dbPath}.`,
);
