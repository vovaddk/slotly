import type { Api } from 'grammy';
import type { PaymentGateway, StarsInvoice } from '../services/ports.ts';

/**
 * Telegram Stars payments. Digital goods paid in Stars use currency "XTR" and an empty
 * provider token; the price list must contain exactly one item.
 */
export class TelegramStarsGateway implements PaymentGateway {
  private readonly api: Api;

  constructor(api: Api) {
    this.api = api;
  }

  async sendInvoice(chatId: number, inv: StarsInvoice): Promise<void> {
    await this.api.sendInvoice(chatId, inv.title, inv.description, inv.payload, 'XTR', [
      { label: inv.label, amount: inv.amountStars },
    ]);
  }

  createInvoiceLink(inv: StarsInvoice): Promise<string> {
    return this.api.createInvoiceLink(inv.title, inv.description, inv.payload, '', 'XTR', [
      { label: inv.label, amount: inv.amountStars },
    ]);
  }

  async refundStars(userId: number, chargeId: string): Promise<void> {
    await this.api.refundStarPayment(userId, chargeId);
  }
}
