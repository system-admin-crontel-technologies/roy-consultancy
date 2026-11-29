import { Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import type { Principal } from '../auth/principal.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/permissions.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { ReqMeta, type RequestMeta } from '../common/decorators/request-meta.decorator.js';
import {
  applicationQuerySchema,
  createApplicationSchema,
  invoiceStatusSchema,
  updateApplicationStatusSchema,
  type ApplicationQuery,
  type CreateApplicationDto,
  type InvoiceStatusDto,
  type UpdateApplicationStatusDto,
} from './applications.schemas.js';
import { ApplicationsService } from './applications.service.js';

const idSchema = z.string().uuid();

function sendPdf(res: Response, file: { pdf: Buffer; filename: string }, cache: string) {
  res.set({
    'content-type': 'application/pdf',
    'content-disposition': `inline; filename="${file.filename}"`,
    'cache-control': cache,
    'x-robots-tag': 'noindex, nofollow',
  });
  return new StreamableFile(file.pdf);
}

@ApiTags('applications')
@Controller('applications')
export class ApplicationsController {
  constructor(private readonly apps: ApplicationsService) {}

  @Get()
  @RequirePermissions('applications.read')
  @ApiOperation({ summary: 'List service applications made on behalf of customers' })
  list(@Query({ schema: applicationQuerySchema }) q: ApplicationQuery) {
    return this.apps.list(q);
  }

  @Post()
  @RequirePermissions('applications.manage')
  @HttpCode(201)
  @ApiOperation({ summary: 'Apply for a service for a customer and issue its invoice (optionally send it on WhatsApp)' })
  create(@CurrentUser() actor: Principal, @Body({ schema: createApplicationSchema }) dto: CreateApplicationDto, @ReqMeta() meta: RequestMeta) {
    return this.apps.create(actor, dto, meta);
  }

  @Get('form-options')
  @RequirePermissions('applications.read')
  @ApiOperation({ summary: 'Active services with prices, GST default and WhatsApp readiness for the apply form' })
  formOptions() {
    return this.apps.formOptions();
  }

  @Get(':id')
  @RequirePermissions('applications.read')
  get(@Param('id', { schema: idSchema }) id: string) {
    return this.apps.get(id);
  }

  @Patch(':id/status')
  @RequirePermissions('applications.manage')
  updateStatus(@CurrentUser() actor: Principal, @Param('id', { schema: idSchema }) id: string, @Body({ schema: updateApplicationStatusSchema }) dto: UpdateApplicationStatusDto, @ReqMeta() meta: RequestMeta) {
    return this.apps.updateStatus(actor, id, dto, meta);
  }

  @Patch(':id/invoice/status')
  @RequirePermissions('applications.read')
  @ApiOperation({ summary: 'Mark the invoice paid/unpaid (payments.record) or cancel it (invoices.adjust)' })
  invoiceStatus(@CurrentUser() actor: Principal, @Param('id', { schema: idSchema }) id: string, @Body({ schema: invoiceStatusSchema }) dto: InvoiceStatusDto, @ReqMeta() meta: RequestMeta) {
    return this.apps.setInvoiceStatus(actor, id, dto, meta);
  }

  @Post(':id/invoice/whatsapp')
  @RequirePermissions('applications.manage')
  @HttpCode(200)
  @ApiOperation({ summary: "Send (or re-send) the invoice PDF to the customer's WhatsApp" })
  sendWhatsApp(@CurrentUser() actor: Principal, @Param('id', { schema: idSchema }) id: string, @ReqMeta() meta: RequestMeta) {
    return this.apps.sendWhatsApp(actor, id, meta);
  }

  @Get(':id/invoice/pdf')
  @RequirePermissions('applications.read')
  async pdf(@Param('id', { schema: idSchema }) id: string, @Res({ passthrough: true }) res: Response) {
    return sendPdf(res, await this.apps.pdfForApplication(id), 'private, no-store');
  }
}

/** Unauthenticated invoice download used in the WhatsApp message; the token is the only key. */
@ApiTags('public')
@Controller('public/invoices')
export class PublicInvoicesController {
  constructor(private readonly apps: ApplicationsService) {}

  @Get(':token/:filename')
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Customer invoice PDF (link sent on WhatsApp)' })
  async pdf(@Param('token', { schema: z.string().regex(/^[A-Za-z0-9_-]{40,64}$/) }) token: string, @Res({ passthrough: true }) res: Response) {
    const file = await this.apps.pdfForToken(token);
    if (!file) throw new NotFoundException('Invoice not found.');
    return sendPdf(res, file, 'private, max-age=300');
  }
}
