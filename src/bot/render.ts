import type { InlineKeyboard } from 'grammy';
import { GrammyError } from 'grammy';
import type { BotContext } from './context.ts';

/**
 * Shows a screen: edits the message the button belongs to (no chat spam), or sends a new
 * message when the update is a command.
 */
export async function show(
  ctx: BotContext,
  text: string,
  keyboard?: InlineKeyboard,
): Promise<void> {
  const extra = {
    parse_mode: 'HTML' as const,
    reply_markup: keyboard,
    link_preview_options: { is_disabled: true },
  };
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.editMessageText(text, extra);
    } catch (err) {
      if (err instanceof GrammyError && err.description.includes('message is not modified')) return;
      throw err;
    }
    return;
  }
  await ctx.reply(text, extra);
}
