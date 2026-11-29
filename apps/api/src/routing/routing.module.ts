import { Module } from '@nestjs/common';
import { OrsRoutingProvider } from './ors-routing.provider';
import { RoutingController } from './routing.controller';
import { RoutingService } from './routing.service';
import { StraightLineRoutingProvider } from './straight-line-routing.provider';

@Module({
  controllers: [RoutingController],
  providers: [OrsRoutingProvider, StraightLineRoutingProvider, RoutingService],
  exports: [RoutingService],
})
export class RoutingModule {}
