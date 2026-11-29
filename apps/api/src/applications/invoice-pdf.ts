import PDFDocument from 'pdfkit';
import { resolve } from 'node:path';
import { amountInWords, displayPhone, formatRupees, type TaxMode } from './invoice-math.js';

/** Everything the renderer needs; built from an issued invoice's snapshots, never from live settings. */
export interface InvoicePdfData {
  number: string;
  applicationReference: string;
  serviceName: string;
  /** Calendar dates stored as UTC midnight (Postgres DATE); always printed in UTC. */
  issueDate: Date;
  dueDate: Date | null;
  status: 'ISSUED' | 'PAID' | 'CANCELLED';
  paidAt: Date | null;
  taxMode: TaxMode;
  taxRateBps: number;
  seller: { name: string; legalName?: string | null; addressLines?: string[]; phone?: string | null; email?: string | null; gstin?: string | null };
  customer: { name: string; phone?: string | null; email?: string | null; address?: string | null; gstin?: string | null };
  lines: { description: string; amountMinor: number; taxable: boolean }[];
  subtotalMinor: number;
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  totalMinor: number;
  notes: string | null;
  paymentInstructions: string;
  footerNote: string;
  /** Organisation timezone, used for timestamps such as paidAt. */
  timeZone: string;
}

const FONT_DIR = resolve(import.meta.dirname, '../../assets/fonts');
const F = { regular: 'Noto', semibold: 'Noto-SemiBold', bold: 'Noto-Bold' } as const;

const C = {
  teal: '#163e4a',
  tealSoft: '#e6edf0',
  orange: '#ee8b2b',
  ink: '#13303a',
  body: '#4b6068',
  muted: '#56707a',
  hairline: '#dde5e8',
  onDark: '#c9d7dc',
  paid: '#15803d',
  cancelled: '#b5402c',
};

const PAGE = { w: 595.28, h: 841.89, m: 42 };
const CONTENT_W = PAGE.w - PAGE.m * 2;

function fmtDate(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone }).format(d);
}

function pct(bps: number): string {
  const v = bps / 100;
  return `${Number.isInteger(v) ? v : v.toFixed(2).replace(/0+$/, '')}%`;
}

