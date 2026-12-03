import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { CreateSupportTicketDto } from './dto/create-support-ticket.dto';
import { SupportReplyDto } from './dto/support-reply.dto';
import { SupportTicketsQueryDto } from './dto/support-tickets-query.dto';
import { SupportService } from './support.service';

@ApiTags('Support')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('CLIENT', 'CAPTAIN')
@Controller('support/tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  create(
    @CurrentUser() user: { id: string },
    @Body() body: CreateSupportTicketDto,
  ) {
    return this.support.create(user.id, body);
  }

  @Get()
  list(
    @CurrentUser() user: { id: string },
    @Query() query: SupportTicketsQueryDto,
  ) {
    return this.support.listMine(user.id, query);
  }

  @Get(':id')
  get(@CurrentUser() user: { id: string }, @Param('id') id: string) {
    return this.support.getMine(user.id, id);
  }

  @Post(':id/messages')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  reply(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() body: SupportReplyDto,
  ) {
    return this.support.reply(user.id, id, body.body);
  }
}
