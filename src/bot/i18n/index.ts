import type { Lang } from '../../domain/types.ts';
import { en, type Messages } from './en.ts';
import { uk } from './uk.ts';

export type { Messages };

export const dictionaries: Record<Lang, Messages> = { uk, en };

export function messages(lang: Lang): Messages {
  return dictionaries[lang];
}

/** Best guess before the user picks a language explicitly. */
export function guessLang(languageCode: string | undefined, fallback: Lang): Lang {
  if (!languageCode) return fallback;
  if (languageCode.startsWith('uk')) return 'uk';
  if (languageCode.startsWith('en')) return 'en';
  return fallback;
}

/** Escapes text for Telegram HTML parse mode. */
export function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
