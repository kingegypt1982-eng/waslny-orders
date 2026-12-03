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
import { SupportTicketStatus } from '@prisma/client';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AdminSupportQueryDto } from './dto/admin-support-query.dto';
import { SupportReplyDto } from './dto/support-reply.dto';
import { SupportService } from './support.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admin/support/tickets')
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@Query() query: AdminSupportQueryDto) {
    return this.support.adminList(query);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.support.adminGet(id);
  }

  @Post(':id/reply')
  reply(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() body: SupportReplyDto,
  ) {
    return this.support.adminReply(user.id, id, body.body);
  }

  @Post(':id/close')
  close(@Param('id') id: string) {
    return this.support.setStatus(id, SupportTicketStatus.CLOSED);
  }

  @Post(':id/reopen')
  reopen(@Param('id') id: string) {
    return this.support.setStatus(id, SupportTicketStatus.OPEN);
  }
}
