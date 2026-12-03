import { Module } from '@nestjs/common';
import { AdminNotificationsModule } from '../admin-notifications/admin-notifications.module';
import { AdminSosController } from './admin-sos.controller';
import { SosController } from './sos.controller';
import { SosService } from './sos.service';
import { SosWebhookService } from './sos-webhook.service';

@Module({
  imports: [AdminNotificationsModule],
  controllers: [SosController, AdminSosController],
  providers: [SosService, SosWebhookService],
  exports: [SosService],
})
export class SosModule {}
