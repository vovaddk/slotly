/**
 * Worker used by booking.test.ts: one "process" with its own SQLite connection that tries to
 * book the same slot as its siblings at the same moment.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { isDomainError } from '../../src/domain/errors.ts';
import { createTestEnv } from '../helpers/fixtures.ts';

const { dbPath, now, userId, startAt, ready, go } = workerData as {
  dbPath: string;
  now: string;
  userId: number;
  startAt: number;
  ready: Int32Array;
  go: Int32Array;
};

const env = createTestEnv(now, { dbPath });
env.services.users.upsert({ telegramId: userId, firstName: `racer ${userId}` }, env.clock.now());

Atomics.add(ready, 0, 1);
Atomics.wait(go, 0, 0); // all workers are released at the same instant

try {
  const b = await env.services.booking.create({
    userId,
    serviceId: 'cut',
    staffChoice: 'anna',
    startAt,
  });
  parentPort!.postMessage({ ok: true, bookingId: b.id });
} catch (err) {
  parentPort!.postMessage({ ok: false, code: isDomainError(err) ? err.code : String(err) });
} finally {
  env.db.close();
}
