import { Module } from '@nestjs/common';
import { AdminReferralsController } from './admin-referrals.controller';
import { ReferralService } from './referral.service';

@Module({
  controllers: [AdminReferralsController],
  providers: [ReferralService],
  exports: [ReferralService],
})
export class ReferralModule {}
