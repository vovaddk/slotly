import './styles.css';
import type { BookingDto, Bootstrap, ServiceDto, SlotDto } from './api.ts';
import { api, ApiError } from './api.ts';
import { h } from './dom.ts';
import type { Dict } from './i18n.ts';
import { dictionaries } from './i18n.ts';
import {
  alertDialog,
  backButton,
  confirmDialog,
  haptic,
  initTelegram,
  mainButton,
  openInvoice,
} from './telegram.ts';

/** Screens form a stack; Telegram's BackButton pops it. */
type Screen =
  | { name: 'home'; tab: 'book' | 'mine' }
  | { name: 'staff'; service: ServiceDto }
  | { name: 'date'; service: ServiceDto; staffId: string; month: string; reschedule?: BookingDto }
  | { name: 'time'; service: ServiceDto; staffId: string; date: string; reschedule?: BookingDto }
  | { name: 'confirm'; service: ServiceDto; staffId: string; date: string; slot: SlotDto }
  | { name: 'done'; booking: BookingDto; title: string; hint: string };

const root = document.getElementById('app')!;
let boot: Bootstrap;
let t: Dict;
const stack: Screen[] = [];

function money(uah: number): string {
  return new Intl.NumberFormat(t.locale, {
    style: 'currency',
    currency: boot.business.currency,
    maximumFractionDigits: 0,
  }).format(uah);
}
function longDate(date: string): string {
  return new Intl.DateTimeFormat(t.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}
function when(instant: number): string {
  return new Intl.DateTimeFormat(t.locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: boot.business.timezone,
  }).format(instant);
}
/** yyyy-MM of an instant in the business time zone (not UTC). */
function localMonth(instant: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: boot.business.timezone,
    year: 'numeric',
    month: '2-digit',
  }).format(instant);
}
const staffName = (service: ServiceDto, id: string) =>
  id === '*' ? t.anyStaff : (service.staff.find((s) => s.id === id)?.name ?? id);

/** Wraps an async click handler: failures become an alert instead of an unhandled rejection. */
function onTap(fn: () => Promise<unknown>): () => void {
  return () => {
    fn().catch((err: unknown) => {
      haptic.error();
      alertDialog(err instanceof ApiError ? err.message : t.error);
    });
  };
}

// ------------------------------------------------------------------ navigation

function push(screen: Screen): void {
  haptic.select();
  stack.push(screen);
  void render();
}
function replaceTop(screen: Screen): void {
  stack[stack.length - 1] = screen;
  void render();
}
function back(): void {
  if (stack.length > 1) stack.pop();
  void render();
}
function resetTo(screen: Screen): void {
  stack.length = 0;
  stack.push(screen);
  void render();
}

async function render(): Promise<void> {
  const screen = stack.at(-1)!;
  mainButton.hide();
  backButton.set(stack.length > 1 ? back : null);
  const view = h('main', { class: 'screen' }, h('div', { class: 'loader' }));
  root.replaceChildren(view);
  try {
    view.replaceChildren(...(await renderScreen(screen)));
  } catch (err) {
    view.replaceChildren(errorView(err));
  }
}

function errorView(err: unknown): HTMLElement {
  haptic.error();
  const msg =
    err instanceof ApiError ? (err.status === 401 ? t.sessionExpired : err.message) : t.error;
  return h('p', { class: 'empty' }, msg);
}

function renderScreen(s: Screen): Promise<Node[]> | Node[] {
  switch (s.name) {
    case 'home':
      return homeView(s.tab);
    case 'staff':
      return staffView(s.service);
    case 'date':
      return dateView(s);
    case 'time':
      return timeView(s);
    case 'confirm':
      return confirmView(s);
    case 'done':
      return doneView(s);
  }
}

// ------------------------------------------------------------------ views

async function homeView(tab: 'book' | 'mine'): Promise<Node[]> {
  const tabs = h(
    'div',
    { class: 'tabs', role: 'tablist' },
    h(
      'button',
      {
        class: tab === 'book' ? 'active' : '',
        role: 'tab',
        onclick: () => replaceTop({ name: 'home', tab: 'book' }),
      },
      t.tabBook,
    ),
    h(
      'button',
      {
        class: tab === 'mine' ? 'active' : '',
        role: 'tab',
        onclick: () => replaceTop({ name: 'home', tab: 'mine' }),
      },
      t.tabMine,
    ),
  );
  const header = h(
    'header',
    { class: 'hero' },
    h('h1', {}, boot.business.name),
    h('p', { class: 'hint' }, boot.business.address),
  );
  if (tab === 'mine') return [header, tabs, ...(await myBookingsView())];

  const list = h('ul', { class: 'list' });
  for (const service of boot.services) {
    list.append(
      h(
        'li',
        {},
        h(
          'button',
          {
            class: 'row',
            onclick: () =>
              service.staff.length === 1
                ? push({
                    name: 'date',
                    service,
                    staffId: service.staff[0]!.id,
                    month: boot.today.slice(0, 7),
                  })
                : push({ name: 'staff', service }),
          },
          h(
            'span',
            { class: 'row-main' },
            h('span', { class: 'title' }, service.name),
            h(
              'span',
              { class: 'hint' },
              t.minutes(service.durationMinutes),
              service.depositStars ? ` · ${t.deposit(service.depositStars)}` : '',
            ),
          ),
          h('span', { class: 'price' }, money(service.priceUah)),
        ),
      ),
    );
  }
  return [header, tabs, h('h2', { class: 'section' }, t.chooseService), list];
}

