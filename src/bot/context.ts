import type { Context } from 'grammy';
import type { User } from '../db/repositories/users.ts';
import type { Catalog } from '../domain/catalog.ts';
import type { Lang, Role } from '../domain/types.ts';
import type { Logger } from '../lib/logger.ts';
import type { Services } from '../services/container.ts';
import type { PaymentGateway } from '../services/ports.ts';
import type { Messages } from './i18n/index.ts';

/** Per-update data attached by the `attachUser` middleware. */
export interface SlotlyFlavor {
  user: User | undefined;
  lang: Lang;
  t: Messages;
  role: Role;
}

export type BotContext = Context & SlotlyFlavor;

export interface BotDeps {
  services: Services;
  catalog: Catalog;
  payments: PaymentGateway;
  logger: Logger;
  miniAppUrl: string | undefined;
}
