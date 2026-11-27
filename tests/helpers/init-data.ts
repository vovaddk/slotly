import { createHmac } from 'node:crypto';

export const TEST_BOT_TOKEN = '123456789:TEST-token-not-real-aaaaaaaaaaaaaaaaaaaa';

/**
 * Builds a known-good initData string exactly as described in the Telegram docs,
 * independently of the implementation under test.
 */
export function makeInitData(
  fields: Record<string, string>,
  token = TEST_BOT_TOKEN,
): { raw: string; hash: string } {
  const dataCheckString = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const params = new URLSearchParams({ ...fields, hash });
  return { raw: params.toString(), hash };
}

export function initDataFor(
  user: { id: number; first_name: string; language_code?: string },
  now: number,
  token = TEST_BOT_TOKEN,
): string {
  return makeInitData(
    { user: JSON.stringify(user), auth_date: String(Math.floor(now / 1000) - 5) },
    token,
  ).raw;
}
