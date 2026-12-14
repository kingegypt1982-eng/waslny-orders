import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { OwnerOnly } from '../admin/admin-access.decorators';
import { AdminPermissionGuard } from '../admin/admin-permission.guard';
import { RoutingService } from './routing.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminPermissionGuard)
@Roles('ADMIN')
@Controller('admin/routing')
export class AdminRoutingController {
  constructor(private readonly routing: RoutingService) {}

  /** Non-sensitive diagnostics only: never returns the key or provider URLs. */
  @Get('status')
  @OwnerOnly()
  status() {
    return this.routing.status();
  }
}
