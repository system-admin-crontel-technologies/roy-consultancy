import { Module } from '@nestjs/common';
import { GstReportsController } from './gst-reports.controller.js';
import { GstReportsService } from './gst-reports.service.js';

@Module({
  controllers: [GstReportsController],
  providers: [GstReportsService],
})
export class GstReportsModule {}
