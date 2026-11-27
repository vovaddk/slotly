import { initData } from './telegram.ts';

export interface StaffDto {
  id: string;
  name: string;
  title: string;
}
export interface ServiceDto {
  id: string;
  name: string;
  durationMinutes: number;
  priceUah: number;
  depositStars: number;
  staff: StaffDto[];
}
export interface Bootstrap {
  user: { id: number; firstName: string };
  lang: 'uk' | 'en';
  business: { name: string; address: string; phone: string; currency: string; timezone: string };
  rules: { horizonDays: number; freeCancelHours: number; paymentHoldMinutes: number };
  today: string;
  lastDate: string;
  services: ServiceDto[];
}
export interface SlotDto {
  startAt: number;
  time: string;
  staffIds: string[];
}
export interface BookingDto {
  id: number;
  serviceId: string;
  serviceName: string;
  staffId: string;
  staffName: string;
  startAt: number;
  endAt: number;
  status: 'pending_payment' | 'confirmed' | 'cancelled' | 'completed' | 'no_show' | 'expired';
  priceUah: number;
  depositStars: number;
  paid: boolean;
  canCancel: boolean;
  freeCancel: boolean;
  canReschedule: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  // Every call is authenticated with the signed initData Telegram gave us.
  const data = initData();
  if (data) headers.authorization = `tma ${data}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok)
    throw new ApiError(res.status, json.error ?? 'error', json.message ?? `HTTP ${res.status}`);
  return json as T;
}

const q = (params: Record<string, string>) => new URLSearchParams(params).toString();

export const api = {
  bootstrap: () => request<Bootstrap>('GET', '/bootstrap'),
  setLanguage: (language: 'uk' | 'en') =>
    request<{ lang: string }>('PUT', '/me/language', { language }),
  days: (service: string, staff: string, month: string) =>
    request<{ days: string[] }>('GET', `/availability/days?${q({ service, staff, month })}`),
  slots: (service: string, staff: string, date: string) =>
    request<{ slots: SlotDto[] }>('GET', `/availability/slots?${q({ service, staff, date })}`),
  myBookings: () => request<{ bookings: BookingDto[] }>('GET', '/bookings'),
  book: (serviceId: string, staffId: string, startAt: number) =>
    request<{ booking: BookingDto; invoiceUrl?: string }>('POST', '/bookings', {
      serviceId,
      staffId,
      startAt,
    }),
  cancel: (id: number) =>
    request<{ booking: BookingDto; refundQueued: boolean }>('POST', `/bookings/${id}/cancel`),
  reschedule: (id: number, startAt: number) =>
    request<{ booking: BookingDto }>('POST', `/bookings/${id}/reschedule`, { startAt }),
  joinWaitlist: (serviceId: string, staffId: string, date: string) =>
    request<{ id: number; created: boolean }>('POST', '/waitlist', { serviceId, staffId, date }),
};
