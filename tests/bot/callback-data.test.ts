import { describe, expect, it } from 'vitest';
import type { Action } from '../../src/bot/callback-data.ts';
import { decode, encode, MAX_CALLBACK_BYTES } from '../../src/bot/callback-data.ts';
import { parseBlockArgs, parseDateArg } from '../../src/bot/features/admin-parse.ts';

const start = Date.parse('2026-12-01T08:15:00Z');

const samples: Action[] = [
  { t: 'menu' },
  { t: 'info' },
  { t: 'services' },
  { t: 'my' },
  { t: 'noop' },
  { t: 'lang', lang: 'en' },
  { t: 'svc', svc: 'cut' },
  { t: 'cal', svc: 'cut', staff: '*', month: '2026-12' },
  { t: 'day', svc: 'cut', staff: 'oleh', date: '2026-12-01' },
  { t: 'slot', svc: 'cut', staff: '*', start },
  { t: 'book', svc: 'combo', staff: 'taras', start },
  { t: 'wait', svc: 'cut', staff: '*', date: '2026-12-31' },
  { t: 'bk', id: 42 },
  { t: 'cx', id: 42 },
  { t: 'cxy', id: 42 },
  { t: 'rs', id: 42, month: '2027-01' },
  { t: 'rsd', id: 42, date: '2027-01-05' },
  { t: 'rst', id: 42, start },
  { t: 'rsy', id: 42, start },
  { t: 'att', id: 7, status: 'completed' },
  { t: 'att', id: 7, status: 'no_show' },
  { t: 'agd', date: '2026-12-01' },
  { t: 'blk', staff: 'oleh', span: 'today' },
  { t: 'blk', staff: 'oleh', span: 'tomorrow' },
];

describe('callback data codec', () => {
  it.each(samples)('round-trips %o', (action) => {
    expect(decode(encode(action))).toEqual(action);
  });

  it('stays far below the 64-byte limit in the worst case', () => {
    const longest = encode({
      t: 'book',
      svc: 'abcdefghijkl',
      staff: 'abcdefghijkl',
      start: Date.parse('2099-12-31T23:45:00Z'),
    });
    expect(Buffer.byteLength(longest)).toBeLessThanOrEqual(40);
    expect(MAX_CALLBACK_BYTES).toBe(64);
  });

  it('encodes start times as whole minutes (unambiguous across DST)', () => {
    const data = encode({ t: 'slot', svc: 'cut', staff: '*', start });
    expect(data).toBe(`slot:cut:*:${(start / 60_000).toString(36)}`);
  });

  it.each([
    undefined,
    '',
    'unknown',
    'menu:extra',
    'svc:CUT',
    'svc:a/b',
    'cal:cut:*:202613',
    'day:cut:oleh:20261332',
    'slot:cut:*:!!',
    'bk:abc',
    'att:1:x',
    'lang:de',
    'blk:oleh:x',
    'x'.repeat(65),
    'svc:cut:more:fields:here',
  ])('rejects invalid data %j', (data) => {
    expect(decode(data)).toBeNull();
  });

  it('refuses to encode data that would exceed the limit', () => {
    expect(() => encode({ t: 'svc', svc: 'x'.repeat(70) })).toThrow(RangeError);
  });
});

describe('admin argument parsing', () => {
  const today = '2026-12-01';
  it('parses relative, ISO and dd.mm dates', () => {
    expect(parseDateArg('today', today)).toBe('2026-12-01');
    expect(parseDateArg('завтра', today)).toBe('2026-12-02');
    expect(parseDateArg('2026-12-24', today)).toBe('2026-12-24');
    expect(parseDateArg('5.12', today)).toBe('2026-12-05');
    expect(parseDateArg('15.01', today)).toBe('2027-01-15'); // already passed this year
    expect(parseDateArg('31.02', today)).toBeNull();
    expect(parseDateArg('soon', today)).toBeNull();
  });

  it('parses /block arguments', () => {
    expect(
      parseBlockArgs('tomorrow 14:00-16:00 oleh dentist visit', today, ['oleh', 'taras']),
    ).toEqual({
      date: '2026-12-02',
      range: { start: 14 * 60, end: 16 * 60 },
      staffId: 'oleh',
      reason: 'dentist visit',
    });
    expect(parseBlockArgs('2026-12-05 all', today, ['oleh'])).toEqual({
      date: '2026-12-05',
      range: 'all',
      staffId: undefined,
      reason: undefined,
    });
    expect(parseBlockArgs('today 16:00-14:00', today, [])).toBeNull();
    expect(parseBlockArgs('today', today, [])).toBeNull();
    expect(parseBlockArgs('today 25:00-26:00', today, [])).toBeNull();
  });
});
