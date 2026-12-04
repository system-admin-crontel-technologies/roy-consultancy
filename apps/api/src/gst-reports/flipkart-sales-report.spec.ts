import { describe, expect, it } from 'vitest';
import { parseFlipkartSalesReport, parseReportDate } from './flipkart-sales-report.js';
import { XlsxFormatError } from './xlsx-reader.js';
import { buildWorkbook, HEADERS, SAMPLE_ROWS, WB } from '../../test/xlsx-fixture.js';

describe('parseFlipkartSalesReport', () => {
  const report = parseFlipkartSalesReport(buildWorkbook(SAMPLE_ROWS));

  it('finds the Sales Report sheet and the period', () => {
    expect(report.sheetName).toBe('Sales Report');
    expect(report.rowCount).toBe(11);
    expect(report.periodFrom).toBe('2026-10-01');
    expect(report.periodTo).toBe('2026-10-31');
    expect(report.skipped).toEqual([{ reason: 'Event type “Adjustment”', count: 1 }]);
  });

  it('splits by seller GSTIN, busiest first', () => {
    expect(report.sections.map((s) => s.gstin)).toEqual([WB, '29ABCDE1234F1Z4']);
    expect(report.sections[0]!.gstinState).toBe('West Bengal');
    expect(report.sections[1]!.sales.igstMinor).toBe(1190);
  });

  it('totals sales and returns per delivery state, returns as positive net amounts', () => {
    const wb = report.sections[0]!;
    const assam = wb.states.find((s) => s.state === 'Assam')!;
    expect(assam.stateCode).toBe('18');
    expect(assam.sales).toMatchObject({ lines: 2, quantity: 3, taxableMinor: 30050, igstMinor: 5409, totalTaxMinor: 5409 });
    // One return of 18.00 IGST, then that return was cancelled: net nothing returned.
    expect(assam.returns).toMatchObject({ lines: 2, igstMinor: 0, taxableMinor: 0, totalTaxMinor: 0 });

    const bengal = wb.states.find((s) => s.state === 'West Bengal')!;
    expect(bengal.sales).toMatchObject({ cgstMinor: 450, sgstMinor: 450, igstMinor: 0, totalTaxMinor: 900 });
    expect(bengal.returns).toMatchObject({ lines: 1, cgstMinor: 450, sgstMinor: 450, totalTaxMinor: 900, taxableMinor: 5000 });

    expect(wb.sales.totalTaxMinor).toBe(5409 + 900 + 3 * 180);
    expect(wb.returns.totalTaxMinor).toBe(900);
  });

  it('merges differently spelt state names', () => {
    const wb = report.sections[0]!;
    expect(wb.states.find((s) => s.state === 'Jammu and Kashmir')).toMatchObject({ stateCode: '01', sales: { lines: 2, igstMinor: 360 } });
    expect(wb.states.find((s) => s.state === 'Kerala')).toMatchObject({ stateCode: '32' });
    expect(wb.states.map((s) => s.state)).not.toContain('Jammu & Kashmir');
  });

  it('keeps the return breakdown signed as in the file', () => {
    const b = Object.fromEntries(report.sections[0]!.returnBreakdown.map((r) => [r.subType, r.totals.totalTaxMinor]));
    expect(b).toEqual({ Return: -1800, Cancellation: -900, 'Return Cancellation': 1800 });
  });

  it('rejects files that are not xlsx or lack the columns', () => {
    expect(() => parseFlipkartSalesReport(new Uint8Array([1, 2, 3, 4]))).toThrow(XlsxFormatError);
    const wrong = buildWorkbook([], [{ name: 'Sales Report', header: ['Order ID', 'Amount'] }]);
    expect(() => parseFlipkartSalesReport(wrong)).toThrow(/missing these columns: seller gstin, event type/);
    const noData = buildWorkbook([], [{ name: 'Sales Report', header: HEADERS }]);
    expect(() => parseFlipkartSalesReport(noData)).toThrow(/no data lines/);
  });
});

describe('parseReportDate', () => {
  it('reads the formats marketplaces use', () => {
    expect(parseReportDate('2026-10-12 00:00:00.0')).toBe('2026-10-12');
    expect(parseReportDate('12/10/2026')).toBe('2026-10-12');
    expect(parseReportDate('5-1-2026')).toBe('2026-01-05');
    expect(parseReportDate('46307')).toBe('2026-10-12');
    expect(parseReportDate('NA')).toBeNull();
  });
});
