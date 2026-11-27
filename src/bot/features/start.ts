import { Composer } from 'grammy';
import { ANY_STAFF } from '../../domain/types.ts';
import type { BotContext, BotDeps } from '../context.ts';
import { esc, messages } from '../i18n/index.ts';
import { backOnly, languages, mainMenu } from '../keyboards.ts';
import { show } from '../render.ts';
import type { ActionHandlers } from '../router.ts';

export function createStart(
  deps: BotDeps,
  flows: {
    showServices: (ctx: BotContext) => Promise<void>;
    showDay: (ctx: BotContext, svc: string, staff: string, date: string) => Promise<void>;
    showMyBookings: (ctx: BotContext) => Promise<void>;
  },
) {
  const { services, catalog, miniAppUrl } = deps;
  const business = catalog.config.business;
  const composer = new Composer<BotContext>();
  const pm = composer.chatType('private');

  async function showMenu(ctx: BotContext): Promise<void> {
    await show(
      ctx,
      ctx.t.welcome({ name: esc(ctx.from?.first_name ?? ''), business: esc(business.name) }),
      mainMenu(ctx.t, miniAppUrl),
    );
  }

  pm.command('start', async (ctx) => {
    // Deep link from a waitlist offer: t.me/<bot>?start=wl<entryId>
    const wl = /^wl(\d{1,12})$/.exec(ctx.match);
    if (wl) {
      const entry = services.waitlist.get(Number(wl[1]));
      if (entry && entry.userId === ctx.from.id) {
        await flows.showDay(ctx, entry.serviceId, entry.staffId ?? ANY_STAFF, entry.date);
        return;
      }
    }
    if (ctx.user?.language === null) {
      await ctx.reply(ctx.t.languagePrompt, { reply_markup: languages() });
      return;
    }
    await showMenu(ctx);
  });
  pm.command('language', (ctx) => ctx.reply(ctx.t.languagePrompt, { reply_markup: languages() }));
  pm.command('help', (ctx) => ctx.reply(ctx.t.help));
  pm.command('book', (ctx) => flows.showServices(ctx));
  pm.command('my', (ctx) => flows.showMyBookings(ctx));

  const actions: ActionHandlers = {
    menu: async (ctx) => showMenu(ctx),
    noop: () => Promise.resolve(),
    info: async (ctx) => {
      await show(
        ctx,
        ctx.t.info({
          business: esc(business.name),
          address: esc(business.address),
          phone: esc(business.phone),
        }),
        backOnly(ctx.t, { t: 'menu' }),
      );
    },
    lang: async (ctx, a) => {
      services.users.setLanguage(ctx.from!.id, a.lang, services.clock.now());
      ctx.lang = a.lang;
      ctx.t = messages(a.lang);
      await showMenu(ctx);
      return { toast: ctx.t.languageSaved };
    },
  };

  return { composer, actions };
}
