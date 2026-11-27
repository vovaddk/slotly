import { DateTime } from 'luxon';
import type { Catalog } from '../domain/catalog.ts';
import type { Booking, Lang, LocalDate, StaffChoice } from '../domain/types.ts';
import { ANY_STAFF } from '../domain/types.ts';
import type { Messages } from './i18n/index.ts';
import { esc } from './i18n/index.ts';

/** Display helpers shared by handlers and the notifier. All output is HTML-escaped. */
export class Formatter {
  private readonly catalog: Catalog;

  constructor(catalog: Catalog) {
    this.catalog = catalog;
  }

  private get tz() {
    return this.catalog.timezone;
  }

  price(uah: number, lang: Lang): string {
    const n = new Intl.NumberFormat(lang === 'uk' ? 'uk-UA' : 'en-US').format(uah);
    return lang === 'uk' ? `${n} ₴` : `₴${n}`;
  }

  time(instant: number): string {
    return DateTime.fromMillis(instant, { zone: this.tz }).toFormat('HH:mm');
  }

  /** "Tue, 1 Dec, 14:00" */
  when(instant: number, lang: Lang): string {
    return DateTime.fromMillis(instant, { zone: this.tz })
      .setLocale(lang)
      .toFormat('ccc, d LLL, HH:mm');
  }

  /** "Tuesday, 1 December" */
  date(date: LocalDate, lang: Lang): string {
    return DateTime.fromISO(date).setLocale(lang).toFormat('cccc, d LLLL');
  }

  serviceName(serviceId: string, lang: Lang): string {
    return esc(this.catalog.findService(serviceId)?.name[lang] ?? serviceId);
  }

  staffName(staff: StaffChoice, lang: Lang, t: Messages): string {
    if (staff === ANY_STAFF) return esc(t.anyStaff);
    return esc(this.catalog.findStaff(staff)?.name[lang] ?? staff);
  }

  customer(
    user: { firstName: string; username: string | null } | undefined,
    userId: number,
  ): string {
    if (!user) return `id ${userId}`;
    return esc(
      user.username ? `${user.firstName} (@${user.username})` : user.firstName || `id ${userId}`,
    );
  }

  bookingSummary(b: Booking, lang: Lang, t: Messages) {
    return {
      service: this.serviceName(b.serviceId, lang),
      staff: this.staffName(b.staffId, lang, t),
      when: this.when(b.startAt, lang),
      price: this.price(b.priceUah, lang),
    };
  }
}
