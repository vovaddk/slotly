/**
 * Prints tomorrow's free slots for every service, computed from config/business.yaml by the
 * real availability engine, against an in-memory database with a few demo bookings.
 * No Telegram token needed:  npm run demo:slots [-- 2026-12-01]
 *
 * With an explicit date, "now" is simulated as 09:00 on the day before, so any date works
 * (past ones and DST days such as 2026-03-29 / 2026-10-25 included).
 */
import { loadBusinessConfig } from '../config/business.ts';
import { openDatabase } from '../db/database.ts';
import { migrate } from '../db/migrate.ts';
import { Catalog } from '../domain/catalog.ts';
import {
  addDays,
  formatTime,
  isLocalDate,
  localDateOf,
  localTimeToInstant,
  weekdayOf,
} from '../domain/time.ts';
import { ANY_STAFF } from '../domain/types.ts';
import type { Clock } from '../lib/clock.ts';
import { ManualClock, systemClock } from '../lib/clock.ts';
import { nullLogger } from '../lib/logger.ts';
import { createServices } from '../services/container.ts';
import { noopNotifier } from '../services/ports.ts';

const configPath = process.env.BUSINESS_CONFIG_PATH ?? './config/business.yaml';
const catalog = new Catalog(loadBusinessConfig(configPath));
const tz = catalog.timezone;
const arg = process.argv[2];
const date = arg && isLocalDate(arg) ? arg : addDays(localDateOf(Date.now(), tz), 1);
const clock: Clock =
  arg && isLocalDate(arg)
    ? new ManualClock(localTimeToInstant(addDays(date, -1), 9 * 60, tz))
    : systemClock;
const db = openDatabase(':memory:');
migrate(db);
const services = createServices({
  db,
  catalog,
  clock,
  logger: nullLogger(),
  notifier: noopNotifier,
  payments: {
    sendInvoice: () => Promise.resolve(),
    createInvoiceLink: () => Promise.resolve('https://t.me/$demo'),
    refundStars: () => Promise.resolve(),
  },
});

// A few demo bookings so the output shows them being excluded.
services.users.upsert({ telegramId: 1, firstName: 'Demo' }, clock.now());
const demo: string[] = [];
for (const svc of ['cut', 'fade']) {
  const slot = services.availability.slots(svc, ANY_STAFF, date)[2];
  if (!slot) continue;
  const b = await services.booking.create({
    userId: 1,
    serviceId: svc,
    staffChoice: ANY_STAFF,
    startAt: slot.start,
  });
  demo.push(
    `${formatTime(b.startAt, tz)}–${formatTime(b.occupiedUntil, tz)} ${svc} (${b.staffId}, incl. buffer)`,
  );
}

const c = { dim: '\x1b[2m', bold: '\x1b[1m', reset: '\x1b[0m', green: '\x1b[32m' };
console.log(
  `${c.bold}${catalog.config.business.name}${c.reset} — free slots on ${date} (${weekdayOf(date)}), ${tz}`,
);
console.log(
  `${c.dim}step ${catalog.rules.slotStepMinutes} min, lead time ${catalog.rules.minLeadMinutes} min, horizon ${catalog.rules.horizonDays} days${c.reset}`,
);
if (demo.length) console.log(`${c.dim}demo bookings: ${demo.join('; ')}${c.reset}`);

for (const service of catalog.listServices()) {
  const slots = services.availability.slots(service.id, ANY_STAFF, date);
  const deposit = service.depositStars ? `, deposit ${service.depositStars}⭐` : '';
  console.log(
    `\n${c.bold}${service.name.en}${c.reset} ${c.dim}(${service.durationMinutes} min + ${service.bufferMinutes} buffer, ${service.priceUah} UAH${deposit})${c.reset}`,
  );
  if (slots.length === 0) {
    console.log('  no free slots');
    continue;
  }
  for (const staff of catalog.staffForService(service.id)) {
    const own = slots
      .filter((s) => s.staffIds.includes(staff.id))
      .map((s) => formatTime(s.start, tz));
    const label = staff.name.en.padEnd(8);
    console.log(
      `  ${label}${own.length ? c.green + own.join(' ') + c.reset : c.dim + 'day off / fully booked' + c.reset}`,
    );
  }
  console.log(`  ${c.dim}any     ${slots.length} distinct start times${c.reset}`);
}
db.close();
