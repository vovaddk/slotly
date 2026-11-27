import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isUniqueViolation } from '../../src/db/database.ts';
import { DomainError } from '../../src/domain/errors.ts';
import { ANY_STAFF } from '../../src/domain/types.ts';
import type { TestEnv } from '../helpers/fixtures.ts';
import { addUser, ANNA_TG, BOHDAN_TG, createTestEnv, kyiv, OWNER_ID } from '../helpers/fixtures.ts';

const NOW = '2026-12-01T06:00:00Z'; // Tuesday 08:00 in Kyiv
const H = 3_600_000;

let env: TestEnv;
beforeEach(() => {
  env = createTestEnv(NOW);
  addUser(env, 1);
  addUser(env, 2);
});

const book = (userId: number, local: string, staffChoice = 'anna', serviceId = 'cut') =>
  env.services.booking.create({ userId, serviceId, staffChoice, startAt: kyiv(local) });

const rejectsWith = async (p: Promise<unknown>, code: string) => {
  await expect(p).rejects.toBeInstanceOf(DomainError);
  await expect(p).rejects.toMatchObject({ code });
};

describe('BookingService.create', () => {
  it('creates a confirmed booking, notifies staff and schedules 24h + 2h reminders', async () => {
    const b = await book(1, '2026-12-03 11:00');
    expect(b).toMatchObject({ status: 'confirmed', staffId: 'anna', priceUah: 600 });
    expect(b.endAt - b.startAt).toBe(60 * 60_000);
    expect(b.occupiedUntil - b.endAt).toBe(15 * 60_000);
    expect(env.notifier.of('bookingConfirmed')).toHaveLength(1);
    const jobs = env.services.jobs.list(`booking:${b.id}`);
    expect(jobs.map((j) => [j.kind, j.scheduledAt])).toEqual([
      ['reminder', b.startAt - 24 * H],
      ['reminder', b.startAt - 2 * H],
    ]);
  });

  it('makes the slot (and the buffer after it) unavailable for others', async () => {
    await book(1, '2026-12-03 11:00');
    const slots = env.services.availability.slots('cut', 'anna', '2026-12-03').map((s) => s.start);
    expect(slots).not.toContain(kyiv('2026-12-03 11:00'));
    expect(slots).not.toContain(kyiv('2026-12-03 12:00')); // would start inside the 15 min buffer
    expect(slots).toContain(kyiv('2026-12-03 14:00'));
  });

  it('picks the least loaded staff member for "any"', async () => {
    await book(1, '2026-12-03 15:00', 'anna');
    const b = await book(2, '2026-12-03 16:30', ANY_STAFF);
    expect(b.staffId).toBe('bohdan');
  });

  it('reports slot_taken when the slot was taken after the user saw it', async () => {
    const shown = env.services.availability.slots('cut', 'anna', '2026-12-03');
    expect(shown.some((s) => s.start === kyiv('2026-12-03 11:00'))).toBe(true);
    await book(1, '2026-12-03 11:00');
    await rejectsWith(book(2, '2026-12-03 11:00'), 'slot_taken');
  });

  it('detects overlaps with a different start time inside the transaction', async () => {
    await book(1, '2026-12-03 11:00');
    await rejectsWith(book(2, '2026-12-03 11:30'), 'slot_taken');
  });

  it('reports slot_unavailable for times that were never bookable', async () => {
    await rejectsWith(book(1, '2026-12-03 13:30'), 'slot_unavailable'); // lunch break
    await rejectsWith(book(1, '2026-12-03 11:05'), 'slot_unavailable'); // off the 15 min grid
    await rejectsWith(book(1, '2026-12-01 09:00'), 'slot_unavailable'); // inside the 2h lead time
    await rejectsWith(book(1, '2026-12-06 11:00'), 'slot_unavailable'); // Sunday, Anna is off
  });

  it('rejects a staff member who does not provide the service', async () => {
    await rejectsWith(
      book(1, '2026-12-03 12:00', 'bohdan', 'vip'),
      'staff_does_not_provide_service',
    );
  });

  it('has a DB-level guard: one active booking per staff and start', () => {
    const row = {
      userId: 1,
      serviceId: 'cut',
      staffId: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
      endAt: kyiv('2026-12-03 12:00'),
      occupiedUntil: kyiv('2026-12-03 12:15'),
      status: 'confirmed' as const,
      priceUah: 600,
      depositStars: 0,
      holdExpiresAt: null,
      now: env.clock.now(),
    };
    env.services.bookingsRepo.insert(row);
    let error: unknown;
    try {
      env.services.bookingsRepo.insert({ ...row, userId: 2 });
    } catch (err) {
      error = err;
    }
    expect(isUniqueViolation(error)).toBe(true);
    // ...but a cancelled booking does not block the index.
    env.db.exec(`UPDATE bookings SET status = 'cancelled'`);
    expect(() => env.services.bookingsRepo.insert({ ...row, userId: 2 })).not.toThrow();
  });
});

