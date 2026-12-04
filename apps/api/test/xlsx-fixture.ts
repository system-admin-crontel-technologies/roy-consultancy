import { strToU8, zipSync } from 'fflate';

/** Builders for small synthetic Flipkart Sales Report workbooks (unit and e2e tests). */

export const HEADERS = [
  'Seller GSTIN', 'Order ID', 'Event Type', 'Event Sub Type', 'Item Quantity',
  'Taxable Value (Final Invoice Amount -Taxes)', 'Luxury Cess Amount', 'IGST Amount', 'CGST Amount',
  'SGST Amount (Or UTGST as applicable)', 'TCS IGST Amount', 'Buyer Invoice Date', "Customer's Billing State", "Customer's Delivery State",
];

const col = (i: number) => String.fromCharCode(65 + i);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Builds a minimal .xlsx: headers as shared strings, text cells inline, numbers as numbers. */
export function buildWorkbook(rows: (string | number)[][], sheets: { name: string; header?: string[] }[] = [{ name: 'Help' }, { name: 'Sales Report', header: HEADERS }]): Uint8Array {
  const shared: string[] = [];
  const sheetXml = (header: string[] | undefined, body: (string | number)[][]) => {
    const all = header ? [header, ...body] : [['Dear Seller,']];
    const xmlRows = all.map((r, ri) => {
      const cells = r.map((v, ci) => {
        const ref = `${col(ci)}${ri + 1}`;
        if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
        if (ri === 0) {
          shared.push(v);
          return `<c r="${ref}" t="s"><v>${shared.length - 1}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
      });
      return `<row r="${ri + 1}">${cells.join('')}</row>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows.join('')}</sheetData></worksheet>`;
  };
  const files: Record<string, Uint8Array> = {};
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s.header, s.header ? rows : []));
  });
  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
      .map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
  );
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join('')}</Relationships>`,
  );
  files['xl/sharedStrings.xml'] = strToU8(
    `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`,
  );
  return zipSync(files);
}

export const WB = '19ABCDE1234F1Z5';
//            gstin, order, event,    sub,                   qty, taxable, cess, igst,   cgst, sgst, tcs,  date,                     billing,           delivery
export const SAMPLE_ROWS: (string | number)[][] = [
  [WB, 'OD1', 'Sale', 'Sale', 1, 100, 0, 18, 0, 0, 0.5, '2026-10-03 00:00:00.0', 'Assam', 'Assam'],
  [WB, 'OD2', 'Sale', 'Sale', 2, 200.5, 0, 36.09, 0, 0, 1, '2026-10-20 00:00:00.0', 'Assam', 'Assam'],
  [WB, 'OD3', 'Sale', 'Sale', 1, 50, 0, 0, 4.5, 4.5, 0.25, '2026-10-05 00:00:00.0', 'West Bengal', 'West Bengal'],
  [WB, 'OD4', 'Return', 'Return', 1, -100, 0, -18, 0, 0, -0.5, '2026-10-25 00:00:00.0', 'Assam', 'Assam'],
  [WB, 'OD5', 'Return', 'Cancellation', 1, -50, 0, 0, -4.5, -4.5, -0.25, '2026-10-06 00:00:00.0', 'West Bengal', 'West Bengal'],
  [WB, 'OD6', 'Return', 'Return Cancellation', 1, 100, 0, 18, 0, 0, 0.5, '2026-10-28 00:00:00.0', 'Assam', 'Assam'],
  [WB, 'OD7', 'Sale', 'Sale', 1, 10, 0, 1.8, 0, 0, 0, '2026-10-30 00:00:00.0', 'Jammu & Kashmir', 'Jammu & Kashmir'],
  [WB, 'OD8', 'Sale', 'Sale', 1, 10, 0, 1.8, 0, 0, 0, '2026-10-31 00:00:00.0', 'Jammu and Kashmir', 'Jammu and Kashmir'],
  [WB, 'OD9', 'Sale', 'Sale', 1, 10, 0, 1.8, 0, 0, 0, '2026-10-01 00:00:00.0', 'Kerala', 'Keralam'],
  [WB, 'OD10', 'Adjustment', '', 1, 10, 0, 1.8, 0, 0, 0, '2026-10-15 00:00:00.0', 'Assam', 'Assam'],
  ['29ABCDE1234F1Z4', 'OD11', 'Sale', 'Sale', 1, 66.1, 0, 11.9, 0, 0, 0.33, '2026-10-14 00:00:00.0', 'Madhya Pradesh', 'Madhya Pradesh'],
];

