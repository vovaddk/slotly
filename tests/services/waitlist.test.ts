import { beforeEach, describe, expect, it } from 'vitest';
import { ANY_STAFF } from '../../src/domain/types.ts';
import type { TestEnv } from '../helpers/fixtures.ts';
import { addUser, createTestEnv, kyiv } from '../helpers/fixtures.ts';

const NOW = '2026-12-01T06:00:00Z';
const DATE = '2026-12-05'; // Saturday: Anna works 10:00-14:00 only

let env: TestEnv;
beforeEach(() => {
  env = createTestEnv(NOW);
  for (const id of [1, 2, 3, 4]) addUser(env, id);
});

/** Anna's Saturday (10:00-14:00) fits three paid 60-min VIP visits; after that no VIP slot is left. */
async function fillAnnaSaturday() {
  const ids: number[] = [];
  for (const time of ['10:00', '11:15', '12:30']) {
    const b = await env.services.booking.create({
      userId: 1,
      serviceId: 'vip',
      staffChoice: 'anna',
      startAt: kyiv(`${DATE} ${time}`),
    });
    await env.services.booking.confirmPayment({
      bookingId: b.id,
      userId: 1,
      chargeId: `ch-${time}`,
      totalAmount: 100,
    });
    ids.push(b.id);
  }
  return ids;
}

describe('waitlist', () => {
  it('lets users join a full day once', async () => {
    await fillAnnaSaturday();
    expect(env.services.availability.slots('vip', 'anna', DATE)).toEqual([]);
    const first = env.services.waitlist.join({
      userId: 2,
      serviceId: 'vip',
      staffChoice: 'anna',
      date: DATE,
    });
    const again = env.services.waitlist.join({
      userId: 2,
      serviceId: 'vip',
      staffChoice: 'anna',
      date: DATE,
    });
    expect(first.created).toBe(true);
    expect(again).toEqual({ entry: first.entry, created: false });
  });

  it('notifies only the first matching waiter (FIFO) when a booking is cancelled', async () => {
    const [firstBooking] = await fillAnnaSaturday();
    env.services.waitlist.join({ userId: 2, serviceId: 'vip', staffChoice: 'anna', date: DATE });
    env.clock.advance(1000);
    env.services.waitlist.join({ userId: 3, serviceId: 'vip', staffChoice: ANY_STAFF, date: DATE });
    env.services.waitlist.join({
      userId: 4,
      serviceId: 'cut',
      staffChoice: ANY_STAFF,
      date: '2026-12-06',
    }); // other day

    await env.services.booking.cancel(firstBooking!, { kind: 'customer', userId: 1 });
    await env.services.runner.tick();

    const offers = env.notifier.of('waitlistOffer').map((c) => c.entry!.userId);
    expect(offers).toEqual([2]);
    expect(env.services.waitlist.get(1)?.status).toBe('notified');
    expect(env.services.waitlist.get(2)?.status).toBe('waiting');

    // The next cancellation goes to the next person in line.
    await env.services.booking.cancel(firstBooking! + 1, { kind: 'customer', userId: 1 });
    await env.services.runner.tick();
    expect(env.notifier.of('waitlistOffer').map((c) => c.entry!.userId)).toEqual([2, 3]);
  });

  it('skips waiters whose preference still has no free slot', async () => {
    await fillAnnaSaturday();
    // Bohdan has free time on Saturday, but this person wants Anna specifically.
    env.services.waitlist.join({ userId: 2, serviceId: 'vip', staffChoice: 'anna', date: DATE });
    await env.services.waitlist.offerFreedSlot('vip', DATE);
    expect(env.notifier.of('waitlistOffer')).toEqual([]);
  });

  it('rejects dates outside the horizon', () => {
    expect(() =>
      env.services.waitlist.join({
        userId: 2,
        serviceId: 'cut',
        staffChoice: ANY_STAFF,
        date: '2027-06-01',
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid_input' }));
  });
});
