import type { Catalog } from '../domain/catalog.ts';
import type { Booking, Lang } from '../domain/types.ts';
import { invoicePayload } from '../services/booking-service.ts';
import type { StarsInvoice } from '../services/ports.ts';
import { Formatter } from './format.ts';
import { messages } from './i18n/index.ts';

/** Builds the Telegram Stars invoice for a held booking (used by the chat flow and the Mini App). */
export function buildDepositInvoice(booking: Booking, catalog: Catalog, lang: Lang): StarsInvoice {
  const t = messages(lang);
  const fmt = new Formatter(catalog);
  // Invoice texts are plain text, not HTML, so use raw names.
  const service = catalog.service(booking.serviceId).name[lang];
  const staff = catalog.staffMember(booking.staffId).name[lang];
  return {
    title: t.invoiceTitle({ service }).slice(0, 32),
    description: t
      .invoiceDescription({ staff, when: fmt.when(booking.startAt, lang) })
      .slice(0, 255),
    payload: invoicePayload(booking.id),
    label: t.invoiceLabel,
    amountStars: booking.depositStars,
  };
}
