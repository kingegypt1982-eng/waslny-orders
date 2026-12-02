import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AdvanceRequestsService } from './advance-requests.service';
import { CreateAdvanceRequestDto } from './dto/create-advance-request.dto';

@ApiTags('Wallet advance requests')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('wallet')
export class AdvanceRequestsController {
  constructor(private readonly advanceRequests: AdvanceRequestsService) {}

  @Post('advance-requests')
  @Roles('CAPTAIN')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  create(@CurrentUser() user: { id: string }, @Body() body: CreateAdvanceRequestDto) {
    return this.advanceRequests.create(user.id, body);
  }

  @Get('advance-requests')
  @Roles('CAPTAIN')
  list(@CurrentUser() user: { id: string }) {
    return this.advanceRequests.list(user.id);
  }

  @Post('advance-requests/:id/cancel')
  @Roles('CAPTAIN')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  cancel(@CurrentUser() user: { id: string }, @Param('id') id: string) {
    return this.advanceRequests.cancel(user.id, id);
  }

  @Get('advances')
  @Roles('CAPTAIN')
  advances(@CurrentUser() user: { id: string }) {
    return this.advanceRequests.advances(user.id);
  }
}
