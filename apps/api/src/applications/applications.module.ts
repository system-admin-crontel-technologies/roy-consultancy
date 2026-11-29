import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module.js';
import { ApplicationsController, PublicInvoicesController } from './applications.controller.js';
import { ApplicationsService } from './applications.service.js';
import { WhatsAppService } from './whatsapp.service.js';

@Module({
  imports: [SettingsModule],
  controllers: [ApplicationsController, PublicInvoicesController],
  providers: [ApplicationsService, WhatsAppService],
  exports: [WhatsAppService],
})
export class ApplicationsModule {}
