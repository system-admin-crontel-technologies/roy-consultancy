const MONTH = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "Oct 2026" when the report covers exactly one calendar month, otherwise a date range. */
export function formatPeriod(from: string | null, to: string | null): string {
  if (!from || !to) return "—";
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  const lastDay = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 0)).getUTCDate();
  if (from.slice(0, 7) === to.slice(0, 7) && a.getUTCDate() === 1 && b.getUTCDate() === lastDay) return MONTH.format(a);
  return from === to ? DAY.format(a) : `${DAY.format(a)} – ${DAY.format(b)}`;
}

const INR = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Rupee amount without the currency sign, for dense tables. */
export function rupees(minor: number): string {
  return INR.format(minor / 100);
}
