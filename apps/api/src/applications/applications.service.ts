import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ApplicationFormOptions, InvoiceParty, InvoiceSummary, Paginated, ServiceApplicationSummary, WhatsAppSendResult } from '@roy/types';
import { AuditService } from '../audit/audit.service.js';
import { hasPermission, type Principal } from '../auth/principal.js';
import type { RequestMeta } from '../common/decorators/request-meta.decorator.js';
import { paginated, skipTake } from '../common/utils/pagination.js';
import { generateOpaqueToken } from '../common/utils/tokens.js';
import type { Env } from '../config/env.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { ApplicationQuery, CreateApplicationDto, InvoiceStatusDto, UpdateApplicationStatusDto } from './applications.schemas.js';
import { computeTotals, formatRupees } from './invoice-math.js';
import { renderInvoicePdf } from './invoice-pdf.js';
import { WhatsAppError, WhatsAppService } from './whatsapp.service.js';

const RESOURCE = 'service_application';

const include = {
  invoice: { include: { lines: { orderBy: { position: 'asc' } } } },
} satisfies Prisma.ServiceApplicationInclude;
type ApplicationRow = Prisma.ServiceApplicationGetPayload<{ include: typeof include }>;
type InvoiceRow = NonNullable<ApplicationRow['invoice']>;

