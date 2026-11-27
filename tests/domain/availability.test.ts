import { describe, expect, it } from 'vitest';
import type { AvailabilityQuery, StaffAvailabilityInput } from '../../src/domain/availability.ts';
import {
  computeSlots,
  pickStaff,
  subtractBreaks,
  workWindows,
} from '../../src/domain/availability.ts';
import { formatTime, localTimeToInstant } from '../../src/domain/time.ts';
import type { DaySchedule, WeeklySchedule } from '../../src/domain/types.ts';

const TZ = 'Europe/Kyiv';
const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return localTimeToInstant(date, h * 60 + m, TZ);
};
const r = (from: string, to: string) => {
  const mins = (s: string) => {
    const [h, m] = s.split(':').map(Number) as [number, number];
    return h * 60 + m;
  };
  return { start: mins(from), end: mins(to) };
};
const day = (hours: [string, string], ...breaks: [string, string][]): DaySchedule => ({
  hours: r(...hours),
  breaks: breaks.map((b) => r(...b)),
});
/** Same schedule every day of the week. */
const everyDay = (d: DaySchedule | null): WeeklySchedule => ({
  mon: d,
  tue: d,
  wed: d,
  thu: d,
  fri: d,
  sat: d,
  sun: d,
});

const DATE = '2026-12-01'; // Tuesday
const NOW = at('2026-11-30', '09:00'); // the day before, so lead time does not interfere

function query(
  over: Partial<AvailabilityQuery> & { staff?: StaffAvailabilityInput[] },
): AvailabilityQuery {
  return {
    date: DATE,
    timezone: TZ,
    now: NOW,
    service: { durationMinutes: 60, bufferMinutes: 0 },
    rules: { slotStepMinutes: 15, minLeadMinutes: 120, horizonDays: 30 },
    staff: [{ staffId: 'a', schedule: everyDay(day(['10:00', '12:00'])), blocked: [] }],
    ...over,
  };
}
const times = (q: AvailabilityQuery) => computeSlots(q).map((s) => formatTime(s.start, TZ));

describe('subtractBreaks', () => {
  it('splits working hours around breaks and ignores breaks outside hours', () => {
    expect(subtractBreaks(r('10:00', '18:00'), [r('13:00', '14:00'), r('08:00', '09:00')])).toEqual(
      [r('10:00', '13:00'), r('14:00', '18:00')],
    );
  });
  it('handles a break at the very start and overlapping breaks', () => {
    expect(
      subtractBreaks(r('10:00', '18:00'), [
        r('10:00', '11:00'),
        r('15:00', '16:00'),
        r('15:30', '16:30'),
      ]),
    ).toEqual([r('11:00', '15:00'), r('16:30', '18:00')]);
  });
});

