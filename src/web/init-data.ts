import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Telegram Mini App `initData` validation.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 *
 *   data_check_string = all fields except `hash`, sorted by key, as "key=value", joined by "\n"
 *   secret_key        = HMAC_SHA256(key = "WebAppData", message = bot_token)
 *   valid             = hex(HMAC_SHA256(key = secret_key, message = data_check_string)) == hash
 *
 * Plus a freshness check on `auth_date` so a leaked initData string cannot be replayed forever.
 */

export interface WebAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface ValidatedInitData {
  user: WebAppUser;
  authDate: number; // epoch seconds
  queryId: string | undefined;
}

export type InitDataError =
  'missing' | 'missing_hash' | 'invalid_hash' | 'missing_auth_date' | 'expired' | 'missing_user';

export type InitDataResult =
  { ok: true; data: ValidatedInitData } | { ok: false; error: InitDataError };

export function dataCheckString(params: URLSearchParams): string {
  return [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

export function signInitData(params: URLSearchParams, botToken: string): string {
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  return createHmac('sha256', secret).update(dataCheckString(params)).digest('hex');
}

export function validateInitData(
  raw: string | undefined | null,
  botToken: string,
  opts: { now: number; maxAgeSeconds: number },
): InitDataResult {
  if (!raw) return { ok: false, error: 'missing' };
  const params = new URLSearchParams(raw);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return { ok: false, error: 'missing_hash' };

  const expected = Buffer.from(signInitData(params, botToken), 'hex');
  const actual = Buffer.from(hash, 'hex');
  // Both are 32 bytes here (format checked above); timingSafeEqual avoids leaking the prefix match.
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return { ok: false, error: 'invalid_hash' };
  }

  const authDate = Number(params.get('auth_date'));
  if (!Number.isSafeInteger(authDate) || authDate <= 0)
    return { ok: false, error: 'missing_auth_date' };
  const ageSeconds = opts.now / 1000 - authDate;
  // Allow a little clock skew into the future, reject anything older than maxAge.
  if (ageSeconds > opts.maxAgeSeconds || ageSeconds < -60) return { ok: false, error: 'expired' };

  let user: WebAppUser | undefined;
  try {
    const parsed = JSON.parse(params.get('user') ?? 'null') as WebAppUser | null;
    if (parsed && Number.isSafeInteger(parsed.id) && parsed.id > 0) user = parsed;
  } catch {
    user = undefined;
  }
  if (!user) return { ok: false, error: 'missing_user' };

  return { ok: true, data: { user, authDate, queryId: params.get('query_id') ?? undefined } };
}