/** Seller snapshot stored on each invoice; payment details and footer travel with it. */
interface SellerSnapshot extends InvoiceParty {
  paymentInstructions?: string;
  footerNote?: string;
  timeZone?: string;
}

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly whatsapp: WhatsAppService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ------------------------------------------------------------------ queries

  async list(q: ApplicationQuery): Promise<Paginated<ServiceApplicationSummary>> {
    const digits = q.q?.replace(/\D/g, '') ?? '';
    const where: Prisma.ServiceApplicationWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.q
        ? {
            OR: [
              { customerName: { contains: q.q, mode: 'insensitive' } },
              { reference: { contains: q.q, mode: 'insensitive' } },
              { serviceName: { contains: q.q, mode: 'insensitive' } },
              { invoice: { number: { contains: q.q, mode: 'insensitive' } } },
              ...(digits.length >= 4 ? [{ customerPhone: { contains: digits } }] : []),
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.serviceApplication.findMany({ where, include, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      this.prisma.serviceApplication.count({ where }),
    ]);
    const users = await this.userNames(rows.map((r) => r.createdById));
    return paginated(rows.map((r) => this.toSummary(r, users)), total, q);
  }

  async get(id: string): Promise<ServiceApplicationSummary> {
    const row = await this.find(id);
    return this.toSummary(row, await this.userNames([row.createdById]));
  }

  /** Everything the "Apply for service" form needs, readable with applications.read alone. */
  async formOptions(): Promise<ApplicationFormOptions> {
    const [org, invoicing, services] = await Promise.all([
      this.settings.getOrganisation(),
      this.settings.getInvoicing(),
      this.prisma.service.findMany({
        where: { status: 'ACTIVE' },
        orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
        include: { category: { select: { name: true } }, versions: { where: { isCurrent: true }, take: 1, include: { price: true } } },
      }),
    ]);
    return {
      whatsappConfigured: this.whatsapp.isConfigured(),
      defaultGstRatePercent: invoicing.defaultGstRatePercent,
      sellerGstin: org.gstin || null,
      sellerProfileIncomplete: org.addressLines.length === 0 || !org.phone,
      services: services.map((s) => {
        const p = s.versions[0]?.price;
        return {
          id: s.id,
          name: s.name,
          category: s.category.name,
          price: p ? { professionalFeeMinor: p.professionalFeeMinor, governmentFeeMinor: p.governmentFeeMinor, thirdPartyChargesMinor: p.thirdPartyChargesMinor, taxRateBps: p.taxRateBps } : null,
        };
      }),
    };
  }

  // ------------------------------------------------------------------ commands

  async create(actor: Principal, dto: CreateApplicationDto, meta: RequestMeta): Promise<{ application: ServiceApplicationSummary; whatsapp: Omit<WhatsAppSendResult, 'invoice'> | null }> {
    let serviceVersionId: string | null = null;
    if (dto.serviceId) {
      const service = await this.prisma.service.findUnique({ where: { id: dto.serviceId }, include: { versions: { where: { isCurrent: true }, take: 1 } } });
      if (!service) throw new BadRequestException('The selected service no longer exists.');
      serviceVersionId = service.versions[0]?.id ?? null;
    }

    const [org, invoicing] = await Promise.all([this.settings.getOrganisation(), this.settings.getInvoicing()]);
    const taxRateBps = dto.invoice.taxMode === 'NONE' ? 0 : Math.round(dto.invoice.taxRatePercent * 100);
    const lines = dto.invoice.lines.map((l) => ({ ...l, taxable: dto.invoice.taxMode === 'NONE' ? false : l.taxable }));
    const totals = computeTotals(lines, dto.invoice.taxMode, taxRateBps);
    if (totals.totalMinor > 2_000_000_000) throw new BadRequestException('The invoice total is too large.');

    const seller: SellerSnapshot = {
      name: org.name,
      legalName: org.legalName || null,
      addressLines: org.addressLines,
      phone: org.phone || null,
      email: org.email || null,
      gstin: org.gstin || null,
      paymentInstructions: invoicing.paymentInstructions,
      footerNote: invoicing.footerNote,
      timeZone: org.timezone,
    };
    const customer: InvoiceParty = {
      name: dto.customerName,
      phone: dto.customerPhone,
      email: dto.customerEmail ?? null,
      address: dto.customerAddress ?? null,
      gstin: dto.customerGstin ?? null,
    };

    const created = await this.prisma.$transaction(async (tx) => {
      const reference = await this.settings.nextReference(tx, 'APPLICATION');
      const number = await this.settings.nextReference(tx, 'INVOICE');
      const app = await tx.serviceApplication.create({
        data: {
          reference,
          customerName: dto.customerName,
          customerPhone: dto.customerPhone,
          customerEmail: dto.customerEmail ?? null,
          customerAddress: dto.customerAddress ?? null,
          customerGstin: dto.customerGstin ?? null,
          serviceId: dto.serviceId ?? null,
          serviceVersionId,
          serviceName: dto.serviceName,
          notes: dto.notes ?? null,
          createdById: actor.userId,
          updatedById: actor.userId,
          invoice: {
            create: {
              number,
              issueDate: dateOnly(todayIn(org.timezone)),
              dueDate: dto.invoice.dueDate ? dateOnly(dto.invoice.dueDate) : null,
              currency: 'INR',
              taxMode: dto.invoice.taxMode,
              taxRateBps,
              ...totals,
              seller: seller as unknown as Prisma.InputJsonValue,
              customer: customer as unknown as Prisma.InputJsonValue,
              notes: dto.invoice.notes ?? null,
              publicToken: generateOpaqueToken(32),
              createdById: actor.userId,
              lines: { create: lines.map((l, i) => ({ position: i + 1, description: l.description, amountMinor: l.amountMinor, taxable: l.taxable })) },
            },
          },
        },
        include,
      });
      await this.audit.record({
        tx, actor, meta, action: 'applications.create', resourceType: RESOURCE, resourceId: app.id,
        after: { reference, customerName: app.customerName, serviceName: app.serviceName, invoice: number, totalMinor: totals.totalMinor, taxMode: dto.invoice.taxMode },
      });
      return app;
    });

    let whatsapp: Omit<WhatsAppSendResult, 'invoice'> | null = null;
    if (dto.sendWhatsApp) {
      const r = await this.sendWhatsApp(actor, created.id, meta);
      whatsapp = { sent: r.sent, error: r.error };
    }
    return { application: await this.get(created.id), whatsapp };
  }

  async updateStatus(actor: Principal, id: string, dto: UpdateApplicationStatusDto, meta: RequestMeta): Promise<ServiceApplicationSummary> {
    const before = await this.find(id);
    if (before.status === dto.status) return this.get(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.serviceApplication.update({ where: { id }, data: { status: dto.status, updatedById: actor.userId } });
      await this.audit.record({ tx, actor, meta, action: 'applications.status', resourceType: RESOURCE, resourceId: id, before: { status: before.status }, after: { status: dto.status } });
    });
    return this.get(id);
  }

  /** ISSUED <-> PAID needs payments.record; cancelling needs invoices.adjust. A cancelled invoice stays cancelled. */
  async setInvoiceStatus(actor: Principal, id: string, dto: InvoiceStatusDto, meta: RequestMeta): Promise<ServiceApplicationSummary> {
    const app = await this.find(id);
    const inv = this.invoiceOf(app);
    if (inv.status === dto.status) return this.get(id);
    if (inv.status === 'CANCELLED') throw new BadRequestException('This invoice is cancelled and cannot be changed. Create a new application instead.');
    const needed = dto.status === 'CANCELLED' ? 'invoices.adjust' : 'payments.record';
    if (!hasPermission(actor, needed)) throw new ForbiddenException(`You need the ${needed} permission for this.`);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({
        where: { id: inv.id },
        data: {
          status: dto.status,
          paidAt: dto.status === 'PAID' ? now : dto.status === 'ISSUED' ? null : inv.paidAt,
          cancelledAt: dto.status === 'CANCELLED' ? now : null,
        },
      });
      await this.audit.record({ tx, actor, meta, action: `invoices.${dto.status.toLowerCase()}`, resourceType: 'invoice', resourceId: inv.id, before: { status: inv.status }, after: { status: dto.status }, metadata: { number: inv.number, application: app.reference } });
    });
    return this.get(id);
  }

  /** Sends (or re-sends) the invoice PDF to the customer's WhatsApp. Never throws for provider errors; it records them. */
  async sendWhatsApp(actor: Principal, id: string, meta: RequestMeta): Promise<WhatsAppSendResult> {
    const app = await this.find(id);
    const inv = this.invoiceOf(app);
    if (inv.status === 'CANCELLED') throw new BadRequestException('A cancelled invoice cannot be sent.');
    let error: string | null = null;
    let messageId: string | null = null;
    try {
      messageId = await this.whatsapp.sendInvoice({
        to: app.customerPhone,
        documentUrl: this.publicPdfUrl(inv),
        filename: pdfFilename(inv.number),
        customerName: app.customerName,
        serviceName: app.serviceName,
        invoiceNumber: inv.number,
        amount: formatRupees(inv.totalMinor),
      });
    } catch (err) {
      if (!(err instanceof WhatsAppError)) throw err;
      error = err.message;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({
        where: { id: inv.id },
        data: messageId
          ? { whatsappStatus: 'SENT', whatsappSentAt: new Date(), whatsappMessageId: messageId, whatsappError: null }
          : { whatsappStatus: 'FAILED', whatsappError: error },
      });
      await this.audit.record({
        tx, actor, meta, action: 'invoices.whatsapp_send', resourceType: 'invoice', resourceId: inv.id, outcome: messageId ? 'SUCCESS' : 'FAILURE',
        metadata: { number: inv.number, to: maskPhone(app.customerPhone), messageId, error },
      });
    });
    const fresh = await this.get(id);
    return { sent: Boolean(messageId), error, invoice: fresh.invoice! };
  }

  // ------------------------------------------------------------------ PDF

  async pdfForApplication(id: string): Promise<{ pdf: Buffer; filename: string }> {
    const app = await this.find(id);
    const inv = this.invoiceOf(app);
    return { pdf: await this.render(app, inv), filename: pdfFilename(inv.number) };
  }

  /** Customer-facing download behind the unguessable token in the WhatsApp message. */
  async pdfForToken(token: string): Promise<{ pdf: Buffer; filename: string } | null> {
    const inv = await this.prisma.invoice.findUnique({ where: { publicToken: token }, include: { application: { include } } });
    if (!inv) return null;
    return { pdf: await this.render(inv.application, inv.application.invoice!), filename: pdfFilename(inv.number) };
  }

  private render(app: ApplicationRow, inv: InvoiceRow): Promise<Buffer> {
    const seller = inv.seller as unknown as SellerSnapshot;
    return renderInvoicePdf({
      number: inv.number,
      applicationReference: app.reference,
      serviceName: app.serviceName,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      status: inv.status,
      paidAt: inv.paidAt,
      taxMode: inv.taxMode,
      taxRateBps: inv.taxRateBps,
      seller,
      customer: inv.customer as unknown as InvoiceParty,
      lines: inv.lines,
      subtotalMinor: inv.subtotalMinor,
      taxableMinor: inv.taxableMinor,
      cgstMinor: inv.cgstMinor,
      sgstMinor: inv.sgstMinor,
      igstMinor: inv.igstMinor,
      totalMinor: inv.totalMinor,
      notes: inv.notes,
      paymentInstructions: seller.paymentInstructions ?? '',
      footerNote: seller.footerNote ?? '',
      timeZone: seller.timeZone ?? 'Asia/Kolkata',
    });
  }

  // ------------------------------------------------------------------ helpers

  private publicPdfPath(inv: { publicToken: string; number: string }): string {
    return `/api/v1/public/invoices/${inv.publicToken}/${pdfFilename(inv.number)}`;
  }

  private publicPdfUrl(inv: { publicToken: string; number: string }): string {
    return new URL(this.publicPdfPath(inv), this.config.get('NEXT_PUBLIC_SITE_URL', { infer: true })).toString();
  }

  private async find(id: string): Promise<ApplicationRow> {
    const row = await this.prisma.serviceApplication.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Application not found.');
    return row;
  }

  private invoiceOf(app: ApplicationRow): InvoiceRow {
    if (!app.invoice) throw new NotFoundException('This application has no invoice.');
    return app.invoice;
  }

  private async userNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
    if (!unique.length) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } });
    return new Map(users.map((u) => [u.id, u.fullName]));
  }

  private toSummary(r: ApplicationRow, users: Map<string, string>): ServiceApplicationSummary {
    return {
      id: r.id,
      reference: r.reference,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      customerEmail: r.customerEmail,
      customerAddress: r.customerAddress,
      customerGstin: r.customerGstin,
      serviceId: r.serviceId,
      serviceName: r.serviceName,
      notes: r.notes,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      createdBy: r.createdById ? { id: r.createdById, fullName: users.get(r.createdById) ?? 'Unknown user' } : null,
      invoice: r.invoice ? this.toInvoice(r.invoice) : null,
    };
  }

  private toInvoice(i: InvoiceRow): InvoiceSummary {
    const { paymentInstructions: _p, footerNote: _f, timeZone: _t, ...seller } = i.seller as unknown as SellerSnapshot;
    return {
      id: i.id,
      number: i.number,
      issueDate: i.issueDate.toISOString().slice(0, 10),
      dueDate: i.dueDate ? i.dueDate.toISOString().slice(0, 10) : null,
      currency: i.currency,
      taxMode: i.taxMode,
      taxRateBps: i.taxRateBps,
      subtotalMinor: i.subtotalMinor,
      taxableMinor: i.taxableMinor,
      cgstMinor: i.cgstMinor,
      sgstMinor: i.sgstMinor,
      igstMinor: i.igstMinor,
      totalMinor: i.totalMinor,
      status: i.status,
      paidAt: i.paidAt?.toISOString() ?? null,
      cancelledAt: i.cancelledAt?.toISOString() ?? null,
      seller,
      customer: i.customer as unknown as InvoiceParty,
      notes: i.notes,
      lines: i.lines.map((l) => ({ description: l.description, amountMinor: l.amountMinor, taxable: l.taxable })),
      whatsappStatus: i.whatsappStatus,
      whatsappSentAt: i.whatsappSentAt?.toISOString() ?? null,
      whatsappError: i.whatsappError,
      publicPdfPath: this.publicPdfPath(i),
    };
  }
}

export function pdfFilename(number: string): string {
  return `Invoice-${number.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`;
}

function maskPhone(digits: string): string {
  return `${digits.slice(0, 4)}******${digits.slice(-2)}`;
}

/** YYYY-MM-DD for "today" in the organisation's timezone. */
function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function dateOnly(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}
