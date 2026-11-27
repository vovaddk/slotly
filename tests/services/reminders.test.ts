import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotificationLog } from '../../src/db/repositories/jobs.ts';
import { sendReminder } from '../../src/services/reminders.ts';
import type { TestEnv } from '../helpers/fixtures.ts';
import { addUser, createTestEnv, kyiv } from '../helpers/fixtures.ts';

const NOW = '2026-12-01T06:00:00Z';
const H = 3_600_000;
const MIN = 60_000;

let env: TestEnv;
beforeEach(() => {
  env = createTestEnv(NOW);
  addUser(env, 1);
});

const book = (local = '2026-12-03 11:00') =>
  env.services.booking.create({
    userId: 1,
    serviceId: 'cut',
    staffChoice: 'anna',
    startAt: kyiv(local),
  });
const sent = () => env.notifier.of('reminder').map((c) => [c.booking!.id, c.extra]);

describe('reminder jobs', () => {
  it('sends nothing before the due time, then 24h and 2h reminders exactly when due', async () => {
    const b = await book();
    expect(await env.services.runner.tick()).toBe(0);

    env.clock.set(b.startAt - 24 * H - MIN);
    await env.services.runner.tick();
    expect(sent()).toEqual([]);

    env.clock.set(b.startAt - 24 * H);
    await env.services.runner.tick();
    expect(sent()).toEqual([[b.id, 1440]]);

    env.clock.set(b.startAt - 2 * H);
    await env.services.runner.tick();
    expect(sent()).toEqual([
      [b.id, 1440],
      [b.id, 120],
    ]);
    expect(env.services.jobs.list(`booking:${b.id}`).every((j) => j.status === 'done')).toBe(true);
  });

  it('after downtime sends only the closest due reminder', async () => {
    const b = await book();
    env.clock.set(b.startAt - 90 * MIN); // both reminder times have passed
    await env.services.runner.tick();
    expect(sent()).toEqual([[b.id, 120]]);
  });

  it('skips reminders for visits that already started', async () => {
    const b = await book();
    env.clock.set(b.startAt + 10 * MIN); // the server was down through both reminder times
    await env.services.runner.tick();
    expect(sent()).toEqual([]);
    expect(env.services.jobs.list(`booking:${b.id}`).every((j) => j.status === 'done')).toBe(true);
  });

  it('is idempotent: scheduling twice creates one job, sending twice sends once', async () => {
    const b = await book();
    // Re-enqueue the same reminder (e.g. a retried request): the dedupe key makes it a no-op.
    const again = env.services.jobs.enqueue(
      {
        kind: 'reminder',
        payload: { bookingId: b.id, minutesBefore: 120, startAt: b.startAt },
        runAt: b.startAt - 2 * H,
        dedupeKey: `reminder:${b.id}:${b.startAt}:120`,
      },
      env.clock.now(),
    );
    expect(again).toBe(false);

    env.clock.set(b.startAt - 2 * H);
    const deps = {
      bookings: env.services.bookingsRepo,
      log: new NotificationLog(env.db),
      notifier: env.notifier,
      clock: env.clock,
      remindersMinutesBefore: [1440, 120],
    };
    const job = { bookingId: b.id, minutesBefore: 120, startAt: b.startAt };
    expect(await sendReminder(deps, job)).toBe('sent');
    expect(await sendReminder(deps, job)).toBe('skipped_duplicate');
    await env.services.runner.tick(); // the queued job finds the log entry and does not resend
    expect(sent()).toEqual([[b.id, 120]]);
  });

  it('does not send reminders for cancelled bookings', async () => {
    const b = await book();
    await env.services.booking.cancel(b.id, { kind: 'customer', userId: 1 });
    env.clock.set(b.startAt - 2 * H);
    await env.services.runner.tick();
    expect(sent()).toEqual([]);
  });

  it('follows a reschedule: old reminders are dropped, new ones fire at the new time', async () => {
    const b = await book('2026-12-03 11:00');
    await env.services.booking.reschedule({
      bookingId: b.id,
      userId: 1,
      newStartAt: kyiv('2026-12-04 15:00'),
    });
    env.clock.set(kyiv('2026-12-03 09:00')); // old 2h reminder time
    await env.services.runner.tick();
    expect(sent()).toEqual([]);
    env.clock.set(kyiv('2026-12-03 15:00')); // new 24h reminder time
    await env.services.runner.tick();
    env.clock.set(kyiv('2026-12-04 13:00')); // new 2h reminder time
    await env.services.runner.tick();
    expect(env.notifier.of('reminder').map((c) => [c.extra, c.booking!.startAt])).toEqual([
      [1440, kyiv('2026-12-04 15:00')],
      [120, kyiv('2026-12-04 15:00')],
    ]);
  });

  it('keeps reminders when a booking moves away and back to the same time', async () => {
    const b = await book('2026-12-03 11:00');
    await env.services.booking.reschedule({
      bookingId: b.id,
      userId: 1,
      newStartAt: kyiv('2026-12-04 15:00'),
    });
    await env.services.booking.reschedule({
      bookingId: b.id,
      userId: 1,
      newStartAt: kyiv('2026-12-03 11:00'),
    });
    const pending = env.services.jobs
      .list(`booking:${b.id}`)
      .filter((j) => j.kind === 'reminder' && j.status === 'pending');
    expect(pending.map((j) => j.scheduledAt)).toEqual([b.startAt - 24 * H, b.startAt - 2 * H]);
    env.clock.set(b.startAt - 2 * H);
    await env.services.runner.tick();
    expect(sent()).toEqual([[b.id, 120]]);
  });

  it('retries a failed send with backoff and then delivers once', async () => {
    const b = await book();
    env.notifier.failReminders = 1;
    env.clock.set(b.startAt - 2 * H);
    await env.services.runner.tick(); // 24h one is superseded (skipped), the 2h send fails
    const failing = () =>
      env.services.jobs
        .list(`booking:${b.id}`)
        .find((j) => (j.payload as { minutesBefore: number }).minutesBefore === 120)!;
    expect(failing()).toMatchObject({ status: 'pending', attempts: 1 });

    env.clock.advance(10_000); // still inside the 30 s backoff
    await env.services.runner.tick();
    expect(failing().attempts).toBe(1);

    env.clock.advance(30_000);
    await env.services.runner.tick();
    expect(failing()).toMatchObject({ status: 'done', attempts: 2 });
    expect(sent().filter(([, m]) => m === 120)).toHaveLength(1);
  });
});

