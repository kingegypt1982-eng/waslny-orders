import { Module } from '@nestjs/common';
import { ReferralModule } from '../referrals/referral.module';
import { CaptainsController } from './captains.controller';
import { NationalIdCryptoModule } from './national-id-crypto.module';

@Module({
  imports: [NationalIdCryptoModule, ReferralModule],
  controllers: [CaptainsController],
  exports: [NationalIdCryptoModule],
})
export class CaptainsModule {}