describe('computeSlots', () => {
  it('steps through the working window and keeps the whole service inside it', () => {
    expect(times(query({}))).toEqual(['10:00', '10:15', '10:30', '10:45', '11:00']);
  });

  it('returns slot end = start + duration (buffer not included)', () => {
    const [first] = computeSlots(query({ service: { durationMinutes: 45, bufferMinutes: 15 } }));
    expect(first!.end - first!.start).toBe(45 * 60_000);
  });

  it('never offers a service that would run into a break', () => {
    const staff = [
      {
        staffId: 'a',
        schedule: everyDay(day(['10:00', '14:00'], ['12:00', '12:30'])),
        blocked: [],
      },
    ];
    expect(times(query({ staff }))).toEqual([
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
      '12:30',
      '12:45',
      '13:00',
    ]);
  });

  it('returns nothing on a day off', () => {
    const schedule = { ...everyDay(day(['10:00', '12:00'])), tue: null };
    expect(computeSlots(query({ staff: [{ staffId: 'a', schedule, blocked: [] }] }))).toEqual([]);
  });

  it('treats intervals as half-open: back-to-back with an existing booking is fine', () => {
    const blocked = [{ start: at(DATE, '11:00'), end: at(DATE, '12:00') }];
    const staff = [{ staffId: 'a', schedule: everyDay(day(['10:00', '12:00'])), blocked }];
    expect(times(query({ staff }))).toEqual(['10:00']);
  });

  it('applies the buffer against other bookings', () => {
    // 45 min + 15 min buffer = 60 min occupied; a booking at 11:00 leaves only 10:00.
    const blocked = [{ start: at(DATE, '11:00'), end: at(DATE, '11:45') }];
    const staff = [{ staffId: 'a', schedule: everyDay(day(['10:00', '13:00'])), blocked }];
    const q = query({ staff, service: { durationMinutes: 45, bufferMinutes: 15 } });
    expect(times(q)).toEqual(['10:00', '11:45', '12:00', '12:15']);
  });

  it('lets the buffer run past closing time', () => {
    const staff = [{ staffId: 'a', schedule: everyDay(day(['10:00', '11:00'])), blocked: [] }];
    expect(times(query({ staff, service: { durationMinutes: 60, bufferMinutes: 30 } }))).toEqual([
      '10:00',
    ]);
  });

  it('excludes overlapping existing bookings and time off', () => {
    const blocked = [
      { start: at(DATE, '10:30'), end: at(DATE, '11:00') },
      { start: at(DATE, '12:00'), end: at(DATE, '18:00') }, // time off for the afternoon
    ];
    const staff = [{ staffId: 'a', schedule: everyDay(day(['10:00', '18:00'])), blocked }];
    expect(times(query({ staff, service: { durationMinutes: 30, bufferMinutes: 0 } }))).toEqual([
      '10:00',
      '11:00',
      '11:15',
      '11:30',
    ]);
  });

  it('enforces the minimum lead time', () => {
    const now = at(DATE, '08:20'); // lead 120 min -> earliest 10:20
    expect(times(query({ now }))).toEqual(['10:30', '10:45', '11:00']);
  });

  it('returns nothing for past dates and dates beyond the horizon', () => {
    expect(computeSlots(query({ date: '2026-11-29' }))).toEqual([]);
    expect(computeSlots(query({ date: '2027-01-01' }))).toEqual([]); // 32 days after "now"
    expect(computeSlots(query({ date: '2026-12-30' }))).not.toEqual([]); // exactly 30 days
  });

  it('honours a custom step', () => {
    const q = query({ rules: { slotStepMinutes: 30, minLeadMinutes: 0, horizonDays: 30 } });
    expect(times(q)).toEqual(['10:00', '10:30', '11:00']);
  });

  it('merges staff for "any staff" and lists who is free at each start', () => {
    const staff = [
      { staffId: 'a', schedule: everyDay(day(['10:00', '11:30'])), blocked: [] },
      {
        staffId: 'b',
        schedule: everyDay(day(['10:30', '12:00'])),
        blocked: [{ start: at(DATE, '10:30'), end: at(DATE, '11:00') }],
      },
    ];
    const slots = computeSlots(query({ staff }));
    expect(slots.map((s) => [formatTime(s.start, TZ), s.staffIds])).toEqual([
      ['10:00', ['a']],
      ['10:15', ['a']],
      ['10:30', ['a']],
      ['11:00', ['b']],
    ]);
  });

  it('keeps staff order stable when several are free', () => {
    const schedule = everyDay(day(['10:00', '11:00']));
    const slots = computeSlots(
      query({
        staff: [
          { staffId: 'x', schedule, blocked: [] },
          { staffId: 'y', schedule, blocked: [] },
        ],
      }),
    );
    expect(slots[0]!.staffIds).toEqual(['x', 'y']);
  });
});