describe('restart safety (file database, separate service instances)', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("a job scheduled before a restart runs after it; a crashed worker's lease expires", async () => {
    dir = mkdtempSync(join(tmpdir(), 'slotly-jobs-'));
    const dbPath = join(dir, 'jobs.db');

    // Process A: books and schedules reminders, then claims the due job and "crashes".
    const a = createTestEnv(NOW, { dbPath });
    addUser(a, 1);
    const b = await a.services.booking.create({
      userId: 1,
      serviceId: 'cut',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
    });
    a.clock.set(b.startAt - 24 * H);
    const claimed = a.services.jobs.claimDue(a.clock.now(), 10, 60_000);
    expect(claimed).toHaveLength(1);
    a.db.close(); // crash: never completed, never sent

    // Process B starts on the same database.
    const bEnv = createTestEnv(NOW, { dbPath });
    bEnv.clock.set(b.startAt - 24 * H + 30_000);
    await bEnv.services.runner.tick();
    expect(bEnv.notifier.of('reminder')).toHaveLength(0); // still leased by A

    bEnv.clock.advance(60_000); // lease expired
    await bEnv.services.runner.tick();
    expect(bEnv.notifier.of('reminder').map((c) => c.extra)).toEqual([1440]);

    bEnv.clock.set(b.startAt - 2 * H);
    await bEnv.services.runner.tick();
    expect(bEnv.notifier.of('reminder').map((c) => c.extra)).toEqual([1440, 120]);
    bEnv.db.close();
  });
});

describe('JobRunner lifecycle', () => {
  it('start/stop polls in the background and stop waits for the running batch', async () => {
    const b = await book();
    env.clock.set(b.startAt - 2 * H);
    env.services.runner.start(10);
    await new Promise((r) => setTimeout(r, 50));
    await env.services.runner.stop();
    expect(sent().length).toBeGreaterThan(0);
  });
});
