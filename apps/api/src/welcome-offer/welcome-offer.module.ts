import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { AdminWelcomeOfferController } from './admin-welcome-offer.controller';
import { WelcomeOfferService } from './welcome-offer.service';

@Module({
  imports: [NotificationsModule],
  controllers: [AdminWelcomeOfferController],
  providers: [WelcomeOfferService],
  exports: [WelcomeOfferService],
})
export class WelcomeOfferModule {}
