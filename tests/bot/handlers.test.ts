import { beforeEach, describe, expect, it } from 'vitest';
import { encode } from '../../src/bot/callback-data.ts';
import { invoicePayload } from '../../src/services/booking-service.ts';
import { createBotHarness } from '../helpers/bot-harness.ts';
import { ANNA_TG, kyiv, OWNER_ID } from '../helpers/fixtures.ts';

const NOW = '2026-12-01T06:00:00Z'; // Tue 08:00 Kyiv
const CUSTOMER = 555;
let h: ReturnType<typeof createBotHarness>;

beforeEach(() => {
  h = createBotHarness(NOW);
});

const dataOf = (call: Parameters<typeof h.buttons>[0]) =>
  h.buttons(call).map((b) => b.callback_data);
const textOf = (call: Parameters<typeof h.buttons>[0]) => String(call.payload.text);

describe('start and language', () => {
  it('asks a new user for the language, then shows the menu in that language', async () => {
    await h.text(CUSTOMER, '/start');
    const prompt = h.last('sendMessage');
    expect(dataOf(prompt)).toEqual(['lang:uk', 'lang:en']);

    await h.press(CUSTOMER, 'lang:en');
    expect(h.env.services.users.get(CUSTOMER)?.language).toBe('en');
    const menu = h.last('editMessageText');
    expect(textOf(menu)).toContain('Hi, User555!');
    expect(h.buttons(menu).map((b) => b.text)).toEqual([
      'Book a visit',
      'My bookings',
      'Open app',
      'Contacts',
      'Language',
    ]);
    expect(h.buttons(menu).find((b) => b.web_app)?.web_app?.url).toBe('https://slotly.test/app/');
    expect(h.last('answerCallbackQuery').payload.text).toBe('Language set to English.');
  });

  it('shows the menu directly to a returning user', async () => {
    h.env.services.users.upsert({ telegramId: CUSTOMER, firstName: 'X' }, 0);
    h.env.services.users.setLanguage(CUSTOMER, 'uk', 0);
    await h.text(CUSTOMER, '/start');
    expect(textOf(h.last('sendMessage'))).toContain('Вітаємо');
  });
});

describe('chat booking flow', () => {
  it('walks service → staff → calendar → time → confirm and creates the booking', async () => {
    await h.press(CUSTOMER, 'services');
    expect(dataOf(h.last('editMessageText'))).toEqual(['svc:cut', 'svc:quick', 'svc:vip', 'menu']);

    await h.press(CUSTOMER, 'svc:cut');
    expect(dataOf(h.last('editMessageText'))).toEqual([
      'cal:cut:*:202612',
      'cal:cut:anna:202612',
      'cal:cut:bohdan:202612',
      'services',
    ]);

    await h.press(CUSTOMER, 'cal:cut:anna:202612');
    const cal = h.last('editMessageText');
    const days = dataOf(cal).filter((d) => d?.startsWith('day:'));
    expect(days).toContain('day:cut:anna:20261203'); // Thursday
    expect(days).not.toContain('day:cut:anna:20261206'); // Sunday: day off
    expect(days).not.toContain('day:cut:anna:20261130'); // past
    expect(h.buttons(cal).every((b) => Buffer.byteLength(b.callback_data ?? '') <= 64)).toBe(true);

    await h.press(CUSTOMER, 'day:cut:anna:20261203');
    const grid = h.last('editMessageText');
    const eleven = h.buttons(grid).find((b) => b.text === '11:00');
    expect(eleven?.callback_data).toBe(
      encode({ t: 'slot', svc: 'cut', staff: 'anna', start: kyiv('2026-12-03 11:00') }),
    );
    expect(h.buttons(grid).some((b) => b.text === '13:30')).toBe(false); // lunch break

    await h.press(CUSTOMER, eleven!.callback_data!);
    const card = h.last('editMessageText');
    expect(textOf(card)).toContain('Перевірте запис');
    expect(textOf(card)).toContain('11:00');

    await h.press(CUSTOMER, h.buttons(card)[0]!.callback_data!);
    expect(textOf(h.last('editMessageText'))).toContain('Ви записані!');
    const [booking] = h.env.services.booking.listUpcoming(CUSTOMER);
    expect(booking).toMatchObject({
      staffId: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
      status: 'confirmed',
    });
  });

  it('edits the same message instead of sending new ones', async () => {
    await h.press(CUSTOMER, 'services');
    await h.press(CUSTOMER, 'svc:cut');
    expect(h.calls.filter((c) => c.method === 'sendMessage')).toHaveLength(0);
    expect(
      h.calls.filter((c) => c.method === 'editMessageText').map((c) => c.payload.message_id),
    ).toEqual([500, 500]);
  });

  it('answers "slot just taken" and shows fresh times when someone was faster', async () => {
    const start = kyiv('2026-12-03 11:00');
    h.env.services.users.upsert({ telegramId: 777, firstName: 'Fast' }, 0);
    await h.env.services.booking.create({
      userId: 777,
      serviceId: 'cut',
      staffChoice: 'anna',
      startAt: start,
    });

    await h.press(CUSTOMER, encode({ t: 'book', svc: 'cut', staff: 'anna', start }));
    const toast = h.last('answerCallbackQuery').payload;
    expect(toast).toMatchObject({
      show_alert: true,
      text: 'На жаль, цей час щойно зайняли. Оберіть, будь ласка, інший.',
    });
    const fresh = h.last('editMessageText');
    expect(h.buttons(fresh).some((b) => b.text === '11:00')).toBe(false);
  });

  it('offers the waitlist on a day without free time', async () => {
    h.env.services.admin.blockTime(
      { kind: 'owner' },
      {
        staffId: 'anna',
        startAt: kyiv('2026-12-03 00:00'),
        endAt: kyiv('2026-12-04 00:00'),
        createdBy: OWNER_ID,
      },
    );
    await h.press(CUSTOMER, 'day:cut:anna:20261203');
    expect(dataOf(h.last('editMessageText'))[0]).toBe('wait:cut:anna:20261203');
    await h.press(CUSTOMER, 'wait:cut:anna:20261203');
    expect(textOf(h.last('editMessageText'))).toContain('черзі очікування');
  });

  it('rejects forged or outdated callback data', async () => {
    await h.press(CUSTOMER, 'book:cut:anna:zzzzzzzzz');
    expect(h.last('answerCallbackQuery').payload.text).toBe('Ця кнопка застаріла.');
    await h.press(CUSTOMER, 'svc:nope');
    expect(h.last('answerCallbackQuery').payload).toMatchObject({
      show_alert: true,
      text: 'Ця кнопка застаріла.',
    });
  });
});