function staffView(service: ServiceDto): Node[] {
  const month = boot.today.slice(0, 7);
  const option = (id: string, name: string, hint: string) =>
    h(
      'li',
      {},
      h(
        'button',
        { class: 'row', onclick: () => push({ name: 'date', service, staffId: id, month }) },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, id === '*' ? '★' : name.slice(0, 1)),
        h(
          'span',
          { class: 'row-main' },
          h('span', { class: 'title' }, name),
          h('span', { class: 'hint' }, hint),
        ),
        h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'),
      ),
    );
  return [
    h('h2', { class: 'section' }, service.name),
    h('p', { class: 'hint pad' }, t.chooseStaff),
    h(
      'ul',
      { class: 'list' },
      option('*', t.anyStaff, t.anyStaffHint),
      ...service.staff.map((s) => option(s.id, s.name, s.title)),
    ),
  ];
}

async function dateView(s: Extract<Screen, { name: 'date' }>): Promise<Node[]> {
  const { days } = await api.days(s.service.id, s.staffId, s.month);
  const available = new Set(days);
  const [y, m] = s.month.split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7; // Monday first
  const shift = (delta: number) => {
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    replaceTop({ ...s, month: d.toISOString().slice(0, 7) });
  };
  const canPrev = s.month > boot.today.slice(0, 7);
  const canNext = s.month < boot.lastDate.slice(0, 7);

  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(t.locale, { weekday: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2024, 0, 1 + i)),
    ),
  );
  const grid = h(
    'div',
    { class: 'calendar', role: 'grid' },
    ...weekdays.map((w) => h('span', { class: 'weekday' }, w)),
  );
  for (let i = 0; i < offset; i++) grid.append(h('span'));
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${s.month}-${String(d).padStart(2, '0')}`;
    const free = available.has(date);
    grid.append(
      h(
        'button',
        {
          class: `day${free ? ' free' : ''}${date === boot.today ? ' today' : ''}`,
          disabled: !free,
          'aria-label': longDate(date),
          onclick: () =>
            push({
              name: 'time',
              service: s.service,
              staffId: s.staffId,
              date,
              reschedule: s.reschedule,
            }),
        },
        d,
      ),
    );
  }
  const title = new Intl.DateTimeFormat(t.locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(first);
  return [
    h(
      'h2',
      { class: 'section' },
      s.service.name,
      h('span', { class: 'hint' }, ` · ${staffName(s.service, s.staffId)}`),
    ),
    h(
      'div',
      { class: 'month' },
      h(
        'button',
        { class: 'icon', disabled: !canPrev, 'aria-label': '‹', onclick: () => shift(-1) },
        '‹',
      ),
      h('strong', {}, title),
      h(
        'button',
        { class: 'icon', disabled: !canNext, 'aria-label': '›', onclick: () => shift(1) },
        '›',
      ),
    ),
    grid,
  ];
}

async function timeView(s: Extract<Screen, { name: 'time' }>): Promise<Node[]> {
  const { slots } = await api.slots(s.service.id, s.staffId, s.date);
  const heading = h('h2', { class: 'section' }, longDate(s.date));
  if (slots.length === 0) {
    const join = h(
      'button',
      {
        class: 'secondary',
        onclick: onTap(async () => {
          await api.joinWaitlist(s.service.id, s.staffId, s.date);
          haptic.success();
          join.replaceWith(h('p', { class: 'hint pad' }, t.waitlistJoined));
        }),
      },
      t.joinWaitlist,
    );
    return [heading, h('p', { class: 'empty' }, t.noSlots), join];
  }
  const chips = h('div', { class: 'chips' });
  for (const slot of slots) {
    chips.append(
      h(
        'button',
        {
          class: 'chip',
          onclick: onTap(async () => {
            if (!s.reschedule)
              return push({
                name: 'confirm',
                service: s.service,
                staffId: s.staffId,
                date: s.date,
                slot,
              });
            haptic.select();
            if (!(await confirmDialog(`${t.rescheduleTo}: ${when(slot.startAt)}?`))) return;
            await api.reschedule(s.reschedule.id, slot.startAt).then(
              ({ booking }) => {
                haptic.success();
                resetTo({ name: 'done', booking, title: t.rescheduled, hint: t.bookedHint });
              },
              (err: unknown) => alertDialog(err instanceof ApiError ? err.message : t.error),
            );
          }),
        },
        slot.time,
      ),
    );
  }
  return [heading, h('p', { class: 'hint pad' }, t.chooseTime), chips];
}

function confirmView(s: Extract<Screen, { name: 'confirm' }>): Node[] {
  const { service, slot } = s;
  const deposit = service.depositStars > 0;
  const line = (label: string, value: string) =>
    h('div', { class: 'line' }, h('span', { class: 'hint' }, label), h('span', {}, value));
  mainButton.show(
    deposit ? t.payDeposit(service.depositStars) : t.confirm(money(service.priceUah)),
    () => void submit(),
  );

  async function submit() {
    mainButton.loading(true);
    try {
      const { booking, invoiceUrl } = await api.book(service.id, s.staffId, slot.startAt);
      if (invoiceUrl) {
        const status = await openInvoice(invoiceUrl);
        haptic.success();
        resetTo({
          name: 'done',
          booking,
          title: status === 'paid' ? t.booked : t.held,
          hint: t.bookedHint,
        });
        return;
      }
      haptic.success();
      resetTo({ name: 'done', booking, title: t.booked, hint: t.bookedHint });
    } catch (err) {
      haptic.error();
      mainButton.loading(false);
      alertDialog(err instanceof ApiError ? err.message : t.error);
      if (err instanceof ApiError && err.status === 409) back(); // fresh slot list
    }
  }

  const nodes: Node[] = [
    h('h2', { class: 'section' }, t.summary),
    h(
      'div',
      { class: 'card' },
      line(t.service, service.name),
      line(t.specialist, staffName(service, s.staffId)),
      line(t.when, `${longDate(s.date)}, ${slot.time}`),
      line(t.price, money(service.priceUah)),
    ),
  ];
  if (deposit)
    nodes.push(
      h(
        'p',
        { class: 'hint pad' },
        t.holdNote(boot.rules.paymentHoldMinutes, service.depositStars),
      ),
    );
  return nodes;
}

function doneView(s: Extract<Screen, { name: 'done' }>): Node[] {
  mainButton.show(t.done, () => resetTo({ name: 'home', tab: 'mine' }));
  return [
    h(
      'div',
      { class: 'done' },
      h('div', { class: 'check', 'aria-hidden': 'true' }, '✓'),
      h('h2', {}, s.title),
      h('p', {}, `${s.booking.serviceName} · ${s.booking.staffName}`),
      h('p', { class: 'title' }, when(s.booking.startAt)),
      h('p', { class: 'hint' }, s.hint),
    ),
  ];
}

async function myBookingsView(): Promise<Node[]> {
  const { bookings } = await api.myBookings();
  if (bookings.length === 0) return [h('p', { class: 'empty' }, t.noBookings)];
  return bookings.map((b) => {
    const service = boot.services.find((s) => s.id === b.serviceId);
    const actions = h('div', { class: 'actions' });
    if (b.canReschedule && service) {
      actions.append(
        h(
          'button',
          {
            class: 'secondary',
            onclick: () =>
              push({
                name: 'date',
                service,
                staffId: b.staffId,
                month: localMonth(b.startAt),
                reschedule: b,
              }),
          },
          t.reschedule,
        ),
      );
    }
    if (b.canCancel) {
      actions.append(
        h(
          'button',
          {
            class: 'destructive',
            onclick: onTap(async () => {
              if (
                !(await confirmDialog(
                  t.confirmCancel(b.freeCancel || !b.paid, boot.rules.freeCancelHours),
                ))
              )
                return;
              const res = await api.cancel(b.id).catch((err: unknown) => {
                alertDialog(err instanceof ApiError ? err.message : t.error);
                return null;
              });
              if (!res) return;
              haptic.success();
              alertDialog(t.cancelled(res.refundQueued));
              void render();
            }),
          },
          t.cancel,
        ),
      );
    }
    const status =
      b.status === 'pending_payment'
        ? t.pending
        : b.paid
          ? `${t.confirmed} · ${t.paid}`
          : t.confirmed;
    return h(
      'article',
      { class: 'card booking' },
      h(
        'div',
        { class: 'line' },
        h('strong', {}, when(b.startAt)),
        h('span', { class: `badge ${b.status}` }, status),
      ),
      h('p', {}, `${b.serviceName} · ${b.staffName}`),
      h('p', { class: 'hint' }, money(b.priceUah)),
      actions,
    );
  });
}

// ------------------------------------------------------------------ boot

async function start(): Promise<void> {
  initTelegram();
  t = dictionaries.en;
  root.replaceChildren(h('div', { class: 'loader' }));
  try {
    boot = await api.bootstrap();
  } catch (err) {
    root.replaceChildren(errorView(err));
    return;
  }
  t = dictionaries[boot.lang];
  document.documentElement.lang = boot.lang;
  resetTo({ name: 'home', tab: 'book' });
}

void start();
