import { describe, expect, it } from 'vitest';
import { amountInWords, computeTotals, displayPhone, formatRupees, normaliseWhatsAppNumber } from './invoice-math.js';

const lines = [
  { description: 'Professional fee', amountMinor: 500_000, taxable: true },
  { description: 'Government fee', amountMinor: 75_000, taxable: false },
];

describe('computeTotals', () => {
  it('adds no tax without GST', () => {
    expect(computeTotals(lines, 'NONE', 1800)).toEqual({ subtotalMinor: 575_000, taxableMinor: 0, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, totalMinor: 575_000 });
  });

  it('splits GST into CGST and SGST on taxable lines only within the state', () => {
    expect(computeTotals(lines, 'INTRA_STATE', 1800)).toEqual({ subtotalMinor: 575_000, taxableMinor: 500_000, cgstMinor: 45_000, sgstMinor: 45_000, igstMinor: 0, totalMinor: 665_000 });
  });

  it('charges IGST for other states', () => {
    expect(computeTotals(lines, 'INTER_STATE', 1800)).toMatchObject({ igstMinor: 90_000, cgstMinor: 0, totalMinor: 665_000 });
  });

  it('rounds each half of the GST to the paisa', () => {
    const t = computeTotals([{ description: 'x', amountMinor: 333, taxable: true }], 'INTRA_STATE', 1800);
    expect(t.cgstMinor).toBe(30);
    expect(t.totalMinor).toBe(393);
  });
});

describe('normaliseWhatsAppNumber', () => {
  it.each([
    ['9051637505', '919051637505'],
    ['09051637505', '919051637505'],
    ['+91 90516 37505', '919051637505'],
    ['91-9051637505', '919051637505'],
    ['0091 9051637505', '919051637505'],
    ['+44 7700 900123', '447700900123'],
  ])('%s -> %s', (input, out) => expect(normaliseWhatsAppNumber(input)).toBe(out));

  it.each(['12345', '5051637505', '+91 12345'])('rejects %s', (input) => expect(normaliseWhatsAppNumber(input)).toBeNull());
});

describe('formatting', () => {
  it('formats rupees with Indian grouping', () => expect(formatRupees(12_345_678)).toBe('₹1,23,456.78'));
  it('shows Indian numbers readably', () => expect(displayPhone('919051637505')).toBe('+91 90516 37505'));
  it.each([
    [590_000, 'Rupees Five Thousand Nine Hundred Only'],
    [100, 'Rupees One Only'],
    [12_345_678_900, 'Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Only'],
    [590_050, 'Rupees Five Thousand Nine Hundred and Fifty Paise Only'],
  ])('%i in words', (minor, words) => expect(amountInWords(minor)).toBe(words));
});