describe('my bookings', () => {
  it('lists, cancels and confirms the cancellation', async () => {
    h.env.services.users.upsert({ telegramId: CUSTOMER, firstName: 'C' }, 0);
    const b = await h.env.services.booking.create({
      userId: CUSTOMER,
      serviceId: 'cut',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
    });
    await h.text(CUSTOMER, '/my');
    expect(dataOf(h.last('sendMessage'))).toEqual([`bk:${b.id}`, 'menu']);
    await h.press(CUSTOMER, `bk:${b.id}`);
    expect(dataOf(h.last('editMessageText'))).toEqual([`rs:${b.id}:202612`, `cx:${b.id}`, 'my']);
    await h.press(CUSTOMER, `cx:${b.id}`);
    await h.press(CUSTOMER, `cxy:${b.id}`);
    expect(textOf(h.last('editMessageText'))).toBe('Запис скасовано.');
    expect(h.env.services.booking.get(b.id)?.status).toBe('cancelled');
  });

  it("never shows another customer's booking", async () => {
    h.env.services.users.upsert({ telegramId: 777, firstName: 'Other' }, 0);
    const b = await h.env.services.booking.create({
      userId: 777,
      serviceId: 'cut',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
    });
    await h.press(CUSTOMER, `cxy:${b.id}`);
    expect(h.last('answerCallbackQuery').payload.show_alert).toBe(true);
    expect(h.env.services.booking.get(b.id)?.status).toBe('confirmed');
  });
});

