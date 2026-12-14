import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrderEventsModule } from '../order-events/order-events.module';
import { CaptainsModule } from '../captains/captains.module';
import { TopupsModule } from '../topups/topups.module';
import { WelcomeOfferModule } from '../welcome-offer/welcome-offer.module';
import { ReferralModule } from '../referrals/referral.module';
import { AdminController } from './admin.controller';
import { AdminTeamController } from './admin-team.controller';
import { AdminService } from './admin.service';
import { AdminTeamService } from './admin-team.service';

@Module({ imports: [NotificationsModule, OrderEventsModule, CaptainsModule, TopupsModule, WelcomeOfferModule, ReferralModule], controllers: [AdminController, AdminTeamController], providers: [AdminService, AdminTeamService] })
export class AdminModule {}