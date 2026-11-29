import { z } from 'zod';
import { paginationSchema } from '../common/utils/pagination.js';
import { normaliseWhatsAppNumber } from './invoice-math.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Largest single line: ₹1 crore. Keeps every total well inside a 32-bit integer of paise. */
const MAX_LINE_MINOR = 1_000_000_000;

const lineSchema = z
  .object({
    description: z.string().trim().min(1, 'Each line needs a description.').max(300),
    amountMinor: z.number().int('Amounts are in paise.').min(0).max(MAX_LINE_MINOR, 'A single line cannot exceed ₹1,00,00,000.'),
    taxable: z.boolean().default(true),
  })
  .strict();

export const createApplicationSchema = z
  .object({
    customerName: z.string().trim().min(2, 'Customer name is required.').max(200),
    customerPhone: z
      .string()
      .trim()
      .min(1, 'WhatsApp number is required.')
      .max(24)
      .transform((v, ctx) => {
        const n = normaliseWhatsAppNumber(v);
        if (!n) {
          ctx.addIssue({ code: 'custom', message: 'Enter a valid WhatsApp number, e.g. 90516 37505 or +91 90516 37505.' });
          return z.NEVER;
        }
        return n;
      }),
    customerEmail: z.string().trim().email('Enter a valid email address.').max(200).optional().or(z.literal('').transform(() => undefined)),
    customerAddress: optionalText(500),
    customerGstin: z
      .string()
      .trim()
      .toUpperCase()
      .max(15)
      .optional()
      .transform((v) => (v ? v : undefined))
      .refine((v) => v === undefined || GSTIN.test(v), 'GSTIN must be 15 characters, e.g. 19ABCDE1234F1Z5.'),
    serviceId: z.string().uuid().optional(),
    serviceName: z.string().trim().min(2, 'Choose or type the service.').max(200),
    notes: optionalText(2000),
    invoice: z
      .object({
        taxMode: z.enum(['NONE', 'INTRA_STATE', 'INTER_STATE']),
        /** Percent, up to two decimals (18 or 18.5). Ignored when taxMode is NONE. */
        taxRatePercent: z.number().min(0).max(40).multipleOf(0.01).default(0),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date.').optional().or(z.literal('').transform(() => undefined)),
        notes: optionalText(1000),
        lines: z.array(lineSchema).min(1, 'Add at least one invoice line.').max(20),
      })
      .strict()
      .refine((v) => v.taxMode === 'NONE' || v.taxRatePercent > 0, { message: 'Enter the GST rate, or choose "Without GST".', path: ['taxRatePercent'] })
      .refine((v) => v.lines.reduce((s, l) => s + l.amountMinor, 0) > 0, { message: 'The invoice total must be more than zero.', path: ['lines'] })
      .refine((v) => v.taxMode === 'NONE' || v.lines.some((l) => l.taxable), { message: 'Mark at least one line as subject to GST, or choose "Without GST".', path: ['lines'] }),
    /** Send the invoice on WhatsApp straight after creating it. */
    sendWhatsApp: z.boolean().default(false),
  })
  .strict();
export type CreateApplicationDto = z.infer<typeof createApplicationSchema>;

export const applicationQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(200).optional(),
  status: z.enum(['SUBMITTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
});
export type ApplicationQuery = z.infer<typeof applicationQuerySchema>;

export const updateApplicationStatusSchema = z.object({ status: z.enum(['SUBMITTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']) }).strict();
export type UpdateApplicationStatusDto = z.infer<typeof updateApplicationStatusSchema>;

export const invoiceStatusSchema = z.object({ status: z.enum(['ISSUED', 'PAID', 'CANCELLED']) }).strict();
export type InvoiceStatusDto = z.infer<typeof invoiceStatusSchema>;
