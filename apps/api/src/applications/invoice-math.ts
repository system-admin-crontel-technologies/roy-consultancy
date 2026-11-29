/**
 * Pure invoice arithmetic and formatting helpers. Money is integer paise throughout;
 * the GST rate is basis points (1800 = 18%). No I/O here so it can be unit tested directly.
 */

export type TaxMode = 'NONE' | 'INTRA_STATE' | 'INTER_STATE';

export interface LineInput {
  description: string;
  amountMinor: number;
  taxable: boolean;
}

export interface InvoiceTotals {
  subtotalMinor: number;
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  totalMinor: number;
}

/** Half-up rounding of a paise amount times a basis-point rate. */
function applyBps(amountMinor: number, bps: number): number {
  return Math.round((amountMinor * bps) / 10_000);
}

export function computeTotals(lines: LineInput[], taxMode: TaxMode, taxRateBps: number): InvoiceTotals {
  const subtotalMinor = lines.reduce((sum, l) => sum + l.amountMinor, 0);
  if (taxMode === 'NONE' || taxRateBps <= 0) {
    return { subtotalMinor, taxableMinor: 0, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, totalMinor: subtotalMinor };
  }
  const taxableMinor = lines.filter((l) => l.taxable).reduce((sum, l) => sum + l.amountMinor, 0);
  if (taxMode === 'INTER_STATE') {
    const igstMinor = applyBps(taxableMinor, taxRateBps);
    return { subtotalMinor, taxableMinor, cgstMinor: 0, sgstMinor: 0, igstMinor, totalMinor: subtotalMinor + igstMinor };
  }
  // CGST and SGST are each half the rate, computed separately as they are shown separately.
  const half = applyBps(taxableMinor, taxRateBps / 2);
  return { subtotalMinor, taxableMinor, cgstMinor: half, sgstMinor: half, igstMinor: 0, totalMinor: subtotalMinor + 2 * half };
}

/**
 * Normalises an Indian or international mobile number to WhatsApp's format: digits only,
 * with country code. A bare 10-digit number (optionally with a leading 0) is treated as Indian.
 * Returns null when the input cannot be a valid number.
 */
export function normaliseWhatsAppNumber(input: string): string | null {
  const trimmed = input.trim();
  let digits = trimmed.replace(/\D/g, '');
  if (!trimmed.startsWith('+') && digits.startsWith('00')) digits = digits.slice(2);
  if (!trimmed.startsWith('+')) {
    if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    if (digits.length === 10) digits = `91${digits}`;
  }
  if (digits.startsWith('91')) return /^91[6-9]\d{9}$/.test(digits) ? digits : null;
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** +91 90516 37505 for Indian numbers, +<digits> otherwise. */
export function displayPhone(digits: string): string {
  if (digits.length === 12 && digits.startsWith('91')) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}

const INR = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 590000 -> "₹5,900.00" (Indian digit grouping). */
export function formatRupees(minor: number): string {
  return `₹${INR.format(minor / 100)}`;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n]!;
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ');
}

/** Indian system (thousand, lakh, crore) for whole numbers. */
function integerToWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${integerToWords(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(' ');
}

/** 590050 -> "Rupees Five Thousand Nine Hundred and Fifty Paise Only" */
export function amountInWords(minor: number): string {
  const rupees = Math.floor(minor / 100);
  const paise = minor % 100;
  const r = `Rupees ${integerToWords(rupees)}`;
  return paise ? `${r} and ${belowHundred(paise)} Paise Only` : `${r} Only`;
}
