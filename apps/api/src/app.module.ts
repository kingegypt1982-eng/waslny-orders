import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { AuthModule } from './auth/auth.module';
import { OrdersModule } from './orders/orders.module';
import { CaptainsModule } from './captains/captains.module';
import { AdminModule } from './admin/admin.module';
import { AdminAccessModule } from './admin/admin-access.module';
import { NotificationsModule } from './notifications/notifications.module';
import { TopupsModule } from './topups/topups.module';
import { PoliciesModule } from './policies/policies.module';
import { FirebaseModule } from './firebase/firebase.module';
import { AdminNotificationsModule } from './admin-notifications/admin-notifications.module';
import { RoutingModule } from './routing/routing.module';
import { WalletModule } from './wallet/wallet.module';
import { AppUpdateModule } from './app-update/app-update.module';
import { SosModule } from './sos/sos.module';
import { SupportModule } from './support/support.module';
import { SiteModule } from './site/site.module';
import { StorageModule } from './storage/storage.module';
import { WelcomeOfferModule } from './welcome-offer/welcome-offer.module';
import { ReferralModule } from './referrals/referral.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot({
      errorMessage: 'تم تجاوز عدد المحاولات المسموح. حاول مرة أخرى لاحقًا.',
      throttlers: [{ name: 'default', ttl: 60_000, limit: 100 }],
    }),
    PrismaModule, RedisModule, StorageModule, AuthModule, OrdersModule, CaptainsModule, AdminAccessModule, AdminModule, NotificationsModule, TopupsModule, PoliciesModule, FirebaseModule, AdminNotificationsModule, RoutingModule, WalletModule, AppUpdateModule, SosModule, SupportModule, SiteModule, WelcomeOfferModule, ReferralModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
