import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

export interface InvoiceTemplateMessage {
  /** Digits with country code, e.g. 919051637505 */
  to: string;
  /** Public HTTPS URL Meta downloads the PDF from */
  documentUrl: string;
  filename: string;
  customerName: string;
  serviceName: string;
  invoiceNumber: string;
  amount: string;
}

export class WhatsAppError extends Error {}

/**
 * Minimal WhatsApp Cloud API client. Business-initiated messages must use an approved template,
 * so invoices go out as the template named by WHATSAPP_INVOICE_TEMPLATE with a DOCUMENT header
 * (the PDF) and four body variables: {{1}} customer name, {{2}} service, {{3}} invoice number, {{4}} amount.
 */
@Injectable()
export class WhatsAppService {
  private readonly log = new Logger(WhatsAppService.name);

  constructor(private readonly config: ConfigService<Env, true>) {}

  isConfigured(): boolean {
    return Boolean(this.config.get('WHATSAPP_ACCESS_TOKEN', { infer: true }) && this.config.get('WHATSAPP_PHONE_NUMBER_ID', { infer: true }));
  }

  private endpoint(path: string): string {
    return `https://graph.facebook.com/${this.config.get('WHATSAPP_API_VERSION', { infer: true })}/${path}`;
  }

  private async call(path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<Record<string, unknown>> {
    const token = this.config.get('WHATSAPP_ACCESS_TOKEN', { infer: true });
    if (!token || !this.config.get('WHATSAPP_PHONE_NUMBER_ID', { infer: true })) {
      throw new WhatsAppError('WhatsApp is not configured on this server (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID are missing).');
    }
    let res: Response;
    try {
      res = await fetch(this.endpoint(path), {
        method: init.method,
        headers: { authorization: `Bearer ${token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new WhatsAppError(`Could not reach WhatsApp: ${err instanceof Error ? err.message : String(err)}`);
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const e = (json.error ?? {}) as { message?: string; code?: number; error_data?: { details?: string } };
      const detail = e.error_data?.details ? ` ${e.error_data.details}` : '';
      throw new WhatsAppError(`WhatsApp rejected the request (${e.code ?? res.status}): ${e.message ?? res.statusText}.${detail}`.slice(0, 500));
    }
    return json;
  }

  /** Sends the invoice template. Resolves with the WhatsApp message id. */
  async sendInvoice(msg: InvoiceTemplateMessage): Promise<string> {
    const phoneNumberId = this.config.get('WHATSAPP_PHONE_NUMBER_ID', { infer: true });
    const json = await this.call(`${phoneNumberId}/messages`, {
      method: 'POST',
      body: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: msg.to,
        type: 'template',
        template: {
          name: this.config.get('WHATSAPP_INVOICE_TEMPLATE', { infer: true }),
          language: { code: this.config.get('WHATSAPP_TEMPLATE_LANGUAGE', { infer: true }) },
          components: [
            { type: 'header', parameters: [{ type: 'document', document: { link: msg.documentUrl, filename: msg.filename } }] },
            {
              type: 'body',
              parameters: [msg.customerName, msg.serviceName, msg.invoiceNumber, msg.amount].map((text) => ({ type: 'text', text: templateText(text) })),
            },
          ],
        },
      },
    });
    const id = (json.messages as { id?: string }[] | undefined)?.[0]?.id;
    if (!id) throw new WhatsAppError('WhatsApp accepted the request but returned no message id.');
    this.log.log(`invoice ${msg.invoiceNumber} sent on WhatsApp (${id})`);
    return id;
  }

  /** Health check used by the Integrations page: reads the sending number's profile. */
  async probe(): Promise<void> {
    const phoneNumberId = this.config.get('WHATSAPP_PHONE_NUMBER_ID', { infer: true });
    await this.call(`${phoneNumberId}?fields=display_phone_number,verified_name`, { method: 'GET' });
  }
}

/** Template variables may not contain new lines, tabs or more than four consecutive spaces. */
export function templateText(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 1000) || '-';
}
