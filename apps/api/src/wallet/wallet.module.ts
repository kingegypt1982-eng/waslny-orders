import { Module } from '@nestjs/common';
import { AdvanceRequestsController } from './advance-requests.controller';
import { AdvanceRequestsService } from './advance-requests.service';

/**
 * Captain-facing wallet endpoints under /wallet (the payment top-ups under
 * /wallet/topups live in TopupsModule). Prisma and AdminNotifications are
 * global modules, so no imports are needed here.
 */
@Module({
  controllers: [AdvanceRequestsController],
  providers: [AdvanceRequestsService],
})
export class WalletModule {}
