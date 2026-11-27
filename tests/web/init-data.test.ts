import { describe, expect, it } from 'vitest';
import { validateInitData } from '../../src/web/init-data.ts';
import { makeInitData, TEST_BOT_TOKEN as BOT_TOKEN } from '../helpers/init-data.ts';

const NOW = Date.parse('2026-12-01T10:00:00Z');
const opts = { now: NOW, maxAgeSeconds: 3600 };

const user = JSON.stringify({ id: 4242, first_name: 'Оля', username: 'olya', language_code: 'uk' });
const fields = (authDate = Math.floor(NOW / 1000) - 60) => ({
  query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
  user,
  auth_date: String(authDate),
  signature: 'ed25519-signature-for-third-party-validation',
});

describe('validateInitData', () => {
  it('accepts a correctly signed, fresh payload and returns the user', () => {
    const { raw } = makeInitData(fields());
    const res = validateInitData(raw, BOT_TOKEN, opts);
    expect(res).toEqual({
      ok: true,
      data: {
        user: { id: 4242, first_name: 'Оля', username: 'olya', language_code: 'uk' },
        authDate: Math.floor(NOW / 1000) - 60,
        queryId: 'AAHdF6IQAAAAAN0XohDhrOrc',
      },
    });
  });

  it('rejects a tampered hash', () => {
    const { raw, hash } = makeInitData(fields());
    const flipped = hash.slice(0, -1) + (hash.endsWith('0') ? '1' : '0');
    expect(validateInitData(raw.replace(hash, flipped), BOT_TOKEN, opts)).toEqual({
      ok: false,
      error: 'invalid_hash',
    });
  });

  it('rejects a tampered field (user id swapped)', () => {
    const { raw } = makeInitData(fields());
    const forged = raw.replace(encodeURIComponent('"id":4242'), encodeURIComponent('"id":1'));
    expect(forged).not.toBe(raw);
    expect(validateInitData(forged, BOT_TOKEN, opts)).toEqual({ ok: false, error: 'invalid_hash' });
  });

  it('rejects data signed with another bot token', () => {
    const { raw } = makeInitData(fields(), '987654321:another-token-bbbbbbbbbbbbbbbbbbbbbbb');
    expect(validateInitData(raw, BOT_TOKEN, opts)).toEqual({ ok: false, error: 'invalid_hash' });
  });

  it('rejects an expired auth_date', () => {
    const { raw } = makeInitData(fields(Math.floor(NOW / 1000) - 3601));
    expect(validateInitData(raw, BOT_TOKEN, opts)).toEqual({ ok: false, error: 'expired' });
  });

  it('rejects an auth_date from the future (beyond clock skew)', () => {
    const { raw } = makeInitData(fields(Math.floor(NOW / 1000) + 600));
    expect(validateInitData(raw, BOT_TOKEN, opts)).toEqual({ ok: false, error: 'expired' });
  });

  it('rejects a missing or malformed hash', () => {
    const params = new URLSearchParams(fields());
    expect(validateInitData(params.toString(), BOT_TOKEN, opts)).toEqual({
      ok: false,
      error: 'missing_hash',
    });
    params.set('hash', 'abc');
    expect(validateInitData(params.toString(), BOT_TOKEN, opts)).toEqual({
      ok: false,
      error: 'missing_hash',
    });
  });

  it('rejects empty input and payloads without a user', () => {
    expect(validateInitData('', BOT_TOKEN, opts)).toEqual({ ok: false, error: 'missing' });
    const { raw } = makeInitData({ auth_date: String(Math.floor(NOW / 1000)) });
    expect(validateInitData(raw, BOT_TOKEN, opts)).toEqual({ ok: false, error: 'missing_user' });
  });
});
