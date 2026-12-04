import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { Principal } from '../auth/principal.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/permissions.decorator.js';
import { ReqMeta, type RequestMeta } from '../common/decorators/request-meta.decorator.js';
import { gstReportQuerySchema, uploadReportSchema, type GstReportQuery, type UploadReportDto } from './gst-reports.schemas.js';
import { GstReportsService, type UploadedFile as ReportFile } from './gst-reports.service.js';

const idSchema = z.string().uuid();

/** A month of Flipkart sales is ~5 MB; leave room for large sellers. */
export const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;

@ApiTags('gst-reports')
@Controller('gst-reports')
export class GstReportsController {
  constructor(private readonly reports: GstReportsService) {}

  @Get()
  @RequirePermissions('gst_reports.read')
  @ApiOperation({ summary: 'List uploaded sales reports (newest first); search by label, file name or GSTIN' })
  list(@Query({ schema: gstReportQuerySchema }) q: GstReportQuery) {
    return this.reports.list(q);
  }

  @Get(':id')
  @RequirePermissions('gst_reports.read')
  @ApiOperation({ summary: 'State-wise GST of sales and returns for one uploaded report' })
  get(@Param('id', { schema: idSchema }) id: string) {
    return this.reports.get(id);
  }

  @Post()
  @RequirePermissions('gst_reports.upload')
  @HttpCode(201)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a Flipkart monthly Sales Report (.xlsx, field "file"; optional "label")' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } }))
  upload(
    @CurrentUser() actor: Principal,
    @UploadedFile() file: ReportFile | undefined,
    @Body({ schema: uploadReportSchema }) dto: UploadReportDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.reports.upload(actor, file, dto, meta);
  }

  @Delete(':id')
  @RequirePermissions('gst_reports.upload')
  @HttpCode(204)
  async remove(@CurrentUser() actor: Principal, @Param('id', { schema: idSchema }) id: string, @ReqMeta() meta: RequestMeta) {
    await this.reports.remove(actor, id, meta);
  }
}
