import type { BotFullInfo, Update } from 'grammy/types';
import { createBot, setupBot } from '../../src/bot/bot.ts';
import { TelegramStarsGateway } from '../../src/bot/stars-gateway.ts';
import { nullLogger } from '../../src/lib/logger.ts';
import type { TestEnv } from './fixtures.ts';
import { createTestEnv } from './fixtures.ts';
import { TEST_BOT_TOKEN } from './init-data.ts';

export interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: { url: string };
}

const BOT_INFO = {
  id: 42,
  is_bot: true,
  first_name: 'Slotly Test',
  username: 'slotly_test_bot',
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  supports_guest_queries: false,
  needs_inline_query_location: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  has_topic_sidebar: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
} satisfies BotFullInfo;

/**
 * Runs the real bot (all middleware and handlers) without network access: outgoing API calls
 * are intercepted by an API transformer and answered with plausible fake results, incoming
 * updates are fed through `bot.handleUpdate`.
 */
export function createBotHarness(
  now: string,
  opts: { rateLimit?: false | { timeFrameMs: number; limit: number } } = {},
) {
  const env: TestEnv = createTestEnv(now);
  const bot = createBot(TEST_BOT_TOKEN, { botInfo: BOT_INFO });
  const calls: ApiCall[] = [];
  let nextMessageId = 1000;

  bot.api.config.use((_prev, method, payload) => {
    const p = (payload ?? {}) as Record<string, unknown>;
    calls.push({ method, payload: p });
    const message = {
      message_id: (p.message_id as number | undefined) ?? nextMessageId++,
      date: Math.floor(env.clock.now() / 1000),
      chat: { id: p.chat_id, type: 'private', first_name: 'Test' },
      text: p.text,
    };
    const result = ['sendMessage', 'editMessageText', 'sendInvoice'].includes(method)
      ? message
      : true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- fake Bot API responses
    return Promise.resolve({ ok: true, result } as any);
  });

  setupBot(
    bot,
    {
      services: env.services,
      catalog: env.catalog,
      payments: new TelegramStarsGateway(bot.api),
      logger: nullLogger(),
      miniAppUrl: 'https://slotly.test/app/',
    },
    { retry: false, rateLimit: opts.rateLimit ?? false },
  );

  let updateId = 1;
  const user = (id: number, languageCode = 'uk') => ({
    id,
    is_bot: false as const,
    first_name: `User${id}`,
    language_code: languageCode,
  });
  const chat = (id: number) => ({ id, type: 'private' as const, first_name: `User${id}` });
  const date = () => Math.floor(env.clock.now() / 1000);

  async function send(update: Omit<Update, 'update_id'>) {
    await bot.handleUpdate({ update_id: updateId++, ...update });
  }

  return {
    env,
    bot,
    calls,
    /** Text message (commands get a bot_command entity like real clients send). */
    text: (fromId: number, text: string, languageCode?: string) =>
      send({
        message: {
          message_id: nextMessageId++,
          date: date(),
          chat: chat(fromId),
          from: user(fromId, languageCode),
          text,
          ...(text.startsWith('/')
            ? { entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0]!.length }] }
            : {}),
        },
      }),
    /** Inline button press on a previously sent message. */
    press: (fromId: number, data: string, messageId = 500) =>
      send({
        callback_query: {
          id: `cq${updateId}`,
          from: user(fromId),
          chat_instance: 'ci',
          data,
          message: { message_id: messageId, date: date(), chat: chat(fromId), text: '…' },
        },
      }),
    preCheckout: (fromId: number, payload: string, totalAmount: number) =>
      send({
        pre_checkout_query: {
          id: `pcq${updateId}`,
          from: user(fromId),
          currency: 'XTR',
          total_amount: totalAmount,
          invoice_payload: payload,
        },
      }),
    paid: (fromId: number, payload: string, totalAmount: number, chargeId: string) =>
      send({
        message: {
          message_id: nextMessageId++,
          date: date(),
          chat: chat(fromId),
          from: user(fromId),
          successful_payment: {
            currency: 'XTR',
            total_amount: totalAmount,
            invoice_payload: payload,
            telegram_payment_charge_id: chargeId,
            provider_payment_charge_id: '',
          },
        },
      }),
    last(method: string): ApiCall {
      const call = calls.filter((c) => c.method === method).at(-1);
      if (!call)
        throw new Error(`no ${method} call; calls: ${calls.map((c) => c.method).join(', ')}`);
      return call;
    },
    buttons(call: ApiCall): InlineButton[] {
      const markup = call.payload.reply_markup as
        { inline_keyboard?: InlineButton[][] } | undefined;
      return markup?.inline_keyboard?.flat() ?? [];
    },
    reset() {
      calls.length = 0;
    },
  };
}
