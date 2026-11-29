import type { ApplicationStatus, DeliveryStatus, InvoiceStatus, InvoiceTaxMode } from "@roy/types";
import type { Tone } from "@/components/ui/badge";

export const APPLICATION_STATUS: Record<ApplicationStatus, { label: string; tone: Tone }> = {
  SUBMITTED: { label: "Submitted", tone: "info" },
  IN_PROGRESS: { label: "In progress", tone: "warning" },
  COMPLETED: { label: "Completed", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; tone: Tone }> = {
  ISSUED: { label: "Unpaid", tone: "warning" },
  PAID: { label: "Paid", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export const WHATSAPP_STATUS: Record<DeliveryStatus, { label: string; tone: Tone }> = {
  NOT_SENT: { label: "Not sent", tone: "neutral" },
  SENT: { label: "Sent", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
};

export const TAX_MODE_LABEL: Record<InvoiceTaxMode, string> = {
  NONE: "Without GST",
  INTRA_STATE: "With GST · CGST + SGST",
  INTER_STATE: "With GST · IGST",
};

/** 919051637505 -> +91 90516 37505 */
export function displayPhone(digits: string): string {
  if (digits.length === 12 && digits.startsWith("91")) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}
