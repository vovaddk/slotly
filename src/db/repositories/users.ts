import type { Lang } from '../../domain/types.ts';
import type { Db } from '../database.ts';

export interface User {
  telegramId: number;
  firstName: string;
  username: string | null;
  /** null until the user picks a language explicitly. */
  language: Lang | null;
}

interface UserRow {
  telegram_id: number;
  first_name: string;
  username: string | null;
  language: Lang | null;
}

const toUser = (r: UserRow): User => ({
  telegramId: r.telegram_id,
  firstName: r.first_name,
  username: r.username,
  language: r.language,
});

export class UserRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Creates or refreshes a user from Telegram profile data. Never overwrites the chosen language. */
  upsert(
    u: { telegramId: number; firstName: string; username?: string | null },
    now: number,
  ): User {
    this.db
      .prepare(
        `INSERT INTO users (telegram_id, first_name, username, created_at, updated_at)
         VALUES (:id, :firstName, :username, :now, :now)
         ON CONFLICT (telegram_id) DO UPDATE SET
           first_name = excluded.first_name,
           username = excluded.username,
           updated_at = CASE
             WHEN users.first_name IS excluded.first_name AND users.username IS excluded.username
             THEN users.updated_at ELSE excluded.updated_at END`,
      )
      .run({ id: u.telegramId, firstName: u.firstName, username: u.username ?? null, now });
    return this.get(u.telegramId)!;
  }

  get(telegramId: number): User | undefined {
    const row = this.db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId);
    return row ? toUser(row as unknown as UserRow) : undefined;
  }

  setLanguage(telegramId: number, language: Lang, now: number): void {
    this.db
      .prepare('UPDATE users SET language = ?, updated_at = ? WHERE telegram_id = ?')
      .run(language, now, telegramId);
  }
}