/** Renders the invoice as an A4 PDF and resolves with its bytes. */
export function renderInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
  const withGst = data.taxMode !== 'NONE' && data.taxRateBps > 0;
  const title = withGst ? 'TAX INVOICE' : 'INVOICE';
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    info: { Title: `${title === 'TAX INVOICE' ? 'Tax invoice' : 'Invoice'} ${data.number}`, Author: data.seller.name, Subject: data.serviceName },
  });
  doc.registerFont(F.regular, resolve(FONT_DIR, 'NotoSans-Regular.ttf'));
  doc.registerFont(F.semibold, resolve(FONT_DIR, 'NotoSans-SemiBold.ttf'));
  doc.registerFont(F.bold, resolve(FONT_DIR, 'NotoSans-Bold.ttf'));

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((ok, fail) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => ok(Buffer.concat(chunks)));
    doc.on('error', fail);
  });

  const { m } = PAGE;
  const left = m;
  const right = PAGE.w - m;

  // ---------------------------------------------------------------- header band
  const bandH = 96;
  doc.rect(0, 0, PAGE.w, bandH).fill(C.teal);
  doc.rect(0, bandH, PAGE.w, 4).fill(C.orange);
  // Monogram: R in front of C, as in the website header.
  const cx = left + 24;
  const cy = bandH / 2;
  doc.circle(cx, cy, 24).fill(C.orange);
  doc.font(F.bold).fontSize(17).fillColor(C.teal).text('C', cx - 3, cy - 13, { width: 20, align: 'left', lineBreak: false });
  doc.font(F.bold).fontSize(19).fillColor('#ffffff').text('R', cx - 15, cy - 15, { width: 20, align: 'left', lineBreak: false });
  doc.font(F.semibold).fontSize(19).fillColor('#ffffff').text(data.seller.name, left + 60, cy - 18, { width: 260, lineBreak: false });
  doc.font(F.regular).fontSize(9).fillColor(C.onDark).text('Advocate · Corporate & Tax Consultancy', left + 61, cy + 6, { width: 260, lineBreak: false });
  doc.font(F.bold).fontSize(20).fillColor('#ffffff').text(title, right - 220, cy - 20, { width: 220, align: 'right', characterSpacing: 1.5, lineBreak: false });
  doc.font(F.regular).fontSize(10).fillColor(C.onDark).text(data.number, right - 220, cy + 6, { width: 220, align: 'right', lineBreak: false });

  // ---------------------------------------------------------------- seller + meta
  let y = bandH + 26;
  const colW = CONTENT_W / 2 - 10;
  const sellerLines = [
    data.seller.legalName && data.seller.legalName !== data.seller.name ? data.seller.legalName : null,
    ...(data.seller.addressLines ?? []),
    [data.seller.phone, data.seller.email].filter(Boolean).join('  ·  ') || null,
  ].filter((l): l is string => Boolean(l));
  label(doc, 'FROM', left, y);
  doc.font(F.semibold).fontSize(11).fillColor(C.ink).text(data.seller.legalName || data.seller.name, left, y + 13, { width: colW });
  doc.font(F.regular).fontSize(9).fillColor(C.body);
  for (const l of sellerLines.slice(data.seller.legalName && data.seller.legalName !== data.seller.name ? 1 : 0)) doc.text(l, { width: colW });
  if (withGst && data.seller.gstin) doc.font(F.semibold).fillColor(C.ink).text(`GSTIN: ${data.seller.gstin}`, { width: colW });
  const sellerBottom = doc.y;

  const meta: [string, string][] = [
    ['Invoice no.', data.number],
    ['Invoice date', fmtDate(data.issueDate, 'UTC')],
    ...(data.dueDate ? ([['Due date', fmtDate(data.dueDate, 'UTC')]] as [string, string][]) : []),
    ['Application ref.', data.applicationReference],
  ];
  const metaX = left + colW + 20;
  let my = y;
  for (const [k, v] of meta) {
    doc.font(F.regular).fontSize(9).fillColor(C.muted).text(k, metaX, my, { width: 100, lineBreak: false });
    doc.font(F.semibold).fontSize(9.5).fillColor(C.ink).text(v, metaX + 100, my - 0.5, { width: colW - 100, align: 'right', lineBreak: false });
    my += 17;
  }
  y = Math.max(sellerBottom, my) + 16;

  // ---------------------------------------------------------------- bill to
  const custLines = [
    data.customer.phone ? `WhatsApp / phone: ${displayPhone(data.customer.phone)}` : null,
    data.customer.email ?? null,
    data.customer.address ?? null,
    data.customer.gstin ? `GSTIN: ${data.customer.gstin}` : null,
  ].filter((l): l is string => Boolean(l));
  doc.font(F.regular).fontSize(9);
  const custTextH = custLines.reduce((h, l) => h + doc.heightOfString(l, { width: colW * 2 - 30 }), 0);
  const boxH = 44 + custTextH;
  doc.roundedRect(left, y, CONTENT_W, boxH, 6).fill(C.tealSoft);
  label(doc, 'BILL TO', left + 14, y + 12);
  doc.font(F.semibold).fontSize(11.5).fillColor(C.ink).text(data.customer.name, left + 14, y + 25, { width: CONTENT_W - 28 });
  doc.font(F.regular).fontSize(9).fillColor(C.body);
  for (const l of custLines) doc.text(l, left + 14, doc.y, { width: CONTENT_W - 28 });
  y += boxH + 18;

  // ---------------------------------------------------------------- service
  label(doc, 'SERVICE', left, y);
  doc.font(F.semibold).fontSize(11).fillColor(C.ink).text(data.serviceName, left, y + 13, { width: CONTENT_W });
  y = doc.y + 12;

  // ---------------------------------------------------------------- line items
  const numW = 26;
  const amtW = 110;
  const descW = CONTENT_W - numW - amtW;
  doc.rect(left, y, CONTENT_W, 24).fill(C.teal);
  doc.font(F.semibold).fontSize(8.5).fillColor('#ffffff');
  doc.text('#', left + 10, y + 7.5, { width: numW, lineBreak: false });
  doc.text('DESCRIPTION', left + numW, y + 7.5, { width: descW, characterSpacing: 0.6, lineBreak: false });
  doc.text('AMOUNT', left + numW + descW, y + 7.5, { width: amtW - 10, align: 'right', characterSpacing: 0.6, lineBreak: false });
  y += 24;
  data.lines.forEach((line, i) => {
    doc.font(F.regular).fontSize(10);
    const descH = doc.heightOfString(line.description, { width: descW - 10 });
    const sub = withGst && !line.taxable ? 'Not subject to GST (reimbursement / pure agent)' : null;
    const rowH = Math.max(30, descH + (sub ? 13 : 0) + 16);
    if (i % 2 === 1) doc.rect(left, y, CONTENT_W, rowH).fill('#f7fafb');
    doc.font(F.regular).fontSize(9.5).fillColor(C.muted).text(String(i + 1), left + 10, y + 8, { width: numW, lineBreak: false });
    doc.font(F.regular).fontSize(10).fillColor(C.ink).text(line.description, left + numW, y + 8, { width: descW - 10 });
    if (sub) doc.font(F.regular).fontSize(7.5).fillColor(C.muted).text(sub, left + numW, doc.y + 1, { width: descW - 10 });
    doc.font(F.semibold).fontSize(10).fillColor(C.ink).text(formatRupees(line.amountMinor), left + numW + descW, y + 8, { width: amtW - 10, align: 'right', lineBreak: false });
    y += rowH;
    doc.moveTo(left, y).lineTo(right, y).lineWidth(0.6).strokeColor(C.hairline).stroke();
  });

  // ---------------------------------------------------------------- totals
  y += 14;
  const totW = 230;
  const totX = right - totW;
  const half = pct(data.taxRateBps / 2);
  const rows: [string, number][] = [['Subtotal', data.subtotalMinor]];
  if (withGst) {
    rows.push(['Taxable value', data.taxableMinor]);
    if (data.taxMode === 'INTRA_STATE') rows.push([`CGST @ ${half}`, data.cgstMinor], [`SGST @ ${half}`, data.sgstMinor]);
    else rows.push([`IGST @ ${pct(data.taxRateBps)}`, data.igstMinor]);
  }
  const totalsTop = y;
  for (const [k, v] of rows) {
    doc.font(F.regular).fontSize(9.5).fillColor(C.body).text(k, totX, y, { width: 130, lineBreak: false });
    doc.font(F.semibold).fontSize(9.5).fillColor(C.ink).text(formatRupees(v), totX + 120, y, { width: totW - 130, align: 'right', lineBreak: false });
    y += 18;
  }
  y += 2;
  doc.roundedRect(totX, y, totW, 34, 5).fill(C.teal);
  doc.font(F.semibold).fontSize(10.5).fillColor('#ffffff').text('Total', totX + 12, y + 10, { width: 100, lineBreak: false });
  doc.font(F.bold).fontSize(13).fillColor('#ffffff').text(formatRupees(data.totalMinor), totX + 100, y + 8, { width: totW - 112, align: 'right', lineBreak: false });
  const totalsBottom = y + 34;

  // Amount in words, beside the totals.
  const wordsW = CONTENT_W - totW - 24;
  label(doc, 'AMOUNT IN WORDS', left, totalsTop);
  doc.font(F.semibold).fontSize(9.5).fillColor(C.ink).text(amountInWords(data.totalMinor), left, totalsTop + 13, { width: wordsW });
  let leftY = doc.y + 10;
  if (data.status !== 'ISSUED') {
    const paid = data.status === 'PAID';
    const colour = paid ? C.paid : C.cancelled;
    const text = paid ? `PAID${data.paidAt ? ` · ${fmtDate(data.paidAt, data.timeZone)}` : ''}` : 'CANCELLED';
    doc.font(F.bold).fontSize(12);
    const w = doc.widthOfString(text, { characterSpacing: 1.5 }) + 24;
    doc.roundedRect(left, leftY, w, 26, 4).lineWidth(1.5).strokeColor(colour).stroke();
    doc.fillColor(colour).text(text, left + 12, leftY + 5.5, { characterSpacing: 1.5, lineBreak: false });
    leftY += 36;
  }
  y = Math.max(totalsBottom, leftY) + 22;

  // ---------------------------------------------------------------- payment + notes
  const blocks: [string, string][] = [];
  if (data.paymentInstructions && data.status === 'ISSUED') blocks.push(['PAYMENT DETAILS', data.paymentInstructions]);
  if (data.notes) blocks.push(['NOTES', data.notes]);
  if (blocks.length) {
    // One block spans the page; two sit side by side so a typical invoice stays on one page.
    const gap = 12;
    const bw = blocks.length === 1 ? CONTENT_W : (CONTENT_W - gap) / 2;
    doc.font(F.regular).fontSize(9);
    const h = Math.max(...blocks.map(([, v]) => doc.heightOfString(v, { width: bw - 28 }))) + 34;
    if (y + h > PAGE.h - 70) {
      doc.addPage({ size: 'A4', margin: 0 });
      y = m;
    }
    blocks.forEach(([k, v], i) => {
      const bx = left + i * (bw + gap);
      doc.roundedRect(bx, y, bw, h, 6).lineWidth(0.8).strokeColor(C.hairline).stroke();
      doc.rect(bx, y + 6, 3, h - 12).fill(C.orange);
      label(doc, k, bx + 14, y + 11);
      doc.font(F.regular).fontSize(9).fillColor(C.body).text(v, bx + 14, y + 24, { width: bw - 28 });
    });
    y += h + 12;
  }

  // ---------------------------------------------------------------- footer (on the last page)
  const fy = PAGE.h - 50;
  doc.moveTo(left, fy).lineTo(right, fy).lineWidth(0.6).strokeColor(C.hairline).stroke();
  doc.font(F.regular).fontSize(8).fillColor(C.muted);
  if (data.footerNote) doc.text(data.footerNote, left, fy + 8, { width: CONTENT_W, align: 'center', lineBreak: false, ellipsis: true });
  doc.text('This is a computer-generated invoice and does not need a signature.', left, data.footerNote ? fy + 22 : fy + 12, { width: CONTENT_W, align: 'center', lineBreak: false });

  doc.end();
  return done;
}

function label(doc: PDFKit.PDFDocument, text: string, x: number, y: number) {
  doc.font(F.semibold).fontSize(7.5).fillColor(C.muted).text(text, x, y, { characterSpacing: 1, lineBreak: false });
}