describe('Stars deposit in chat', () => {
  it('holds the slot and sends an XTR invoice without a provider token', async () => {
    await h.press(
      CUSTOMER,
      encode({ t: 'book', svc: 'vip', staff: 'anna', start: kyiv('2026-12-03 11:00') }),
    );
    const invoice = h.last('sendInvoice').payload;
    const [held] = h.env.services.booking.listUpcoming(CUSTOMER);
    expect(held?.status).toBe('pending_payment');
    expect(invoice).toMatchObject({
      chat_id: CUSTOMER,
      currency: 'XTR',
      prices: [{ label: 'Депозит', amount: 100 }],
      payload: invoicePayload(held!.id),
    });
    expect(invoice.provider_token).toBeUndefined();
  });

  it('approves pre-checkout while held, rejects it after expiry, confirms on successful_payment', async () => {
    h.env.services.users.upsert({ telegramId: CUSTOMER, firstName: 'C' }, 0);
    const b = await h.env.services.booking.create({
      userId: CUSTOMER,
      serviceId: 'vip',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
    });

    await h.preCheckout(CUSTOMER, invoicePayload(b.id), 100);
    expect(h.last('answerPreCheckoutQuery').payload).toMatchObject({ ok: true });

    await h.paid(CUSTOMER, invoicePayload(b.id), 100, 'stxOK');
    expect(h.env.services.booking.get(b.id)).toMatchObject({
      status: 'confirmed',
      paymentChargeId: 'stxOK',
    });
    expect(textOf(h.last('sendMessage'))).toContain('Депозит отримано.');

    const other = await h.env.services.booking.create({
      userId: CUSTOMER,
      serviceId: 'vip',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-04 11:00'),
    });
    h.env.clock.advance(16 * 60_000);
    await h.preCheckout(CUSTOMER, invoicePayload(other.id), 100);
    expect(h.last('answerPreCheckoutQuery').payload).toMatchObject({
      ok: false,
      error_message: 'Час утримання минув. Будь ласка, запишіться ще раз.',
    });
  });
});

describe('staff commands', () => {
  it('refuses staff commands to customers', async () => {
    await h.text(CUSTOMER, '/today');
    expect(textOf(h.last('sendMessage'))).toBe('Ця команда лише для персоналу.');
    await h.text(CUSTOMER, '/stats');
    expect(textOf(h.last('sendMessage'))).toBe('Ця команда лише для персоналу.');
  });

  it('shows a staff member their own agenda only', async () => {
    h.env.services.users.upsert({ telegramId: CUSTOMER, firstName: 'Ivan', username: 'ivan' }, 0);
    await h.env.services.booking.create({
      userId: CUSTOMER,
      serviceId: 'cut',
      staffChoice: 'anna',
      startAt: kyiv('2026-12-03 11:00'),
    });
    await h.text(ANNA_TG, '/agenda 2026-12-03');
    const text = textOf(h.last('sendMessage'));
    expect(text).toContain('11:00–12:00');
    expect(text).toContain('Ivan (@ivan)');
    expect(text).toContain('Анна');
    expect(text).not.toContain('Богдан');
  });

  it('blocks time with /block and reports the result', async () => {
    await h.text(ANNA_TG, '/block 2026-12-03 14:00-16:00 doctor');
    expect(textOf(h.last('sendMessage'))).toContain('Заблоковано Анна');
    const slots = h.env.services.availability
      .slots('cut', 'anna', '2026-12-03')
      .map((s) => s.start);
    expect(slots).not.toContain(kyiv('2026-12-03 14:00'));
    expect(slots).toContain(kyiv('2026-12-03 16:00'));
  });

  it('gives stats to the owner only', async () => {
    await h.text(ANNA_TG, '/stats');
    expect(textOf(h.last('sendMessage'))).toBe('Ця команда лише для власника.');
    await h.text(OWNER_ID, '/stats');
    expect(textOf(h.last('sendMessage'))).toContain('Цей тиждень');
  });
});

describe('error boundary and rate limiting', () => {
  it('catches unexpected errors, replies politely and keeps working', async () => {
    const original = h.env.services.availability.slots.bind(h.env.services.availability);
    h.env.services.availability.slots = () => {
      throw new Error('boom');
    };
    await expect(h.press(CUSTOMER, 'day:cut:anna:20261203')).resolves.toBeUndefined();
    expect(textOf(h.last('sendMessage'))).toBe('Щось пішло не так. Спробуйте ще раз.');
    h.env.services.availability.slots = original;
    await h.press(CUSTOMER, 'day:cut:anna:20261203');
    expect(h.buttons(h.last('editMessageText')).length).toBeGreaterThan(5);
  });

  it('throttles a user who floods the bot', async () => {
    // A long window keeps the test deterministic on a slow machine.
    const limited = createBotHarness(NOW, { rateLimit: { timeFrameMs: 60_000, limit: 6 } });
    for (let i = 0; i < 10; i++) await limited.press(CUSTOMER, 'services');
    expect(limited.calls.filter((c) => c.method === 'editMessageText')).toHaveLength(6);
    expect(limited.last('answerCallbackQuery').payload.text).toBe(
      'Забагато запитів, трохи повільніше.',
    );
  });
});
