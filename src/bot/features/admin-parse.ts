import { addDays, isLocalDate, parseClock } from '../../domain/time.ts';
import type { LocalDate, MinuteRange } from '../../domain/types.ts';

/** Accepts today/tomorrow (en/uk), yyyy-mm-dd and dd.mm (next occurrence). */
export function parseDateArg(arg: string | undefined, today: LocalDate): LocalDate | null {
  if (!arg) return null;
  const a = arg.trim().toLowerCase();
  if (a === 'today' || a === 'сьогодні') return today;
  if (a === 'tomorrow' || a === 'завтра') return addDays(today, 1);
  if (isLocalDate(a)) return a;
  const m = /^(\d{1,2})\.(\d{1,2})$/.exec(a);
  if (m) {
    const year = Number(today.slice(0, 4));
    const dd = m[1]!.padStart(2, '0');
    const mm = m[2]!.padStart(2, '0');
    const candidate = `${year}-${mm}-${dd}`;
    if (!isLocalDate(candidate)) return null;
    return candidate < today ? `${year + 1}-${mm}-${dd}` : candidate;
  }
  return null;
}

export interface BlockArgs {
  date: LocalDate;
  range: MinuteRange | 'all';
  staffId: string | undefined;
  reason: string | undefined;
}

/** `/block <date> <HH:mm-HH:mm|all> [staffId] [reason...]` */
export function parseBlockArgs(
  text: string,
  today: LocalDate,
  knownStaff: string[],
): BlockArgs | null {
  const [dateArg, rangeArg, ...rest] = text.trim().split(/\s+/);
  const date = parseDateArg(dateArg, today);
  if (!date || !rangeArg) return null;

  let range: BlockArgs['range'];
  if (rangeArg.toLowerCase() === 'all') {
    range = 'all';
  } else {
    const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(rangeArg);
    if (!m) return null;
    try {
      range = { start: parseClock(m[1]!), end: parseClock(m[2]!) };
    } catch {
      return null;
    }
    if (range.end <= range.start) return null;
  }

  let staffId: string | undefined;
  if (rest[0] && knownStaff.includes(rest[0])) staffId = rest.shift();
  const reason = rest.join(' ').trim() || undefined;
  return { date, range, staffId, reason };
}
