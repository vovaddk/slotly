/**
 * Compact, validated inline-keyboard callback data.
 *
 * The booking flow is stateless: each button carries the full state needed for the next step
 * (service, staff, date or start time), so no session storage is needed and old messages keep
 * working after a restart. Telegram limits callback data to 64 bytes, so values are compacted:
 *   date   2026-12-01        -> 20261201
 *   month  2026-12           -> 202612
 *   start  epoch ms (UTC)    -> epoch minutes in base36 (e.g. "q8z2kw", unambiguous across DST)
 * Every decoded field is validated; anything else decodes to `null` ("outdated button").
 */
import type { LocalDate } from '../domain/types.ts';

export type Action =
  | { t: 'menu' }
  | { t: 'info' }
  | { t: 'lang'; lang: 'uk' | 'en' }
  | { t: 'services' }
  | { t: 'svc'; svc: string }
  | { t: 'cal'; svc: string; staff: string; month: string }
  | { t: 'day'; svc: string; staff: string; date: LocalDate }
  | { t: 'slot'; svc: string; staff: string; start: number }
  | { t: 'book'; svc: string; staff: string; start: number }
  | { t: 'wait'; svc: string; staff: string; date: LocalDate }
  | { t: 'my' }
  | { t: 'bk'; id: number }
  | { t: 'cx'; id: number }
  | { t: 'cxy'; id: number }
  | { t: 'rs'; id: number; month: string }
  | { t: 'rsd'; id: number; date: LocalDate }
  | { t: 'rst'; id: number; start: number }
  | { t: 'rsy'; id: number; start: number }
  | { t: 'att'; id: number; status: 'completed' | 'no_show' }
  | { t: 'agd'; date: LocalDate }
  | { t: 'blk'; staff: string; span: 'today' | 'tomorrow' }
  | { t: 'noop' };

export const MAX_CALLBACK_BYTES = 64;

const ID = /^[a-z0-9-]{1,12}$/;
const STAFF = /^(\*|[a-z0-9-]{1,12})$/;
const NUM = /^\d{1,10}$/;
const DATE = /^(\d{4})(\d{2})(\d{2})$/;
const MONTH = /^(\d{4})(\d{2})$/;
const B36 = /^[0-9a-z]{1,8}$/;

const packDate = (d: LocalDate) => d.replaceAll('-', '');
const packMonth = (m: string) => m.replace('-', '');
const packStart = (ms: number) => Math.floor(ms / 60_000).toString(36);

function unpackDate(s: string | undefined): LocalDate | null {
  const m = s ? DATE.exec(s) : null;
  if (!m) return null;
  const [, y, mo, d] = m;
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) return null;
  return `${y}-${mo}-${d}`;
}
function unpackMonth(s: string | undefined): string | null {
  const m = s ? MONTH.exec(s) : null;
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return `${m[1]}-${m[2]}`;
}
function unpackStart(s: string | undefined): number | null {
  if (!s || !B36.test(s)) return null;
  const minutes = parseInt(s, 36);
  return Number.isSafeInteger(minutes) ? minutes * 60_000 : null;
}
function unpackId(s: string | undefined): number | null {
  return s && NUM.test(s) ? Number(s) : null;
}
const isId = (s: string | undefined): s is string => s !== undefined && ID.test(s);
const isStaff = (s: string | undefined): s is string => s !== undefined && STAFF.test(s);

export function encode(a: Action): string {
  let data: string;
  switch (a.t) {
    case 'menu':
    case 'info':
    case 'services':
    case 'my':
    case 'noop':
      data = a.t;
      break;
    case 'lang':
      data = `lang:${a.lang}`;
      break;
    case 'svc':
      data = `svc:${a.svc}`;
      break;
    case 'cal':
      data = `cal:${a.svc}:${a.staff}:${packMonth(a.month)}`;
      break;
    case 'day':
    case 'wait':
      data = `${a.t}:${a.svc}:${a.staff}:${packDate(a.date)}`;
      break;
    case 'slot':
    case 'book':
      data = `${a.t}:${a.svc}:${a.staff}:${packStart(a.start)}`;
      break;
    case 'bk':
    case 'cx':
    case 'cxy':
      data = `${a.t}:${a.id}`;
      break;
    case 'rs':
      data = `rs:${a.id}:${packMonth(a.month)}`;
      break;
    case 'rsd':
      data = `rsd:${a.id}:${packDate(a.date)}`;
      break;
    case 'rst':
    case 'rsy':
      data = `${a.t}:${a.id}:${packStart(a.start)}`;
      break;
    case 'att':
      data = `att:${a.id}:${a.status === 'completed' ? 'c' : 'n'}`;
      break;
    case 'agd':
      data = `agd:${packDate(a.date)}`;
      break;
    case 'blk':
      data = `blk:${a.staff}:${a.span === 'today' ? 'd' : 't'}`;
      break;
  }
  if (Buffer.byteLength(data, 'utf8') > MAX_CALLBACK_BYTES) {
    throw new RangeError(`callback data too long (${data.length}): ${data}`);
  }
  return data;
}

export function decode(data: string | undefined): Action | null {
  if (!data || Buffer.byteLength(data, 'utf8') > MAX_CALLBACK_BYTES) return null;
  const [t = '', a, b, c, ...rest] = data.split(':');
  if (rest.length > 0) return null;
  switch (t) {
    case 'menu':
    case 'info':
    case 'services':
    case 'my':
    case 'noop':
      return a === undefined ? { t } : null;
    case 'lang':
      return a === 'uk' || a === 'en' ? { t, lang: a } : null;
    case 'svc':
      return isId(a) && b === undefined ? { t, svc: a } : null;
    case 'cal': {
      const month = unpackMonth(c);
      return isId(a) && isStaff(b) && month ? { t, svc: a, staff: b, month } : null;
    }
    case 'day':
    case 'wait': {
      const date = unpackDate(c);
      return isId(a) && isStaff(b) && date ? { t, svc: a, staff: b, date } : null;
    }
    case 'slot':
    case 'book': {
      const start = unpackStart(c);
      return isId(a) && isStaff(b) && start !== null ? { t, svc: a, staff: b, start } : null;
    }
    case 'bk':
    case 'cx':
    case 'cxy': {
      const id = unpackId(a);
      return id !== null && b === undefined ? { t, id } : null;
    }
    case 'rs': {
      const id = unpackId(a);
      const month = unpackMonth(b);
      return id !== null && month && c === undefined ? { t, id, month } : null;
    }
    case 'rsd': {
      const id = unpackId(a);
      const date = unpackDate(b);
      return id !== null && date && c === undefined ? { t, id, date } : null;
    }
    case 'rst':
    case 'rsy': {
      const id = unpackId(a);
      const start = unpackStart(b);
      return id !== null && start !== null && c === undefined ? { t, id, start } : null;
    }
    case 'att': {
      const id = unpackId(a);
      if (id === null || c !== undefined) return null;
      if (b === 'c') return { t, id, status: 'completed' };
      if (b === 'n') return { t, id, status: 'no_show' };
      return null;
    }
    case 'agd': {
      const date = unpackDate(a);
      return date && b === undefined ? { t, date } : null;
    }
    case 'blk':
      if (!isId(a) || c !== undefined) return null;
      if (b === 'd') return { t, staff: a, span: 'today' };
      if (b === 't') return { t, staff: a, span: 'tomorrow' };
      return null;
    default:
      return null;
  }
}
