import type { GstinReportSection, GstStateTotals, GstTaxTotals } from '@roy/types';
import { resolveState, stateNameForGstin } from './indian-states.js';
import { XlsxFormatError, XlsxWorkbook, type RowCells, type SheetRef } from './xlsx-reader.js';

/**
 * Reads Flipkart's monthly "Sales Report" workbook (sheets: Help, Sales Report, Cash Back Report) and totals
 * GST by seller GSTIN → customer's delivery state (the place of supply) → sale / return.
 *
 * Sign convention in the source: Sale lines are positive; Return lines with sub type Return or Cancellation
 * are negative; "Return Cancellation" lines (a return that was called off) are positive. Summing the signed
 * values of every Return-type line and flipping the sign gives the net amount returned, which is what we show.
 */

export class ReportFormatError extends XlsxFormatError {}

const MAX_ROWS = 1_000_000;

/** Header text → field. Matching is case-insensitive on the start of the header so "(Or UTGST…)" suffixes still match. */
const COLUMNS = {
  gstin: { headers: ['seller gstin'], required: true },
  event: { headers: ['event type'], required: true },
  subType: { headers: ['event sub type'], required: false },
  deliveryState: { headers: ["customer's delivery state"], required: true },
  billingState: { headers: ["customer's billing state"], required: false },
  taxable: { headers: ['taxable value'], required: true },
  igst: { headers: ['igst amount'], required: true },
  cgst: { headers: ['cgst amount'], required: true },
  sgst: { headers: ['sgst amount', 'utgst amount'], required: true },
  cess: { headers: ['luxury cess amount', 'cess amount'], required: false },
  quantity: { headers: ['item quantity', 'quantity'], required: false },
  invoiceDate: { headers: ['buyer invoice date', 'invoice date'], required: false },
} as const;

type Field = keyof typeof COLUMNS;
type ColumnMap = Partial<Record<Field, number>>;

const normalise = (s: string) => s.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();

function mapHeader(cells: RowCells): { map: ColumnMap; missing: string[] } {
  const headers = [...cells.entries()].map(([i, v]) => [i, normalise(v)] as const);
  const map: ColumnMap = {};
  const missing: string[] = [];
  for (const [field, spec] of Object.entries(COLUMNS) as [Field, (typeof COLUMNS)[Field]][]) {
    let found: number | undefined;
    for (const h of spec.headers) {
      found = headers.find(([, v]) => v === h)?.[0] ?? headers.find(([, v]) => v.startsWith(h))?.[0];
      if (found !== undefined) break;
    }
    if (found !== undefined) map[field] = found;
    else if (spec.required) missing.push(spec.headers[0]);
  }
  return { map, missing };
}