describe('double booking under real concurrency', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('lets exactly one of 8 parallel workers (own SQLite connections) win the same slot', async () => {
    dir = mkdtempSync(join(tmpdir(), 'slotly-race-'));
    const dbPath = join(dir, 'race.db');
    const setup = createTestEnv(NOW, { dbPath }); // runs migrations once
    const startAt = kyiv('2026-12-03 11:00');
    const ready = new Int32Array(new SharedArrayBuffer(4));
    const go = new Int32Array(new SharedArrayBuffer(4));
    const N = 8;

    const results = Array.from({ length: N }, (_, i) => {
      const worker = new Worker(new URL('./race-worker.ts', import.meta.url), {
        workerData: { dbPath, now: NOW, userId: 100 + i, startAt, ready, go },
      });
      return new Promise<{ ok: boolean; code?: string }>((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', reject);
      });
    });

    while (Atomics.load(ready, 0) < N) await new Promise((r) => setTimeout(r, 5));
    Atomics.store(go, 0, 1);
    Atomics.notify(go, 0);

    const outcomes = await Promise.all(results);
    expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
    expect(outcomes.filter((o) => !o.ok).map((o) => o.code)).toEqual(
      Array(N - 1).fill('slot_taken'),
    );
    const active = setup.db
      .prepare(`SELECT COUNT(*) AS n FROM bookings WHERE status = 'confirmed' AND start_at = ?`)
      .get(startAt);
    expect(Number(active?.n)).toBe(1);
    setup.db.close();
  });
});

describe('BookingService.cancel', () => {
  it('cancels for free, drops reminders and queues a waitlist offer', async () => {
    const b = await book(1, '2026-12-03 11:00');
    const res = await env.services.booking.cancel(b.id, { kind: 'customer', userId: 1 });
    expect(res).toMatchObject({
      free: true,
      refundQueued: false,
      booking: { status: 'cancelled' },
    });
    const jobs = env.services.jobs.list();
    expect(jobs.filter((j) => j.kind === 'reminder').every((j) => j.status === 'cancelled')).toBe(
      true,
    );
    expect(jobs.filter((j) => j.kind === 'waitlist_offer')).toHaveLength(1);
    expect(env.notifier.of('bookingCancelled')[0]?.extra).toBe('customer');
    // The slot is bookable again.
    await expect(book(2, '2026-12-03 11:00')).resolves.toMatchObject({ status: 'confirmed' });
  });

  it('still allows a late cancellation but marks it as not free', async () => {
    const b = await book(1, '2026-12-03 11:00');
    env.clock.set(b.startAt - 2 * H);
    await expect(
      env.services.booking.cancel(b.id, { kind: 'customer', userId: 1 }),
    ).resolves.toMatchObject({ free: false });
  });

  it("refuses after the start and hides other people's bookings", async () => {
    const b = await book(1, '2026-12-03 11:00');
    await rejectsWith(
      env.services.booking.cancel(b.id, { kind: 'customer', userId: 2 }),
      'not_found',
    );
    env.clock.set(b.startAt + 60_000);
    await rejectsWith(
      env.services.booking.cancel(b.id, { kind: 'customer', userId: 1 }),
      'cancel_not_allowed',
    );
  });

  it('authorizes staff: own bookings and owners only', async () => {
    const b = await book(1, '2026-12-03 11:00', 'anna');
    await rejectsWith(
      env.services.booking.cancel(b.id, { kind: 'staff', telegramId: BOHDAN_TG }),
      'forbidden',
    );
    await rejectsWith(
      env.services.booking.cancel(b.id, { kind: 'staff', telegramId: 999 }),
      'forbidden',
    );
    await expect(
      env.services.booking.cancel(b.id, { kind: 'staff', telegramId: ANNA_TG }),
    ).resolves.toBeTruthy();
    const b2 = await book(1, '2026-12-03 15:00', 'bohdan');
    await expect(
      env.services.booking.cancel(b2.id, { kind: 'staff', telegramId: OWNER_ID }),
    ).resolves.toBeTruthy();
    expect(env.notifier.of('bookingCancelled').map((c) => c.extra)).toEqual(['staff', 'staff']);
  });
});

