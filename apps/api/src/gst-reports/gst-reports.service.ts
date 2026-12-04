import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { GstinReportSection, GstReportSource, GstSalesReportDetail, GstSalesReportSummary, Paginated } from '@roy/types';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import type { RequestMeta } from '../common/decorators/request-meta.decorator.js';
import { paginated, skipTake } from '../common/utils/pagination.js';
import type { GstSalesReport, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { parseFlipkartSalesReport } from './flipkart-sales-report.js';
import type { GstReportQuery, UploadReportDto } from './gst-reports.schemas.js';
import { XlsxFormatError } from './xlsx-reader.js';

const RESOURCE = 'gst_sales_report';

export interface UploadedFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

interface StoredSummary {
  sections: GstinReportSection[];
  skipped: { reason: string; count: number }[];
}

const toDate = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`) : null);
const fromDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

@Injectable()
export class GstReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: GstReportQuery): Promise<Paginated<GstSalesReportSummary>> {
    const where: Prisma.GstSalesReportWhereInput = q.q
      ? { OR: [{ label: { contains: q.q, mode: 'insensitive' } }, { fileName: { contains: q.q, mode: 'insensitive' } }, { gstins: { has: q.q.toUpperCase() } }] }
      : {};
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.gstSalesReport.findMany({ where, orderBy: { createdAt: 'desc' }, omit: { summary: true }, ...skipTake(q) }),
      this.prisma.gstSalesReport.count({ where }),
    ]);
    const users = await this.userNames(rows.map((r) => r.createdById));
    return paginated(rows.map((r) => toSummary(r, users)), total, q);
  }

  async get(id: string): Promise<GstSalesReportDetail> {
    const row = await this.prisma.gstSalesReport.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Report not found.');
    const users = await this.userNames([row.createdById]);
    const summary = row.summary as unknown as StoredSummary;
    return { ...toSummary(row, users), sheetName: row.sheetName, sections: summary.sections, skipped: summary.skipped };
  }

  async upload(actor: Principal, file: UploadedFile | undefined, dto: UploadReportDto, meta: RequestMeta): Promise<GstSalesReportDetail> {
    if (!file || file.size === 0) throw new BadRequestException('Choose an Excel (.xlsx) file to upload.');
    const fileName = file.originalname.replace(/[\r\n]/g, ' ').slice(0, 255) || 'report.xlsx';
    let parsed;
    try {
      parsed = parseFlipkartSalesReport(new Uint8Array(file.buffer.buffer, file.buffer.byteOffset, file.buffer.byteLength));
    } catch (err) {
      if (err instanceof XlsxFormatError) throw new BadRequestException(err.message);
      throw err;
    }
    const source: GstReportSource = 'FLIPKART_SALES_REPORT';
    const salesTax = parsed.sections.reduce((n, s) => n + s.sales.totalTaxMinor, 0);
    const returnsTax = parsed.sections.reduce((n, s) => n + s.returns.totalTaxMinor, 0);
    const skippedRows = parsed.skipped.reduce((n, s) => n + s.count, 0);
    const summary: StoredSummary = { sections: parsed.sections, skipped: parsed.skipped };

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.gstSalesReport.create({
        data: {
          label: dto.label ?? null,
          fileName,
          fileSizeBytes: file.size,
          source,
          sheetName: parsed.sheetName,
          periodFrom: toDate(parsed.periodFrom),
          periodTo: toDate(parsed.periodTo),
          gstins: parsed.sections.map((s) => s.gstin),
          rowCount: parsed.rowCount,
          skippedRows,
          salesTaxMinor: BigInt(salesTax),
          returnsTaxMinor: BigInt(returnsTax),
          summary: summary as unknown as Prisma.InputJsonValue,
          createdById: actor.userId,
        },
      });
      await this.audit.record({
        tx, actor, meta, action: 'gst_reports.upload', resourceType: RESOURCE, resourceId: created.id,
        after: { label: created.label, fileName, gstins: created.gstins, periodFrom: parsed.periodFrom, periodTo: parsed.periodTo, rowCount: parsed.rowCount },
      });
      return created;
    });
    const users = await this.userNames([row.createdById]);
    return { ...toSummary(row, users), sheetName: row.sheetName, sections: summary.sections, skipped: summary.skipped };
  }

  async remove(actor: Principal, id: string, meta: RequestMeta): Promise<void> {
    const before = await this.prisma.gstSalesReport.findUnique({ where: { id }, omit: { summary: true } });
    if (!before) throw new NotFoundException('Report not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.gstSalesReport.delete({ where: { id } });
      await this.audit.record({
        tx, actor, meta, action: 'gst_reports.delete', resourceType: RESOURCE, resourceId: id,
        before: { label: before.label, fileName: before.fileName, gstins: before.gstins },
      });
    });
  }

  private async userNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
    if (!unique.length) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } });
    return new Map(users.map((u) => [u.id, u.fullName]));
  }
}

function toSummary(r: Omit<GstSalesReport, 'summary'>, users: Map<string, string>): GstSalesReportSummary {
  return {
    id: r.id,
    label: r.label,
    fileName: r.fileName,
    source: r.source as GstReportSource,
    periodFrom: fromDate(r.periodFrom),
    periodTo: fromDate(r.periodTo),
    gstins: r.gstins,
    rowCount: r.rowCount,
    skippedRows: r.skippedRows,
    salesTaxMinor: Number(r.salesTaxMinor),
    returnsTaxMinor: Number(r.returnsTaxMinor),
    createdBy: r.createdById ? { id: r.createdById, fullName: users.get(r.createdById) ?? 'Unknown user' } : null,
    createdAt: r.createdAt.toISOString(),
  };
}
