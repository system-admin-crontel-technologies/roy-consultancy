import type { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env.js';
import { templateText, WhatsAppError, WhatsAppService } from './whatsapp.service.js';

function service(values: Partial<Env>) {
  const defaults: Partial<Env> = { WHATSAPP_INVOICE_TEMPLATE: 'invoice_issued', WHATSAPP_TEMPLATE_LANGUAGE: 'en', WHATSAPP_API_VERSION: 'v23.0' };
  const config = { get: (k: keyof Env) => ({ ...defaults, ...values })[k] } as unknown as ConfigService<Env, true>;
  return new WhatsAppService(config);
}

const msg = {
  to: '919051637505',
  documentUrl: 'https://royconsultancy.in/api/v1/public/invoices/tok/Invoice-INV-1.pdf',
  filename: 'Invoice-INV-1.pdf',
  customerName: 'Sharma\nTraders',
  serviceName: 'GST registration',
  invoiceNumber: 'INV-2026-27/00001',
  amount: '₹4,630.00',
};

describe('WhatsAppService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('refuses to send when not configured', async () => {
    await expect(service({}).sendInvoice(msg)).rejects.toBeInstanceOf(WhatsAppError);
  });

  it('sends the invoice template with the PDF as the document header', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ messages: [{ id: 'wamid.123' }] }), { status: 200 }));
    const id = await service({ WHATSAPP_ACCESS_TOKEN: 'tkn', WHATSAPP_PHONE_NUMBER_ID: '555' }).sendInvoice(msg);
    expect(id).toBe('wamid.123');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://graph.facebook.com/v23.0/555/messages');
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer tkn');
    const sent = JSON.parse(init!.body as string);
    expect(sent).toMatchObject({ messaging_product: 'whatsapp', to: '919051637505', type: 'template', template: { name: 'invoice_issued', language: { code: 'en' } } });
    expect(sent.template.components[0].parameters[0]).toEqual({ type: 'document', document: { link: msg.documentUrl, filename: msg.filename } });
    expect(sent.template.components[1].parameters.map((p: { text: string }) => p.text)).toEqual(['Sharma Traders', 'GST registration', 'INV-2026-27/00001', '₹4,630.00']);
  });

  it('turns API errors into a readable message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Template name does not exist in the translation', code: 132001, error_data: { details: 'template name (invoice_issued) does not exist in en' } } }), { status: 404 }),
    );
    await expect(service({ WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '1' }).sendInvoice(msg)).rejects.toThrow(/132001.*does not exist in en/);
  });

  it('cleans template variables', () => {
    expect(templateText('  a\n\tb     c ')).toBe('a b c');
    expect(templateText('')).toBe('-');
  });
});
