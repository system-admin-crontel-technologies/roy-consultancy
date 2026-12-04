import { z } from 'zod';
import { paginationSchema } from '../common/utils/pagination.js';

export const uploadReportSchema = z
  .object({ label: z.string().trim().max(200).optional().transform((v) => (v ? v : undefined)) })
  .strip();
export type UploadReportDto = z.infer<typeof uploadReportSchema>;

export const gstReportQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(200).optional(),
});
export type GstReportQuery = z.infer<typeof gstReportQuerySchema>;
