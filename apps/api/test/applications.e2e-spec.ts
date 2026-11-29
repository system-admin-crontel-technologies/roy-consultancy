import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createApp, loginMobile } from './helpers.js';

describe('Service applications and invoices', () => {
  let app: INestApplication;
  let token: string;
  const ids: string[] = [];
  const customerName = `E2E Customer ${Date.now()}`;
  const auth = () => ({ authorization: `Bearer ${token}` });

  const body = (overrides: Record<string, unknown> = {}) => ({
    customerName,
    customerPhone: '090516 37505',
    customerEmail: '',
    customerGstin: '19abcde1234f1z5',
    serviceName: 'GST registration',
    invoice: {
      taxMode: 'INTRA_STATE',
      taxRatePercent: 18,
      dueDate: '2026-12-15',
      lines: [
        { description: 'Professional fee', amountMinor: 350_000, taxable: true },
        { description: 'Government fee', amountMinor: 50_000, taxable: false },
      ],
    },
    ...overrides,
  });

  beforeAll(async () => {
    app = await createApp();
    token = (await loginMobile(app)).accessToken;
  });
  afterAll(async () => {
    const prisma = app.get(PrismaService);
    await prisma.invoice.deleteMany({ where: { applicationId: { in: ids } } });
    await prisma.serviceApplication.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/api/v1/applications').expect(401);
  });

  it('returns form options with active services', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/applications/form-options').set(auth()).expect(200);
    expect(res.body.whatsappConfigured).toBe(false);
    expect(typeof res.body.defaultGstRatePercent).toBe('number');
    expect(Array.isArray(res.body.services)).toBe(true);
  });

  it('validates the phone number, GST rate and lines', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/applications')
      .set(auth())
      .send(body({ customerPhone: '12345', invoice: { taxMode: 'INTRA_STATE', taxRatePercent: 0, lines: [] } }))
      .expect(400);
    const msg = res.body.details.join(' ');
    expect(msg).toMatch(/WhatsApp number/);
    expect(msg).toMatch(/at least one invoice line/);
  });

  it('creates the application with a GST invoice and computes CGST/SGST on taxable lines only', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/applications').set(auth()).send(body()).expect(201);
    const a = res.body.application;
    ids.push(a.id);
    expect(res.body.whatsapp).toBeNull();
    expect(a.reference).toMatch(/^APP-\d{4}-\d{2}\/\d{5}$/);
    expect(a.customerPhone).toBe('919051637505');
    expect(a.customerGstin).toBe('19ABCDE1234F1Z5');
    expect(a.invoice).toMatchObject({
      taxMode: 'INTRA_STATE', taxRateBps: 1800, subtotalMinor: 400_000, taxableMinor: 350_000,
      cgstMinor: 31_500, sgstMinor: 31_500, igstMinor: 0, totalMinor: 463_000, status: 'ISSUED', whatsappStatus: 'NOT_SENT', dueDate: '2026-12-15',
    });
    expect(a.invoice.number).toMatch(/^INV-/);
  });

  it('creates an invoice without GST and ignores the taxable flags', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/applications')
      .set(auth())
      .send(body({ invoice: { taxMode: 'NONE', lines: [{ description: 'Consultation', amountMinor: 100_000, taxable: true }] } }))
      .expect(201);
    ids.push(res.body.application.id);
    expect(res.body.application.invoice).toMatchObject({ taxMode: 'NONE', taxRateBps: 0, cgstMinor: 0, totalMinor: 100_000 });
    expect(res.body.application.invoice.lines[0].taxable).toBe(false);
  });

  it('lists and searches by customer, phone and invoice number', async () => {
    const byName = await request(app.getHttpServer()).get(`/api/v1/applications?q=${encodeURIComponent(customerName)}`).set(auth()).expect(200);
    expect(byName.body.total).toBe(2);
    const byPhone = await request(app.getHttpServer()).get('/api/v1/applications?q=90516%2037505&pageSize=100').set(auth()).expect(200);
    expect(byPhone.body.items.some((i: { id: string }) => i.id === ids[0])).toBe(true);
  });

  it('serves the PDF to staff and on the public token link, but not on a wrong token', async () => {
    const pdf = await request(app.getHttpServer()).get(`/api/v1/applications/${ids[0]}/invoice/pdf`).set(auth()).buffer(true).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');

    const detail = await request(app.getHttpServer()).get(`/api/v1/applications/${ids[0]}`).set(auth()).expect(200);
    const path: string = detail.body.invoice.publicPdfPath;
    expect(path).toMatch(/^\/api\/v1\/public\/invoices\/[A-Za-z0-9_-]{43}\/Invoice-INV-.+\.pdf$/);
    const pub = await request(app.getHttpServer()).get(path).buffer(true).expect(200);
    expect(pub.headers['x-robots-tag']).toContain('noindex');
    expect(pub.body.subarray(0, 5).toString()).toBe('%PDF-');

    await request(app.getHttpServer()).get(`/api/v1/public/invoices/${'x'.repeat(43)}/Invoice.pdf`).expect(404);
  });

  it('records a failed WhatsApp send when the Cloud API is not configured', async () => {
    const res = await request(app.getHttpServer()).post(`/api/v1/applications/${ids[0]}/invoice/whatsapp`).set(auth()).send({}).expect(200);
    expect(res.body.sent).toBe(false);
    expect(res.body.error).toMatch(/not configured/);
    expect(res.body.invoice.whatsappStatus).toBe('FAILED');
    const audit = await app.get(PrismaService).auditLog.findFirst({ where: { action: 'invoices.whatsapp_send', resourceId: res.body.invoice.id } });
    expect(audit?.outcome).toBe('FAILURE');
    expect(JSON.stringify(audit)).not.toContain('919051637505');
  });

  it('marks the invoice paid, then cancels it, after which it cannot change or be sent', async () => {
    const paid = await request(app.getHttpServer()).patch(`/api/v1/applications/${ids[0]}/invoice/status`).set(auth()).send({ status: 'PAID' }).expect(200);
    expect(paid.body.invoice.status).toBe('PAID');
    expect(paid.body.invoice.paidAt).not.toBeNull();
    await request(app.getHttpServer()).patch(`/api/v1/applications/${ids[0]}/invoice/status`).set(auth()).send({ status: 'CANCELLED' }).expect(200);
    await request(app.getHttpServer()).patch(`/api/v1/applications/${ids[0]}/invoice/status`).set(auth()).send({ status: 'ISSUED' }).expect(400);
    await request(app.getHttpServer()).post(`/api/v1/applications/${ids[0]}/invoice/whatsapp`).set(auth()).send({}).expect(400);
  });

  it('updates the application status', async () => {
    const res = await request(app.getHttpServer()).patch(`/api/v1/applications/${ids[1]}/status`).set(auth()).send({ status: 'IN_PROGRESS' }).expect(200);
    expect(res.body.status).toBe('IN_PROGRESS');
  });
});
