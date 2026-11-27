import { describe, expect, it } from 'vitest';
import { loadBusinessConfig, parseBusinessConfig } from '../src/config/business.ts';
import { ConfigError, loadEnv, miniAppUrl } from '../src/config/env.ts';
import { rawTestConfig } from './helpers/fixtures.ts';
import { TEST_BOT_TOKEN } from './helpers/init-data.ts';

describe('environment validation', () => {
  const base = { BOT_TOKEN: TEST_BOT_TOKEN };

  it('applies defaults for local development', () => {
    const env = loadEnv(base);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      BOT_MODE: 'polling',
      PORT: 3000,
      OWNER_TELEGRAM_IDS: [],
    });
  });

  it('fails fast with a readable message', () => {
    expect(() => loadEnv({})).toThrow(ConfigError);
    expect(() => loadEnv({ BOT_TOKEN: 'nope' })).toThrow(
      /BOT_TOKEN: does not look like a bot token/,
    );
    expect(() => loadEnv({ ...base, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('requires an https URL and a secret in webhook mode', () => {
    expect(() => loadEnv({ ...base, BOT_MODE: 'webhook' })).toThrow(
      /PUBLIC_URL[\s\S]*WEBHOOK_SECRET/,
    );
    expect(() =>
      loadEnv({
        ...base,
        BOT_MODE: 'webhook',
        PUBLIC_URL: 'https://x.example',
        WEBHOOK_SECRET: 'short',
      }),
    ).toThrow(/WEBHOOK_SECRET/);
    const env = loadEnv({
      ...base,
      BOT_MODE: 'webhook',
      PUBLIC_URL: 'https://x.example',
      WEBHOOK_SECRET: 'a'.repeat(32),
    });
    expect(miniAppUrl(env)).toBe('https://x.example/app/');
  });

  it('makes the Mini App auth bypass impossible outside development', () => {
    expect(
      loadEnv({ ...base, NODE_ENV: 'development', MINIAPP_DEV_USER_ID: '42' }).MINIAPP_DEV_USER_ID,
    ).toBe(42);
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', MINIAPP_DEV_USER_ID: '42' })).toThrow(
      /MINIAPP_DEV_USER_ID: is only allowed when NODE_ENV=development/,
    );
    expect(() => loadEnv({ ...base, NODE_ENV: 'test', MINIAPP_DEV_USER_ID: '42' })).toThrow(
      ConfigError,
    );
  });

  it('parses owner IDs', () => {
    expect(loadEnv({ ...base, OWNER_TELEGRAM_IDS: '1, 2,3' }).OWNER_TELEGRAM_IDS).toEqual([
      1, 2, 3,
    ]);
    expect(() => loadEnv({ ...base, OWNER_TELEGRAM_IDS: '1,x' })).toThrow(/OWNER_TELEGRAM_IDS/);
  });
});

describe('business config validation', () => {
  it('loads the shipped demo config', () => {
    const cfg = loadBusinessConfig('config/business.yaml', [123]);
    expect(cfg.business.timezone).toBe('Europe/Kyiv');
    expect(cfg.services).toHaveLength(6);
    expect(cfg.staff).toHaveLength(3);
    expect(cfg.owners).toContain(123);
    expect(cfg.staff[0]!.schedule.sun).toBeNull();
    expect(cfg.staff[0]!.schedule.mon).toEqual({
      hours: { start: 600, end: 1140 },
      breaks: [{ start: 840, end: 885 }],
    });
  });

  it('rejects breaks outside working hours and bad time zones with precise paths', () => {
    const raw = rawTestConfig() as {
      staff: { schedule: Record<string, unknown> }[];
      business: Record<string, unknown>;
    };
    raw.staff[0]!.schedule.mon = { hours: '10:00-18:00', breaks: ['09:00-10:30'] };
    raw.business.timezone = 'Mars/Olympus';
    let message = '';
    try {
      parseBusinessConfig(raw);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('staff.0.schedule.mon: breaks must be inside working hours');
    expect(message).toContain('business.timezone: must be a valid IANA time zone');
  });

  it('checks cross references once the shape is valid', () => {
    const raw = rawTestConfig() as { staff: { services: string[] }[]; services: { id: string }[] };
    raw.staff[1]!.services.push('massage');
    raw.services.push({ ...raw.services[0]!, id: 'cut' });
    let message = '';
    try {
      parseBusinessConfig(raw);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('service ids must be unique');
    expect(message).toContain('unknown service "massage"');
  });

  it('rejects malformed time ranges', () => {
    const raw = rawTestConfig() as { staff: { schedule: Record<string, unknown> }[] };
    raw.staff[0]!.schedule.tue = { hours: '18:00-10:00' };
    expect(() => parseBusinessConfig(raw)).toThrow(/end must be after start/);
  });
});