describe('BookingService.reschedule', () => {
  it('moves the booking and re-plans reminders for the new time', async () => {
    const b = await book(1, '2026-12-03 11:00');
    const moved = await env.services.booking.reschedule({
      bookingId: b.id,
      userId: 1,
      newStartAt: kyiv('2026-12-04 15:00'),
    });
    expect(moved).toMatchObject({
      id: b.id,
      staffId: 'anna',
      startAt: kyiv('2026-12-04 15:00'),
      status: 'confirmed',
    });
    const reminders = env.services.jobs
      .list(`booking:${b.id}`)
      .filter((j) => j.kind === 'reminder');
    expect(reminders.filter((j) => j.status === 'cancelled')).toHaveLength(2);
    expect(reminders.filter((j) => j.status === 'pending').map((j) => j.scheduledAt)).toEqual([
      moved.startAt - 24 * H,
      moved.startAt - 2 * H,
    ]);
    expect(env.notifier.of('bookingRescheduled')[0]?.extra).toBe(b.startAt);
  });

  it('can move to an overlapping time on the same day (its own slot does not block it)', async () => {
    const b = await book(1, '2026-12-03 11:00');
    await expect(
      env.services.booking.reschedule({
        bookingId: b.id,
        userId: 1,
        newStartAt: kyiv('2026-12-03 11:30'),
      }),
    ).resolves.toMatchObject({ startAt: kyiv('2026-12-03 11:30') });
  });

  it('refuses a taken slot and moves inside the free-cancel window', async () => {
    const b = await book(1, '2026-12-03 11:00');
    await book(2, '2026-12-04 15:00');
    await rejectsWith(
      env.services.booking.reschedule({
        bookingId: b.id,
        userId: 1,
        newStartAt: kyiv('2026-12-04 15:00'),
      }),
      'slot_taken',
    );
    env.clock.set(b.startAt - 2 * H);
    await rejectsWith(
      env.services.booking.reschedule({
        bookingId: b.id,
        userId: 1,
        newStartAt: kyiv('2026-12-04 16:00'),
      }),
      'reschedule_not_allowed',
    );
  });
});

describe('attendance', () => {
  it('lets staff mark past bookings as completed or no-show', async () => {
    const b = await book(1, '2026-12-03 11:00');
    expect(() => env.services.booking.markAttendance(b.id, 'completed', ANNA_TG)).toThrow(
      DomainError,
    ); // not started
    env.clock.set(b.endAt);
    expect(() => env.services.booking.markAttendance(b.id, 'no_show', BOHDAN_TG)).toThrow(
      DomainError,
    );
    expect(env.services.booking.markAttendance(b.id, 'no_show', ANNA_TG).status).toBe('no_show');
  });
});
