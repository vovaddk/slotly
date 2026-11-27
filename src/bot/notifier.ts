import type { Api } from 'grammy';
import { InlineKeyboard } from 'grammy';
import type { UserRepository } from '../db/repositories/users.ts';
import type { WaitlistEntry } from '../db/repositories/waitlist.ts';
import type { Catalog } from '../domain/catalog.ts';
import { addDays, localDateOf } from '../domain/time.ts';
import type { Booking, Lang } from '../domain/types.ts';
import type { Clock } from '../lib/clock.ts';
import type { Logger } from '../lib/logger.ts';
import type { Notifier } from '../services/ports.ts';
import { encode } from './callback-data.ts';
import { Formatter } from './format.ts';
import { esc, messages } from './i18n/index.ts';

/** Telegram implementation of the Notifier port. Each recipient gets their own language. */
export class TelegramNotifier implements Notifier {
  private readonly api: Api;
  private readonly catalog: Catalog;
  private readonly users: UserRepository;
  private readonly clock: Clock;
  private readonly logger: Logger;
  private readonly botUsername: () => string;
  private readonly fmt: Formatter;

  constructor(deps: {
    api: Api;
    catalog: Catalog;
    users: UserRepository;
    clock: Clock;
    logger: Logger;
    botUsername: () => string;
  }) {
    this.api = deps.api;
    this.catalog = deps.catalog;
    this.users = deps.users;
    this.clock = deps.clock;
    this.logger = deps.logger;
    this.botUsername = deps.botUsername;
    this.fmt = new Formatter(deps.catalog);
  }

  private langOf(telegramId: number): Lang {
    return this.users.get(telegramId)?.language ?? this.catalog.config.business.defaultLanguage;
  }

  private async send(chatId: number, text: string, keyboard?: InlineKeyboard): Promise<void> {
    await this.api.sendMessage(chatId, text, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  }

  /** Staff notifications are fan-out and best-effort: one unreachable admin must not block others. */
  private async toStaff(b: Booking, render: (lang: Lang) => string): Promise<void> {
    for (const id of this.catalog.notificationRecipients(b.staffId)) {
      try {
        await this.send(id, render(this.langOf(id)));
      } catch (err) {
        this.logger.warn({ err, to: id, bookingId: b.id }, 'staff notification failed');
      }
    }
  }

  private staffFields(b: Booking, lang: Lang) {
    const t = messages(lang);
    return {
      service: this.fmt.serviceName(b.serviceId, lang),
      staff: this.fmt.staffName(b.staffId, lang, t),
      when: this.fmt.when(b.startAt, lang),
      customer: this.fmt.customer(this.users.get(b.userId), b.userId),
    };
  }

  async bookingConfirmed(b: Booking): Promise<void> {
    await this.toStaff(b, (lang) => messages(lang).staffNewBooking(this.staffFields(b, lang)));
  }

  async bookingCancelled(b: Booking, by: 'customer' | 'staff'): Promise<void> {
    await this.toStaff(b, (lang) => messages(lang).staffCancelled(this.staffFields(b, lang)));
    if (by === 'staff') {
      const lang = this.langOf(b.userId);
      await this.send(
        b.userId,
        messages(lang).cancelledByBusiness({
          service: this.fmt.serviceName(b.serviceId, lang),
          when: this.fmt.when(b.startAt, lang),
          refund: b.paymentChargeId !== null,
        }),
      );
    }
  }

  async bookingRescheduled(b: Booking, previousStartAt: number): Promise<void> {
    await this.toStaff(b, (lang) =>
      messages(lang).staffRescheduled({
        ...this.staffFields(b, lang),
        from: this.fmt.when(previousStartAt, lang),
        to: this.fmt.when(b.startAt, lang),
      }),
    );
  }

  async reminder(b: Booking, minutesBefore: number): Promise<void> {
    const lang = this.langOf(b.userId);
    const t = messages(lang);
    const tz = this.catalog.timezone;
    const today = localDateOf(this.clock.now(), tz);
    const day = localDateOf(b.startAt, tz);
    let inWhen: string;
    if (day !== today)
      inWhen = day === addDays(today, 1) ? t.reminderTomorrow : esc(this.fmt.date(day, lang));
    else if (minutesBefore <= 180)
      inWhen = t.reminderSoon({ hours: Math.max(1, Math.round(minutesBefore / 60)) });
    else inWhen = t.reminderToday;
    const kb = new InlineKeyboard().text(t.menuMyBookings, encode({ t: 'bk', id: b.id }));
    await this.send(
      b.userId,
      t.reminder({
        inWhen,
        time: this.fmt.time(b.startAt),
        service: this.fmt.serviceName(b.serviceId, lang),
        staff: this.fmt.staffName(b.staffId, lang, t),
        address: esc(this.catalog.config.business.address),
      }),
      kb,
    );
  }

  async waitlistOffer(entry: WaitlistEntry): Promise<void> {
    const lang = this.langOf(entry.userId);
    const t = messages(lang);
    const link = `https://t.me/${this.botUsername()}?start=wl${entry.id}`;
    await this.send(
      entry.userId,
      t.waitlistOffer({
        service: this.fmt.serviceName(entry.serviceId, lang),
        date: esc(this.fmt.date(entry.date, lang)),
      }),
      new InlineKeyboard().url(t.waitlistOfferButton, link),
    );
  }

  async holdExpired(b: Booking): Promise<void> {
    const lang = this.langOf(b.userId);
    await this.send(
      b.userId,
      messages(lang).holdExpired({
        service: this.fmt.serviceName(b.serviceId, lang),
        when: this.fmt.when(b.startAt, lang),
      }),
    );
  }

  async depositRefunded(b: Booking): Promise<void> {
    const lang = this.langOf(b.userId);
    await this.send(b.userId, messages(lang).depositRefunded({ stars: b.depositStars }));
  }
}