function toMinor(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number(raw.replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function toNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number(raw.replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/** Accepts "2026-10-12 00:00:00.0", "12-10-2026", "12/10/2026" and Excel serial numbers; returns YYYY-MM-DD. */
export function parseReportDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  const serial = Number(s);
  if (Number.isFinite(serial) && serial > 20_000 && serial < 80_000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
  }
  return null;
}

export const emptyTotals = (): GstTaxTotals => ({ lines: 0, quantity: 0, taxableMinor: 0, igstMinor: 0, cgstMinor: 0, sgstMinor: 0, cessMinor: 0, totalTaxMinor: 0 });

function add(t: GstTaxTotals, line: Omit<GstTaxTotals, 'lines' | 'totalTaxMinor'>) {
  t.lines += 1;
  t.quantity += line.quantity;
  t.taxableMinor += line.taxableMinor;
  t.igstMinor += line.igstMinor;
  t.cgstMinor += line.cgstMinor;
  t.sgstMinor += line.sgstMinor;
  t.cessMinor += line.cessMinor;
  t.totalTaxMinor += line.igstMinor + line.cgstMinor + line.sgstMinor + line.cessMinor;
}

function merge(into: GstTaxTotals, from: GstTaxTotals) {
  into.lines += from.lines;
  into.quantity += from.quantity;
  into.taxableMinor += from.taxableMinor;
  into.igstMinor += from.igstMinor;
  into.cgstMinor += from.cgstMinor;
  into.sgstMinor += from.sgstMinor;
  into.cessMinor += from.cessMinor;
  into.totalTaxMinor += from.totalTaxMinor;
}

/** Signed source totals → positive "amount returned" figures. Line count and quantity stay as counted. */
function flip(t: GstTaxTotals): GstTaxTotals {
  const z = (n: number) => (n === 0 ? 0 : -n);
  return { ...t, taxableMinor: z(t.taxableMinor), igstMinor: z(t.igstMinor), cgstMinor: z(t.cgstMinor), sgstMinor: z(t.sgstMinor), cessMinor: z(t.cessMinor), totalTaxMinor: z(t.totalTaxMinor) };
}

const roundQty = (t: GstTaxTotals): GstTaxTotals => ({ ...t, quantity: Math.round(t.quantity * 1000) / 1000 });

export interface ParsedSalesReport {
  sheetName: string;
  rowCount: number;
  periodFrom: string | null;
  periodTo: string | null;
  sections: GstinReportSection[];
  skipped: { reason: string; count: number }[];
}

interface GstinAcc {
  states: Map<string, { code: string | null; sales: GstTaxTotals; returns: GstTaxTotals }>;
  returnBreakdown: Map<string, GstTaxTotals>;
}

function pickSheet(book: XlsxWorkbook): { sheet: SheetRef; map: ColumnMap; headerRow: number } {
  // The data sheet is called "Sales Report"; try it first, then any other sheet with the right columns.
  const ordered = [...book.sheets].sort((a, b) => Number(normalise(b.name) === 'sales report') - Number(normalise(a.name) === 'sales report'));
  let firstMissing: string[] | null = null;
  for (const sheet of ordered) {
    let result: { map: ColumnMap; missing: string[]; row: number } | null = null;
    let looked = 0;
    book.readRows(sheet, (cells, rowNumber) => {
      if (cells.size === 0) return true;
      const r = mapHeader(cells);
      if (r.missing.length === 0 || ++looked >= 5) {
        result = { ...r, row: rowNumber };
        return false;
      }
      result ??= { ...r, row: rowNumber };
      return true;
    });
    const found = result as { map: ColumnMap; missing: string[]; row: number } | null;
    if (found && found.missing.length === 0) return { sheet, map: found.map, headerRow: found.row };
    if (found && normalise(sheet.name) === 'sales report') firstMissing = found.missing;
  }
  throw new ReportFormatError(
    firstMissing
      ? `The “Sales Report” sheet is missing these columns: ${firstMissing.join(', ')}.`
      : 'No sheet in this file looks like a Flipkart Sales Report (it needs columns such as Seller GSTIN, Event Type, Customer’s Delivery State and IGST Amount).',
  );
}

export function parseFlipkartSalesReport(file: Uint8Array): ParsedSalesReport {
  const book = new XlsxWorkbook(file);
  const { sheet, map, headerRow } = pickSheet(book);
  const get = (cells: RowCells, f: Field) => (map[f] === undefined ? undefined : cells.get(map[f])?.trim());

  const byGstin = new Map<string, GstinAcc>();
  const skipped = new Map<string, number>();
  let rowCount = 0;
  let periodFrom: string | null = null;
  let periodTo: string | null = null;

  book.readRows(sheet, (cells, rowNumber) => {
    if (rowNumber <= headerRow || cells.size === 0) return true;
    if (++rowCount > MAX_ROWS) throw new ReportFormatError(`The sheet has more than ${MAX_ROWS.toLocaleString('en-IN')} lines; split it and upload the parts.`);

    const event = normalise(get(cells, 'event') ?? '');
    const kind = event === 'sale' ? 'sales' : event === 'return' ? 'returns' : null;
    if (!kind) {
      const reason = event ? `Event type “${get(cells, 'event')}”` : 'No event type';
      skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
      return true;
    }

    const gstin = (get(cells, 'gstin') ?? '').toUpperCase() || 'Not given';
    const state = resolveState(get(cells, 'deliveryState') || get(cells, 'billingState'));
    const line = {
      quantity: toNumber(get(cells, 'quantity')),
      taxableMinor: toMinor(get(cells, 'taxable')),
      igstMinor: toMinor(get(cells, 'igst')),
      cgstMinor: toMinor(get(cells, 'cgst')),
      sgstMinor: toMinor(get(cells, 'sgst')),
      cessMinor: toMinor(get(cells, 'cess')),
    };

    let acc = byGstin.get(gstin);
    if (!acc) byGstin.set(gstin, (acc = { states: new Map(), returnBreakdown: new Map() }));
    let st = acc.states.get(state.name);
    if (!st) acc.states.set(state.name, (st = { code: state.code, sales: emptyTotals(), returns: emptyTotals() }));
    add(st[kind], line);
    if (kind === 'returns') {
      const sub = get(cells, 'subType') || 'Return';
      let b = acc.returnBreakdown.get(sub);
      if (!b) acc.returnBreakdown.set(sub, (b = emptyTotals()));
      add(b, line);
    }

    const date = parseReportDate(get(cells, 'invoiceDate'));
    if (date) {
      if (!periodFrom || date < periodFrom) periodFrom = date;
      if (!periodTo || date > periodTo) periodTo = date;
    }
    return true;
  });

  if (byGstin.size === 0) {
    throw new ReportFormatError(rowCount === 0 ? 'The Sales Report sheet has no data lines.' : 'No sale or return lines were found in the Sales Report sheet.');
  }

  const sections: GstinReportSection[] = [...byGstin.entries()]
    .map(([gstin, acc]) => {
      const sales = emptyTotals();
      const returns = emptyTotals();
      const states: GstStateTotals[] = [...acc.states.entries()]
        .map(([name, s]) => {
          merge(sales, s.sales);
          merge(returns, s.returns);
          return { state: name, stateCode: s.code, sales: roundQty(s.sales), returns: roundQty(flip(s.returns)) };
        })
        .sort((a, b) => a.state.localeCompare(b.state, 'en-IN'));
      return {
        gstin,
        gstinState: stateNameForGstin(gstin),
        sales: roundQty(sales),
        returns: roundQty(flip(returns)),
        returnBreakdown: [...acc.returnBreakdown.entries()]
          .map(([subType, totals]) => ({ subType, totals: roundQty(totals) }))
          .sort((a, b) => b.totals.lines - a.totals.lines),
        states,
      };
    })
    .sort((a, b) => b.sales.lines + b.returns.lines - (a.sales.lines + a.returns.lines));

  return {
    sheetName: sheet.name,
    rowCount,
    periodFrom,
    periodTo,
    sections,
    skipped: [...skipped.entries()].map(([reason, count]) => ({ reason, count })),
  };
}
