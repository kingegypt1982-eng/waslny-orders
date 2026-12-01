import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { KashierClient } from './kashier.client';
import { TopUpsController } from './topups.controller';
import { TopUpsService } from './topups.service';
import { TopupsScheduler } from './topups.scheduler';
import { WebhooksController } from './webhooks.controller';
import { PaymentReturnController } from './payment-return.controller';

@Module({
  imports: [NotificationsModule],
  controllers: [TopUpsController, WebhooksController, PaymentReturnController],
  providers: [TopUpsService, TopupsScheduler, { provide: KashierClient, useFactory: () => KashierClient.fromEnv() }],
  exports: [TopUpsService],
})
export class TopupsModule {}
