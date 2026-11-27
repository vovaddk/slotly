/**
 * Outbound ports. Services depend on these interfaces; the bot layer provides
 * Telegram-backed implementations, tests provide fakes.
 */
import type { WaitlistEntry } from '../db/repositories/waitlist.ts';
import type { Booking } from '../domain/types.ts';

export interface Notifier {
  /** A booking became confirmed (directly or after payment): tell staff and owners. */
  bookingConfirmed(booking: Booking): Promise<void>;
  bookingCancelled(booking: Booking, by: 'customer' | 'staff'): Promise<void>;
  bookingRescheduled(booking: Booking, previousStartAt: number): Promise<void>;
  reminder(booking: Booking, minutesBefore: number): Promise<void>;
  waitlistOffer(entry: WaitlistEntry): Promise<void>;
  holdExpired(booking: Booking): Promise<void>;
  depositRefunded(booking: Booking): Promise<void>;
}

export interface StarsInvoice {
  title: string;
  description: string;
  /** Opaque string echoed back by Telegram in pre_checkout_query / successful_payment. */
  payload: string;
  label: string;
  amountStars: number;
}

export interface PaymentGateway {
  sendInvoice(chatId: number, invoice: StarsInvoice): Promise<void>;
  createInvoiceLink(invoice: StarsInvoice): Promise<string>;
  refundStars(userId: number, telegramPaymentChargeId: string): Promise<void>;
}

/** Notifier that does nothing (scripts, tests that do not care). */
export const noopNotifier: Notifier = {
  bookingConfirmed: () => Promise.resolve(),
  bookingCancelled: () => Promise.resolve(),
  bookingRescheduled: () => Promise.resolve(),
  reminder: () => Promise.resolve(),
  waitlistOffer: () => Promise.resolve(),
  holdExpired: () => Promise.resolve(),
  depositRefunded: () => Promise.resolve(),
};
