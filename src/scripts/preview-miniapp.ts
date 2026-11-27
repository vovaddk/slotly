/**
 * Serves the built Mini App and its API with an in-memory demo database and NO Telegram
 * connection, so the UI can be tried in a normal browser:
 *
 *   npm run build && npm run preview:miniapp   ->  http://localhost:3000/app/
 *
 * Auth uses the documented development bypass (fixed demo user). Refuses to run with
 * NODE_ENV=production. Payments are faked: invoices are never sent.
 */
import { serve } from '@hono/node-server';
import { loadBusinessConfig } from '../config/business.ts';
import { openDatabase } from '../db/database.ts';
import { migrate } from '../db/migrate.ts';
import { Catalog } from '../domain/catalog.ts';
import { addDays, localDateOf } from '../domain/time.ts';
import { ANY_STAFF } from '../domain/types.ts';
import { systemClock } from '../lib/clock.ts';
import { createLogger } from '../lib/logger.ts';
import { createServices } from '../services/container.ts';
import type { PaymentGateway } from '../services/ports.ts';
import { noopNotifier } from '../services/ports.ts';
import { createApp } from '../web/app.ts';

if (process.env.NODE_ENV === 'production') {
  console.error('preview-miniapp is a local demo and refuses to run with NODE_ENV=production.');
  process.exit(1);
}

const DEMO_USER = 1;
const port = Number(process.env.PORT ?? 3000);
const logger = createLogger({ level: 'warn', pretty: false });
const catalog = new Catalog(
  loadBusinessConfig(process.env.BUSINESS_CONFIG_PATH ?? './config/business.yaml'),
);
const db = openDatabase(':memory:');
migrate(db);
const payments: PaymentGateway = {
  sendInvoice: () => Promise.resolve(),
  createInvoiceLink: () => Promise.resolve(''),
  refundStars: () => Promise.resolve(),
};
const services = createServices({
  db,
  catalog,
  clock: systemClock,
  logger,
  notifier: noopNotifier,
  payments,
});

// Demo data: other customers fill part of the week, the demo user has one upcoming visit.
services.users.upsert({ telegramId: DEMO_USER, firstName: 'Demo' }, Date.now());
services.users.upsert({ telegramId: 2, firstName: 'Other' }, Date.now());
const today = localDateOf(Date.now(), catalog.timezone);
for (let d = 1; d <= 5; d++) {
  const slots = services.availability.slots('cut', ANY_STAFF, addDays(today, d));
  for (const slot of slots.filter((_, i) => i % 5 === 0).slice(0, 4)) {
    await services.booking.create({
      userId: 2,
      serviceId: 'cut',
      staffChoice: ANY_STAFF,
      startAt: slot.start,
    });
  }
}
const fadeSlots = services.availability.slots('fade', ANY_STAFF, addDays(today, 4));
const mine = fadeSlots[Math.floor(fadeSlots.length / 2)];
if (mine)
  await services.booking.create({
    userId: DEMO_USER,
    serviceId: 'fade',
    staffChoice: ANY_STAFF,
    startAt: mine.start,
  });

const app = createApp({
  db,
  services,
  catalog,
  payments,
  logger,
  auth: {
    botToken: 'preview-has-no-bot-token',
    clock: systemClock,
    maxAgeSeconds: 3600,
    logger,
    nodeEnv: 'development',
    devUserId: DEMO_USER,
  },
});

serve({ fetch: app.fetch, port }, () => {
  console.log(`Mini App preview: http://localhost:${port}/app/  (demo data, no Telegram)`);
});
