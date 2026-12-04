import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createApp, loginMobile } from './helpers.js';
import { buildWorkbook, SAMPLE_ROWS, WB } from './xlsx-fixture.js';

describe('GST sales reports', () => {
  let app: INestApplication;
  let token: string;
  const ids: string[] = [];
  const label = `E2E Seller ${Date.now()}`;
  const auth = () => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await createApp();
    token = (await loginMobile(app)).accessToken;
  });
  afterAll(async () => {
    await app.get(PrismaService).gstSalesReport.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/api/v1/gst-reports').expect(401);
  });

  it('rejects a missing file and a non-Excel file', async () => {
    const none = await request(app.getHttpServer()).post('/api/v1/gst-reports').set(auth()).field('label', label).expect(400);
    expect(none.body.message).toMatch(/Choose an Excel/);
    const bad = await request(app.getHttpServer())
      .post('/api/v1/gst-reports')
      .set(auth())
      .attach('file', Buffer.from('order,amount\n1,2\n'), 'report.csv')
      .expect(400);
    expect(bad.body.message).toMatch(/not an \.xlsx file/);
  });

  it('uploads a report and returns state-wise sales and returns', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/gst-reports')
      .set(auth())
      .field('label', label)
      .attach('file', Buffer.from(buildWorkbook(SAMPLE_ROWS)), 'flipkart-oct.xlsx')
      .expect(201);
    ids.push(res.body.id);
    expect(res.body).toMatchObject({ label, fileName: 'flipkart-oct.xlsx', source: 'FLIPKART_SALES_REPORT', periodFrom: '2026-10-01', periodTo: '2026-10-31', rowCount: 11, skippedRows: 1 });
    expect(res.body.gstins).toEqual([WB, '29ABCDE1234F1Z4']);
    expect(res.body.createdBy.fullName).toBeTruthy();
    const assam = res.body.sections[0].states.find((s: { state: string }) => s.state === 'Assam');
    expect(assam.sales.igstMinor).toBe(5409);
    expect(res.body.salesTaxMinor).toBe(5409 + 900 + 540 + 1190);
    expect(res.body.returnsTaxMinor).toBe(900);
  });

  it('lists and searches reports without the heavy summary', async () => {
    const list = await request(app.getHttpServer()).get('/api/v1/gst-reports').query({ q: label }).set(auth()).expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).not.toHaveProperty('sections');
    const byGstin = await request(app.getHttpServer()).get('/api/v1/gst-reports').query({ q: WB.toLowerCase() }).set(auth()).expect(200);
    expect(byGstin.body.items.some((r: { id: string }) => r.id === ids[0])).toBe(true);
    const one = await request(app.getHttpServer()).get(`/api/v1/gst-reports/${ids[0]}`).set(auth()).expect(200);
    expect(one.body.sections).toHaveLength(2);
    expect(one.body.sheetName).toBe('Sales Report');
  });

  it('deletes a report and audits it', async () => {
    await request(app.getHttpServer()).delete(`/api/v1/gst-reports/${ids[0]}`).set(auth()).expect(204);
    await request(app.getHttpServer()).get(`/api/v1/gst-reports/${ids[0]}`).set(auth()).expect(404);
    const audits = await app.get(PrismaService).auditLog.findMany({ where: { resourceId: ids[0] }, select: { action: true } });
    expect(audits.map((a) => a.action).sort()).toEqual(['gst_reports.delete', 'gst_reports.upload']);
  });
});
