/**
 * Pure domain types. Nothing here touches I/O.
 *
 * Conventions:
 * - Instants are epoch milliseconds (UTC). They are the only representation stored in the DB.
 * - Calendar days are `LocalDate` strings (`yyyy-MM-dd`) interpreted in the business time zone.
 * - Intervals are half-open: [start, end).
 */

export const LANGS = ['uk', 'en'] as const;
export type Lang = (typeof LANGS)[number];
export type LocalizedText = Record<Lang, string>;

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** `yyyy-MM-dd` in the business time zone. */
export type LocalDate = string;

/** Minutes since local midnight, half-open range. `end` may be 1440 (24:00). */
export interface MinuteRange {
  start: number;
  end: number;
}

export interface DaySchedule {
  hours: MinuteRange;
  breaks: MinuteRange[];
}

/** `null` means a day off. */
export type WeeklySchedule = Record<Weekday, DaySchedule | null>;

export interface Interval {
  start: number;
  end: number;
}

export interface Service {
  id: string;
  name: LocalizedText;
  durationMinutes: number;
  /** Cleanup/prep time after the service; blocks the staff member but is not shown to the client. */
  bufferMinutes: number;
  priceUah: number;
  /** 0 = no deposit. Otherwise the booking is held until paid in Telegram Stars. */
  depositStars: number;
}

export interface Staff {
  id: string;
  name: LocalizedText;
  title: LocalizedText;
  telegramId: number | null;
  serviceIds: string[];
  schedule: WeeklySchedule;
}

export interface BookingRules {
  slotStepMinutes: number;
  minLeadMinutes: number;
  horizonDays: number;
  freeCancelHours: number;
  paymentHoldMinutes: number;
  remindersMinutesBefore: number[];
}

export interface BusinessInfo {
  name: string;
  timezone: string;
  currency: string;
  address: string;
  phone: string;
  defaultLanguage: Lang;
}

export interface BusinessConfig {
  business: BusinessInfo;
  booking: BookingRules;
  owners: number[];
  services: Service[];
  staff: Staff[];
}

export const BOOKING_STATUSES = [
  'pending_payment',
  'confirmed',
  'cancelled',
  'completed',
  'no_show',
  'expired',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Statuses that occupy a staff member's time. */
export const ACTIVE_STATUSES: readonly BookingStatus[] = ['pending_payment', 'confirmed'];

export interface Booking {
  id: number;
  userId: number;
  serviceId: string;
  staffId: string;
  startAt: number;
  endAt: number;
  /** endAt + service buffer; the interval [startAt, occupiedUntil) is blocked for the staff member. */
  occupiedUntil: number;
  status: BookingStatus;
  priceUah: number;
  depositStars: number;
  holdExpiresAt: number | null;
  paymentChargeId: string | null;
  refundedAt: number | null;
  cancelledAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** "Any available staff member" sentinel used throughout the booking flow. */
export const ANY_STAFF = '*';
export type StaffChoice = string; // a staff id or ANY_STAFF

export type Role = { kind: 'owner' } | { kind: 'staff'; staffId: string } | { kind: 'customer' };
