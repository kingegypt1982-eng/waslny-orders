import { Module } from '@nestjs/common';
import { RolesGuard } from '../auth/roles.guard';
import { AdminRoutingController } from './admin-routing.controller';
import { OrsRoutingProvider } from './ors-routing.provider';
import { RoutingController } from './routing.controller';
import { RoutingService } from './routing.service';
import { StraightLineRoutingProvider } from './straight-line-routing.provider';

@Module({
  controllers: [RoutingController, AdminRoutingController],
  providers: [
    OrsRoutingProvider,
    StraightLineRoutingProvider,
    RoutingService,
    RolesGuard,
  ],
  exports: [RoutingService],
})
export class RoutingModule {}
