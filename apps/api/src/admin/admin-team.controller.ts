import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AdminAccessSnapshot,
  AdminAny,
  CurrentAdminAccess,
  OwnerOnly,
} from './admin-access.decorators';
import { AdminPermissionGuard } from './admin-permission.guard';
import { AdminTeamService } from './admin-team.service';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AdminAuditQueryDto } from './dto/admin-audit-query.dto';
import { CreateAdminDto } from './dto/create-admin.dto';
import { ResetAdminPasswordDto } from './dto/reset-admin-password.dto';
import { UpdateAdminDto } from './dto/update-admin.dto';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminPermissionGuard)
@Roles('ADMIN')
@Controller('admin')
export class AdminTeamController {
  constructor(private readonly team: AdminTeamService) {}

  /** Any active admin: used by the web UI to render only allowed sections. */
  @Get('me')
  @AdminAny()
  me(@CurrentAdminAccess() access: AdminAccessSnapshot) {
    return {
      role: 'ADMIN',
      isOwner: access.isOwner,
      implicitOwner: access.implicitOwner,
      disabled: access.disabled,
      sections: access.sections,
    };
  }

  @Get('admins')
  @OwnerOnly()
  list() {
    return this.team.list();
  }

  @Post('admins')
  @OwnerOnly()
  create(@CurrentUser() user: { id: string }, @Body() body: CreateAdminDto) {
    return this.team.create(user.id, body);
  }

  @Patch('admins/:userId')
  @OwnerOnly()
  update(
    @CurrentUser() user: { id: string },
    @Param('userId') userId: string,
    @Body() body: UpdateAdminDto,
  ) {
    return this.team.update(user.id, userId, body);
  }

  @Post('admins/:userId/reset-password')
  @OwnerOnly()
  resetPassword(
    @Param('userId') userId: string,
    @Body() body: ResetAdminPasswordDto,
  ) {
    return this.team.resetPassword(userId, body.password);
  }

  @Get('audit-log')
  @OwnerOnly()
  auditLog(@Query() query: AdminAuditQueryDto) {
    return this.team.auditLog(query);
  }
}
