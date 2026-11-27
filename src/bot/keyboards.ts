import { InlineKeyboard } from 'grammy';
import { DateTime, Info } from 'luxon';
import type { Slot } from '../domain/availability.ts';
import { addMonths, monthBounds } from '../domain/time.ts';
import type { Lang, LocalDate } from '../domain/types.ts';
import type { Action } from './callback-data.ts';
import { encode } from './callback-data.ts';
import type { Formatter } from './format.ts';
import type { Messages } from './i18n/index.ts';

const NOOP = encode({ t: 'noop' });
const BLANK = ' ';

export function btn(text: string, action: Action) {
  return InlineKeyboard.text(text, encode(action));
}

export function mainMenu(t: Messages, miniAppUrl: string | undefined): InlineKeyboard {
  const kb = new InlineKeyboard()
    .add(btn(t.menuBook, { t: 'services' }))
    .row()
    .add(btn(t.menuMyBookings, { t: 'my' }));
  if (miniAppUrl) kb.row().webApp(t.menuMiniApp, miniAppUrl);
  return kb
    .row()
    .add(btn(t.menuInfo, { t: 'info' }))
    .add(btn(t.menuLanguage, { t: 'lang', lang: t.locale === 'uk' ? 'en' : 'uk' }));
}

export function languages(): InlineKeyboard {
  return new InlineKeyboard()
    .add(btn('Українська', { t: 'lang', lang: 'uk' }))
    .add(btn('English', { t: 'lang', lang: 'en' }));
}

export interface CalendarOptions {
  month: string; // yyyy-MM
  available: ReadonlySet<LocalDate>;
  firstDate: LocalDate; // today
  lastDate: LocalDate; // horizon
  lang: Lang;
  day: (date: LocalDate) => Action;
  page: (month: string) => Action;
  back: Action;
  t: Messages;
}

/** Month grid, Monday first. Days without free time are inert. */
export function calendar(o: CalendarOptions): InlineKeyboard {
  const kb = new InlineKeyboard();
  const { first, last } = monthBounds(o.month);
  const title = DateTime.fromISO(first).setLocale(o.lang).toFormat('LLLL yyyy');
  const canPrev = first > o.firstDate;
  const canNext = last < o.lastDate;
  kb.add(
    canPrev ? btn('‹', o.page(addMonths(o.month, -1))) : InlineKeyboard.text(BLANK, NOOP),
    InlineKeyboard.text(title, NOOP),
    canNext ? btn('›', o.page(addMonths(o.month, 1))) : InlineKeyboard.text(BLANK, NOOP),
  ).row();
  kb.add(
    ...Info.weekdays('short', { locale: o.lang }).map((d) =>
      InlineKeyboard.text(d.slice(0, 2), NOOP),
    ),
  ).row();

  const start = DateTime.fromISO(first);
  let week: ReturnType<typeof InlineKeyboard.text>[] = [];
  for (let i = 1; i < start.weekday; i++) week.push(InlineKeyboard.text(BLANK, NOOP));
  for (let d = start; d.toISODate()! <= last; d = d.plus({ days: 1 })) {
    const date = d.toISODate()!;
    week.push(
      o.available.has(date) ? btn(String(d.day), o.day(date)) : InlineKeyboard.text('·', NOOP),
    );
    if (week.length === 7) {
      kb.add(...week).row();
      week = [];
    }
  }
  if (week.length) {
    while (week.length < 7) week.push(InlineKeyboard.text(BLANK, NOOP));
    kb.add(...week).row();
  }
  return kb.add(btn(o.t.back, o.back));
}

export function slotGrid(
  slots: Slot[],
  fmt: Formatter,
  action: (slot: Slot) => Action,
  back: Action,
  t: Messages,
  perRow = 4,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  slots.forEach((s, i) => {
    kb.add(btn(fmt.time(s.start), action(s)));
    if ((i + 1) % perRow === 0) kb.row();
  });
  if (slots.length % perRow !== 0) kb.row();
  return kb.add(btn(t.back, back));
}

export function backOnly(t: Messages, to: Action): InlineKeyboard {
  return new InlineKeyboard().add(btn(t.back, to));
}
