import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RoutingService } from './routing.service';
import {
  GeocodeReverseDto,
  GeocodeSearchDto,
  RoutePreviewDto,
} from './dto/routing.dto';

@ApiTags('Routing')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class RoutingController {
  constructor(private readonly routing: RoutingService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('routes/preview')
  preview(@Body() body: RoutePreviewDto) {
    return this.routing.preview(body.pickup, body.dropoff, body.waypoints ?? []);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('geocode/search')
  search(@Query() query: GeocodeSearchDto) {
    const near = query.lat !== undefined && query.lng !== undefined
      ? { lat: Number(query.lat), lng: Number(query.lng) }
      : undefined;
    return this.routing.search(query.q, near);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('geocode/reverse')
  reverse(@Query() query: GeocodeReverseDto) {
    return this.routing.reverse({ lat: Number(query.lat), lng: Number(query.lng) });
  }
}
