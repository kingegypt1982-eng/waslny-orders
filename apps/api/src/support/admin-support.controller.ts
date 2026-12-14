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
import { SupportTicketStatus } from '@prisma/client';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AdminSection } from '../admin/admin-access.decorators';
import { AdminPermissionGuard } from '../admin/admin-permission.guard';
import { AdminCreateSupportTicketDto } from './dto/admin-create-support-ticket.dto';
import { AdminSupportQueryDto } from './dto/admin-support-query.dto';
import { SupportReplyDto } from './dto/support-reply.dto';
import { SupportService } from './support.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminPermissionGuard)
@Roles('ADMIN')
@Controller('admin/support/tickets')
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  @AdminSection('SUPPORT')
  list(@Query() query: AdminSupportQueryDto) {
    return this.support.adminList(query);
  }

  @Post()
  @AdminSection('SUPPORT')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  create(
    @CurrentUser() user: { id: string },
    @Body() body: AdminCreateSupportTicketDto,
  ) {
    return this.support.adminCreate(user.id, body);
  }

  @Get(':id')
  @AdminSection('SUPPORT')
  get(@Param('id') id: string) {
    return this.support.adminGet(id);
  }

  @Post(':id/reply')
  @AdminSection('SUPPORT')
  reply(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() body: SupportReplyDto,
  ) {
    return this.support.adminReply(user.id, id, body.body);
  }

  @Post(':id/close')
  @AdminSection('SUPPORT')
  close(@Param('id') id: string) {
    return this.support.setStatus(id, SupportTicketStatus.CLOSED);
  }

  @Post(':id/reopen')
  @AdminSection('SUPPORT')
  reopen(@Param('id') id: string) {
    return this.support.setStatus(id, SupportTicketStatus.OPEN);
  }
}