describe('DST transitions in Europe/Kyiv', () => {
  // 2026-03-29 (last Sunday of March): 03:00 EET -> 04:00 EEST, the day has 23 hours.
  // 2026-10-25 (last Sunday of October): 04:00 EEST -> 03:00 EET, the day has 25 hours.
  const night = everyDay(day(['00:00', '06:00']));
  const hourly = { slotStepMinutes: 60, minLeadMinutes: 0, horizonDays: 400 };
  const farPast = Date.parse('2026-01-01T00:00:00Z');

  it('maps wall-clock hours to the right UTC offset on both sides of spring-forward', () => {
    expect(new Date(at('2026-03-28', '10:00')).toISOString()).toBe('2026-03-28T08:00:00.000Z'); // UTC+2
    expect(new Date(at('2026-03-29', '10:00')).toISOString()).toBe('2026-03-29T07:00:00.000Z'); // UTC+3
    const slots = computeSlots(
      query({
        date: '2026-03-29',
        now: farPast,
        rules: hourly,
        staff: [{ staffId: 'a', schedule: everyDay(day(['10:00', '12:00'])), blocked: [] }],
      }),
    );
    expect(slots.map((s) => new Date(s.start).toISOString())).toEqual([
      '2026-03-29T07:00:00.000Z',
      '2026-03-29T08:00:00.000Z',
    ]);
  });

  it('spring-forward: the skipped hour 03:00-04:00 produces no slots, the window is 5 real hours', () => {
    const slots = computeSlots(
      query({
        date: '2026-03-29',
        now: farPast,
        rules: hourly,
        staff: [{ staffId: 'a', schedule: night, blocked: [] }],
      }),
    );
    expect(slots.map((s) => formatTime(s.start, TZ))).toEqual([
      '00:00',
      '01:00',
      '02:00',
      '04:00',
      '05:00',
    ]);
    expect(slots.every((s) => s.end - s.start === 3_600_000)).toBe(true);
  });

  it('fall-back: the repeated hour yields two distinct instants, the window is 7 real hours', () => {
    const slots = computeSlots(
      query({
        date: '2026-10-25',
        now: farPast,
        rules: hourly,
        staff: [{ staffId: 'a', schedule: night, blocked: [] }],
      }),
    );
    expect(slots.map((s) => formatTime(s.start, TZ))).toEqual([
      '00:00',
      '01:00',
      '02:00',
      '03:00',
      '03:00',
      '04:00',
      '05:00',
    ]);
    expect(new Set(slots.map((s) => s.start)).size).toBe(7);
    expect(new Date(at('2026-10-25', '10:00')).toISOString()).toBe('2026-10-25T08:00:00.000Z'); // back to UTC+2
  });

  it('fall-back: a booking spanning the transition blocks exactly its real duration', () => {
    // 02:00 local (UTC+3) + 2 real hours = 03:00 local in UTC+2 (the second 03:00).
    const start = Date.parse('2026-10-24T23:00:00Z'); // 02:00 EEST
    const blocked = [{ start, end: start + 2 * 3_600_000 }];
    const slots = computeSlots(
      query({
        date: '2026-10-25',
        now: farPast,
        rules: hourly,
        staff: [{ staffId: 'a', schedule: night, blocked }],
      }),
    );
    expect(slots.map((s) => new Date(s.start).toISOString())).toEqual([
      '2026-10-24T21:00:00.000Z', // 00:00 EEST
      '2026-10-24T22:00:00.000Z', // 01:00 EEST
      '2026-10-25T01:00:00.000Z', // 03:00 EET (second occurrence)
      '2026-10-25T02:00:00.000Z', // 04:00 EET
      '2026-10-25T03:00:00.000Z', // 05:00 EET
    ]);
  });

  it('regular business hours have the same number of slots on DST days and normal days', () => {
    const schedule = everyDay(day(['10:00', '19:00'], ['14:00', '14:45']));
    const count = (date: string) =>
      computeSlots(
        query({
          date,
          now: farPast,
          rules: { ...hourly, slotStepMinutes: 15 },
          staff: [{ staffId: 'a', schedule, blocked: [] }],
        }),
      ).length;
    expect(count('2026-03-29')).toBe(count('2026-03-22'));
    expect(count('2026-10-25')).toBe(count('2026-10-18'));
  });

  it("workWindows converts each window with that date's offset", () => {
    const [w] = workWindows('2026-10-25', everyDay(day(['00:00', '06:00'])), TZ);
    expect((w!.end - w!.start) / 3_600_000).toBe(7);
    const [s] = workWindows('2026-03-29', everyDay(day(['00:00', '06:00'])), TZ);
    expect((s!.end - s!.start) / 3_600_000).toBe(5);
  });
});

describe('pickStaff', () => {
  it('chooses the least loaded candidate, ties broken by order', () => {
    expect(
      pickStaff(
        ['a', 'b', 'c'],
        new Map([
          ['a', 3],
          ['b', 1],
          ['c', 1],
        ]),
      ),
    ).toBe('b');
    expect(pickStaff(['a', 'b'], new Map())).toBe('a');
  });
  it('rejects an empty candidate list', () => {
    expect(() => pickStaff([], new Map())).toThrow();
  });
});
